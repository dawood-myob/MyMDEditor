import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Company } from '../../api/types';
import { apiError, installFetch, makeCompany, type MockHandler } from '../../app/test-utils';
import { ToastProvider } from '../../app/ui/Toast';
import { parseQuotaMb, StorageQuotaCard } from '../StorageQuotaCard';

const MB = 1024 * 1024;

function setup(company: Company, handler?: MockHandler) {
  const onChanged = vi.fn();
  const mock = installFetch({ [`PATCH /api/platform/companies/${company.id}`]: handler ?? { body: { company } } });
  render(
    <ToastProvider>
      <StorageQuotaCard company={company} onChanged={onChanged} />
    </ToastProvider>,
  );
  return { mock, onChanged };
}

const limit = () => screen.getByLabelText('Storage limit (MB)') as HTMLInputElement;
const patchBody = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === 'PATCH')?.body;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('parseQuotaMb', () => {
  it('accepts whole megabytes only', () => {
    expect(parseQuotaMb('1024')).toEqual({ ok: true, mb: 1024 });
    expect(parseQuotaMb(' 0 ')).toEqual({ ok: true, mb: 0 });
    for (const bad of ['', ' ', '-5', '1.5', '1e3', 'abc', '10 MB', '99999999999999999999', String(100 * 1024 * 1024 + 1)]) {
      expect(parseQuotaMb(bad).ok, bad).toBe(false);
    }
  });
});

describe('StorageQuotaCard', () => {
  it('shows usage against the limit and the current value', () => {
    setup(makeCompany({ attachmentUsedBytes: 300 * MB, attachmentQuotaBytes: 1024 * MB, attachmentQuotaCustom: true }));
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('300 MB of 1 GB used');
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('Limit set for this company');
    expect(limit().value).toBe('1024');
  });

  it('saves a new limit in megabytes and reports the updated company', async () => {
    const company = makeCompany();
    const updated = makeCompany({ attachmentQuotaBytes: 2048 * MB, attachmentQuotaCustom: true });
    const { mock, onChanged } = setup(company, { body: { company: updated } });
    fireEvent.change(limit(), { target: { value: ' 2048 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(updated));
    expect(patchBody(mock.calls)).toEqual({ attachmentQuotaMb: 2048 });
  });

  it('allows 0 to turn uploads off', async () => {
    const { mock } = setup(makeCompany());
    fireEvent.change(limit(), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    await waitFor(() => expect(patchBody(mock.calls)).toEqual({ attachmentQuotaMb: 0 }));
  });

  it('rejects invalid input without calling the server', () => {
    const { mock } = setup(makeCompany());
    fireEvent.change(limit(), { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/whole number of megabytes/);
    expect(limit()).toHaveAttribute('aria-invalid', 'true');
    expect(mock.calls).toHaveLength(0);
  });

  it('offers to go back to the default only for a custom limit', async () => {
    cleanup();
    setup(makeCompany({ attachmentQuotaCustom: false }));
    expect(screen.queryByRole('button', { name: 'Use default' })).not.toBeInTheDocument();
    cleanup();

    const { mock, onChanged } = setup(makeCompany({ attachmentQuotaCustom: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Use default' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(patchBody(mock.calls)).toEqual({ attachmentQuotaMb: null });
  });

  it('shows the server error and keeps what was typed', async () => {
    const { onChanged } = setup(makeCompany(), apiError(403, 'forbidden', 'Not allowed'));
    fireEvent.change(limit(), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(limit().value).toBe('5');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('follows the company when it changes', () => {
    const company = makeCompany({ attachmentQuotaBytes: 100 * MB });
    const { rerender } = render(
      <ToastProvider>
        <StorageQuotaCard company={company} onChanged={() => {}} />
      </ToastProvider>,
    );
    expect(limit().value).toBe('100');
    rerender(
      <ToastProvider>
        <StorageQuotaCard company={{ ...company, attachmentQuotaBytes: 200 * MB }} onChanged={() => {}} />
      </ToastProvider>,
    );
    expect(limit().value).toBe('200');
  });
});
