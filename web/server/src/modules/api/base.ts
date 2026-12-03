import type { FastifyRequest } from 'fastify';
import type { Config } from '../../config.js';

/** Public base URL used in documentation snippets and OAuth discovery documents. */
export function baseUrl(req: FastifyRequest, config: Config): string {
  if (config.api.publicUrl) return config.api.publicUrl;
  return `${req.protocol}://${req.host}`;
}
