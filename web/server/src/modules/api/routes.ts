import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { parse, idParams } from '../../lib/schema.js';
import { requireWorkspace, actorOf } from '../../auth/guard.js';
import { can } from '../../auth/permissions.js';
import type { ApiClientService } from './clients.js';
import { SCOPE_INFO } from './scopes.js';
import { baseUrl } from './base.js';

const createBody = z.object({
  name: z.string(),
  description: z.string().optional(),
  scopes: z.array(z.string()),
  expiresInDays: z.number().nullable().optional(),
});
const patchBody = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  scopes: z.array(z.string()).optional(),
  disabled: z.boolean().optional(),
  expiresInDays: z.number().nullable().optional(),
});
const auditQuery = z.object({ clientId: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) });

/** Company-admin management of API clients (session authenticated, same-origin only). */
export function apiClientRoutes(ctx: AppContext, clients: ApiClientService) {
  const admin = (req: FastifyRequest) => {
    const { auth, companyId } = requireWorkspace(req, 'workspace.read');
    if (!can(auth.user.role, 'users.manage')) throw errors.forbidden('Only company administrators can manage API access');
    return { auth, companyId };
  };

  return async (app: FastifyInstance): Promise<void> => {
    app.get('/api/api-clients', async (req) => {
      const { companyId } = admin(req);
      const { api } = ctx.config;
      return {
        clients: clients.list(companyId),
        settings: {
          baseUrl: baseUrl(req, ctx.config),
          tokenIdleMinutes: api.tokenIdleMinutes,
          tokenMaxHours: api.tokenMaxHours,
          rateLimitPerMin: api.rateLimitPerMin,
          scopes: SCOPE_INFO,
        },
      };
    });

    app.post('/api/api-clients', async (req, reply) => {
      const { auth, companyId } = admin(req);
      const body = parse(createBody, req.body);
      return reply.code(201).send(clients.create(companyId, actorOf(auth).name, body));
    });

    app.patch('/api/api-clients/:id', async (req) => {
      const { companyId } = admin(req);
      const { id } = parse(idParams, req.params);
      return { client: clients.update(companyId, id, parse(patchBody, req.body)) };
    });

    app.post('/api/api-clients/:id/rotate', async (req) => {
      const { companyId } = admin(req);
      const { id } = parse(idParams, req.params);
      return clients.rotate(companyId, id);
    });

    app.post('/api/api-clients/:id/revoke-tokens', async (req) => {
      const { companyId } = admin(req);
      const { id } = parse(idParams, req.params);
      return { revoked: clients.revokeTokens(companyId, id) };
    });

    app.delete('/api/api-clients/:id', async (req, reply) => {
      const { companyId } = admin(req);
      const { id } = parse(idParams, req.params);
      clients.remove(companyId, id);
      return reply.code(204).send();
    });

    app.get('/api/api-audit', async (req) => {
      const { companyId } = admin(req);
      const q = parse(auditQuery, req.query);
      return { entries: clients.listAudit(companyId, { limit: q.limit, ...(q.clientId ? { clientId: q.clientId } : {}) }) };
    });
  };
}
