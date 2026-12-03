import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError, errors } from '../../lib/errors.js';
import type { ApiAuth, ApiClientService, ClientRateLimiter } from './clients.js';
import type { Scope } from './scopes.js';

declare module 'fastify' {
  interface FastifyRequest {
    api: ApiAuth | null;
  }
}

const challenge = (extra: string, error?: string, description?: string): string =>
  `Bearer realm="cortexa"${extra ? `, ${extra}` : ''}${error ? `, error="${error}"` : ''}${description ? `, error_description="${description}"` : ''}`;

/** Resolves the Authorization: Bearer token, applies the per-client rate limit and attaches the result to the request. */
export function createBearerAuth(clients: ApiClientService, limiter: ClientRateLimiter, limit: number) {
  return (req: FastifyRequest, reply: FastifyReply, opts: { resourceMetadataUrl?: string } = {}): ApiAuth => {
    const extra = opts.resourceMetadataUrl ? `resource_metadata="${opts.resourceMetadataUrl}"` : '';
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!m) throw new AppError(401, 'unauthorized', 'Send an access token as "Authorization: Bearer <token>"', undefined, { 'www-authenticate': challenge(extra) });
    const res = clients.resolve(m[1], req.ip);
    if (res.status !== 'ok') {
      const message =
        res.status === 'expired'
          ? 'The access token expired; request a new one'
          : res.status === 'disabled'
            ? 'This API client is disabled or has expired'
            : 'The access token is not valid';
      throw new AppError(401, 'invalid_token', message, undefined, { 'www-authenticate': challenge(extra, 'invalid_token', message) });
    }
    const hit = limiter.hit(res.auth.clientPk);
    reply.header('x-ratelimit-limit', String(limit));
    reply.header('x-ratelimit-remaining', String(hit.remaining));
    if (!hit.allowed) throw errors.rateLimited(hit.retryAfterSec);
    req.api = res.auth;
    return res.auth;
  };
}

export function requireScope(api: ApiAuth, scope: Scope): void {
  if (!api.scopes.has(scope)) {
    throw new AppError(403, 'insufficient_scope', `This client does not have the "${scope}" scope`, { required: scope }, {
      'www-authenticate': challenge('', 'insufficient_scope', `Requires ${scope}`),
    });
  }
}
