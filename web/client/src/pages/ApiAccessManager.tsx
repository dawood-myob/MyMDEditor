import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  ACCESS_PRESETS,
  apiAccess,
  presetFor,
  SCOPE_LABEL,
  snippets,
  type ApiAuditEntry,
  type ApiClient,
  type ApiSettings,
  type ClientWithSecret,
} from '../app/apiAccess';
import { describeError } from '../app/errors';
import { developerPack, downloadText } from '../app/developerPack';
import { useAuth } from '../app/auth';
import { Badge } from '../app/ui/Badge';
import { ConfirmDialog } from '../app/ui/ConfirmDialog';
import { EmptyState } from '../app/ui/EmptyState';
import { IconAlert, IconCheck, IconCopy, IconDownload, IconInfo, IconKey, IconPlus, IconPower, IconRefresh, IconTrash } from '../app/ui/icons';
import { Modal } from '../app/ui/Modal';
import { SkeletonRows } from '../app/ui/Skeleton';
import { Spinner } from '../app/ui/Spinner';
import { useToast } from '../app/ui/Toast';
import { copyText } from '../app/utils';

const EXPIRY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'never', label: 'Never expires' },
  { value: '30', label: 'In 30 days' },
  { value: '90', label: 'In 90 days' },
  { value: '365', label: 'In 1 year' },
];

const dateTime = (iso: string | null | undefined): string => {
  if (!iso) {
    return 'Never';
  }

  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
};

function CopyButton({ text, label, className = 'btn' }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        void copyText(text).then((ok) => {
          setDone(ok);
          if (ok) {
            window.setTimeout(() => setDone(false), 1800);
          }
        });
      }}
    >
      {done ? <IconCheck size={14} /> : <IconCopy size={14} />} {done ? 'Copied' : label}
    </button>
  );
}

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="api-code">
      <div className="api-code__head">
        <span>{title}</span>
        <CopyButton text={code} label="Copy" className="btn btn-ghost" />
      </div>
      <pre tabIndex={0} aria-label={title}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function ApiAccessManager() {
  const toast = useToast();
  const { user } = useAuth();
  const [clients, setClients] = useState<ApiClient[] | null>(null);
  const [settings, setSettings] = useState<ApiSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ApiClient | null>(null);
  const [secret, setSecret] = useState<{ result: ClientWithSecret; rotated: boolean } | null>(null);
  const [rotating, setRotating] = useState<ApiClient | null>(null);
  const [revoking, setRevoking] = useState<ApiClient | null>(null);
  const [deleting, setDeleting] = useState<ApiClient | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [audit, setAudit] = useState<ApiAuditEntry[] | null>(null);
  const [auditFilter, setAuditFilter] = useState('');
  const [auditError, setAuditError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const r = await apiAccess.list();
      setClients(r.clients);
      setSettings(r.settings);
    } catch (e) {
      setLoadError(describeError(e, 'Could not load API clients.'));
    }
  }, []);

  const loadAudit = useCallback(async (clientId: string) => {
    setAuditError(null);
    try {
      setAudit(await apiAccess.audit(clientId || undefined));
    } catch (e) {
      setAuditError(describeError(e, 'Could not load activity.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadAudit(auditFilter);
  }, [auditFilter, loadAudit]);

  const replace = (c: ApiClient) => setClients((list) => (list ?? []).map((x) => (x.id === c.id ? c : x)));

  const busyFor = async (id: string, work: () => Promise<void>) => {
    setPending((s) => new Set(s).add(id));
    try {
      await work();
    } finally {
      setPending((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  const toggleDisabled = (c: ApiClient) =>
    busyFor(c.id, async () => {
      try {
        replace(await apiAccess.update(c.id, { disabled: !c.disabled }));
        toast.success(c.disabled ? `${c.name} was enabled.` : `${c.name} was disabled and its tokens were revoked.`);
        void loadAudit(auditFilter);
      } catch (e) {
        toast.error(describeError(e));
      }
    });

  return (
    <section className="api-access" aria-labelledby="api-heading">
      <div className="app-toolbar">
        <h2 id="api-heading" className="app-section-title">
          API clients {clients && <span className="app-count">{clients.length}</span>}
        </h2>
        <div className="app-toolbar__actions">
          <button className="btn btn-icon" onClick={() => void load()} aria-label="Refresh API clients" title="Refresh">
            <IconRefresh />
          </button>
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            <IconPlus /> New API client
          </button>
        </div>
      </div>

      {settings && (
        <p className="app-alert app-alert--info">
          <IconInfo size={16} />
          <span>
            A client trades its secret for an access token that stops working after <strong>{settings.tokenIdleMinutes} minutes without use</strong> (and
            after {settings.tokenMaxHours} hours at most). Each client may make {settings.rateLimitPerMin} requests per minute.
          </span>
        </p>
      )}

      {loadError && (
        <div className="app-alert app-alert--danger" role="alert">
          <IconAlert size={16} />
          <span>{loadError}</span>
          <button className="btn" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}

      {!clients && !loadError && <SkeletonRows rows={3} label="Loading API clients" />}

      {clients && clients.length === 0 && (
        <EmptyState
          icon={<IconKey size={28} />}
          title="No API clients yet"
          action={
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              Create the first client
            </button>
          }
        >
          Create a client for an integration, script or AI agent. You choose what it may do and can switch it off at any time.
        </EmptyState>
      )}

      {clients && clients.length > 0 && (
        <div className="app-table-wrap">
          <table className="app-table app-table--stack">
            <thead>
              <tr>
                <th scope="col">Client</th>
                <th scope="col">Access</th>
                <th scope="col">Status</th>
                <th scope="col">Last used</th>
                <th scope="col" className="app-table__actions-col">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => {
                const busy = pending.has(c.id);
                const status = c.disabled ? ['danger', 'Disabled'] : c.expired ? ['warning', 'Expired'] : ['success', 'Active'];
                return (
                  <tr key={c.id} className={c.disabled || c.expired ? 'is-disabled' : undefined} data-testid={`api-client-${c.name}`}>
                    <td data-label="Client">
                      <div className="api-client">
                        <span className="api-client__name">{c.name}</span>
                        {c.description && <span className="muted api-client__desc">{c.description}</span>}
                        <code className="api-client__id" title="Client ID">
                          {c.clientId}
                        </code>
                        <span className="muted api-client__desc">Secret ends in …{c.secretHint}</span>
                      </div>
                    </td>
                    <td data-label="Access">
                      <div className="app-status">
                        {c.scopes.map((s) => (
                          <Badge key={s} tone={s === 'docs:delete' ? 'danger' : s === 'docs:write' ? 'accent' : 'neutral'}>
                            {SCOPE_LABEL[s]}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td data-label="Status">
                      <div className="app-status">
                        <Badge tone={status[0] as 'danger' | 'warning' | 'success'}>{status[1]}</Badge>
                        {c.activeTokens > 0 && <Badge tone="neutral">{c.activeTokens} active {c.activeTokens === 1 ? 'token' : 'tokens'}</Badge>}
                      </div>
                      <span className="muted api-client__desc">{c.expiresAt ? `Expires ${dateTime(c.expiresAt)}` : 'No expiry'}</span>
                    </td>
                    <td data-label="Last used" className="muted">
                      {c.lastUsedAt ? dateTime(c.lastUsedAt) : 'Never used'}
                    </td>
                    <td data-label="Actions" className="app-table__actions">
                      <button className="btn" disabled={busy} onClick={() => setEditing(c)}>
                        Edit<span className="sr-only"> {c.name}</span>
                      </button>
                      <button className="btn" disabled={busy} onClick={() => void toggleDisabled(c)}>
                        {busy ? <Spinner size={12} /> : <IconPower size={14} />} {c.disabled ? 'Enable' : 'Disable'}
                        <span className="sr-only"> {c.name}</span>
                      </button>
                      <button className="btn" disabled={busy} onClick={() => setRotating(c)}>
                        <IconKey size={14} /> Rotate secret<span className="sr-only"> for {c.name}</span>
                      </button>
                      <button className="btn" disabled={busy || c.activeTokens === 0} onClick={() => setRevoking(c)}>
                        Revoke tokens<span className="sr-only"> for {c.name}</span>
                      </button>
                      <button className="btn btn-danger" disabled={busy} onClick={() => setDeleting(c)}>
                        <IconTrash size={14} /> Delete<span className="sr-only"> {c.name}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {settings && (
        <section className="api-pack" aria-labelledby="api-pack-heading">
          <div>
            <h2 id="api-pack-heading" className="app-section-title">
              Developer pack
            </h2>
            <p className="muted api-pack__text">
              A ready-to-share guide for your developers and AI agents, with your address filled in: token flow, endpoints, access levels, safe writes and MCP
              setup. It never contains any secret.
            </p>
          </div>
          <div className="app-toolbar__actions">
            <button
              className="btn btn-primary"
              onClick={() => {
                downloadText('cortexa-developer-pack.md', developerPack(user?.companyName ?? 'your company', settings));
                toast.success('Developer pack downloaded.');
              }}
            >
              <IconDownload size={14} /> Download (.md)
            </button>
            <CopyButton text={developerPack(user?.companyName ?? 'your company', settings)} label="Copy as Markdown" />
          </div>
        </section>
      )}

      {settings && (
        <QuickStart baseUrl={settings.baseUrl} clientId={clients?.[0]?.clientId ?? 'cxa_c_your_client_id'} />
      )}

      <section className="api-audit" aria-labelledby="api-audit-heading">
        <div className="app-toolbar">
          <h2 id="api-audit-heading" className="app-section-title">
            Recent activity
          </h2>
          <div className="app-toolbar__actions">
            <label className="sr-only" htmlFor="api-audit-filter">
              Show activity for
            </label>
            <select id="api-audit-filter" className="input" value={auditFilter} onChange={(e) => setAuditFilter(e.target.value)}>
              <option value="">All clients</option>
              {(clients ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button className="btn btn-icon" onClick={() => void loadAudit(auditFilter)} aria-label="Refresh activity" title="Refresh">
              <IconRefresh />
            </button>
          </div>
        </div>
        {auditError && (
          <p className="app-alert app-alert--danger" role="alert">
            <IconAlert size={16} />
            <span>{auditError}</span>
          </p>
        )}
        {audit && audit.length === 0 && <p className="muted">No activity yet. Calls made with an API client will appear here.</p>}
        {audit && audit.length > 0 && (
          <div className="app-table-wrap">
            <table className="app-table app-table--stack">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Client</th>
                  <th scope="col">Channel</th>
                  <th scope="col">Action</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((a) => (
                  <tr key={a.id}>
                    <td data-label="When" className="muted">
                      {dateTime(a.createdAt)}
                    </td>
                    <td data-label="Client">{a.clientName}</td>
                    <td data-label="Channel">
                      <Badge tone={a.channel === 'mcp' ? 'accent' : 'neutral'}>{a.channel === 'mcp' ? 'MCP' : a.channel === 'rest' ? 'REST' : 'Token'}</Badge>
                    </td>
                    <td data-label="Action">
                      <code>{a.action}</code>
                    </td>
                    <td data-label="Result">
                      <Badge tone={a.status < 400 ? 'success' : a.status < 500 ? 'warning' : 'danger'}>{a.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ClientDialog
        open={creating}
        onClose={() => setCreating(false)}
        onSubmit={async (v) => {
          const result = await apiAccess.create({ name: v.name, description: v.description, scopes: v.scopes, expiresInDays: v.days });
          setClients((list) => [result.client, ...(list ?? [])]);
          setCreating(false);
          setSecret({ result, rotated: false });
          void loadAudit(auditFilter);
        }}
      />

      <ClientDialog
        client={editing}
        open={!!editing}
        onClose={() => setEditing(null)}
        onSubmit={async (v) => {
          if (!editing) {
            return;
          }

          const updated = await apiAccess.update(editing.id, {
            name: v.name,
            description: v.description,
            scopes: v.scopes,
            ...(v.days !== undefined ? { expiresInDays: v.days } : {}),
          });
          replace(updated);
          setEditing(null);
          toast.success(`${updated.name} was updated. Existing tokens follow the new access straight away.`);
        }}
      />

      <SecretDialog
        data={secret?.result ?? null}
        rotated={secret?.rotated ?? false}
        baseUrl={settings?.baseUrl ?? window.location.origin}
        onClose={() => setSecret(null)}
      />

      <ConfirmDialog
        open={!!rotating}
        tone="danger"
        title="Rotate secret"
        confirmLabel="Rotate secret"
        message={
          <>
            Create a new secret for <strong>{rotating?.name}</strong>? The current secret and every access token issued with it stop working immediately, so
            update anything that uses them.
          </>
        }
        onCancel={() => setRotating(null)}
        onConfirm={async () => {
          const target = rotating;
          if (!target) {
            return;
          }

          let result: ClientWithSecret;
          try {
            result = await apiAccess.rotate(target.id);
          } catch (e) {
            throw new Error(describeError(e));
          }

          replace(result.client);
          setRotating(null);
          setSecret({ result, rotated: true });
        }}
      />

      <ConfirmDialog
        open={!!revoking}
        tone="danger"
        title="Revoke access tokens"
        confirmLabel="Revoke tokens"
        message={
          <>
            Sign <strong>{revoking?.name}</strong> out everywhere? Its current tokens stop working. It can get new ones with its secret.
          </>
        }
        onCancel={() => setRevoking(null)}
        onConfirm={async () => {
          const target = revoking;
          if (!target) {
            return;
          }

          try {
            const n = await apiAccess.revokeTokens(target.id);
            replace({ ...target, activeTokens: 0 });
            toast.success(n === 1 ? '1 token was revoked.' : `${n} tokens were revoked.`);
          } catch (e) {
            throw new Error(describeError(e));
          }

          setRevoking(null);
        }}
      />

      <ConfirmDialog
        open={!!deleting}
        tone="danger"
        title="Delete API client"
        confirmLabel="Delete client"
        message={
          <>
            Permanently delete <strong>{deleting?.name}</strong>? Anything using it loses access immediately. This cannot be undone.
          </>
        }
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const target = deleting;
          if (!target) {
            return;
          }

          try {
            await apiAccess.remove(target.id);
          } catch (e) {
            throw new Error(describeError(e));
          }

          setClients((list) => (list ?? []).filter((c) => c.id !== target.id));
          toast.success(`${target.name} was deleted.`);
          setDeleting(null);
        }}
      />
    </section>
  );
}

function QuickStart({ baseUrl, clientId }: { baseUrl: string; clientId: string }) {
  const s = snippets(baseUrl, clientId);
  return (
    <details className="app-legend api-quickstart">
      <summary>How to connect (REST and AI agents)</summary>
      <div className="api-quickstart__body">
        <p className="muted">
          1. Exchange the Client ID and secret for an access token. 2. Send it as a Bearer token. 3. Repeat step 1 whenever the token expires. Full details are on the{' '}
          <a href="/developers">developer guide</a>.
        </p>
        <CodeBlock title="Get an access token" code={s.token} />
        <CodeBlock title="Call the API" code={s.call} />
        <CodeBlock title="MCP server for AI agents" code={s.mcp} />
      </div>
    </details>
  );
}

interface ClientFormValues {
  name: string;
  description: string;
  scopes: ApiClient['scopes'];
  /** undefined = leave the expiry unchanged (edit only), null = never */
  days: number | null | undefined;
}

function ClientDialog({
  open,
  client,
  onClose,
  onSubmit,
}: {
  open: boolean;
  client?: ApiClient | null;
  onClose: () => void;
  onSubmit: (v: ClientFormValues) => Promise<void>;
}) {
  const formId = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [preset, setPreset] = useState('read');
  const [expiry, setExpiry] = useState('never');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = !!client;

  useEffect(() => {
    if (!open) {
      return;
    }

    setName(client?.name ?? '');
    setDescription(client?.description ?? '');
    setPreset(client ? presetFor(client.scopes) || 'custom' : 'read');
    setExpiry(client ? 'keep' : 'never');
    setBusy(false);
    setError(null);
  }, [open, client]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) {
      return;
    }

    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give the client a name so you can recognise it later.');
      return;
    }

    const scopes = preset === 'custom' ? client?.scopes : ACCESS_PRESETS.find((p) => p.id === preset)?.scopes;
    if (!scopes) {
      setError('Choose what this client may do.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmed,
        description: description.trim(),
        scopes,
        days: expiry === 'keep' ? undefined : expiry === 'never' ? null : Number(expiry),
      });
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit API client' : 'New API client'}
      description={editing ? undefined : 'You will see the secret once, right after creating the client.'}
      dismissable={!busy}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>
            {busy && <Spinner size={14} />} {editing ? 'Save changes' : 'Create client'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => void submit(e)} noValidate>
        <div className="field">
          <label htmlFor={`${formId}-name`}>Name</label>
          <input
            id={`${formId}-name`}
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            autoComplete="off"
            placeholder="e.g. Support chatbot"
            required
            data-autofocus
          />
        </div>
        <div className="field">
          <label htmlFor={`${formId}-desc`}>Description (optional)</label>
          <input id={`${formId}-desc`} className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} autoComplete="off" />
        </div>
        <fieldset className="api-access-choice">
          <legend>What can it do?</legend>
          {ACCESS_PRESETS.map((p) => (
            <label key={p.id} className={`api-access-choice__item${preset === p.id ? ' is-selected' : ''}`}>
              <input type="radio" name={`${formId}-access`} value={p.id} checked={preset === p.id} onChange={() => setPreset(p.id)} />
              <span>
                <strong>{p.label}</strong>
                <span className="muted">{p.description}</span>
              </span>
            </label>
          ))}
          {preset === 'custom' && (
            <p className="muted app-hint">This client has a custom combination of access. Choose a preset above to replace it.</p>
          )}
        </fieldset>
        <div className="field">
          <label htmlFor={`${formId}-expiry`}>Client expiry</label>
          <select id={`${formId}-expiry`} className="input" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
            {editing && <option value="keep">Keep the current expiry</option>}
            {EXPIRY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        {error && (
          <p className="app-alert app-alert--danger" role="alert">
            <IconAlert size={16} />
            <span>{error}</span>
          </p>
        )}
      </form>
    </Modal>
  );
}

function CredentialRow({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="api-credential">
      <span className="api-credential__label">{label}</span>
      <code className="api-credential__value" data-testid={`credential-${label.toLowerCase().replace(/\s+/g, '-')}`}>
        {value}
      </code>
      <CopyButton text={value} label={`Copy ${label.toLowerCase()}`} />
      {children}
    </div>
  );
}

function SecretDialog({ data, rotated, baseUrl, onClose }: { data: ClientWithSecret | null; rotated: boolean; baseUrl: string; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setSaved(false);
  }, [data]);

  const s = data ? snippets(baseUrl, data.client.clientId, data.clientSecret) : null;
  return (
    <Modal
      open={!!data}
      onClose={onClose}
      title={rotated ? 'New secret created' : 'API client created'}
      size="lg"
      dismissable={saved}
      description="Copy the secret now. For security it is shown only this once and cannot be retrieved later."
      footer={
        <>
          <label className="api-saved">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have copied the secret somewhere safe
          </label>
          <button className="btn btn-primary" onClick={onClose} disabled={!saved}>
            Done
          </button>
        </>
      }
    >
      {data && s && (
        <>
          <CredentialRow label="Client ID" value={data.client.clientId} />
          <CredentialRow label="Client secret" value={data.clientSecret} />
          <p className="app-alert app-alert--info">
            <IconInfo size={16} />
            <span>Treat the secret like a password. Anyone who has it can read and change what this client is allowed to.</span>
          </p>
          <CodeBlock title="Get an access token" code={s.token} />
          <CodeBlock title="MCP server for AI agents" code={s.mcp} />
        </>
      )}
    </Modal>
  );
}
