import type { Config } from '../../config.js';
import { describeTools } from './mcp.js';
import { buildOpenApi } from './openapi.js';

/**
 * The API reference shown on the "How to use" page. The page is static and public, so this is written to
 * client/src/site/api-reference.json by `npm run docs:api`; a test fails when that file is out of date.
 * `{base}` stands for the address of the server, and $NAMES are values the reader fills in.
 */

export interface EndpointExample {
  query?: string;
  body?: Record<string, unknown>;
  form?: string[];
  ifMatch?: boolean;
}

/** One per operation. The examples are also run against a real server by the tests. */
export const ENDPOINT_EXAMPLES: Record<string, EndpointExample> = {
  'POST /api/v1/oauth/token': { form: ['grant_type=client_credentials', 'client_id=$CLIENT_ID', 'client_secret=$CLIENT_SECRET'] },
  'POST /api/v1/oauth/revoke': {},
  'GET /api/v1/me': {},
  'GET /api/v1/tree': {},
  'GET /api/v1/search': { query: 'q=refunds&limit=5' },
  'POST /api/v1/folders': { body: { path: 'Teams/Support' } },
  'PATCH /api/v1/folders/{id}': { body: { name: 'Customer support' } },
  'DELETE /api/v1/folders/{id}': {},
  'GET /api/v1/documents': { query: 'limit=20' },
  'POST /api/v1/documents': { body: { path: 'Handbook/Refunds', content: '# Refunds' } },
  'GET /api/v1/documents/by-path': { query: 'path=Handbook/Onboarding' },
  'GET /api/v1/documents/{id}': {},
  'PATCH /api/v1/documents/{id}': { body: { name: 'New starters' } },
  'DELETE /api/v1/documents/{id}': {},
  'PUT /api/v1/documents/{id}/content': { ifMatch: true, body: { content: '# New text' } },
  'POST /api/v1/documents/{id}/append': { body: { heading: 'Day one', content: '- Meet the team' } },
  'GET /api/v1/documents/{id}/outline': {},
  'GET /api/v1/documents/{id}/section': { query: 'heading=Day%20one' },
  'PUT /api/v1/documents/{id}/section': { body: { heading: 'Day one', content: 'Collect your laptop.' } },
  'GET /api/v1/documents/{id}/versions': {},
  'POST /api/v1/documents/{id}/versions': { body: { label: 'Before the rewrite' } },
  'GET /api/v1/documents/{id}/versions/{versionId}': {},
  'POST /api/v1/documents/{id}/versions/{versionId}/restore': {},
  'POST /api/v1/attachments': { form: ['file=@owl.png'] },
};

/** One per tool. Also run by the tests. */
export const TOOL_EXAMPLES: Record<string, Record<string, unknown>> = {
  search_documents: { query: 'refunds', limit: 5 },
  list_documents: { folder: 'Handbook', limit: 20 },
  list_folders: {},
  read_document: { path: 'Handbook/Onboarding' },
  get_outline: { path: 'Handbook/Onboarding' },
  read_section: { path: 'Handbook/Onboarding', heading: 'Day one' },
  list_versions: { path: 'Handbook/Onboarding' },
  create_document: { path: 'Handbook/Refunds', content: '# Refunds' },
  append_to_document: { path: 'Handbook/Onboarding', heading: 'Day one', content: '- Meet the team' },
  replace_section: { path: 'Handbook/Onboarding', heading: 'Day one', content: 'Collect your laptop.' },
  update_document: { path: 'Handbook/Onboarding', content: '# New text' },
  create_folder: { path: 'Teams/Support' },
  move_document: { path: 'Handbook/Onboarding', newName: 'New starters', newFolder: 'Teams' },
  delete_document: { path: 'Handbook/Onboarding' },
  upload_attachment: { fileName: 'owl.png', url: 'https://example.com/owl.png' },
};

export interface ApiReference {
  limits: { tokenIdleMinutes: number; tokenMaxHours: number; rateLimitPerMin: number; maxAttachmentMb: number };
  rest: { tag: string; endpoints: { method: string; path: string; summary: string; scope: string | null; curl: string }[] }[];
  tools: { name: string; description: string; scope: string; args: { name: string; type: string; required: boolean; description: string }[]; example: string }[];
}

interface Operation {
  tags: string[];
  summary: string;
  security: { bearerAuth?: string[] }[];
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

function curl(method: string, path: string, ex: EndpointExample, authorized: boolean, multipart: boolean): string {
  const target = path.replace('{id}', path.includes('/folders/') ? '$FOLDER_ID' : '$DOC_ID').replace('{versionId}', '$VERSION_ID');
  const lines = [`curl ${method === 'GET' ? '' : `-X ${method} `}"{base}${target}${ex.query ? `?${ex.query}` : ''}"`];
  if (authorized) lines.push('-H "Authorization: Bearer $TOKEN"');
  if (ex.ifMatch) lines.push('-H "If-Match: \\"$ETAG\\""');
  if (ex.body) lines.push('-H "Content-Type: application/json"', `-d '${JSON.stringify(ex.body)}'`);
  for (const f of ex.form ?? []) lines.push(`${multipart ? '-F' : '-d'} "${f}"`);
  return lines.join(' \\\n  ');
}

export function buildReference(config: Pick<Config, 'api' | 'attachments' | 'ai'>): ApiReference {
  const spec = buildOpenApi('{base}', config.api, config.attachments.maxBytes) as { tags: { name: string }[]; paths: Record<string, Record<string, Operation>> };
  const rest: ApiReference['rest'] = spec.tags.map((t) => ({ tag: t.name, endpoints: [] }));
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const m of METHODS) {
      const op = item[m];
      if (!op) continue;
      const method = m.toUpperCase();
      const example = ENDPOINT_EXAMPLES[`${method} ${path}`];
      const group = rest.find((g) => g.tag === op.tags[0]);
      if (!example || !group) throw new Error(`Add an example and a known tag for ${method} ${path}`);
      const auth = op.security[0]?.bearerAuth;
      group.endpoints.push({ method, path, summary: op.summary, scope: auth?.[0] ?? null, curl: curl(method, path, example, auth !== undefined, path.endsWith('/attachments')) });
    }
  }
  const tools = describeTools(config).map((t) => {
    const example = TOOL_EXAMPLES[t.name];
    if (!example) throw new Error(`Add an example for the tool ${t.name}`);
    const schema = t.inputSchema as { properties?: Record<string, { type?: string; description?: string }>; required?: string[] };
    return {
      name: t.name,
      description: t.description,
      scope: t.scope,
      args: Object.entries(schema.properties ?? {}).map(([name, p]) => ({ name, type: p.type ?? 'string', required: schema.required?.includes(name) ?? false, description: p.description ?? '' })),
      example: JSON.stringify(example),
    };
  });
  const { tokenIdleMinutes, tokenMaxHours, rateLimitPerMin } = config.api;
  return { limits: { tokenIdleMinutes, tokenMaxHours, rateLimitPerMin, maxAttachmentMb: config.attachments.maxBytes / 1024 / 1024 }, rest, tools };
}
