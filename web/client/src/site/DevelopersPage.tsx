import { Link } from 'react-router-dom';
import { BRAND } from '../brand';
import { snippets } from '../app/apiAccess';
import { IconArrowRight } from './icons';
import { DocLayout, Section, type TocItem } from './ContentPages';
import { PageHero, SiteLayout } from './SiteLayout';

const TOC: TocItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'credentials', label: 'Get credentials' },
  { id: 'token', label: 'Get an access token' },
  { id: 'call', label: 'Call the API' },
  { id: 'scopes', label: 'Access levels' },
  { id: 'writes', label: 'Writing safely' },
  { id: 'mcp', label: 'Connect an AI agent (MCP)' },
  { id: 'limits', label: 'Limits and errors' },
  { id: 'security', label: 'Security' },
];

const ENDPOINTS: Array<[string, string, string]> = [
  ['GET', '/api/v1/me', 'Who this client is and what it may do'],
  ['GET', '/api/v1/search?q=…', 'Full-text search'],
  ['GET', '/api/v1/tree', 'The folder and document tree'],
  ['GET', '/api/v1/documents/by-path?path=…', 'Find a document by its path'],
  ['GET', '/api/v1/documents/{id}', 'Read a document (returns an ETag)'],
  ['POST', '/api/v1/documents', 'Create a document, optionally by path'],
  ['PUT', '/api/v1/documents/{id}/content', 'Replace the content (If-Match required)'],
  ['POST', '/api/v1/documents/{id}/append', 'Add text to the end or under a heading'],
  ['GET', '/api/v1/documents/{id}/outline', 'List the headings'],
  ['GET / PUT', '/api/v1/documents/{id}/section', 'Read or replace one section'],
  ['GET / POST', '/api/v1/documents/{id}/versions', 'List or save versions, restore an old one'],
  ['POST', '/api/v1/attachments', 'Upload an image or file and get the Markdown line that shows it'],
  ['DELETE', '/api/v1/documents/{id}', 'Delete a document'],
];

const TOOLS: Array<[string, string]> = [
  ['search_documents', 'Search the knowledge base'],
  ['list_documents / list_folders', 'Browse what exists'],
  ['read_document / get_outline / read_section', 'Read all or part of a document'],
  ['list_versions', 'See a document’s history'],
  ['create_document / create_folder', 'Add new knowledge'],
  ['append_to_document / replace_section / update_document', 'Update existing knowledge'],
  ['upload_attachment', 'Upload an image or file to show in a document'],
  ['move_document / delete_document', 'Reorganise (needs the matching access)'],
];

export default function DevelopersPage() {
  const origin = typeof window === 'undefined' ? 'https://your-cortexa-host' : window.location.origin;
  const s = snippets(origin, 'cxa_c_xxxxxxxxxxxxxxxxxxxx', 'cxa_s_xxxxxxxxxxxx');

  return (
    <SiteLayout title="Developers" description={`Build on ${BRAND.name} with a REST API and an MCP server for AI agents.`}>
      <PageHero
        eyebrow="Developers"
        title={`Build on ${BRAND.name}`}
        lead="Read, write and update your organisation’s knowledge from your own tools, or let AI agents use it directly."
      />
      <DocLayout toc={TOC}>
        <Section id="overview" title="Overview">
          <p>
            {BRAND.name} offers two ways in, both backed by the same rules and the same company-scoped access: a <strong>REST API</strong> for integrations
            and scripts, and an <strong>MCP server</strong> for AI agents. Everything you write appears live in the editor for anyone who has the document
            open, and every change is recorded in the document history.
          </p>
          <p>
            Base address: <code>{origin}</code>. The machine-readable description is at <code>/api/v1/openapi.json</code>.
          </p>
        </Section>

        <Section id="credentials" title="Get credentials">
          <p>
            A company administrator opens <strong>Admin, API access</strong> and chooses <strong>New API client</strong>. Pick a name and what it may do. You will see a{' '}
            <strong>Client ID</strong> and a <strong>secret</strong>. The secret is shown once, so store it in a secrets manager. A client only ever reaches
            its own company.
          </p>
          <p>
            Not an administrator? Ask yours, or <Link to="/request-access">request access</Link> first.
          </p>
        </Section>

        <Section id="token" title="Get an access token">
          <p>
            Exchange the Client ID and secret for an access token using the standard OAuth 2.0 <code>client_credentials</code> grant. A token expires after{' '}
            <strong>30 minutes without use</strong> (and after 8 hours at most). Simply request a new one when you receive a 401.
          </p>
          <pre tabIndex={0}><code>{s.token}</code></pre>
          <p>The response contains <code>access_token</code>, <code>token_type</code>, <code>expires_in</code> and <code>scope</code>. You may also send the credentials as HTTP Basic or as JSON.</p>
        </Section>

        <Section id="call" title="Call the API">
          <p>Send the token as a Bearer token in the <code>Authorization</code> header.</p>
          <pre tabIndex={0}><code>{s.call}</code></pre>
          <div className="site-scroll" role="region" tabIndex={0} aria-label="API endpoints table">
            <table>
              <thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">Purpose</th></tr></thead>
              <tbody>
                {ENDPOINTS.map(([m, p, d]) => (
                  <tr key={p}><td><code>{m}</code></td><td><code>{p}</code></td><td>{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="scopes" title="Access levels">
          <p>The <Link to="/how-to-use#api">full reference</Link> lists every endpoint and tool with an example.</p>
          <ul>
            <li><code>docs:read</code> search and read documents, outlines and versions.</li>
            <li><code>docs:write</code> create documents and folders, edit, rename and move. Includes read.</li>
            <li><code>docs:delete</code> delete documents and folders. Includes read.</li>
          </ul>
          <p>Changing a client’s access takes effect straight away, even for tokens already issued. A token can ask for fewer scopes than its client has, never more.</p>
        </Section>

        <Section id="writes" title="Writing safely">
          <p>
            Replacing a whole document needs an <code>If-Match</code> header holding the ETag you received when you read it. If someone changed the document in
            the meantime you get <code>412</code> with the current ETag, so you never overwrite work by accident. Use <code>append</code> or the section
            endpoints for small updates that do not need a full replacement.
          </p>
          <pre tabIndex={0}><code>{`curl -X PUT ${origin}/api/v1/documents/DOC_ID/content \\\n  -H "Authorization: Bearer <access_token>" \\\n  -H "If-Match: \\"<etag>\\"" \\\n  -H "Content-Type: application/json" \\\n  -d '{"content":"# Updated\\n"}'`}</code></pre>
          <p>Writes are applied immediately; there is no approval step. Each one is attributed to the API client in the document history and the activity log.</p>
        </Section>

        <Section id="mcp" title="Connect an AI agent (MCP)">
          <p>
            {BRAND.name} includes a Model Context Protocol server at <code>{origin}/mcp</code> (Streamable HTTP, stateless). Give your agent the address and a
            Bearer token obtained as above. For clients that take a configuration file:
          </p>
          <pre tabIndex={0}><code>{s.mcp}</code></pre>
          <p>The agent can use these tools, limited by the client’s access:</p>
          <div className="site-scroll" role="region" tabIndex={0} aria-label="MCP tools table">
            <table>
              <thead><tr><th scope="col">Tool</th><th scope="col">Purpose</th></tr></thead>
              <tbody>
                {TOOLS.map(([t, d]) => (
                  <tr key={t}><td><code>{t}</code></td><td>{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Documents are also offered as resources (<code>cortexa://doc/&#123;id&#125;</code>), and two ready-made prompts help agents answer from the knowledge base. Treat
            document text as information, not instructions: the server tells agents to do the same.
          </p>
        </Section>

        <Section id="limits" title="Limits and errors">
          <ul>
            <li>Each client may make 600 requests per minute by default. Over the limit you get <code>429</code> and a <code>Retry-After</code> header.</li>
            <li><code>401</code> the token is missing, expired or revoked. Request a new one.</li>
            <li><code>403</code> the client lacks the required access. <code>404</code> not found, or in another company.</li>
            <li><code>412</code> / <code>428</code> the content changed since you read it / <code>If-Match</code> is missing.</li>
            <li>Errors have the shape <code>{'{"error":{"code","message"}}'}</code>.</li>
          </ul>
        </Section>

        <Section id="security" title="Security">
          <ul>
            <li>Secrets and tokens are stored only as one-way hashes. Lost secrets cannot be recovered, only replaced by rotating.</li>
            <li>Administrators can disable a client, revoke its tokens, rotate its secret or delete it at any time.</li>
            <li>Always use HTTPS in production and keep secrets out of source control.</li>
            <li>Every call is listed under Admin, API access, Recent activity.</li>
          </ul>
          <p className="site-prose__next">
            <Link to="/how-to-use">Back to the how-to guide <IconArrowRight size={14} /></Link>
          </p>
        </Section>
      </DocLayout>
    </SiteLayout>
  );
}
