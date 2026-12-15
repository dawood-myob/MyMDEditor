import { useEffect, useId, useState, type FormEvent } from 'react';
import type { Company } from '../api/types';
import { platformApi } from '../app/endpoints';
import { describeError } from '../app/errors';
import { Spinner } from '../app/ui/Spinner';
import { useToast } from '../app/ui/Toast';
import { formatBytes } from '../app/utils';
import { StorageMeter } from './StorageMeter';

const MB = 1024 * 1024;
const MAX_MB = 100 * 1024 * 1024;

/** "1024" -> number of MB, or an error message. Whole megabytes keep the stored limit exact. */
export function parseQuotaMb(raw: string): { ok: true; mb: number } | { ok: false; error: string } {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) {
    return { ok: false, error: 'Enter a whole number of megabytes, for example 1024.' };
  }

  const mb = Number(text);
  if (!Number.isSafeInteger(mb) || mb > MAX_MB) {
    return { ok: false, error: 'That limit is too large.' };
  }

  return { ok: true, mb };
}

/** Platform administrator: company file usage and its storage limit. */
export function StorageQuotaCard({ company, onChanged }: { company: Company; onChanged: (c: Company) => void }) {
  const toast = useToast();
  const id = useId();
  const current = Math.round(company.attachmentQuotaBytes / MB);
  const [value, setValue] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(String(Math.round(company.attachmentQuotaBytes / MB)));
    setError(null);
  }, [company.attachmentQuotaBytes]);

  const save = async (mb: number | null) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await platformApi.update(company.id, { attachmentQuotaMb: mb });
      onChanged(updated);
      toast.success(mb === null ? 'Storage limit reset to the default.' : `Storage limit set to ${formatBytes(mb * MB)}.`);
    } catch (e) {
      setError(describeError(e, 'Could not change the storage limit.'));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) {
      return;
    }

    const parsed = parseQuotaMb(value);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }

    void save(parsed.mb);
  };

  return (
    <section className="app-card app-storage__summary" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="app-section-title">
        File storage
      </h2>
      <StorageMeter used={company.attachmentUsedBytes} quota={company.attachmentQuotaBytes} custom={company.attachmentQuotaCustom} />
      <form className="app-quota-form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor={`${id}-mb`}>Storage limit (MB)</label>
          <input
            id={`${id}-mb`}
            className="input"
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-hint`}
            autoComplete="off"
          />
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy && <Spinner size={14} />} Save limit
        </button>
        {company.attachmentQuotaCustom && (
          <button className="btn" type="button" disabled={busy} onClick={() => void save(null)}>
            Use default
          </button>
        )}
      </form>
      <p id={`${id}-hint`} className="muted app-hint">
        Applies to everything this company uploads. Lowering it below the space already used blocks new uploads but keeps existing files; 0 turns uploads off. The company administrator can review and delete files.
      </p>
      {error && (
        <p className="app-alert app-alert--danger" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
