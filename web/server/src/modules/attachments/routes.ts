import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { attachment, inlineFile } from '../../lib/http.js';
import { parse, idParams } from '../../lib/schema.js';
import { actorOf, requirePermission, requireWorkspace } from '../../auth/guard.js';
import { kindOf, type AttachmentService } from './service.js';

const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  sort: z.enum(['date', 'size', 'name']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** A single `bytes=start-end` range, as sent by audio / video players for seeking. null = ignore the header and send everything. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header ?? '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }

  return start >= size || start > end ? 'unsatisfiable' : { start, end };
}

export function attachmentRoutes(ctx: AppContext, svc: AttachmentService) {
  const serve = async (req: FastifyRequest, reply: FastifyReply) => {
    const { companyId } = requireWorkspace(req, 'workspace.read');
    const { id } = req.params as { id: string };
    const row = svc.get(companyId, id);
    const kind = kindOf(row);
    const file = svc.filePath(companyId, row.id);
    reply
      .header('content-type', row.mime)
      .header('accept-ranges', 'bytes')
      .header('cache-control', 'private, max-age=86400')
      // uploaded bytes are untrusted: never let them run script or be framed, whatever they claim to be
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', kind === 'file' ? attachment(row.name) : inlineFile(row.name));

    const range = kind === 'audio' || kind === 'video' ? parseRange(req.headers.range, row.size) : null;
    if (range === 'unsatisfiable') {
      return reply.code(416).header('content-range', `bytes */${row.size}`).send();
    }

    if (range) {
      return reply
        .code(206)
        .header('content-range', `bytes ${range.start}-${range.end}/${row.size}`)
        .header('content-length', range.end - range.start + 1)
        .send(fs.createReadStream(file, { start: range.start, end: range.end }));
    }

    return reply.header('content-length', row.size).send(fs.createReadStream(file));
  };

  return async (app: FastifyInstance): Promise<void> => {
    app.post('/api/attachments', async (req, reply) => {
      const { auth, companyId } = requireWorkspace(req, 'workspace.write');
      if (!req.isMultipart()) throw errors.validation('Expected multipart/form-data with a "file" field');
      const part = await req.file({ limits: { fileSize: ctx.config.attachments.maxBytes, files: 1 } });
      if (!part) throw errors.validation('No file was uploaded');
      const data = await part.toBuffer();
      if (part.file.truncated) throw errors.tooLarge(`Attachment exceeds ${Math.floor(ctx.config.attachments.maxBytes / 1024 / 1024)} MB limit`, { quota: 'attachment_size' });
      return reply.code(201).send({ attachment: svc.create(companyId, actorOf(auth), part.filename || 'file', data) });
    });

    // The trailing name is cosmetic (readable links); only the id is used.
    app.get('/api/attachments/:id', serve);
    app.get('/api/attachments/:id/:name', serve);

    // Company administrators: see what is stored and free up space.
    const adminCompany = (req: FastifyRequest): string => {
      const auth = requirePermission(req, 'users.manage');
      if (!auth.user.companyId) throw errors.forbidden('Platform administrators have no workspace', { code: 'no_company' });
      return auth.user.companyId;
    };

    app.get('/api/admin/attachments', async (req) => {
      const companyId = adminCompany(req);
      const q = parse(listQuery, req.query);
      const { total, items } = svc.list(companyId, q);
      return { usage: svc.usage(companyId), total, attachments: items };
    });

    app.delete('/api/admin/attachments/:id', async (req, reply) => {
      const companyId = adminCompany(req);
      const { id } = parse(idParams, req.params);
      svc.remove(companyId, id);
      return reply.code(204).send();
    });
  };
}
