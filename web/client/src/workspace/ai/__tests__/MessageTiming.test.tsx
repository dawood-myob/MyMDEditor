import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../ui/Toast';
import { MessageView, type MessageViewProps } from '../MessageView';

const view = (p: MessageViewProps) => (
  <ToastProvider>
    <MessageView {...p} />
  </ToastProvider>
);

const base = (over: Partial<MessageViewProps> = {}): MessageViewProps => ({
  message: { id: 'a', role: 'assistant', content: 'Hello there', createdAt: 1, provider: 'shared', model: 'qwen4' },
  isLast: true,
  streaming: false,
  canApply: false,
  applyBlockedReason: null,
  docText: '',
  providerLabel: (id) => (id === 'shared' ? "Dawood's model" : (id ?? '')),
  onApply: vi.fn(),
  onCopyEdit: vi.fn(),
  onDismiss: vi.fn(),
  onCopyMessage: vi.fn(),
  onRegenerate: vi.fn(),
  onStop: vi.fn(),
  onContinue: vi.fn(),
  ...over,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('MessageView timing', () => {
  it('shows how long the answer took', () => {
    render(view(base({ message: { ...base().message, timing: { totalMs: 12_400, firstMs: 1100, tokens: 482 } } })));
    expect(screen.getByTestId('ai-timing')).toHaveTextContent('12.4s · first word 1.1s · 482 tokens');
    expect(screen.getByText("Dawood's model · qwen4")).toBeInTheDocument();
  });

  it('shows the wait even when the request failed', () => {
    const message = { ...base().message, content: '', error: { code: 'ai_stalled', message: 'The model stopped answering.' }, timing: { totalMs: 180_000, firstMs: null, tokens: null } };
    render(view(base({ message })));
    expect(screen.getByTestId('ai-timing')).toHaveTextContent('180.0s');
    expect(screen.getByRole('alert')).toHaveTextContent('The model stopped answering.');
  });

  it('hides the chip while streaming and warns about slow model start only for the shared model', () => {
    vi.useFakeTimers();
    const streaming = { ...base().message, content: '' };
    const { rerender } = render(view(base({ message: streaming, streaming: true })));
    expect(screen.queryByTestId('ai-timing')).toBeNull();
    expect(screen.queryByText(/Waiting for the model to start/)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(8100);
    });
    expect(screen.getByText(/Waiting for the model to start/)).toBeInTheDocument();

    rerender(view(base({ message: { ...streaming, provider: 'openai' }, streaming: true })));
    expect(screen.queryByText(/Waiting for the model to start/)).toBeNull();
  });
});
