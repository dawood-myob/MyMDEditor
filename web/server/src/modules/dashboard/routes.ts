import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse } from '../../lib/schema.js';
import { actorOf, requireWorkspace } from '../../auth/guard.js';
import type { DashboardService } from './service.js';

const query = z.object({ tz: z.coerce.number().int().min(-840).max(840).optional() });

export function dashboardRoutes(svc: DashboardService) {
  return async (app: FastifyInstance): Promise<void> => {
    app.get('/api/dashboard', async (req) => {
      const { auth, companyId } = requireWorkspace(req, 'workspace.read');
      const { tz } = parse(query, req.query);
      return svc.build(companyId, actorOf(auth), tz ?? 0);
    });
  };
}
