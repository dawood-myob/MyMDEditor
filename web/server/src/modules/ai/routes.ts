import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { parse, zId } from '../../lib/schema.js';
import { requireAuth, requireWorkspace, requirePermission } from '../../auth/guard.js';
import { ACTIONS } from './prompt.js';
import { PROVIDER_IDS, REASONING_MODES, type ReasoningMode } from './providers.js';
import type { AiService } from './service.js';
import { SEARCH_IDS, type SearchProviderId } from './web.js';

const searchId = z.enum(SEARCH_IDS) as z.ZodType<SearchProviderId>;
const searchParams = z.object({ provider: searchId });
const searchBody = z.object({
  apiKey: z.string().max(500).optional(),
  clearKey: z.boolean().optional(),
  enabled: z.boolean().optional(),
});
const webBody = z.object({
  reading: z.boolean().optional(),
  defaultSearch: searchId.nullable().optional(),
});

const providerId = z.enum(PROVIDER_IDS as [string, ...string[]]) as unknown as z.ZodType<'openai' | 'anthropic' | 'copilot'>;
const chatProviderId = z.union([providerId, z.literal('shared')]);
const providerParams = z.object({ provider: providerId });

const settingsBody = z.object({
  enabled: z.boolean().optional(),
  source: z.enum(['own', 'shared']).optional(),
  defaultProvider: providerId.nullable().optional(),
  guidelines: z.string().max(4000).optional(),
});

const sharedBody = z.object({
  enabled: z.boolean().optional(),
  name: z.string().max(60).optional(),
  endpoint: z.string().max(500).optional(),
  model: z.string().max(100).optional(),
  apiKey: z.string().max(500).optional(),
  clearKey: z.boolean().optional(),
  reasoning: z.enum(REASONING_MODES as unknown as [ReasoningMode, ...ReasoningMode[]]).optional(),
  firstResponseTimeoutSeconds: z.number().int().optional(),
  maxConcurrent: z.number().int().optional(),
});

const providerBody = z.object({
  apiKey: z.string().optional(),
  clearKey: z.boolean().optional(),
  model: z.string().max(100).optional(),
  endpoint: z.string().max(500).nullable().optional(),
  apiVersion: z.string().max(40).nullable().optional(),
  enabled: z.boolean().optional(),
});

const MAX_SELECTION = 100_000;
const MAX_MESSAGES_CHARS = 200_000;

function chatSchema(maxDocChars: number) {
  return z.object({
    provider: chatProviderId.optional(),
    documentId: zId.optional(),
    documentContent: z.string().max(maxDocChars).optional(),
    selection: z.string().max(MAX_SELECTION).optional(),
    messages: z
      .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(MAX_MESSAGES_CHARS) }))
      .min(1)
      .max(40),
    action: z.enum(ACTIONS).optional(),
    webSearch: z.boolean().optional(),
  });
}

/** Settings endpoints are for admins of a company only. */
function requireCompanyAdmin(req: FastifyRequest): { companyId: string; userId: string } {
  const auth = requireAuth(req);
  if (!auth.user.companyId) throw errors.forbidden('Platform administrators have no company workspace', { code: 'no_company' });
  if (auth.user.role !== 'admin') throw errors.forbidden('Only company administrators can manage AI settings');
  return { companyId: auth.user.companyId, userId: auth.user.id };
}

export function aiRoutes(ctx: AppContext, svc: AiService) {
  const chatBody = chatSchema(ctx.config.quotas.maxDocBytes);
  return async (app: FastifyInstance): Promise<void> => {
    // ----- platform administrators: the shared Cortexa model -----
    app.get('/api/platform/ai/shared', async (req) => {
      requirePermission(req, 'platform.manage');
      return { config: svc.shared.config(), activeRequests: svc.shared.activeRequests, usageByCompany: svc.getSharedUsageByCompany() };
    });

    app.put('/api/platform/ai/shared', async (req) => {
      requirePermission(req, 'platform.manage');
      return svc.saveShared(parse(sharedBody, req.body));
    });

    app.post('/api/platform/ai/shared/test', async (req) => {
      const auth = requirePermission(req, 'platform.manage');
      return svc.testShared(auth.user.id, parse(sharedBody, req.body ?? {}));
    });

    app.get('/api/platform/ai/logs', async (req) => {
      requirePermission(req, 'platform.manage');
      const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
      return svc.getSharedLogs(limit);
    });

    app.get('/api/ai/status', async (req) => {
      const { auth, companyId } = requireWorkspace(req, 'workspace.read');
      return svc.getStatus(companyId, auth.user.role === 'admin');
    });

    app.get('/api/ai/settings', async (req) => {
      const { companyId } = requireCompanyAdmin(req);
      return svc.getSettings(companyId);
    });

    app.get('/api/ai/logs', async (req) => {
      const { companyId } = requireCompanyAdmin(req);
      const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
      return svc.getLogs(companyId, limit);
    });

    app.put('/api/ai/settings', async (req) => {
      const { companyId } = requireCompanyAdmin(req);
      return svc.updateSettings(companyId, parse(settingsBody, req.body));
    });

    app.put('/api/ai/providers/:provider', async (req) => {
      const { companyId } = requireCompanyAdmin(req);
      const { provider } = parse(providerParams, req.params);
      return svc.saveProvider(companyId, provider, parse(providerBody, req.body));
    });

    app.delete('/api/ai/providers/:provider', async (req, reply) => {
      const { companyId } = requireCompanyAdmin(req);
      const { provider } = parse(providerParams, req.params);
      svc.deleteProvider(companyId, provider);
      return reply.code(204).send();
    });

    app.post('/api/ai/providers/:provider/test', async (req) => {
      const { companyId, userId } = requireCompanyAdmin(req);
      const { provider } = parse(providerParams, req.params);
      return svc.testConnection(companyId, userId, provider, parse(providerBody, req.body));
    });

    // ----- web access: links in the chat and the company's own search keys -----
    app.put('/api/ai/web', async (req) => {
      const { companyId } = requireCompanyAdmin(req);
      return svc.updateWebSettings(companyId, parse(webBody, req.body));
    });

    app.put('/api/ai/search/:provider', async (req) => {
      const { companyId } = requireCompanyAdmin(req);
      const { provider } = parse(searchParams, req.params);
      return svc.saveSearchProvider(companyId, provider, parse(searchBody, req.body));
    });

    app.delete('/api/ai/search/:provider', async (req, reply) => {
      const { companyId } = requireCompanyAdmin(req);
      const { provider } = parse(searchParams, req.params);
      svc.deleteSearchProvider(companyId, provider);
      return reply.code(204).send();
    });

    app.post('/api/ai/search/:provider/test', async (req) => {
      const { companyId, userId } = requireCompanyAdmin(req);
      const { provider } = parse(searchParams, req.params);
      return svc.testSearchProvider(companyId, userId, provider, parse(searchBody, req.body ?? {}));
    });

    app.post('/api/ai/chat', async (req, reply) => {
      const { auth, companyId } = requireWorkspace(req, 'workspace.read');
      const body = parse(chatBody, req.body);
      if (body.messages[body.messages.length - 1]!.role !== 'user') throw errors.validation('The last message must come from the user');
      if (body.messages.reduce((n, m) => n + m.content.length, 0) > MAX_MESSAGES_CHARS) throw errors.tooLarge('The conversation is too long');

      const prepared = svc.prepareChat(companyId, auth.user.id, body);
      const ac = new AbortController();
      const stream = Readable.from(svc.run(prepared, ac.signal));
      // Listen on the response itself: a Readable.from() stream only closes after its generator returns, which waits on the upstream call we need to abort.
      const onClose = (): void => {
        ac.abort();
        prepared.release();
      };
      reply.raw.once('close', onClose);
      stream.once('close', onClose);
      return reply
        .code(200)
        .header('content-type', 'text/event-stream; charset=utf-8')
        .header('cache-control', 'no-store, no-transform')
        .header('x-accel-buffering', 'no')
        .send(stream);
    });
  };
}
