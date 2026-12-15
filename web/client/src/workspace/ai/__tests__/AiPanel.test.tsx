import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiStatus } from '../../../api/types';
import { makeUser } from '../../../app/test-utils';
import { WorkspaceBus } from '../../state/bus';
import { DialogProvider } from '../../ui/Dialogs';
import { ToastProvider } from '../../ui/Toast';
import AiPanel from '../AiPanel';

const h = vi.hoisted(() => ({ ws: null as unknown, status: null as unknown }));

vi.mock('../../state/WorkspaceContext', () => ({ useWorkspace: () => h.ws }));
vi.mock('../AiStatusContext', () => ({
  useAiStatus: () => ({ status: h.status, loading: false, refresh: async () => {} }),
}));

const readyStatus = (over: Partial<AiStatus> = {}): AiStatus => ({
  available: true,
  source: 'own',
  reason: null,
  defaultProvider: 'openai',
  providers: [{ provider: 'openai', label: 'OpenAI', model: 'gpt-4.1' }],
  canConfigure: false,
  ...over,
});

function setup(role: 'admin' | 'editor' | 'viewer', status: AiStatus) {
  const user = makeUser(role);
  h.ws = {
    user,
    canEdit: role !== 'viewer',
    documentId: null,
    bus: new WorkspaceBus(),
    collab: { session: null, synced: false, everSynced: false },
  };
  h.status = status;
  return render(
    <MemoryRouter>
      <ToastProvider>
        <DialogProvider>
          <AiPanel />
        </DialogProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

interface Controlled {
  push: (s: string) => void;
  end: () => void;
  signal: () => AbortSignal | undefined;
  body: () => Record<string, unknown>;
}

/** fetch mock whose SSE body is driven by the test; aborting rejects the read like a real fetch. */
function controlledStream(): Controlled {
  const enc = new TextEncoder();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  let signal: AbortSignal | undefined;
  let body: Record<string, unknown> = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      body = JSON.parse(String(init.body));
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          ctrl = c;
          signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }),
  );
  return {
    push: (s) => ctrl.enqueue(enc.encode(s)),
    end: () => ctrl.close(),
    signal: () => signal,
    body: () => body,
  };
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

async function ask(text: string) {
  const box = screen.getByLabelText('Message to the AI Assistant');
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AiPanel', () => {
  it('shows a setup link to admins when AI is not available', () => {
    setup('admin', readyStatus({ available: false, providers: [], canConfigure: true }));
    expect(screen.getByTestId('ai-unavailable')).toHaveTextContent("AI isn't set up for your company yet");
    expect(screen.getByRole('link', { name: /Set up the AI Assistant/ })).toHaveAttribute('href', '/admin/ai');
  });

  it('asks other roles to contact their admin', () => {
    setup('editor', readyStatus({ available: false, providers: [], canConfigure: false }));
    expect(screen.getByTestId('ai-unavailable')).toHaveTextContent('Ask your company admin to enable it');
    expect(screen.queryByRole('link', { name: /Set up/ })).toBeNull();
  });

  it('streams the answer into an assistant bubble and posts the expected request', async () => {
    const s = controlledStream();
    setup('editor', readyStatus());
    expect(screen.getByTestId('ai-intro')).toBeInTheDocument();
    await ask('Write a haiku');

    await waitFor(() => expect(s.signal()).toBeDefined());
    expect(screen.getByTestId('ai-msg-user')).toHaveTextContent('Write a haiku');
    await act(async () => {
      s.push(sse('meta', { provider: 'openai', model: 'gpt-4.1' }));
      s.push(sse('delta', { text: 'Hello ' }));
      s.push(sse('delta', { text: 'world' }));
    });
    await waitFor(() => expect(screen.getByTestId('ai-msg-assistant')).toHaveTextContent('Hello world'));
    expect(screen.getByLabelText('Stop generating')).toBeInTheDocument();

    await act(async () => {
      s.push(sse('done', {}));
      s.end();
    });
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());
    expect(s.body()).toMatchObject({ action: 'custom', provider: 'openai' });
    expect((s.body().messages as { role: string; content: string }[]).at(-1)).toEqual({ role: 'user', content: 'Write a haiku' });
    expect(s.body()).not.toHaveProperty('documentId');
  });

  it('Stop aborts the request and keeps the partial text', async () => {
    const s = controlledStream();
    setup('editor', readyStatus());
    await ask('Long answer please');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('delta', { text: 'Partial' }));
    });
    await waitFor(() => expect(screen.getByTestId('ai-msg-assistant')).toHaveTextContent('Partial'));

    fireEvent.click(screen.getByLabelText('Stop generating'));
    expect(s.signal()!.aborted).toBe(true);
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());
    expect(screen.getByTestId('ai-msg-assistant')).toHaveTextContent('Partial');
  });

  it('shows elapsed time and a Stop button while waiting for the first word, and Stop cancels the request', async () => {
    const s = controlledStream();
    setup('editor', readyStatus());
    await ask('Hello?');
    await waitFor(() => expect(s.signal()).toBeDefined());
    const thinking = await screen.findByRole('status', { name: 'The AI is thinking' });
    expect(thinking).toHaveTextContent(/\d+s/);
    fireEvent.click(within(thinking).getByRole('button', { name: /Stop/ }));
    expect(s.signal()!.aborted).toBe(true);
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());
    expect(screen.queryByRole('status', { name: 'The AI is thinking' })).toBeNull();
  });

  it('never leaves a cut-off edit stuck on "Drafting changes", and Continue finishes it in the same message', async () => {
    const s = controlledStream();
    setup('editor', readyStatus());
    await ask('Write the whole doc');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('delta', { text: 'Sure.\n<mdhub_edit scope="insert">\n## Part one\n\nHalf of the te' }));
    });
    expect(await screen.findByLabelText('Drafting changes')).toBeInTheDocument();
    await act(async () => {
      s.push(sse('done', { truncated: true }));
      s.end();
    });
    const cut = await screen.findByTestId('ai-cutoff');
    expect(cut).toHaveTextContent('Cut off at the length limit');
    expect(screen.queryByLabelText('Drafting changes')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Insert at cursor' })).toBeNull();

    const second = controlledStream();
    fireEvent.click(within(cut).getByRole('button', { name: /Continue/ }));
    await waitFor(() => expect(second.signal()).toBeDefined());
    const sent = second.body().messages as { role: string; content: string }[];
    expect(sent.at(-2)).toMatchObject({ role: 'assistant' });
    expect(sent.at(-2)!.content).toContain('Half of the te');
    expect(sent.at(-1)!.role).toBe('user');
    await act(async () => {
      second.push(sse('delta', { text: 'xt\n</mdhub_edit>' }));
      second.push(sse('done', {}));
      second.end();
    });
    await screen.findByTestId('ai-proposal');
    expect(screen.queryByTestId('ai-cutoff')).toBeNull();
    expect(screen.getAllByTestId('ai-msg-assistant')).toHaveLength(1);
    expect(screen.getAllByTestId('ai-msg-user')).toHaveLength(1);
  });

  it('offers Continue when plain text hits the length limit', async () => {
    const s = controlledStream();
    setup('editor', readyStatus());
    await ask('Essay');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('delta', { text: 'First paragraph and then' }));
      s.push(sse('done', { truncated: true }));
      s.end();
    });
    const banner = (await screen.findByText(/reached the length limit/)).closest('.ai-cutoff-banner') as HTMLElement;
    expect(within(banner).getByRole('button', { name: /Continue/ })).toBeInTheDocument();
  });

  it('Escape stops a running response', async () => {
    const s = controlledStream();
    setup('editor', readyStatus());
    await ask('Hi');
    await waitFor(() => expect(s.signal()).toBeDefined());
    fireEvent.keyDown(screen.getByLabelText('Message to the AI Assistant'), { key: 'Escape' });
    expect(s.signal()!.aborted).toBe(true);
  });

  const proposal = 'Here you go.\n<mdhub_edit scope="insert">\n## New section\n\nText\n</mdhub_edit>';

  async function withProposal(role: 'editor' | 'viewer') {
    const s = controlledStream();
    setup(role, readyStatus());
    await ask('Add a section');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('delta', { text: proposal }));
      s.push(sse('done', {}));
      s.end();
    });
    await screen.findByTestId('ai-proposal');
  }

  it('offers Insert/Append plus Copy and Dismiss on a proposal to editors', async () => {
    await withProposal('editor');
    expect(screen.getByRole('button', { name: 'Insert at cursor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Append' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('ai-proposal')).toBeNull();
  });

  it('hides Apply (and insert actions) for viewers but keeps Copy', async () => {
    await withProposal('viewer');
    expect(screen.getByText(/Read-only access/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Insert at cursor' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Append' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('turns an ai_not_configured conflict into the empty state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: 'conflict', message: 'x', details: { reason: 'ai_not_configured' } } }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    setup('editor', readyStatus());
    await ask('hello');
    expect(await screen.findByTestId('ai-unavailable')).toBeInTheDocument();
  });

  it('shows a readable error row with a retry for rate limits', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'slow' } }), { status: 429, headers: { 'content-type': 'application/json' } }),
      ),
    );
    setup('editor', readyStatus());
    await ask('hello');
    expect(await screen.findByText(/slow down/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('restores the saved conversation after a remount', async () => {
    const s = controlledStream();
    const first = setup('editor', readyStatus());
    await ask('Remember me');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('delta', { text: 'Sure.' }));
      s.push(sse('done', {}));
      s.end();
    });
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());
    first.unmount();

    setup('editor', readyStatus());
    expect(screen.getByTestId('ai-msg-user')).toHaveTextContent('Remember me');
    expect(screen.getByTestId('ai-msg-assistant')).toHaveTextContent('Sure.');
    expect(Object.keys(localStorage).some((k) => k.startsWith('mdhub.ai.chat.v1.editor-id.'))).toBe(true);
  });
});

describe('AiPanel web access', () => {
  const withSearch = () => readyStatus({ web: { reading: true, search: { provider: 'tavily', label: 'Tavily' } } });
  const toggle = () => screen.getByRole('button', { name: 'Search the web' });

  it('hides the Search the web switch when no search service is set up (or the server does not know about it)', () => {
    setup('editor', readyStatus());
    expect(screen.queryByRole('button', { name: 'Search the web' })).toBeNull();
    cleanup();
    setup('editor', readyStatus({ web: { reading: true, search: null } }));
    expect(screen.queryByRole('button', { name: 'Search the web' })).toBeNull();
  });

  it('does not ask for a web search unless the switch is on, and only for free-form questions', async () => {
    const s = controlledStream();
    setup('editor', withSearch());
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
    await ask('What is the latest Node.js version');
    await waitFor(() => expect(s.signal()).toBeDefined());
    expect(s.body()).not.toHaveProperty('webSearch');
    await act(async () => {
      s.push(sse('done', {}));
      s.end();
    });
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());

    const s2 = controlledStream();
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    await ask('What is the latest Node.js version');
    await waitFor(() => expect(s2.signal()).toBeDefined());
    expect(s2.body()).toMatchObject({ action: 'custom', webSearch: true });
  });

  it('is not remembered between sessions, because every search shares the question with a third party', () => {
    setup('editor', withSearch());
    fireEvent.click(toggle());
    cleanup();
    setup('editor', withSearch());
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows what is happening, then the sources and anything that could not be read', async () => {
    const s = controlledStream();
    setup('editor', withSearch());
    await ask('Write about https://tunely.example/product and https://down.example/x');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('meta', { provider: 'openai', model: 'gpt-4.1' }));
      s.push(sse('web', { reading: 2, searching: false }));
    });
    expect(await screen.findByText('Reading 2 links…')).toBeInTheDocument();

    await act(async () => {
      s.push(
        sse('sources', {
          sources: [
            { kind: 'page', title: 'Tunely', url: 'https://www.tunely.example/product' },
            { kind: 'page', title: 'Bad', url: 'javascript:alert(1)' },
          ],
          failures: [{ url: 'https://down.example/x', reason: 'The page was not found (404).' }],
          query: null,
        }),
      );
      s.push(sse('delta', { text: 'Here is the page.' }));
    });
    const web = await screen.findByTestId('ai-web');
    const link = within(web).getByRole('link', { name: /Tunely/ });
    expect(link).toHaveAttribute('href', 'https://www.tunely.example/product');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(within(web).queryByText(/javascript/)).toBeNull();
    expect(web).toHaveTextContent('Could not read https://down.example/x: The page was not found (404).');
    expect(screen.queryByText('Reading 2 links…')).toBeNull();

    await act(async () => {
      s.push(sse('done', {}));
      s.end();
    });
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());
    expect(screen.getByTestId('ai-msg-assistant')).toHaveTextContent('Here is the page.');
  });

  it('labels web search results and search failures, and keeps them after a remount', async () => {
    const s = controlledStream();
    const first = setup('editor', withSearch());
    fireEvent.click(toggle());
    await ask('Compare the top three static site generators');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('web', { reading: 0, searching: true }));
    });
    expect(await screen.findByText('Searching the web…')).toBeInTheDocument();
    await act(async () => {
      s.push(
        sse('sources', {
          sources: [{ kind: 'search', title: 'Astro', url: 'https://astro.build/' }],
          failures: [{ url: 'web search', reason: 'The search returned no results.' }],
          query: 'Compare the top three static site generators',
        }),
      );
      s.push(sse('delta', { text: 'Answer.' }));
      s.push(sse('done', {}));
      s.end();
    });
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());
    expect(screen.getByRole('group', { name: 'Sources' })).toHaveTextContent('Web results');
    expect(screen.getByTestId('ai-web')).toHaveTextContent('Web search: The search returned no results.');
    first.unmount();

    setup('editor', withSearch());
    expect(screen.getByRole('link', { name: /Astro/ })).toHaveAttribute('href', 'https://astro.build/');
  });

  it('shows nothing extra when the server reports no web activity', async () => {
    const s = controlledStream();
    setup('editor', withSearch());
    await ask('Hello there my friend');
    await waitFor(() => expect(s.signal()).toBeDefined());
    await act(async () => {
      s.push(sse('delta', { text: 'Hi.' }));
      s.push(sse('done', {}));
      s.end();
    });
    await waitFor(() => expect(screen.getByLabelText('Send message')).toBeInTheDocument());
    expect(screen.queryByTestId('ai-web')).toBeNull();
  });
});
