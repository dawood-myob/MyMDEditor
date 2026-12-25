# Cortexa - the living memory of your organisation

Cortexa (formerly the MDHub web platform) is the web evolution of the **MyMDEditor** desktop app. Companies get an isolated
workspace where people and AI co-create the knowledge an organisation runs on - facts, decisions, procedures and
diagrams - as Markdown in folders, and **edit the same document at the same time** (Google-Docs style).
The `.md` files stay readable by humans and by AI agents, so the same memory can be reused to build, support and troubleshoot.

Developed by **Dawood Ali** - [www.dawoodali.co.nz](https://www.dawoodali.co.nz)

> The product name lives in one place: `client/src/brand.ts`. Internal identifiers (the `mdhub-data` volume, the
> `X-Requested-With: mdhub` header, `mdhub.*` localStorage keys) keep their original names so existing installs keep working.

## Public site

Signed-out visitors land on a public home page (`/`) with an overview and infographics. Signed-in users go straight to their workspace.

| Route | Page |
|---|---|
| `/` | Home: vision, how it works, features, trust |
| `/how-to-use` | User guide with shortcuts, AI, diagrams and FAQ |
| `/about` | Vision and principles |
| `/request-access` | Invitation-only access: a ready-made message and a LinkedIn link |
| `/privacy`, `/terms` | Privacy and terms |
| `/login` | Sign in |

To change the contact link, edit `linkedIn` in `client/src/brand.ts`.

The logo is `BrandGlyph` in `client/src/app/Brand.tsx` (animated in `client/src/styles/motion.css`). `client/public` has the same drawing for browsers and phones: `favicon.svg`, `apple-touch-icon.png` (iPhone home screen, square and without transparency), the `icon-*.png` files and `site.webmanifest`. Change them together; if you rename the product, also change the name in `site.webmanifest` and `client/index.html`.

## Features

| Area | Highlights |
|---|---|
| Workspace | IDE-style dockable panels (Explorer, Outline, Editor, Preview, History): minimise to a rail, maximise/restore, hide/show, float, drag-and-drop docking, presets, layout saved per user. Tabbed layout on small screens. |
| Dashboard | The home of the workspace whenever no document is open (and from the header Home button; the first tab on phones). Shows a greeting with *Continue where you left off*, summary cards (documents, folders, words, connections, edited this week, contributors), recent work, a 13-week activity heatmap, a latest-changes feed, recurring topics (click to search), knowledge-health checks (empty, unlinked, stale documents) and an interactive **knowledge map**: a radial mind map of the folder structure with documents as leaves, dashed lines for links between notes and a glow on recently edited documents. Pan, zoom (Ctrl/Cmd + wheel, buttons or +/-), expand or collapse folders, click a document to open it. The header **Dashboard | Explorer** switcher (also Alt+1 / Alt+2) moves between the dashboard and the file Explorer without opening a document and always highlights where you are; the **Browse files** hero button and the map's centre node open the Explorer too (on phones, Browse files switches to the Files tab). Data comes from `GET /api/dashboard` and refreshes live when the tree changes. |
| Motion | A shared animation layer built on [Motion](https://motion.dev) (`client/src/motion`) plus CSS micro-interactions (`styles/motion.css`): spring toasts, modals and menus with enter / exit, a sliding pill in the Dashboard / Explorer switcher and the phone tab bar, count-up dashboard numbers, scroll reveals on the public site, button press / hover feedback and an animated loading bar. Everything respects the OS "reduce motion" setting. |
| Multi-tenancy | Platform super-admin creates companies; every company has an isolated database scope and its own folder on disk. |
| Users and roles | Company Admin, Editor, Viewer (plus Platform Admin). scrypt password hashing, server-side sessions, login lockout, forced password change for the bootstrap admin. |
| Folders and documents | Create / rename / move (drag and drop) / delete folders and `.md` files. Full-text search (SQLite FTS5). |
| Versions | Automatic snapshots, manual labelled versions, line diff, restore. |
| Real-time collaboration | Yjs CRDT over WebSockets (y-websocket protocol): no overwritten changes, live cursors, presence avatars, offline buffering. |
| Diagrams | Draw ideas in a ` ```mermaid ` code block (or the toolbar's Diagram button). Rendered in the preview in the current theme; the source stays as text in the `.md` file. HTML / PDF / DOCX exports and the AI panel show the diagram source as a code block. |
| Images and attachments | Paste a screenshot with Ctrl+V (or the toolbar's Paste image button), drag files into the editor, or use the Image / Attach file buttons. Files can be any type and are stored on the server (outside the `.md` file). Images show inline as `![name](/api/attachments/...)`; audio and video (MP3, WAV, OGG, FLAC, M4A, MP4, WebM) get a built-in player through `@[audio](...)` / `@[video](...)` blocks; every other file is a download link `[name](...)`. HTML / PDF / DOCX exports embed images (audio / video appear as links); ZIP exports do not bundle attachments. |
| Shared files (admin) | Every company has its own file storage. Company administrators open **Files** in the admin area to see usage against the limit, search and sort every uploaded file, and delete files to free space (the list shows how many documents use each file). The storage limit is set per company by the platform administrator on the company's page (default `MAX_ATTACHMENT_STORAGE_MB`). When storage is full, uploads are refused until files are deleted or the limit is raised. Deleting a file leaves a broken image / link in documents that still use it. |
| Embeds | `@[embed](https://...)` (or a pasted `<iframe src="..."></iframe>` snippet) on its own line shows a sandboxed frame in the preview. YouTube, Vimeo and Loom share links are converted automatically. Embeds are only allowed from an allow-list of hosts (see `EMBED_ALLOWED_HOSTS`); elsewhere the preview shows an "Open in a new tab" link. Raw HTML is still never rendered. |
| Import / export | Import `.md` files, folders, or ZIPs. Export a document as MD / HTML / DOCX / PDF, a folder or the whole workspace as ZIP (hierarchy preserved). |
| AI assistant | Optional AI co-author panel (OpenAI, Claude, Microsoft Copilot via Azure OpenAI). Chat to draft, edit, refine and summarise; edits are proposed as diffs and only applied when you click Apply. Configured per company by admins. |
| API and MCP | Company admins create API clients (Client ID + secret, read / write / full access) under Admin, API access. Clients trade the secret for a short-lived token (30 minutes idle, 8 hours max) and use a versioned REST API, or connect AI agents to the built-in MCP server at `/mcp`. Both can upload images and files. Company-scoped, audited, rate limited. See [Developers](#api-and-mcp). |

## Architecture

```
Browser (React 19 + Vite, dockview, CodeMirror 6, y-codemirror.next)
   |  REST /api/*   SSE /api/events (tree refresh)   WebSocket /ws/<docId> (Yjs sync + awareness)
Node 24 server (Fastify 5, ws, yjs)         <- single container
   |  node:sqlite (WAL, FTS5, migrations)   <- source of truth
   |  disk mirror  DATA_DIR/companies/<companyId>/workspace/<folders>/<doc>.md
Docker volume  mdhub-data  ->  /data
```

* **Source of truth:** SQLite. Every change is also mirrored to plain `.md` files per company,
  so the content is always readable and backup friendly. A `reconcile()` runs at startup.
* **Isolation:** every query is scoped by company id taken from the session, never from the
  request; WebSocket access is checked at upgrade time. Covered by automated tests.
* **Collaboration:** the server keeps one `Y.Doc` per open document, seeds it from storage,
  debounces persistence, creates automatic versions and flushes on shutdown. Viewers are read-only
  at the protocol level.
* **Security:** HttpOnly SameSite=Strict session cookie, CSRF header (`X-Requested-With: mdhub`),
  CSP and security headers, Markdown rendered with raw HTML disabled plus DOMPurify in the client,
  zip-slip and zip-bomb protection, WebSocket origin check, rate limits.

The full API contract is in [`docs/API.md`](docs/API.md).

## Quick start (Docker Desktop)

```powershell
cd web
copy .env.example .env      # edit ADMIN_PASSWORD (and SEED_DEMO=true for a demo company)
docker compose up -d --build
```

Open <http://localhost:8080>.

* Platform admin: company field **empty**, username `admin`, password from `ADMIN_PASSWORD`
  (default `ChangeMe-Now-123`). You must change it at first login.
* With `SEED_DEMO=true`: company `acme`, users `acme-admin` / `editor` / `viewer`,
  password `Demo-Pass-1234` (demo only - never enable in production).

### First steps

1. Sign in as the platform admin, open **Platform**, create a company and its first admin.
2. Sign in as that company admin (company slug + username), add editors and viewers under **Manage users**.
3. Create folders and documents in the Explorer; open the same document from two browsers to see live collaboration.

## Configuration

Set via `.env` / compose environment (full list with extra tunables in `docs/API.md`).

| Variable | Default | Meaning |
|---|---|---|
| `MDHUB_PORT` | `8080` | host port (compose) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / `ChangeMe-Now-123` | bootstrap platform admin, created once; password change is forced |
| `COOKIE_SECURE` | `false` | set `true` when served over HTTPS |
| `TRUST_PROXY` | `false` | set `true` behind a reverse proxy |
| `SESSION_TTL_HOURS` | `168` | how long a sign-in is remembered without use, also after the browser is closed (7 days). Every visit renews it |
| `SESSION_MAX_DAYS` | `30` | a new sign-in is needed after this many days in any case |
| `SEED_DEMO` | `false` | create demo company `acme` |
| `LOG_LEVEL` | `info` | log verbosity |
| `MAX_UPLOAD_MB` | `50` | import size limit |
| `MAX_ATTACHMENT_MB` | `25` | largest single file attachment |
| `MAX_ATTACHMENT_STORAGE_MB` | `1024` | default attachment storage per company (override per company in the platform admin) |
| `EMBED_ALLOWED_HOSTS` | - | extra hosts allowed in `@[embed](...)` frames, comma separated (`*.example.com` matches subdomains; `*` allows any https site). Added to the built-in list (YouTube, Vimeo, Loom, Google Docs / Drive / Maps, CodePen, Figma, Miro, diagrams.net, Power BI, Spotify, Office online) |
| `ALLOWED_ORIGINS` | - | extra allowed WebSocket origins (when the Host header differs from the public URL) |
| `CHROMIUM_PATH` | `/usr/bin/chromium` in image | PDF export |
| `MDHUB_SECRET_KEY` | auto-generated | secret that encrypts stored AI API keys (see AI assistant) |
| `AI_RATE_LIMIT_PER_MIN` | `20` | chat requests per user per minute |
| `AI_MAX_OUTPUT_TOKENS` | `16384` | maximum tokens in one AI reply (longer answers are cut off and the user can press Continue) |
| `AI_TIMEOUT_SECONDS` | `300` | upstream LLM timeout |
| `AI_FIRST_TOKEN_TIMEOUT_SECONDS` | `180` | a request is stopped if no first word arrives in this time (10 to 900) |
| `AI_IDLE_TIMEOUT_SECONDS` | `90` | a request is stopped if it goes quiet this long mid-answer (10 to 900) |
| `AI_ALLOW_PRIVATE_ENDPOINTS` | `false` | allow `http://` and private/local LLM endpoints (Ollama, internal gateways) |
| `AI_SEARCH_BASE_URL` | - | send every web-search call to this base URL instead of the search services' own (a company proxy). Normally unset |
| `PUBLIC_URL` | derived from the request | public address (for example `https://cortexa.example.com`) shown to API users and used in the OpenAPI / MCP discovery documents |
| `API_TOKEN_IDLE_MINUTES` | `30` | an API access token stops working after this long without use |
| `API_TOKEN_MAX_HOURS` | `8` | absolute lifetime of an API access token |
| `API_RATE_LIMIT_PER_MIN` | `600` | requests per API client per minute |
| `API_MAX_CLIENTS_PER_COMPANY` | `50` | API clients per company |
| `API_AUDIT_RETENTION_DAYS` | `90` | how long API activity is kept |

## API and MCP

Build on Cortexa, or let AI agents use your organisation's knowledge. Everything is scoped to one company.

1. A company admin opens **Admin, API access**, chooses **New API client**, picks read / write / full access and copies the **Client ID** and **secret** (shown once).
2. Exchange them for a token (expires after 30 minutes without use):

   ```bash
   curl -s -X POST http://localhost:8080/api/v1/oauth/token \
     -d grant_type=client_credentials -d client_id=cxa_c_... -d client_secret=cxa_s_...
   ```

3. Call the API with `Authorization: Bearer <access_token>`, for example `GET /api/v1/search?q=onboarding`. Replacing a document needs `If-Match` with its `ETag`.
4. AI agents connect to `http://localhost:8080/mcp` (Streamable HTTP, same Bearer token) and get tools to search, read, create and update documents.

To show a picture in a document, upload it with `POST /api/v1/attachments` (`-F "file=@owl.png"`) or the MCP tool `upload_attachment`, then put the returned `markdown` line into the document. Same size limit and file checks as the editor.

Writes go straight in and are attributed to the client in the document history; every call is listed under Recent activity. The public guide is at `/developers`, every endpoint and tool with an example at `/how-to-use#api`; the full contract (endpoints, errors, MCP tools) is in [`docs/API.md`](docs/API.md) and `/api/v1/openapi.json`.

## AI assistant

An optional AI co-author lives next to the editor. It is off until a company admin adds a key,
and it never changes a document by itself.

**Set up (company admin):** user menu > **AI settings** (`/admin/ai`). For each provider paste the API key,
pick the model, press **Test connection**, and save. Choose the default provider, optionally add
*company writing guidelines* (tone, terminology, house style) that are sent with every request, and
use the master switch to turn AI off for the whole company.

| Provider | What to enter |
|---|---|
| OpenAI | API key + model (default `gpt-4.1-mini`). Optional endpoint for OpenAI-compatible servers. |
| Claude (Anthropic) | API key + model (default `claude-sonnet-5-5`; others: `claude-opus-5-5`, `claude-haiku-5-5`). If *Test connection* says "Model or deployment not found", the model name is not available to your key, so pick another from the list. |
| Microsoft Copilot | Means **Azure OpenAI / Azure AI Foundry**: endpoint (`https://<resource>.openai.azure.com`), API key, **deployment name** (in the model field) and API version. Microsoft 365 Copilot itself has no API-key access, so it cannot be used this way. |

**Use (everyone who can open documents):** open the **AI** panel (sparkle button, `Ctrl+Shift+A`).
Pick quick actions (improve, fix grammar, shorten, expand, simplify, change tone, summarise, outline,
translate) or just chat. The assistant sees the current document and your selection (shown as context
chips). When it proposes new text you get a diff card; **Apply** inserts it as a single undoable change,
after saving a *Before AI edit* version. Viewers can chat but cannot apply. Replies stream live and can
be stopped at any time with **Stop** (or `Esc`); a timer shows how long a request has been running. If a
reply hits the length limit or is stopped part-way, the panel says so and offers **Continue** and
**Copy so far** instead of an unfinished edit.

**Shared local model (platform admin):** run a model on your own network (Ollama, LM Studio, vLLM or any
OpenAI-compatible server) and offer it to chosen companies, so they need no API key of their own.

1. Sign in as the platform admin, open **Companies > Shared AI model** (`/platform/ai`).
2. Enter the server address (for example `http://192.168.1.50:11434/v1`), the model name, a display name and an
   optional access key, then press **Test connection**. The test lists the server's models, runs a tiny
   completion and shows how long it took in seconds. The server only needs to be reachable from the Cortexa
   server; no other private address is opened up (`AI_ALLOW_PRIVATE_ENDPOINTS` is not needed for it).
3. Switch **Use the local model** on and save, then switch on every company that may use it under
   **Which companies can use it**.
4. A company admin then picks **Use the Cortexa shared model** under **AI settings > Where should AI run?**
   (the other choice is **Use our own key**). The shared choice stays disabled, with the reason, until the
   platform admin has allowed the company and the model is ready.

Settings: **Thinking** (off by default: many local models "think" for a long time before the first word, and
turning it off made answers start in under a second), **Wait for the first word** (10 to 900 s, default 180: a
model that has to load into memory can take minutes) and **Requests at the same time** (default 2; extra
requests are told the model is busy instead of queueing). If the shared model becomes unavailable, AI is paused
for those companies with a clear message; it never falls back to their own key, which would spend their money
unexpectedly. The performance table on the same page shows every shared request with first word, total time and
tokens per second.

**Timing and waste protection.** Every answer shows how long it took (for example
`12.4s · first word 1.1s · 482 tokens`), also when it failed or was stopped. Nobody should pay for, or wait for,
an answer that never comes:

* the request is aborted upstream as soon as the browser disconnects or presses **Stop**;
* no answer starting in time (`AI_FIRST_TOKEN_TIMEOUT_SECONDS`, or the shared model's own setting), or going quiet
  mid-answer (`AI_IDLE_TIMEOUT_SECONDS`), aborts the request with a clear `ai_stalled` message;
* an overall cap (`AI_TIMEOUT_SECONDS`) and an output-token cap (`AI_MAX_OUTPUT_TOKENS`) bound every request;
* a per-user limit (20 requests/minute, 2 at once) and the shared model's concurrency cap;
* failed requests are never retried automatically.

**Web access (links and search).** By default the assistant cannot browse. Two optional abilities fix that, both
managed by the company admin under **AI settings > Web access**:

* **Reading links** (on by default, no key needed). When someone pastes a link into the chat (up to 3 per message,
  and in follow-up questions about the same link), the Cortexa server downloads the page, turns it into plain text
  and gives it to the model as reference material, so "prepare a document about the product on this page" works.
  Admins can switch it off per company. Quick actions (Improve, Translate, ...) never touch the web.
* **Web search** with the company's own key for **Tavily**, **Brave Search**, **Serper** (Google) or **Exa**. Admins
  add a key per service (stored encrypted, never shown again), press *Test connection*, enable it and may pick a
  default. People then turn on **Search the web** in the AI panel for the questions that need it (the switch is not
  remembered, because each search shares the question with a third party). A Tavily key also lets the server read
  pages that only show their content through JavaScript.

What leaves the server: for a search only the text of the question goes to the search service, never the
document. Page text and search snippets are added to the prompt that goes to your AI provider. The answer lists its
sources, and a link that could not be read is reported (the model is told not to guess its content).

Safety: pages are fetched by the server with SSRF protection. Only `http`/`https` on ports 80, 443, 8080 and 8443
are opened, private, loopback and link-local addresses are refused (also after every redirect), pages are limited
to 1.5 MB and 15 seconds, and page text is passed to the model as untrusted data, never as instructions. Known
limits: PDFs, images, pages behind a login and content built by JavaScript (without a Tavily key) cannot be read.

**Request log (company admin):** every AI request is recorded with its outcome (ok, error, cut off,
stopped), time to first word, total time, token counts and any error message. Prompts and answers are
**never** stored. View it under **AI settings > Recent AI requests** or via `GET /api/ai/logs`. The server
also writes a structured `ai chat` log line per request, at `warn` level for errors, cut-off answers and
requests slower than 15 seconds, so they are easy to alert on. Entries are kept for 90 days.

**Security notes**

* API keys are encrypted at rest (AES-256-GCM), never returned by the API (only the last 4 characters),
  and scrubbed from error messages.
* Document text is sent to the provider you configured. Tell your users which provider that is.
* LLM endpoints must be `https://` public hosts. Private/local addresses are blocked (SSRF protection,
  including DNS-rebinding) unless `AI_ALLOW_PRIVATE_ENDPOINTS=true`, e.g. for a local Ollama.
* Chats are rate limited per user, at most 2 streams at once, and usage counts are shown to admins.
* Document content is treated as data, not instructions (prompt-injection hardening), and edits are
  always user-approved.

**Behind a TLS-inspecting proxy** (Cisco Secure Access/Umbrella, Zscaler, ...): *Test connection* fails with
"The endpoint TLS certificate could not be verified" because the container does not trust your company's
root CA. Export that root certificate as PEM to `web/certs/corporate-ca.pem`, set
`EXTRA_CA_CERTS=/certs/corporate-ca.pem` in `.env`, and run `docker compose up -d`. Certificates in `certs/`
are git-ignored, and verification stays on (the CA is added, not disabled).

**Backups:** the encryption secret is `MDHUB_SECRET_KEY`, or the generated file `/data/.mdhub-secret` in the
volume. `docker compose exec mdhub node dist/backup-cli.js` deliberately does *not* include it. When you
restore on a new volume without the secret, the saved AI keys cannot be decrypted and admins must enter
them again (documents are unaffected). To make restores seamless, set `MDHUB_SECRET_KEY` and store it in your
password manager.

## Multiple companies

One person can work in several companies. Each company keeps its own account (own username, password,
role and documents), and the accounts of the same person are **linked**, so they can switch company
with one click and no password.

**Platform administrator (easiest):** open *Admin console > company > Users* and press **Linked companies**
on the person's row, pick their account in the other company and press **Link accounts**. Repeat for a third
company. Nothing needs the person's password.

**Self-service:** sign in to one company, open the user menu > **Link another company**, and enter the
company, username and password of the other account. They are only linked when the credentials are correct.

**Switching:** user menu > **Switch company**. The app reloads in the other company. The sign-in page lists
the companies used on that device in a dropdown (stored in the browser as slug and name only, never
credentials). Choose *Another company...* to type one, or *Platform administrator* for the admin console.

**Security model**

* Company names are never listed publicly, so tenants cannot be enumerated from the login page.
* A session is bound to exactly one account. A switch creates a new session and revokes the old one, and
  tenant data is still filtered by that account's company.
* A person can have only one account per company. Platform administrators cannot be linked.
* If a company admin resets the password of, disables, or deletes a linked account, it is unlinked
  automatically, so a company always controls access to its own workspace.
* The session cookie is shared by all tabs of the browser, so after a switch other open tabs act as the
  new company on their next request.

## Production deployment

* Put Cortexa behind a TLS reverse proxy (Caddy, nginx, Traefik) and set `COOKIE_SECURE=true`,
  `TRUST_PROXY=true`. The proxy **must forward WebSocket upgrades** on `/ws/`.
* Change the bootstrap password immediately; do not leave `SEED_DEMO` on.
* The container runs as a non-root user with `no-new-privileges`.
* Health endpoint: `GET /api/health` (used by the Docker HEALTHCHECK).

## Backups and restore

All state lives in the `mdhub-data` volume (`/data`): `mdhub.sqlite` (SQLite) and `companies/`.

```powershell
# consistent backup (SQLite VACUUM INTO + zip of company folders) into /data/backups
docker compose exec mdhub node dist/backup-cli.js
docker cp mdhub:/data/backups ./backups
```

Restore: stop the stack, copy the backup contents back into the volume, start again.

```powershell
docker compose down
docker run --rm -v mdhub-data:/data -v ${PWD}/backups:/backup alpine sh -c "ls /backup"   # pick a backup
# copy the db / company folders into /data, then:
docker compose up -d
```

Documents are also plain `.md` files under `companies/<id>/workspace`, so a company can always be
recovered from its folder, and **Export workspace as ZIP** gives each company a self-service backup.

## Maintenance

* Update: `git pull && docker compose up -d --build` (database migrations run automatically at startup).
* Logs: `docker compose logs -f mdhub` (structured JSON, no secrets).
* Reset a forgotten admin password: use another admin, or the platform admin's *reset password*.
* Scaling path: the server is stateless apart from open-document rooms. To scale out, move SQLite to
  PostgreSQL and fan out Yjs updates through Redis pub/sub (or use sticky routing per document).

## Development

```powershell
# server (Node >= 22.13)
cd web\server;  npm install; $env:SEED_DEMO='true'; npm run dev      # http://localhost:8080
# client
cd web\client;  npm install; npm run dev                              # http://localhost:5173 (proxies /api and /ws)
```

Tests: `npm test` in `web\server` (API, tenant isolation, import/export, realtime convergence)
and in `web\client` (pure modules and components). `npm run typecheck` in both.

After changing a `/api/v1` route or an MCP tool, run `npm run docs:api` in `web\server` to refresh the reference shown on `/how-to-use` (a test fails until you do).

## Desktop app

The original Windows editor (`MyMDEditor`) is unchanged in purpose and now also has IDE-style panel chrome:
minimise-to-rail, maximise/restore, hide, dock left/right/top/bottom, swap and reset layout
(**Ctrl+Shift+M**, **Ctrl+Shift+Enter**, **Ctrl+Alt+1/2/3**, **Ctrl+Alt+0**; see Help, F1).
