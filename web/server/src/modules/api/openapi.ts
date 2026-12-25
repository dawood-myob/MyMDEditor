import type { Config } from '../../config.js';
import { SCOPE_INFO } from './scopes.js';

type Obj = Record<string, unknown>;

const ref = (name: string): Obj => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: Obj): Obj => ({ 'application/json': { schema } });
const ok = (description: string, schema?: Obj, headers?: Obj): Obj => ({ description, ...(schema ? { content: json(schema) } : {}), ...(headers ? { headers } : {}) });
const err = (description: string): Obj => ({ description, content: json(ref('Error')) });
const idParam: Obj = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const etagHeader: Obj = { ETag: { description: 'Revision of the document content. Send it back in If-Match.', schema: { type: 'string' } } };

const common = {
  '401': err('Missing, invalid or expired access token'),
  '403': err('The token does not have the required scope'),
  '429': err('Rate limit exceeded; see Retry-After'),
};

function op(summary: string, scope: string | null, extra: Obj): Obj {
  return {
    summary,
    ...(scope ? { description: `Requires scope \`${scope}\`.` } : {}),
    security: [{ bearerAuth: scope ? [scope] : [] }],
    ...extra,
    responses: { ...(extra.responses as Obj), ...common },
  };
}

export function buildOpenApi(baseUrl: string, api: Config['api'], maxAttachmentBytes: number): Obj {
  const maxMb = Number((maxAttachmentBytes / 1024 / 1024).toFixed(2));
  const doc = (withContent: boolean): Obj => ref(withContent ? 'Document' : 'DocumentMeta');
  return {
    openapi: '3.1.0',
    info: {
      title: 'Cortexa API',
      version: '1.0.0',
      description:
        `Read and write the Markdown knowledge of one company. Create an API client in **Admin → API access**, then exchange its Client ID and Secret for a short-lived bearer token ` +
        `(OAuth 2.0 client_credentials). A token expires after ${api.tokenIdleMinutes} minutes without use (every request extends it) and after ${api.tokenMaxHours} hours in any case. ` +
        `Each client is limited to ${api.rateLimitPerMin} requests per minute.`,
    },
    servers: [{ url: baseUrl }],
    tags: [{ name: 'Auth' }, { name: 'Documents' }, { name: 'Folders' }, { name: 'Search' }, { name: 'Versions' }, { name: 'Attachments' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: 'Access token from POST /api/v1/oauth/token' },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} } } },
        },
        Folder: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, parentId: { type: ['string', 'null'] }, name: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } },
        DocumentMeta: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            folderId: { type: ['string', 'null'] },
            name: { type: 'string' },
            path: { type: 'string', example: 'Handbook/Onboarding.md' },
            size: { type: 'integer' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            updatedByName: { type: ['string', 'null'] },
          },
        },
        Document: {
          allOf: [ref('DocumentMeta'), { type: 'object', properties: { etag: { type: 'string' }, content: { type: 'string', description: 'Markdown' } } }],
        },
        Version: { type: 'object', properties: { id: { type: 'string' }, documentId: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, authorName: { type: ['string', 'null'] }, label: { type: ['string', 'null'] }, kind: { type: 'string', enum: ['auto', 'manual', 'restore', 'import'] }, size: { type: 'integer' } } },
        SearchHit: { type: 'object', properties: { documentId: { type: 'string' }, name: { type: 'string' }, path: { type: 'string' }, snippet: { type: 'string' } } },
        Attachment: {
          type: 'object',
          required: ['id', 'fileName', 'contentType', 'sizeBytes', 'url', 'markdown'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            fileName: { type: 'string', example: 'owl.png' },
            contentType: { type: 'string', example: 'image/png', description: 'Detected from the content of the file, not from its name' },
            sizeBytes: { type: 'integer', example: 123456 },
            url: { type: 'string', example: '/api/attachments/0b8f6a52-6c1e-4b7e-9d53-0f2f4f5c1a11', description: 'Opens for signed-in people of the same company; it is not public' },
            markdown: { type: 'string', example: '![owl.png](/api/attachments/0b8f6a52-6c1e-4b7e-9d53-0f2f4f5c1a11)', description: 'Put this line into a document. An image embed for images, a link for every other type' },
          },
        },
        AttachmentUpload: {
          type: 'object',
          required: ['file'],
          properties: {
            file: { type: 'string', format: 'binary', description: `The file, at most ${maxMb} MB` },
            documentId: { type: 'string', format: 'uuid', description: 'Optional: the document the file belongs to. It is recorded with the file; the document text is not changed' },
          },
        },
        Token: {
          type: 'object',
          required: ['access_token', 'token_type', 'expires_in'],
          properties: {
            access_token: { type: 'string' },
            token_type: { type: 'string', enum: ['Bearer'] },
            expires_in: { type: 'integer', description: `Seconds of inactivity before the token expires (${api.tokenIdleMinutes} minutes).` },
            scope: { type: 'string' },
            absolute_expires_at: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
    paths: {
      '/api/v1/oauth/token': {
        post: {
          tags: ['Auth'],
          summary: 'Exchange client credentials for an access token',
          description: `Scopes available to clients: ${Object.entries(SCOPE_INFO).map(([k, v]) => `\`${k}\` (${v})`).join('; ')}.`,
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/x-www-form-urlencoded': { schema: { type: 'object', required: ['grant_type'], properties: { grant_type: { const: 'client_credentials' }, client_id: { type: 'string' }, client_secret: { type: 'string' }, scope: { type: 'string', description: 'Optional space-separated subset of the client scopes' } } } },
              'application/json': { schema: { type: 'object', required: ['grant_type'], properties: { grant_type: { const: 'client_credentials' }, client_id: { type: 'string' }, client_secret: { type: 'string' }, scope: { type: 'string' } } } },
            },
          },
          responses: { '200': ok('Access token', ref('Token')), '400': { description: 'invalid_request, invalid_scope or unsupported_grant_type' }, '401': { description: 'invalid_client' } },
        },
      },
      '/api/v1/oauth/revoke': { post: op('Revoke the current access token', null, { tags: ['Auth'], responses: { '204': { description: 'Revoked' } } }) },
      '/api/v1/me': { get: op('Describe the calling client, its company and token', null, { tags: ['Auth'], responses: { '200': ok('Client information') } }) },
      '/api/v1/tree': { get: op('Folder tree and document list', 'docs:read', { tags: ['Folders'], responses: { '200': ok('Tree') } }) },
      '/api/v1/search': {
        get: op('Full-text search', 'docs:read', {
          tags: ['Search'],
          parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }, { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
          responses: { '200': ok('Matches', { type: 'object', properties: { results: { type: 'array', items: ref('SearchHit') } } }) },
        }),
      },
      '/api/v1/folders': {
        post: op('Create a folder (a path such as "Teams/Support" creates missing parents)', 'docs:write', {
          tags: ['Folders'],
          requestBody: { required: true, content: json({ type: 'object', properties: { name: { type: 'string' }, parentId: { type: ['string', 'null'] }, path: { type: 'string' } } }) },
          responses: { '201': ok('Created', { type: 'object', properties: { folder: ref('Folder') } }) },
        }),
      },
      '/api/v1/folders/{id}': {
        patch: op('Rename or move a folder', 'docs:write', { tags: ['Folders'], parameters: [idParam], requestBody: { content: json({ type: 'object', properties: { name: { type: 'string' }, parentId: { type: ['string', 'null'] } } }) }, responses: { '200': ok('Updated', { type: 'object', properties: { folder: ref('Folder') } }) } }),
        delete: op('Delete a folder and everything in it', 'docs:delete', { tags: ['Folders'], parameters: [idParam], responses: { '204': { description: 'Deleted' } } }),
      },
      '/api/v1/documents': {
        get: op('List documents', 'docs:read', {
          tags: ['Documents'],
          parameters: [{ name: 'folderId', in: 'query', schema: { type: 'string' }, description: 'A folder id, or "root"' }, { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 200 } }, { name: 'offset', in: 'query', schema: { type: 'integer' } }],
          responses: { '200': ok('Page of documents', { type: 'object', properties: { documents: { type: 'array', items: doc(false) }, total: { type: 'integer' }, limit: { type: 'integer' }, offset: { type: 'integer' } } }) },
        }),
        post: op('Create a document', 'docs:write', {
          tags: ['Documents'],
          requestBody: { required: true, content: json({ type: 'object', properties: { name: { type: 'string' }, folderId: { type: ['string', 'null'] }, path: { type: 'string', description: 'e.g. "Handbook/Onboarding"; missing folders are created' }, content: { type: 'string' } } }) },
          responses: { '201': ok('Created', { type: 'object', properties: { document: doc(true) } }, etagHeader), '409': err('A document with that name exists') },
        }),
      },
      '/api/v1/documents/by-path': {
        get: op('Read a document by path', 'docs:read', { tags: ['Documents'], parameters: [{ name: 'path', in: 'query', required: true, schema: { type: 'string' } }], responses: { '200': ok('Document', { type: 'object', properties: { document: doc(true) } }, etagHeader), '404': err('Not found') } }),
      },
      '/api/v1/documents/{id}': {
        get: op('Read a document', 'docs:read', { tags: ['Documents'], parameters: [idParam], responses: { '200': ok('Document', { type: 'object', properties: { document: doc(true) } }, etagHeader), '404': err('Not found') } }),
        patch: op('Rename or move a document', 'docs:write', { tags: ['Documents'], parameters: [idParam], requestBody: { content: json({ type: 'object', properties: { name: { type: 'string' }, folderId: { type: ['string', 'null'] } } }) }, responses: { '200': ok('Updated', { type: 'object', properties: { document: doc(false) } }) } }),
        delete: op('Delete a document', 'docs:delete', { tags: ['Documents'], parameters: [idParam], responses: { '204': { description: 'Deleted' } } }),
      },
      '/api/v1/documents/{id}/content': {
        put: op('Replace the whole content', 'docs:write', {
          tags: ['Documents'],
          description: 'Live editors see the change immediately. A restore point of the previous content is kept.',
          parameters: [idParam, { name: 'If-Match', in: 'header', required: true, schema: { type: 'string' }, description: 'ETag from your last read, or * to overwrite regardless' }],
          requestBody: { required: true, content: json({ type: 'object', required: ['content'], properties: { content: { type: 'string' } } }) },
          responses: { '200': ok('Updated', { type: 'object', properties: { document: doc(true) } }, etagHeader), '412': err('The document changed since you read it'), '428': err('If-Match header missing') },
        }),
      },
      '/api/v1/documents/{id}/append': {
        post: op('Append text to the document or to one section', 'docs:write', {
          tags: ['Documents'],
          description: 'Safe under concurrent edits: no ETag needed.',
          parameters: [idParam],
          requestBody: { required: true, content: json({ type: 'object', required: ['content'], properties: { content: { type: 'string' }, heading: { type: 'string' }, index: { type: 'integer' } } }) },
          responses: { '200': ok('Updated', { type: 'object', properties: { document: doc(true) } }, etagHeader) },
        }),
      },
      '/api/v1/documents/{id}/outline': { get: op('Headings of a document', 'docs:read', { tags: ['Documents'], parameters: [idParam], responses: { '200': ok('Outline') } }) },
      '/api/v1/documents/{id}/section': {
        get: op('Read one section', 'docs:read', { tags: ['Documents'], parameters: [idParam, { name: 'heading', in: 'query', schema: { type: 'string' } }, { name: 'index', in: 'query', schema: { type: 'integer' } }], responses: { '200': ok('Section') } }),
        put: op('Replace the body of one section', 'docs:write', {
          tags: ['Documents'],
          parameters: [idParam, { name: 'If-Match', in: 'header', schema: { type: 'string' } }],
          requestBody: { required: true, content: json({ type: 'object', required: ['content'], properties: { heading: { type: 'string' }, index: { type: 'integer' }, content: { type: 'string' } } }) },
          responses: { '200': ok('Updated', { type: 'object', properties: { document: doc(true) } }, etagHeader), '409': err('Several sections share that heading; pass index'), '412': err('The document changed since you read it') },
        }),
      },
      '/api/v1/documents/{id}/versions': {
        get: op('List versions', 'docs:read', { tags: ['Versions'], parameters: [idParam], responses: { '200': ok('Versions', { type: 'object', properties: { versions: { type: 'array', items: ref('Version') } } }) } }),
        post: op('Save a named snapshot', 'docs:write', { tags: ['Versions'], parameters: [idParam], requestBody: { content: json({ type: 'object', properties: { label: { type: 'string' } } }) }, responses: { '201': ok('Created', { type: 'object', properties: { version: ref('Version') } }) } }),
      },
      '/api/v1/documents/{id}/versions/{versionId}': {
        get: op('Read a version including its content', 'docs:read', { tags: ['Versions'], parameters: [idParam, { name: 'versionId', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': ok('Version') } }),
      },
      '/api/v1/documents/{id}/versions/{versionId}/restore': {
        post: op('Restore a version', 'docs:write', { tags: ['Versions'], parameters: [idParam, { name: 'versionId', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': ok('Restored', { type: 'object', properties: { document: doc(true) } }, etagHeader) } }),
      },
      '/api/v1/attachments': {
        post: op('Upload an image or file to use in documents', 'docs:write', {
          tags: ['Attachments'],
          description:
            `Requires scope \`docs:write\`. Put the returned \`markdown\` line into a document to show the picture. Same rules as an upload in the editor: at most ${maxMb} MB per file, within the storage limit of the company. ` +
            'PNG, JPEG, GIF, WebP and AVIF are images; any other type, including SVG and HTML, is stored as a download.',
          requestBody: { required: true, content: { 'multipart/form-data': { schema: ref('AttachmentUpload') } } },
          responses: {
            '201': ok('Stored', ref('Attachment')),
            '400': err('Not multipart/form-data, no file, an empty file, more than one file, or an invalid documentId'),
            '404': err('The document does not exist in this company'),
            '413': err('The file is too large, or the company has used all of its attachment storage'),
          },
        }),
      },
    },
  };
}
