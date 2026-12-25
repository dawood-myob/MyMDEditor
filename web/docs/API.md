# Cortexa (MDHub) – API & protocol contract

Single source of truth shared by `web/server` and `web/client`. If you need to change it, change this file too.

* Stack: Node 24 (Docker) / any Node >= 22.13 locally, TypeScript, Fastify 5, `node:sqlite` (built-in, FTS5 available), Yjs + `ws`.
* Dev: server on `http://localhost:8080` (`PORT`), Vite dev server on `5173` proxying `/api`, `/ws`, to 8080 (ws enabled).
* Prod: the server also serves the built client (`web/client/dist`) with SPA fallback (anything not `/api` or `/ws` -> `index.html`).

## Conventions

* All endpoints are under `/api`, JSON in/out (`content-type: application/json`) unless stated.
* Authentication = opaque session token in cookie `mdhub_sid` (HttpOnly, SameSite=Strict, Secure when `COOKIE_SECURE=true`). Only a SHA-256 hash of the token is stored.
* CSRF: every non-GET/HEAD request MUST send header `X-Requested-With: mdhub`, otherwise `403 csrf`. (Cookie is SameSite=Strict as well.)
* Errors: HTTP status + body `{ "error": { "code": "snake_case", "message": "human readable", "details"?: any } }`.
  Codes: `validation` 400, `unauthorized` 401, `invalid_credentials` 401, `account_locked` 423, `forbidden` 403, `csrf` 403,
  `not_found` 404, `conflict` 409 (duplicate name etc.), `payload_too_large` 413, `rate_limited` 429, `internal` 500, `export_unavailable` 501.
* IDs are UUID strings. Timestamps are ISO-8601 UTC strings.
* Roles: `superadmin` (platform operator, no company, manages tenants only – can NOT read company documents),
  `admin` (company admin), `editor`, `viewer`.
* Permission matrix:
  * viewer: read tree/documents/versions/search/export, open realtime read-only.
  * editor: viewer + create/rename/move/delete folders & documents, edit content, create versions, restore versions, import.
  * admin: editor + manage that company's users.
  * superadmin: `/api/platform/*` and `/api/companies/:id/users*` of any company, `/api/auth/*`, health. Gets `403 forbidden` (code `no_company`) on workspace endpoints.
* Strict tenant isolation: every workspace query is scoped by the session's `companyId`; an id belonging to another company behaves as `404 not_found`.
* Names (folders, documents): 1-120 chars, no `/ \ : * ? " < > |` or control chars, not `.`/`..`, no trailing dot/space, not a Windows reserved name (CON, NUL, COM1...). Unique among siblings, case-insensitive. Document names must end with `.md` (server appends `.md` when missing; `.markdown` is not accepted).
* Password policy: >= 10 chars (max 200).
* Usernames: 3-40 chars `[A-Za-z0-9._@-]`, unique per company, case-insensitive. Company slug: 2-40 chars `[a-z0-9-]`, globally unique.

## Types

```ts
type Role = 'superadmin' | 'admin' | 'editor' | 'viewer';
interface User { id: string; username: string; displayName: string; role: Role; companyId: string | null;
  companyName: string | null; companySlug: string | null; mustChangePassword: boolean; disabled: boolean; createdAt: string; }
interface Company { id: string; name: string; slug: string; disabled: boolean; userCount: number; documentCount: number; createdAt: string; }
interface Folder { id: string; parentId: string | null; name: string; createdAt: string; }
interface DocumentMeta { id: string; folderId: string | null; name: string; size: number; createdAt: string; updatedAt: string; updatedByName: string | null; }
interface DocumentFull extends DocumentMeta { path: string /* "Policies/HR/Leave.md" */; content: string; }
interface VersionMeta { id: string; documentId: string; createdAt: string; authorName: string | null; label: string | null; kind: 'auto' | 'manual' | 'restore' | 'import'; size: number; }
interface VersionFull extends VersionMeta { content: string; }
interface SearchHit { documentId: string; name: string; path: string; snippet: string; }
```

Search snippets contain match markers: `\uE000` before a match, `\uE001` after it (private-use characters, so the client splits on them and never injects HTML).

## Auth

| Method & path | Body | Success |
|---|---|---|
| `POST /api/auth/login` | `{ company?: string /*slug; omit for superadmin*/, username, password }` | `200 { user }` + cookie |
| `POST /api/auth/logout` | - | `204` |
| `GET /api/auth/me` | - | `200 { user }` or `401` |
| `POST /api/auth/change-password` | `{ currentPassword, newPassword }` | `204` (clears `mustChangePassword`, revokes other sessions) |

Login failures always return the same `401 invalid_credentials` (no user enumeration). 5 consecutive failures lock the account for 15 minutes (`423 account_locked`). Login is also IP rate-limited (429). Disabled users / disabled companies cannot log in or keep using an existing session (`401`).

### Linked accounts (one person, several companies)

A person has one account per company; accounts of the same person can be *linked* (column `users.link_group`, migration 3). A session is always bound to exactly one account, so tenant isolation is unchanged. Linking never shares passwords or roles.

| Method & path | Body | Success |
|---|---|---|
| `GET /api/auth/accounts` | - | `200 { accounts: [{ userId, companyId, companySlug, companyName, username, displayName, role, current, available }] }` (just the current account when nothing is linked) |
| `POST /api/auth/accounts/link` | `{ company, username, password }` of the **other** account | `200 { accounts }`. Needs the other account's credentials (same throttling and lockout as login, `401 invalid_credentials`). `409` for yourself, a second account in the same company, or an account that must change its password; `403` for platform admins |
| `POST /api/auth/accounts/switch` | `{ userId }` | `200 { user }`, new session cookie, old session revoked. `404` when the target is not in your group, `409` when it is disabled or needs a new password |
| `DELETE /api/auth/accounts/:userId` | - | `204` |

An account is automatically removed from its group when a company admin resets its password, disables it, or deletes it. Platform admins can also link accounts without passwords (see below).

## Platform (superadmin only)

| | |
|---|---|
| `GET /api/platform/accounts` | `{ users: [{ userId, companyId, companySlug, companyName, username, displayName, role, disabled, linkGroup }] }` (all company accounts, no secrets) |
| `POST /api/platform/accounts/link` | `{ userIds: string[] (2-20) }` -> `{ ok: true }`. Links one person's accounts across companies without passwords. `409` when two of them are in the same company, `404` unknown user. |
| `DELETE /api/platform/accounts/:userId` | `204`; removes that account from its link group |
| `GET /api/platform/companies` | `{ companies: Company[] }` |
| `POST /api/platform/companies` | `{ name, slug?, adminUsername, adminPassword, adminDisplayName? }` -> `201 { company }` (creates the company, its storage dir and the first admin) |
| `PATCH /api/platform/companies/:id` | `{ name?, disabled? }` -> `{ company }` |
| `DELETE /api/platform/companies/:id?confirm=<slug>` | `204`; deletes all rows and the company's directory on disk. `400 validation` if confirm != slug |

## Users (company admin of that company, or superadmin)

| | |
|---|---|
| `GET /api/companies/:companyId/users` | `{ users: User[] }` |
| `POST /api/companies/:companyId/users` | `{ username, displayName?, password, role: 'admin'\|'editor'\|'viewer' }` -> `201 { user }` (new users have `mustChangePassword=true`) |
| `PATCH /api/companies/:companyId/users/:userId` | `{ displayName?, role?, disabled?, password? }` -> `{ user }` (changing password sets mustChangePassword and revokes that user's sessions) |
| `DELETE /api/companies/:companyId/users/:userId` | `204` |

Guards: you cannot delete/disable yourself; the last active admin of a company cannot be deleted, disabled or demoted. A company admin may only use their own `companyId` (else `404`).

## Workspace (editor+ to write, viewer+ to read)

| | |
|---|---|
| `GET /api/tree` | `{ folders: Folder[], documents: DocumentMeta[] }` (flat lists; client builds the tree) |
| `POST /api/folders` | `{ parentId: string\|null, name }` -> `201 { folder }` |
| `PATCH /api/folders/:id` | `{ name?, parentId? }` (rename / move; moving into itself or a descendant -> `409`) -> `{ folder }` |
| `DELETE /api/folders/:id` | `204` (recursive) |
| `POST /api/documents` | `{ folderId: string\|null, name, content? }` -> `201 { document: DocumentFull }` |
| `GET /api/documents/:id` | `{ document: DocumentFull }` (content is the live collaborative content if the doc is open) |
| `PATCH /api/documents/:id` | `{ name?, folderId? }` -> `{ document: DocumentFull }` |
| `PUT /api/documents/:id/content` | `{ content }` -> `{ document: DocumentFull }` (applied to the live Yjs doc so connected editors see it) |
| `DELETE /api/documents/:id` | `204` (live connections are closed with code 4404) |
| `GET /api/documents/:id/versions` | `{ versions: VersionMeta[] }` newest first |
| `POST /api/documents/:id/versions` | `{ label? }` -> `201 { version: VersionMeta }` (manual snapshot) |
| `GET /api/documents/:id/versions/:versionId` | `{ version: VersionFull }` |
| `POST /api/documents/:id/versions/:versionId/restore` | `{ document: DocumentFull }` (snapshots current content first as `kind: 'restore'`, then replaces live content) |
| `GET /api/search?q=text&limit=30` | `{ results: SearchHit[] }` (FTS5, prefix match on the last term, company scoped) |
| `GET /api/dashboard?tz=<minutes>` | `{ generatedAt, stats, recent, activity, feed, topics, links, insights }` (viewer+, company scoped, `no-store`). Powers the workspace Dashboard, see *Dashboard* below. `tz` is the browser's UTC offset in minutes (-840..840, default 0) so activity days follow the user's calendar. |
| `GET /api/events` | Server-Sent Events stream (`text/event-stream`), company scoped. Events: `event: tree` (data `{}`; something in the tree changed -> refetch `/api/tree`), `event: document` (data `{ id, updatedAt }`), `event: ping` every 25s. |

Automatic versions: when the last editor disconnects (if content changed since the last version) and at most every 10 minutes while editing. Max 200 versions/doc kept (manual ones are never pruned). Identical consecutive content is not versioned twice.

### Dashboard

`GET /api/dashboard` is a read-only summary computed on demand from the signed-in user's company (no new tables). It is a session endpoint used by the workspace home screen; it is not part of the public API v1 or the MCP server.

| Field | Meaning |
|---|---|
| `stats` | `documents`, `folders`, `words`, `headings`, `links`, `storageBytes`, `editedLast7Days`, `createdLast7Days`, `contributorsLast30Days` |
| `recent` | The 12 most recently updated documents: `id`, `name`, `path`, `folderId`, `updatedAt`, `updatedByName`, `mine`, `words`, `size`, `excerpt`, `headings` |
| `activity` | 91 days (oldest first) of `{ date, count }`, the number of saved versions per day in the caller's time zone |
| `feed` | The 14 latest versions: `id`, `documentId`, `name`, `path`, `authorName`, `kind`, `createdAt` |
| `topics` | Up to 24 recurring terms `{ term, score, documents }` (stop words removed, headings weigh more, code blocks ignored) |
| `links` | Document-to-document edges `{ from, to }` found in `[text](path.md)` links and `[[Note name]]` wiki links (relative paths and names resolve case-insensitively, with or without `.md`; capped at 3000) |
| `insights` | Knowledge health: `empty`, `stale` (not updated for 90+ days) and `unlinked` documents, each with a count (`emptyCount`, ...) and a sample list |

Per-document analysis is cached in memory by `id:updated_at:size`, so repeated calls only re-read what changed.

## Attachments (editor+ to upload, viewer+ to read)

| | |
|---|---|
| `POST /api/attachments` (multipart/form-data, one part named `file`) | store a file for use in documents -> `201 { attachment: { id, name, mime, kind: "image"\|"file"\|"audio"\|"video", size, url, createdAt } }`. `kind` is decided from the file's bytes: PNG / JPEG / GIF / WebP / AVIF are `image`; MP3, WAV, OGG, FLAC, M4A are `audio`; MP4, WebM are `video`; everything else (including SVG and HTML) is `file`. Limits: `MAX_ATTACHMENT_MB` per file, and the company's storage limit (`MAX_ATTACHMENT_STORAGE_MB` unless a platform admin set another one) -> `413 payload_too_large` with `details.quota = "attachment_storage"` |
| `GET /api/attachments/:id` and `GET /api/attachments/:id/:name` | the bytes, company-scoped (`404` for other companies). Images, audio and video are served inline (audio / video support `Range` requests: `206`, `416`), other files as downloads; always `nosniff` and `content-security-policy: default-src 'none'; sandbox`, `cache-control: private, max-age=86400` |

Company administrators (`users.manage`) manage the stored files. A platform admin has no company and gets `403`.

| | |
|---|---|
| `GET /api/admin/attachments?search=&sort=date\|size\|name&limit=&offset=` | `{ usage: { usedBytes, quotaBytes, quotaCustom, fileCount, maxFileBytes }, total, attachments: [{ id, name, mime, kind, size, url, createdAt, createdByName, references }] }`. `search` matches part of the file name (case-insensitive, wildcards are literal); `limit` 1-200 (default 50); `references` is the number of documents that currently link to the file |
| `DELETE /api/admin/attachments/:id` | delete the file and free its space -> `204` (`404` if unknown or from another company). Documents that still link to it show a broken image / dead link |

The per-company storage limit is set by a platform admin with `PATCH /api/platform/companies/:id` and `{ attachmentQuotaMb: number | null }` (`null` = back to the server default, `0` = uploads off; lowering it below the current usage keeps existing files and blocks new uploads). Company objects carry `attachmentUsedBytes`, `attachmentQuotaBytes` and `attachmentQuotaCustom`. The limit is checked when a file is uploaded.

Reference an upload from markdown with `![alt](url)` or `[name](url)` using the returned `url`; audio and video use their own block syntax, `@[audio](url "name")` and `@[video](url "name")`, on a line of their own (only this app's attachment URLs are accepted). Files live in `<DATA_DIR>/companies/<companyId>/attachments/<id>` (outside the mirrored `workspace/` folder, so they are never touched by reconcile and are included in backups). Uploads are held in memory while they are processed, so keep `MAX_ATTACHMENT_MB` modest.

API clients upload to the same storage with `POST /api/v1/attachments` or the MCP tool `upload_attachment` (see [Public API v1](#public-api-v1-and-mcp-server-additive-extension)). This session route is unchanged and still needs the session cookie and the CSRF header.

Embedded frames use `@[embed](https://...)` in markdown. The server only allows frames from the hosts in the Content-Security-Policy `frame-src`: a built-in list plus the `EMBED_ALLOWED_HOSTS` variable.

## Import / export

| | |
|---|---|
| `POST /api/import?folderId=<uuid>` (multipart/form-data, field `files`, repeatable) | Each part is either a `.md` file (imported into `folderId` or root) or a `.zip` (hierarchy preserved; only `.md` entries imported; zip-slip/absolute paths rejected; non-md entries counted as skipped). Name conflicts are resolved by appending ` (2)`, ` (3)` ... -> `200 { imported: { folders: number, documents: number }, skipped: string[] }` |
| `GET /api/export/workspace.zip` | whole company workspace as ZIP preserving hierarchy |
| `GET /api/folders/:id/export.zip` | one folder subtree as ZIP |
| `GET /api/documents/:id/export?format=md\|html\|pdf\|docx` | attachment download. `html` = self-contained styled page, `pdf` = rendered with headless Chromium (`501 export_unavailable` if no browser), `docx` = Word document |

Markdown rendering for HTML/PDF/DOCX: `markdown-it` with `html: false` (raw HTML in markdown is NOT rendered, preventing stored XSS), GFM tables, task lists, footnotes, heading ids, highlight.js code highlighting.

## Realtime collaboration (Yjs)

* WebSocket endpoint: `GET /ws/<documentId>` (same origin, cookie auth; Origin header must match Host). Speaks the standard **y-websocket protocol**
  (message type `0` = sync via y-protocols/sync, `1` = awareness via y-protocols/awareness, `3` = auth message reserved) so the stock `y-websocket` `WebsocketProvider(wsBaseUrl + '/ws', documentId, ydoc)` works unchanged.
* Shared type: `ydoc.getText('content')` holds the markdown. The server seeds it from the stored document the first time the doc is opened (clients must never seed it).
* Viewers: the server answers sync step 1 and awareness but silently drops client->server document updates.
* Close codes: `4401` not authenticated, `4403` forbidden (other company / disabled), `4404` document not found or deleted, `1013` server busy.
* Awareness local state published by clients: `{ user: { id, name, color, colorLight } }`.
* Persistence: server debounces (1.5s, max 10s) and writes (a) the Yjs state + plain text to SQLite, (b) the FTS index, (c) the `.md` file on disk atomically, (d) flushes everything on last disconnect and on SIGTERM.

## Storage layout (server `DATA_DIR`, default `./data`, Docker volume `/data`)

```
<DATA_DIR>/mdhub.sqlite                      (WAL)
<DATA_DIR>/companies/<companyId>/workspace/  <- mirrors the folder tree: Policies/HR/Leave.md
<DATA_DIR>/companies/<companyId>/attachments/ <- uploaded images / files, one file per attachment id
<DATA_DIR>/backups/                          <- optional, written by `npm run backup` (SQLite online backup + zip of workspaces)
```

The database is the source of truth for structure; the disk mirror is updated on every create/rename/move/delete/save and re-synchronised on startup (`reconcile`). All disk paths are computed only from validated names and verified to stay inside the company root.

## Environment variables (server)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `HOST` | `0.0.0.0` | bind address |
| `DATA_DIR` | `./data` | persistent data root |
| `CLIENT_DIR` | `../client/dist` (prod image: `/app/client`) | static client files |
| `COOKIE_SECURE` | `false` | set `true` when served over HTTPS |
| `TRUST_PROXY` | `false` | honour `X-Forwarded-*` behind a reverse proxy |
| `ADMIN_USERNAME` | `admin` | bootstrap platform administrator (created only when no superadmin exists) |
| `ADMIN_PASSWORD` | random, printed once in the log | bootstrap password; `mustChangePassword` is always true for the bootstrap admin |
| `MAX_UPLOAD_MB` | `50` | multipart limit |
| `MAX_ATTACHMENT_MB` | `25` | per-attachment limit |
| `MAX_ATTACHMENT_STORAGE_MB` | `1024` | default attachment storage per company (a platform admin can set a different limit per company) |
| `EMBED_ALLOWED_HOSTS` | - | extra `frame-src` hosts for embeds (comma list, `*.host` wildcards, `*` = any https) |
| `LOG_LEVEL` | `info` | pino level |
| `SEED_DEMO` | `false` | create a demo company `acme` (admin/editor/viewer users `acme-admin`, `editor`, `viewer`, password `Demo-Pass-1234`) with sample folders |
| `CHROMIUM_PATH` | autodetect (`/usr/bin/chromium`, Edge/Chrome on Windows) | for PDF export |

Additional tunables (all optional): `ALLOWED_ORIGINS` (comma list of extra allowed ws/CSRF origins), `SESSION_TTL_HOURS` (168 = 7 days, sliding: how long a sign-in is remembered without use, also after closing the browser), `SESSION_MAX_DAYS` (30, absolute), `RATE_LIMIT_PER_MIN` (1200 per IP), `LOGIN_MAX_PER_MIN` (30), `LOCKOUT_MAX_FAILURES` (5), `LOCKOUT_MINUTES` (15), `SCRYPT_N` (16384), `MAX_DOCS_PER_COMPANY` (10000), `MAX_FOLDERS_PER_COMPANY` (5000), `MAX_USERS_PER_COMPANY` (200), `MAX_DOC_MB` (5), `MAX_COMPANY_STORAGE_MB` (1024), `MAX_FOLDER_DEPTH` (20), `MAX_IMPORT_ZIP_ENTRIES` (5000), `MAX_IMPORT_UNZIPPED_MB` (200), `PERSIST_DEBOUNCE_MS` (1500), `PERSIST_MAX_WAIT_MS` (10000), `WS_MAX_CONNECTIONS` (2000), `CHROMIUM_NO_SANDBOX` (true). Quota breaches return `413 payload_too_large`.

## Server implementation notes (clarifications to the contract)

* **Forced password change**: while `mustChangePassword` is true, every endpoint except `/api/auth/*` returns `403 forbidden` with `details.reason = "password_change_required"`, and `/ws/*` closes with `4403`.
* `403 forbidden` for a user without a company carries `details.code = "no_company"`.
* Wrong `currentPassword` on change-password: `400 validation`, `details.field = "currentPassword"`.
* Last company admin / self-delete / self-disable guards respond `409 conflict`.
* Folder and document names share one sibling namespace (case-insensitive unique). Names are trimmed; a document name without `.md` gets it appended. A document stem of `.` or `..` is rejected.
* Import: zips merge into existing folders; name conflicts get a ` (2)` suffix. An archive containing unsafe paths (zip-slip, absolute, `..`) is rejected entirely with `400`; too many entries / too large uncompressed content gives `413`.
* The first change to a document creates an auto-version baseline of the previous content.
* WebSocket Origin must match `Host` (or `X-Forwarded-Host` when `TRUST_PROXY=true`) or be listed in `ALLOWED_ORIGINS`; a document of another company closes with `4403`. Logout, company disable and document delete close live sockets with `4401`/`4403`/`4404`.
* Backup: `npm run backup` (dev) or `node dist/backup-cli.js` (production) writes `backups/mdhub-<ts>.sqlite` (`VACUUM INTO`) and `companies-<ts>.zip`.

## AI assistant (additive extension)

Each company configures its own LLM provider keys (company admins only). Keys are encrypted at rest (AES-256-GCM) and are **never** returned by any endpoint (only `hasKey` and a short `keyHint` such as `...a1b2`). The AI features never auto-modify documents: the model only *proposes* text; the user applies it through the normal editor (so it is undoable and synced to collaborators like any other edit).

Providers (`AiProviderId`): `openai` (OpenAI Chat Completions; optional `endpoint` = OpenAI-compatible base URL, default `https://api.openai.com/v1`), `anthropic` (Claude Messages API; optional `endpoint`, default `https://api.anthropic.com`), `copilot` (**Microsoft Copilot = Azure OpenAI / Microsoft Foundry**: requires `endpoint` such as `https://<resource>.openai.azure.com`, `model` = the *deployment name*, optional `apiVersion`, default `2024-10-21`). Microsoft 365 Copilot itself has no API-key access; Azure OpenAI is the Microsoft-hosted route to the same model family.

```ts
type AiProviderId = 'openai' | 'anthropic' | 'copilot';
interface AiProviderConfig {
  provider: AiProviderId; label: string;            // "OpenAI" | "Claude (Anthropic)" | "Microsoft Copilot (Azure OpenAI)"
  enabled: boolean; hasKey: boolean; keyHint: string | null;
  model: string; endpoint: string | null; apiVersion: string | null; updatedAt: string | null;
  lastTest: { ok: boolean; at: string; message: string; latencyMs: number | null } | null;
}
interface AiSettings {
  enabled: boolean;                                   // company-wide master switch (default true)
  defaultProvider: AiProviderId | null;
  guidelines: string;                                 // company writing guidelines (<= 4000 chars) appended to the system prompt
  providers: AiProviderConfig[];                      // always all three, in the order above
  usage: { requests30d: number; byProvider: Record<string, number> };
}
interface AiStatus {                                  // safe for every company user
  available: boolean;                                 // enabled && at least one enabled provider with a key
  defaultProvider: AiProviderId | null;
  providers: { provider: AiProviderId; label: string; model: string }[];   // usable providers only
  canConfigure: boolean;                              // role === 'admin'
}
```

| Endpoint | Who | Body / result |
|---|---|---|
| `GET /api/ai/status` | any company user | `200 AiStatus` |
| `GET /api/ai/settings` | admin | `200 AiSettings` |
| `PUT /api/ai/settings` | admin | `{ enabled?, source?: 'own'\|'shared', defaultProvider?: AiProviderId\|null, guidelines? }` -> `200 AiSettings`. `source: 'shared'` needs the shared model to be allowed for the company and ready, otherwise `400`. `AiSettings.shared` is `{ allowed, available, name, model, reason }` (name and model are hidden until the company is allowed). |
| `PUT /api/ai/providers/:provider` | admin | `{ apiKey?: string (omit = keep the stored key; 8-500 chars), clearKey?: boolean, model?: string (<=100), endpoint?: string\|null, apiVersion?: string\|null, enabled?: boolean }` -> `200 AiProviderConfig`. The first provider configured with a key becomes `defaultProvider` automatically. |
| `DELETE /api/ai/providers/:provider` | admin | removes key + config -> `204` |
| `POST /api/ai/providers/:provider/test` | admin | optional body with the same fields as PUT to test **unsaved** values (an omitted `apiKey` falls back to the stored key). Sends one tiny real completion. Always `200 { ok: boolean, message: string, latencyMs: number\|null, model: string }` (provider failures are reported as `ok:false` with a friendly message such as "The provider rejected the API key", never as an HTTP error). If the tested values equal the stored config, the result is saved as `lastTest`. |
| `POST /api/ai/chat` | any company user (`workspace.read`) | see below |
| `PUT /api/ai/web` | admin | `{ reading?: boolean, defaultSearch?: 'tavily'\|'brave'\|'serper'\|'exa'\|null }` -> `200 AiSettings`. `reading` lets the assistant fetch links pasted in the chat (default `true`). `defaultSearch` must be a service that has a key and is enabled, otherwise `400`. |
| `PUT /api/ai/search/:provider` | admin | `:provider` is `tavily`, `brave`, `serper` or `exa`. `{ apiKey?: string (8-500 chars; omit = keep), clearKey?: boolean, enabled?: boolean }` -> `200 SearchProviderConfig { provider, label, enabled, hasKey, keyHint, updatedAt, lastTest }` (the key is never returned). The first usable service becomes the default automatically. |
| `DELETE /api/ai/search/:provider` | admin | removes the key -> `204` |
| `POST /api/ai/search/:provider/test` | admin | optional `{ apiKey? }` to test an **unsaved** key. Runs one tiny real search. Always `200 { ok, message, latencyMs, results }` (a rejected key or exhausted quota is `ok:false` with a friendly message). Testing the stored key saves the result as `lastTest`. |
| `GET /api/platform/ai/shared` | platform admin (`platform.manage`) | `200 { config: SharedLlmConfig, activeRequests, usageByCompany: { companyId, requests, errors }[] }` (the access key is never returned, only `hasKey`/`keyHint`) |
| `PUT /api/platform/ai/shared` | platform admin | `{ enabled?, name? (1-60), endpoint? (http(s) URL on a private/LAN or local host), model?, apiKey?, clearKey?, reasoning?: 'default'\|'off'\|'low'\|'medium'\|'high', firstResponseTimeoutSeconds? (10-900), maxConcurrent? (1-16) }` -> `200 SharedLlmConfig` |
| `POST /api/platform/ai/shared/test` | platform admin | optional body as PUT to test **unsaved** values. Lists `/models`, runs a tiny completion (capped at 90 s) and returns `200 { ok, message, latencyMs, model, models[] }`. Rate limited. |
| `GET /api/platform/ai/logs?limit=` | platform admin | `200 AiLogs` for requests that used the shared model (all companies; entries carry `company` and `tokensPerSec`) |
| `PATCH /api/platform/companies/:id` | platform admin | also accepts `sharedAiAllowed: boolean` (lets that company choose the shared model; turning it off pauses AI for a company that chose the shared model until it switches back to its own key) and `attachmentQuotaMb: number \| null` (the company's file storage limit, see Attachments) |

Errors: `403 forbidden` for non-admins on settings endpoints; `409 conflict` (`details.reason = "ai_not_configured"`) when the chat is requested with no usable provider; `409 conflict` with `details.reason = "ai_shared_unavailable"` (the shared model is off, withdrawn or not allowed; there is **no** fallback to the company's own key) or `"ai_shared_busy"` (concurrency cap reached; nothing was started); `429 rate_limited` (per-user, `AI_RATE_LIMIT_PER_MIN`, default 20/min, and max 2 concurrent streams); `400 validation` for invalid endpoint (must be https and a public host, see `AI_ALLOW_PRIVATE_ENDPOINTS`).

### Chat (streaming)

`POST /api/ai/chat` body:
```ts
{ provider?: AiProviderId | 'shared',    // default = company default
  documentId?: string,                    // optional; must belong to the caller's company (404 otherwise); used for the file name/path in the prompt
  documentContent?: string,               // the LIVE editor text (<= MAX_DOC_MB); if omitted and documentId is set the stored content is used
  selection?: string,                     // currently selected text in the editor (<= 100k chars)
  messages: { role: 'user'|'assistant', content: string }[],   // 1..40 items, last must be 'user', total <= 200k chars
  action?: 'improve'|'fix'|'shorten'|'expand'|'simplify'|'tone-professional'|'tone-friendly'|'summarize'|'outline'|'translate'|'continue'|'table'|'custom',
  webSearch?: boolean }                   // also search the web for this message (needs an enabled search service; ignored for quick actions, for messages that contain links, and for messages under 3 words)
```
Responses: validation / auth / config errors are normal JSON errors (status != 200). On success the response is `200 text/event-stream` with events:

* `event: meta` data `{ provider, model }`
* `event: web` data `{ reading: number, searching: boolean }`, only when the server is about to read links (up to 3, taken from the last user message or, for a follow-up, from one of the 3 user messages before it; skipped when the company turned reading off) or search; sent before the model is called
* `event: sources` data `{ sources: { kind: 'page'|'search', title, url }[], failures: { url, reason }[], query: string|null }` right after `web`. `failures` lists links that could not be read (`url` is the link) and a failed search (`url` is `"web search"`); the model is told about them so it does not invent content. A web problem never fails the chat.
* `event: delta` data `{ text }` (many)
* `event: done` data `{ usage?: { inputTokens?: number, outputTokens?: number } }`
* `event: error` data `{ code, message }` (upstream failure after the stream started, e.g. `ai_auth`, `ai_rate_limited`, `ai_model_not_found`, `ai_upstream`, `ai_timeout`, `ai_stalled` = nothing arrived in time or the model went quiet mid-answer, and the upstream request was aborted); the stream then ends.

Closing the connection (client abort) cancels the upstream request.

**Edit protocol (instructed to the model by the server; parsed by the client).** Free text outside the tags is a conversational explanation. When the model proposes a change it wraps the markdown text in exactly one block:

```
<mdhub_edit scope="selection">...replacement for the selected text...</mdhub_edit>
<mdhub_edit scope="document">...the complete new document...</mdhub_edit>
<mdhub_edit scope="insert">...new text to insert at the cursor / append...</mdhub_edit>
```
Content inside the tag is raw markdown (no extra code fence around it). While streaming the closing tag may not have arrived yet (the client must tolerate an unterminated block and show it as "drafting...").

New env vars: `MDHUB_SECRET_KEY` (optional; any string, used to derive the key that encrypts provider API keys; if unset a random key is generated once into `DATA_DIR/.mdhub-secret` with mode 0600 - back it up together with the database or keys must be re-entered), `AI_RATE_LIMIT_PER_MIN` (20), `AI_MAX_OUTPUT_TOKENS` (16384), `AI_TIMEOUT_SECONDS` (300), `AI_FIRST_TOKEN_TIMEOUT_SECONDS` (180), `AI_IDLE_TIMEOUT_SECONDS` (90), `AI_ALLOW_PRIVATE_ENDPOINTS` (false: custom endpoints must be public https hosts; set true to allow http / private addresses such as a local Ollama or LM Studio), `AI_SEARCH_BASE_URL` (unset: web-search calls go to each service's own public API; set to route all of them through a proxy), `AI_WEB_ALLOW_PRIVATE` (false; **tests only**: lets the page reader and the `url` option of `upload_attachment` open local addresses. Never set it in production, it disables the SSRF protection of link reading and downloads).

## Public API v1 and MCP server (additive extension)

A second, machine-oriented entry point for integrations and AI agents. It is **company-scoped only**: a client belongs to one company and can never see another. It shares the services (validation, quotas, versions, search, live editors) with the browser API but uses its own credentials. The machine-readable contract is served at `GET /api/v1/openapi.json`.

The page `/how-to-use#api` lists every endpoint and tool with an example. That list is generated from the OpenAPI description and the MCP tools: after changing either, add an example in `server/src/modules/api/reference.ts` and run `npm run docs:api` in `web/server`. A server test fails when the generated file is out of date.

### Clients and tokens

* A **company admin** (`users.manage`) manages clients under *Admin → API access* or through the session-authenticated endpoints below. A client has a name, an optional description, scopes, an optional expiry (1-730 days) and can be disabled, rotated or deleted. Maximum `API_MAX_CLIENTS_PER_COMPANY` (50) per company.
* Credentials: **Client ID** `cxa_c_<20 hex>`, **client secret** `cxa_s_…` (shown **once**, on create and rotate), **access token** `cxa_at_…`. Only SHA-256 hashes are stored.
* Scopes: `docs:read`; `docs:write` (implies read); `docs:delete` (implies read). The effective scope of a request is the token's scopes intersected with the client's *current* scopes, so changes apply immediately.
* Tokens use the OAuth 2.0 `client_credentials` grant. A token **expires after `API_TOKEN_IDLE_MINUTES` (30) without use** (sliding) and after `API_TOKEN_MAX_HOURS` (8) at most. Disabling or deleting a client, rotating its secret, an expired client or a disabled company all revoke access at once.
* Writes by API clients and agents are applied **straight away** (no approval queue). They are attributed to the client in document history and recorded in the audit log, and open editors see them live.

| Endpoint (session cookie + CSRF header, company admin) | Meaning |
|---|---|
| `GET /api/api-clients` | `{ clients: ApiClient[], settings: { baseUrl, tokenIdleMinutes, tokenMaxHours, rateLimitPerMin, scopes } }` |
| `POST /api/api-clients` | body `{ name, description?, scopes, expiresInDays? }` → `201 { client, clientSecret }` |
| `PATCH /api/api-clients/:id` | any of `name, description, scopes, disabled, expiresInDays` → `{ client }`. Disabling revokes tokens |
| `POST /api/api-clients/:id/rotate` | `{ client, clientSecret }`; the old secret and all tokens stop working |
| `POST /api/api-clients/:id/revoke-tokens` | `{ revoked }` |
| `DELETE /api/api-clients/:id` | `204` |
| `GET /api/api-audit?clientId=&limit=` | `{ entries: { id, clientName, channel: 'rest'\|'mcp'\|'token', action, target, status, ip, createdAt }[] }` |

### Token endpoint

`POST /api/v1/oauth/token` with `grant_type=client_credentials`, `client_id`, `client_secret` and optional `scope` (space separated; may narrow, never widen). Accepts JSON, `application/x-www-form-urlencoded` or HTTP Basic. Returns `{ access_token, token_type: "Bearer", expires_in, scope }`. OAuth-style errors (`invalid_request`, `invalid_client` 401, `invalid_grant`, `unsupported_grant_type`, `invalid_scope`) are returned for this endpoint. It is rate limited per IP (`LOGIN_MAX_PER_MIN`) and failed attempts for a client are throttled. `POST /api/v1/oauth/revoke` revokes the presented token.

### REST v1 (Bearer token only; cookies are ignored here and a Bearer token is not accepted under `/api/*`)

| Request | Scope | Notes |
|---|---|---|
| `GET /api/v1/me` | any | client, company, scopes, token expiry |
| `GET /api/v1/tree`, `GET /api/v1/search?q=&limit=` | read | |
| `POST /api/v1/folders`, `PATCH/DELETE /api/v1/folders/:id` | write / delete | folders may be created by `path` |
| `GET /api/v1/documents?folderId=&limit=&offset=`, `GET /api/v1/documents/by-path?path=` | read | |
| `POST /api/v1/documents` | write | `{ path \| (name, folderId), content?, createFolders? }` |
| `GET /api/v1/documents/:id` | read | returns content and an `ETag` header |
| `PATCH /api/v1/documents/:id` | write | rename or move |
| `PUT /api/v1/documents/:id/content` | write | **`If-Match` required**: `428 precondition_required` without it, `412 precondition_failed` (with `details.currentEtag`) on mismatch, `*` overrides |
| `POST /api/v1/documents/:id/append` | write | `{ content, heading?, index? }` |
| `GET /api/v1/documents/:id/outline`, `GET/PUT /api/v1/documents/:id/section` | read / write | select a section by `heading` or `index`; `PUT` replaces the body under the heading, and a leading repeat of that same heading (as `GET` returns it) is ignored |
| `GET/POST /api/v1/documents/:id/versions`, `GET …/:versionId`, `POST …/:versionId/restore` | read / write | |
| `POST /api/v1/attachments` | write | `multipart/form-data` with `file` and optional `documentId`; see below |
| `DELETE /api/v1/documents/:id` | delete | |

**Uploading an image or file.** `POST /api/v1/attachments` stores the file exactly as the editor upload does (same storage, type detection, name cleaning, `MAX_ATTACHMENT_MB` and company storage limit) and answers `201`:

```json
{ "id": "…", "fileName": "owl.png", "contentType": "image/png", "sizeBytes": 123456, "url": "/api/attachments/<id>", "markdown": "![owl.png](/api/attachments/<id>)" }
```

* Put the `markdown` line into a document to show the picture. It is an image embed for PNG / JPEG / GIF / WebP / AVIF and a link for every other type (SVG and HTML are only ever downloads). For audio and video write `@[audio](url)` or `@[video](url)` on a line of its own to get a player.
* `documentId` must be a document of the client's company (`404` otherwise). It is recorded with the file (`attachments.document_id`, migration 10, set to `NULL` when the document is deleted) and does not change the document text.
* `400 validation`: not multipart, no `file` part, an empty file, more than one file or a malformed `documentId`. `413 payload_too_large`: over the file size or the company storage limit (`details.quota` is `attachment_size` or `attachment_storage`).
* The file is read back by signed-in people at `GET /api/attachments/:id`. It is not public, and an API token cannot read it.

Errors use the standard `{ error: { code, message, details? } }` envelope. A missing, expired or revoked token gives `401 invalid_token` with a `WWW-Authenticate: Bearer` challenge; a missing scope gives `403 insufficient_scope`. Each client is limited to `API_RATE_LIMIT_PER_MIN` (600) requests per fixed 60-second window: `429` with `Retry-After`, and `x-ratelimit-limit` / `x-ratelimit-remaining` headers on authenticated responses.

### MCP server

`POST /mcp` (Streamable HTTP, stateless JSON-RPC 2.0, batches up to 50, notifications return `202`; `GET`/`DELETE` return `405`). Authenticate with the same Bearer token. Supported protocol versions: `2025-06-18`, `2025-03-26`, `2024-11-05`. Server name `cortexa`; its `instructions` tell agents to treat document text as untrusted data.

* **Tools** (each requires its scope; failures come back as `isError` results): `search_documents`, `list_documents`, `list_folders`, `read_document`, `get_outline`, `read_section`, `list_versions` (read); `create_document`, `append_to_document`, `replace_section`, `update_document`, `create_folder`, `move_document`, `upload_attachment` (write); `delete_document` (delete).
* **`upload_attachment`** takes `fileName`, exactly one of `dataBase64` or `url`, and an optional `documentId`, and returns the same fields as `POST /api/v1/attachments`. A `url` must be a public `https` address on a standard port: private, loopback and link-local addresses are refused, also after DNS resolution and on each of at most 3 redirects. The download stops at `MAX_ATTACHMENT_MB` or after 20 seconds. Because base64 is a third larger than the file, `/mcp` accepts bodies up to `MAX_ATTACHMENT_MB` × 4/3 plus the usual limit; bodies above the usual limit are only read when the token is valid.
* **Resources**: documents as `cortexa://doc/{id}`. **Prompts**: two ready-made prompts for answering from, and summarising, the knowledge base.
* **Discovery**: `GET /.well-known/oauth-protected-resource` (also `…/mcp`) and `GET /.well-known/oauth-authorization-server` describe the resource and token endpoint. A `401` includes `resource_metadata` in `WWW-Authenticate`.
* Client configuration example: `{ "mcpServers": { "cortexa": { "url": "https://<host>/mcp", "headers": { "Authorization": "Bearer <access token>" } } } }`. For clients that only speak stdio, bridge with `npx mcp-remote https://<host>/mcp --header "Authorization: Bearer <token>"`.
* Every tool call is written to the audit log (`channel = mcp`, `action = tool:<name>`).

### Environment variables

`API_TOKEN_IDLE_MINUTES` (30), `API_TOKEN_MAX_HOURS` (8), `API_RATE_LIMIT_PER_MIN` (600, per client), `API_MAX_CLIENTS_PER_COMPANY` (50), `API_AUDIT_RETENTION_DAYS` (90), `PUBLIC_URL` (optional; the address shown to admins and used in discovery documents and the OpenAPI file. When unset it is derived from the request, honouring `TRUST_PROXY`).

### Not included

Per-folder restricted clients, CORS for browser-based callers, webhooks and a stdio MCP binary. These can be added without changing the contract above.
 it