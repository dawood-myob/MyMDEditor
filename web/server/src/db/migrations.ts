import type { Db } from './connection.js';

interface Migration {
  id: number;
  name: string;
  sql: string;
}

const FTS_NAME = (alias: string) =>
  `CASE WHEN lower(${alias}.name) LIKE '%.md' THEN substr(${alias}.name, 1, length(${alias}.name) - 3) ELSE ${alias}.name END`;

export const migrations: Migration[] = [
  {
    id: 1,
    name: 'initial',
    sql: `
CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('superadmin','admin','editor','viewer')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  CHECK ((role = 'superadmin' AND company_id IS NULL) OR (role <> 'superadmin' AND company_id IS NOT NULL))
);
CREATE UNIQUE INDEX ux_users_company_username ON users (COALESCE(company_id, ''), username_key);
CREATE INDEX ix_users_company ON users (company_id);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX ix_sessions_user ON sessions (user_id);
CREATE INDEX ix_sessions_expires ON sessions (expires_at);

CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_folders_sibling ON folders (company_id, COALESCE(parent_id, ''), name_key);
CREATE INDEX ix_folders_parent ON folders (parent_id);

CREATE TABLE documents (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  ystate BLOB,
  size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  updated_by_name TEXT
);
CREATE UNIQUE INDEX ux_documents_sibling ON documents (company_id, COALESCE(folder_id, ''), name_key);
CREATE INDEX ix_documents_folder ON documents (folder_id);

CREATE TABLE versions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  author_id TEXT,
  author_name TEXT,
  label TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('auto','manual','restore','import')),
  content TEXT NOT NULL,
  size INTEGER NOT NULL
);
CREATE INDEX ix_versions_doc ON versions (document_id, seq);

CREATE VIRTUAL TABLE documents_fts USING fts5(name, content, tokenize = 'unicode61 remove_diacritics 2');

CREATE TRIGGER documents_fts_ai AFTER INSERT ON documents BEGIN
  INSERT INTO documents_fts (rowid, name, content) VALUES (new.seq, ${FTS_NAME('new')}, new.content);
END;
CREATE TRIGGER documents_fts_au AFTER UPDATE OF name, content ON documents BEGIN
  UPDATE documents_fts SET name = ${FTS_NAME('new')}, content = new.content WHERE rowid = new.seq;
END;
CREATE TRIGGER documents_fts_ad AFTER DELETE ON documents BEGIN
  DELETE FROM documents_fts WHERE rowid = old.seq;
END;
`,
  },
  {
    id: 2,
    name: 'ai_assistant',
    sql: `
CREATE TABLE ai_company_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  default_provider TEXT CHECK (default_provider IS NULL OR default_provider IN ('openai','anthropic','copilot')),
  guidelines TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE ai_providers (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('openai','anthropic','copilot')),
  api_key_enc TEXT,
  key_hint TEXT,
  model TEXT NOT NULL DEFAULT '',
  endpoint TEXT,
  api_version TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_test_ok INTEGER,
  last_test_at TEXT,
  last_test_message TEXT,
  last_test_ms INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, provider)
);

CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL,
  input_chars INTEGER NOT NULL DEFAULT 0,
  output_chars INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX ix_ai_usage_company ON ai_usage (company_id, created_at);
`,
  },
  {
    id: 3,
    name: 'linked_accounts',
    sql: `
ALTER TABLE users ADD COLUMN link_group TEXT;
CREATE INDEX ix_users_link_group ON users (link_group) WHERE link_group IS NOT NULL;
`,
  },
  {
    id: 4,
    name: 'api_access',
    sql: `
CREATE TABLE api_clients (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL UNIQUE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  secret_hash TEXT NOT NULL,
  secret_hint TEXT NOT NULL,
  scopes TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  secret_rotated_at TEXT,
  last_used_at TEXT,
  last_used_ip TEXT
);
CREATE INDEX ix_api_clients_company ON api_clients (company_id);

CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  client_pk TEXT NOT NULL REFERENCES api_clients(id) ON DELETE CASCADE,
  scopes TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  absolute_expires_at TEXT NOT NULL
);
CREATE INDEX ix_api_tokens_client ON api_tokens (client_pk);
CREATE INDEX ix_api_tokens_expires ON api_tokens (expires_at);

CREATE TABLE api_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  client_pk TEXT,
  client_name TEXT NOT NULL,
  channel TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  status INTEGER NOT NULL,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX ix_api_audit_company ON api_audit (company_id, id);
CREATE INDEX ix_api_audit_client ON api_audit (client_pk, id);
`,
  },
  {
    id: 5,
    name: 'ai_request_log',
    sql: `
ALTER TABLE ai_usage ADD COLUMN action TEXT;
ALTER TABLE ai_usage ADD COLUMN duration_ms INTEGER;
ALTER TABLE ai_usage ADD COLUMN first_token_ms INTEGER;
ALTER TABLE ai_usage ADD COLUMN input_tokens INTEGER;
ALTER TABLE ai_usage ADD COLUMN output_tokens INTEGER;
ALTER TABLE ai_usage ADD COLUMN truncated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN error_code TEXT;
ALTER TABLE ai_usage ADD COLUMN error_message TEXT;
`,
  },
  {
    id: 6,
    name: 'shared_llm',
    sql: `
CREATE TABLE platform_llm (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT 'Cortexa AI',
  endpoint TEXT,
  model TEXT NOT NULL DEFAULT '',
  api_key_enc TEXT,
  key_hint TEXT,
  reasoning TEXT NOT NULL DEFAULT 'off' CHECK (reasoning IN ('default','off','low','medium','high')),
  first_response_timeout_s INTEGER NOT NULL DEFAULT 180,
  max_concurrent INTEGER NOT NULL DEFAULT 3,
  last_test_ok INTEGER,
  last_test_at TEXT,
  last_test_message TEXT,
  last_test_ms INTEGER,
  updated_at TEXT NOT NULL
);
ALTER TABLE companies ADD COLUMN shared_llm_allowed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_company_settings ADD COLUMN source TEXT NOT NULL DEFAULT 'own' CHECK (source IN ('own','shared'));
`,
  },
  {
    id: 7,
    name: 'attachments',
    sql: `
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','file')),
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT,
  created_by_name TEXT
);
CREATE INDEX ix_attachments_company ON attachments (company_id, created_at);
`,
  },
  {
    id: 8,
    name: 'attachment_quota',
    sql: `
-- NULL = use the server default (MAX_ATTACHMENT_STORAGE_MB); set per company by the platform administrator
ALTER TABLE companies ADD COLUMN attachment_quota_bytes INTEGER;
`,
  },
  {
    id: 9,
    name: 'ai_web_access',
    sql: `
-- Web-search API keys a company brings for the AI assistant (encrypted at rest, like the model keys)
CREATE TABLE ai_search_providers (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('tavily','brave','serper','exa')),
  api_key_enc TEXT,
  key_hint TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_test_ok INTEGER,
  last_test_at TEXT,
  last_test_message TEXT,
  last_test_ms INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, provider)
);
ALTER TABLE ai_company_settings ADD COLUMN web_reading INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ai_company_settings ADD COLUMN default_search TEXT CHECK (default_search IS NULL OR default_search IN ('tavily','brave','serper','exa'));
`,
  },
  {
    id: 10,
    name: 'attachment_document',
    sql: `
-- The document an API client named when it uploaded the file. NULL for editor uploads and all earlier files
ALTER TABLE attachments ADD COLUMN document_id TEXT REFERENCES documents(id) ON DELETE SET NULL;
CREATE INDEX ix_attachments_document ON attachments (document_id);
`,
  },
];

export function migrate(db: Db): number {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const applied = new Set(db.all<{ id: number }>('SELECT id FROM schema_migrations').map((r) => r.id));
  let count = 0;
  for (const m of migrations) {
    if (applied.has(m.id)) continue;
    db.tx(() => {
      db.exec(m.sql);
      db.run('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)', m.id, m.name, new Date().toISOString());
    });
    count++;
  }
  return count;
}
