import { BRAND } from '../brand';
import reference from './api-reference.json';

/* The endpoint and tool lists are generated from the OpenAPI description and the MCP tool list of the server:
   run "npm run docs:api" in web/server after changing either of them. */

interface Reference {
  limits: { tokenIdleMinutes: number; tokenMaxHours: number; rateLimitPerMin: number; maxAttachmentMb: number };
  rest: { tag: string; endpoints: { method: string; path: string; summary: string; scope: string | null; curl: string }[] }[];
  tools: { name: string; description: string; scope: string; args: { name: string; type: string; required: boolean; description: string }[]; example: string }[];
}

const { limits, rest, tools }: Reference = reference;

const ACCESS: Record<string, string> = { 'docs:read': 'read', 'docs:write': 'write', 'docs:delete': 'delete' };
const access = (scope: string | null) => (scope ? `Needs ${ACCESS[scope] ?? scope} access.` : null);

export function ApiReference() {
  const origin = typeof window === 'undefined' ? 'https://your-cortexa-host' : window.location.origin;
  const fill = (s: string) => s.replaceAll('{base}', origin);
  const curlOf = (method: string, path: string) => fill(rest.flatMap((g) => g.endpoints).find((e) => e.method === method && e.path === path)?.curl ?? '');

  return (
    <>
      <h3>Getting access</h3>
      <ol>
        <li>A company administrator opens <strong>Admin → API access</strong>, creates an API client and chooses read, write or full access. The client only ever reaches that company.</li>
        <li>Copy the <strong>Client ID</strong> and the <strong>secret</strong>. The secret is shown once.</li>
        <li>
          Exchange them for an access token at <code>/api/v1/oauth/token</code>:
          <pre tabIndex={0}><code>{curlOf('POST', '/api/v1/oauth/token')}</code></pre>
        </li>
        <li>Send the <code>access_token</code> you receive in the <code>Authorization</code> header of every request, as in the examples below, where it is called <code>$TOKEN</code>.</li>
      </ol>
      <p>
        A token stops working after <strong>{limits.tokenIdleMinutes} minutes without use</strong> and after <strong>{limits.tokenMaxHours} hours</strong> at most; request a new one when you
        receive <code>401</code>. Each client may make <strong>{limits.rateLimitPerMin} requests per minute</strong>. These are the defaults; whoever runs the server can change them.
      </p>
      <ul>
        <li>Machine-readable description of the REST API: <a href="/api/v1/openapi.json" target="_blank" rel="noopener noreferrer">/api/v1/openapi.json</a></li>
        <li>MCP address for AI agents: <code>{origin}/mcp</code></li>
      </ul>

      <h3>REST endpoints</h3>
      <p>Select an endpoint to see an example. Names that start with <code>$</code>, such as <code>$DOC_ID</code>, are values you fill in.</p>
      {rest.map((g) => (
        <div key={g.tag} role="group" aria-label={`${g.tag} endpoints`}>
          <h4>{g.tag}</h4>
          <div className="site-faq site-ref">
            {g.endpoints.map((e) => (
              <details key={`${e.method} ${e.path}`}>
                <summary><code>{e.method} {e.path}</code> <span>{e.summary}</span></summary>
                {access(e.scope) && <p>{access(e.scope)}</p>}
                <pre tabIndex={0}><code>{fill(e.curl)}</code></pre>
              </details>
            ))}
          </div>
        </div>
      ))}

      <h3>MCP tools</h3>
      <p>
        An AI agent connects to <code>{origin}/mcp</code> with the same access token and can use these tools, as far as the access of its client allows. Most tools
        find a document by <code>path</code> or by <code>id</code>; send one of the two.
      </p>
      <div className="site-faq site-ref" role="group" aria-label="MCP tools">
        {tools.map((t) => (
          <details key={t.name}>
            <summary><code>{t.name}</code> <span>{t.args.length ? t.args.map((a) => (a.required ? a.name : `${a.name}?`)).join(', ') : 'no arguments'}</span></summary>
            <p>{t.description} {access(t.scope)}</p>
            {t.args.length > 0 && (
              <ul>
                {t.args.map((a) => (
                  <li key={a.name}><code>{a.name}</code> ({a.type}, {a.required ? 'required' : 'optional'}){a.description && `: ${a.description}`}</li>
                ))}
              </ul>
            )}
            <pre tabIndex={0}><code>{`${t.name} ${t.example}`}</code></pre>
          </details>
        ))}
      </div>

      <h3>Attachments</h3>
      <p>To put a picture into a document, upload it first and then add the line you get back to the document.</p>
      <ol>
        <li>
          Upload the file with <code>POST /api/v1/attachments</code>, or with the MCP tool <code>upload_attachment</code>, which takes the file as base64 or a public https address to
          download it from:
          <pre tabIndex={0}><code>{curlOf('POST', '/api/v1/attachments')}</code></pre>
        </li>
        <li>
          The answer has a <code>markdown</code> field that is ready to use, for example:
          <pre tabIndex={0}><code>![owl.png](/api/attachments/&lt;id&gt;)</code></pre>
        </li>
        <li>Put that line into a document with <code>append</code> or <code>POST /api/v1/documents</code> (MCP: <code>append_to_document</code> or <code>create_document</code>).</li>
      </ol>
      <ul>
        <li><strong>Size:</strong> up to {limits.maxAttachmentMb} MB per file by default, within the storage limit of your company. The same limits apply in the editor.</li>
        <li><strong>Pictures:</strong> PNG, JPEG, GIF, WebP and AVIF. {BRAND.name} looks at the content of the file, not at its name.</li>
        <li><strong>Other types</strong> are accepted too and become a link, <code>[name](/api/attachments/&lt;id&gt;)</code>. SVG and HTML files are only ever offered as a download, for safety.</li>
        <li>
          <strong>Audio and video</strong> (MP3, WAV, OGG, FLAC, M4A, MP4, WebM): write <code>{'@[audio](/api/attachments/<id>)'}</code> or <code>{'@[video](/api/attachments/<id>)'}</code> on a line of
          its own to show a player instead of a link.
        </li>
        <li><strong>documentId</strong> is optional. It records which document the file belongs to; it does not add the picture to the text.</li>
        <li>Files are not public: they open for signed-in people of the same company.</li>
      </ul>
    </>
  );
}
