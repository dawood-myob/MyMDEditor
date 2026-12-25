import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { parse, idParams, zId } from '../../lib/schema.js';
import { ApiWorkspace, actorFor } from './workspace.js';
import { OAuthError, type ApiClientService } from './clients.js';
import { createBearerAuth, requireScope } from './bearer.js';
import type { ClientRateLimiter } from './clients.js';
import { buildOpenApi } from './openapi.js';
import { baseUrl } from './base.js';

const folderRef = z.object({ parentId: zId.nullable().optional(), path: z.string().max(500).optional(), name: z.string().optional() });
const patchFolder = z.object({ name: z.string().optional(), parentId: zId.nullable().optional() });
const createDoc = z.object({
  folderId: zId.nullable().optional(),
  path: z.string().max(500).optional(),
  name: z.string().optional(),
  content: z.string().optional(),
  createFolders: z.boolean().optional(),
});
const patchDoc = z.object({ name: z.string().optional(), folderId: zId.nullable().optional() });
const listQuery = z.object({
  folderId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
const byPath = z.object({ path: z.string().min(1).max(500) });
const putContent = z.object({ content: z.string() });
const appendBody = z.object({ content: z.string(), heading: z.string().max(300).optional(), index: z.number().int().min(0).optional() });
const sectionQuery = z.object({ heading: z.string().max(300).optional(), index: z.coerce.number().int().min(0).optional() });
const sectionBody = z.object({ heading: z.string().max(300).optional(), index: z.number().int().min(0).optional(), content: z.string() });
const searchQuery = z.object({ q: z.string().max(200).default(''), limit: z.coerce.number().int().min(1).max(100).default(20) });
const versionBody = z.object({ label: z.string().trim().max(120).optional().nullable() });
const uploadFields = z.object({ documentId: zId.optional() });
const vParams = z.object({ id: z.string().max(64), versionId: z.string().max(64) });
const tokenBody = z.object({
  grant_type: z.string().optional(),
  client_id: z.string().max(200).optional(),
  client_secret: z.string().max(400).optional(),
  scope: z.string().max(200).optional(),
});

export function v1Routes(ctx: AppContext, clients: ApiClientService, limiter: ClientRateLimiter, ws: ApiWorkspace) {
  const bearer = createBearerAuth(clients, limiter, ctx.config.api.rateLimitPerMin);

  return async (app: FastifyInstance): Promise<void> => {
    app.addHook('onResponse', async (req, reply) => {
      if (!req.api) return;
      const params = req.params as { id?: string } | undefined;
      clients.audit({
        companyId: req.api.companyId,
        clientPk: req.api.clientPk,
        clientName: req.api.clientName,
        channel: 'rest',
        action: `${req.method} ${req.routeOptions.url?.replace('/api/v1', '') ?? req.url.split('?')[0]}`,
        target: params?.id ?? null,
        status: reply.statusCode,
        ip: req.ip,
      });
    });

    const authed = (req: FastifyRequest, reply: FastifyReply, scope: 'docs:read' | 'docs:write' | 'docs:delete') => {
      const api = bearer(req, reply);
      requireScope(api, scope);
      return { api, companyId: api.companyId, actor: actorFor(api) };
    };

    app.get('/api/v1/openapi.json', async (req) => buildOpenApi(baseUrl(req, ctx.config), ctx.config.api, ctx.config.attachments.maxBytes));

    app.post('/api/v1/oauth/token', { config: { rateLimit: { max: ctx.config.loginMaxPerMin, timeWindow: '1 minute' } } }, async (req, reply) => {
      reply.header('pragma', 'no-cache');
      try {
        const body = parse(tokenBody, req.body);
        const basic = /^Basic\s+(\S+)$/i.exec(req.headers.authorization ?? '');
        let clientId = body.client_id;
        let clientSecret = body.client_secret;
        if (basic) {
          const decoded = Buffer.from(basic[1]!, 'base64').toString('utf8');
          const i = decoded.indexOf(':');
          if (i > 0) {
            clientId = decodeURIComponent(decoded.slice(0, i));
            clientSecret = decodeURIComponent(decoded.slice(i + 1));
          }
        }
        if (body.grant_type !== 'client_credentials') throw new OAuthError(400, 'unsupported_grant_type', 'Only grant_type=client_credentials is supported');
        const t = clients.issueToken({ clientId, clientSecret, scope: body.scope }, req.ip);
        return { access_token: t.accessToken, token_type: t.tokenType, expires_in: t.expiresIn, scope: t.scope, absolute_expires_at: t.absoluteExpiresAt };
      } catch (e) {
        if (e instanceof OAuthError) {
          if (e.status === 401) reply.header('www-authenticate', 'Basic realm="cortexa"');
          return reply.code(e.status).send({ error: e.oauth, error_description: e.description });
        }
        if (e instanceof Error && 'status' in e && (e as { status: number }).status === 400) {
          return reply.code(400).send({ error: 'invalid_request', error_description: e.message });
        }
        throw e;
      }
    });

    app.post('/api/v1/oauth/revoke', async (req, reply) => {
      const api = bearer(req, reply);
      clients.revokeToken(api.tokenId);
      return reply.code(204).send();
    });

    app.get('/api/v1/me', async (req, reply) => {
      const api = bearer(req, reply);
      return {
        client: { clientId: api.clientId, name: api.clientName },
        company: { id: api.companyId, slug: api.companySlug, name: api.companyName },
        scopes: [...api.scopes],
        token: { expiresAt: api.expiresAt, absoluteExpiresAt: api.absoluteExpiresAt, idleMinutes: ctx.config.api.tokenIdleMinutes },
      };
    });

    app.get('/api/v1/tree', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      return ws.getTree(companyId);
    });

    app.get('/api/v1/search', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const { q, limit } = parse(searchQuery, req.query);
      return { results: ws.searchDocuments(companyId, q, limit) };
    });

    app.post('/api/v1/folders', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:write');
      const body = parse(folderRef, req.body);
      if (!body.path && !body.name) throw errors.validation('Provide a name or a path', { field: 'name' });
      return reply.code(201).send({ folder: ws.createFolder(companyId, body) });
    });

    app.patch('/api/v1/folders/:id', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:write');
      const { id } = parse(idParams, req.params);
      return { folder: ws.updateFolder(companyId, id, parse(patchFolder, req.body)) };
    });

    app.delete('/api/v1/folders/:id', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:delete');
      const { id } = parse(idParams, req.params);
      ws.deleteFolder(companyId, id);
      return reply.code(204).send();
    });

    app.get('/api/v1/documents', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const q = parse(listQuery, req.query);
      return { ...ws.listDocuments(companyId, q), limit: q.limit, offset: q.offset };
    });

    app.get('/api/v1/documents/by-path', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const { path } = parse(byPath, req.query);
      const document = ws.getDocument(companyId, { path });
      return reply.header('etag', `"${document.etag}"`).send({ document });
    });

    app.post('/api/v1/documents', async (req, reply) => {
      const { companyId, actor } = authed(req, reply, 'docs:write');
      const body = parse(createDoc, req.body);
      if (!body.path && !body.name) throw errors.validation('Provide a name or a path', { field: 'name' });
      const document = ws.createDocument(companyId, actor, body);
      return reply.code(201).header('etag', `"${document.etag}"`).send({ document });
    });

    app.get('/api/v1/documents/:id', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const { id } = parse(idParams, req.params);
      const document = ws.getDocument(companyId, { id });
      return reply.header('etag', `"${document.etag}"`).send({ document });
    });

    app.patch('/api/v1/documents/:id', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:write');
      const { id } = parse(idParams, req.params);
      return { document: ws.updateDocument(companyId, id, parse(patchDoc, req.body)) };
    });

    app.put('/api/v1/documents/:id/content', async (req, reply) => {
      const { companyId, actor } = authed(req, reply, 'docs:write');
      const { id } = parse(idParams, req.params);
      const ifMatch = req.headers['if-match'];
      if (typeof ifMatch !== 'string' || ifMatch.trim() === '') throw errors.preconditionRequired();
      const { content } = parse(putContent, req.body);
      const document = ws.putContent(companyId, actor, id, content, ifMatch);
      return reply.header('etag', `"${document.etag}"`).send({ document });
    });

    app.post('/api/v1/documents/:id/append', async (req, reply) => {
      const { companyId, actor } = authed(req, reply, 'docs:write');
      const { id } = parse(idParams, req.params);
      const b = parse(appendBody, req.body);
      const document = ws.append(companyId, actor, id, b.content, { heading: b.heading, index: b.index });
      return reply.header('etag', `"${document.etag}"`).send({ document });
    });

    app.get('/api/v1/documents/:id/outline', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const { id } = parse(idParams, req.params);
      return ws.outline(companyId, id);
    });

    app.get('/api/v1/documents/:id/section', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const { id } = parse(idParams, req.params);
      return { section: ws.getSection(companyId, id, parse(sectionQuery, req.query)) };
    });

    app.put('/api/v1/documents/:id/section', async (req, reply) => {
      const { companyId, actor } = authed(req, reply, 'docs:write');
      const { id } = parse(idParams, req.params);
      const b = parse(sectionBody, req.body);
      const ifMatch = typeof req.headers['if-match'] === 'string' ? req.headers['if-match'] : null;
      const document = ws.putSection(companyId, actor, id, { heading: b.heading, index: b.index }, b.content, ifMatch);
      return reply.header('etag', `"${document.etag}"`).send({ document });
    });

    app.delete('/api/v1/documents/:id', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:delete');
      const { id } = parse(idParams, req.params);
      ws.deleteDocument(companyId, id);
      return reply.code(204).send();
    });

    app.get('/api/v1/documents/:id/versions', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const { id } = parse(idParams, req.params);
      return { versions: ws.listVersions(companyId, id) };
    });

    app.post('/api/v1/documents/:id/versions', async (req, reply) => {
      const { companyId, actor } = authed(req, reply, 'docs:write');
      const { id } = parse(idParams, req.params);
      const body = parse(versionBody, req.body);
      return reply.code(201).send({ version: ws.snapshotDocument(companyId, actor, id, body.label || null) });
    });

    app.get('/api/v1/documents/:id/versions/:versionId', async (req, reply) => {
      const { companyId } = authed(req, reply, 'docs:read');
      const { id, versionId } = parse(vParams, req.params);
      return { version: ws.getVersion(companyId, id, versionId) };
    });

    app.post('/api/v1/documents/:id/versions/:versionId/restore', async (req, reply) => {
      const { companyId, actor } = authed(req, reply, 'docs:write');
      const { id, versionId } = parse(vParams, req.params);
      const document = ws.restoreVersion(companyId, actor, id, versionId);
      return reply.header('etag', `"${document.etag}"`).send({ document });
    });

    app.post('/api/v1/attachments', async (req, reply) => {
      const { companyId, actor } = authed(req, reply, 'docs:write');
      if (!req.isMultipart()) throw errors.validation('Expected multipart/form-data with a "file" field', { field: 'file' });
      let file: { name: string; data: Buffer } | null = null;
      let documentId: string | undefined;
      try {
        for await (const part of req.parts({ limits: { fileSize: ctx.config.attachments.maxBytes, files: 1 } })) {
          if (part.type === 'field') {
            if (part.fieldname === 'documentId') documentId = parse(uploadFields, { documentId: part.value }).documentId;
          } else {
            const data = await part.toBuffer();
            if (part.fieldname === 'file') file = { name: part.filename || 'file', data };
          }
        }
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'FST_FILES_LIMIT') throw errors.validation('Send one file per request', { field: 'file' });
        if (code === 'FST_REQ_FILE_TOO_LARGE') throw errors.tooLarge(`Attachment exceeds ${Math.floor(ctx.config.attachments.maxBytes / 1024 / 1024)} MB limit`, { quota: 'attachment_size' });
        throw e;
      }
      if (!file) throw errors.validation('No file was uploaded: send it in the "file" field', { field: 'file' });
      return reply.code(201).send(ws.uploadAttachment(companyId, actor, { fileName: file.name, data: file.data, documentId }));
    });

    app.all('/api/v1/*', async (req, reply) => {
      if (req.api) return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
      bearer(req, reply);
      return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
    });
  };
}
