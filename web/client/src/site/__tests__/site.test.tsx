import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { BRAND } from '../../brand';
import { apiError, installFetch, makeCompany, makeUser, renderWithProviders } from '../../app/test-utils';
import reference from '../api-reference.json';
import { REQUEST_TEMPLATE } from '../RequestAccessPage';

vi.mock('../../workspace/WorkspacePage', () => ({ default: () => <div>Workspace stub</div> }));

const signedOut = () => ({ 'GET /api/auth/me': apiError(401, 'unauthorized', 'Not signed in') });
const signedIn = () => ({
  'GET /api/auth/me': { body: { user: makeUser('editor') } },
  'GET /api/platform/companies': { body: { companies: [makeCompany()] } },
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('public home page', () => {
  it('is shown at / to signed-out visitors with the call to action', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/' });
    expect(await screen.findByRole('heading', { level: 1, name: /living memory/i })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /request access/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', '/login');
    expect(screen.getByTestId('location')).toHaveTextContent('/');
  });

  it('sends signed-in users straight to their workspace', async () => {
    installFetch(signedIn());
    renderWithProviders(<App />, { route: '/' });
    expect(await screen.findByText('Workspace stub')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: /living memory/i })).not.toBeInTheDocument();
  });

  it('has a skip link and labelled landmarks', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/' });
    await screen.findByRole('heading', { level: 1, name: /living memory/i });
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
  });

  it('toggles the mobile menu and closes it with Escape', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/' });
    const button = await screen.findByRole('button', { name: 'Open menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Open menu' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows "Open workspace" instead of sign-in links when signed in on a public page', async () => {
    installFetch(signedIn());
    renderWithProviders(<App />, { route: '/about' });
    expect(await screen.findByRole('heading', { level: 1, name: /brain that remembers/i })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Open workspace' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });
});

describe('home page sections (How it works / Features)', () => {
  let scrolled: string[];
  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
  });

  it.each([
    ['How it works', '/home#how', 'how'],
    ['Features', '/home#features', 'features'],
  ])('%s opens the home page section for a signed-in user on another page', async (name, href, id) => {
    installFetch(signedIn());
    renderWithProviders(<App />, { route: '/how-to-use' });
    await screen.findByRole('heading', { level: 1, name: /quick tour/i });
    const link = screen.getAllByRole('link', { name }).find((a) => a.closest('header'))!;
    expect(link).toHaveAttribute('href', href);
    fireEvent.click(link);
    expect(await screen.findByRole('heading', { level: 1, name: /living memory/i })).toBeInTheDocument();
    expect(screen.queryByText('Workspace stub')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/home');
    await waitFor(() => expect(scrolled).toContain(id));
  });

  it('works the same for a signed-out visitor', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/developers' });
    await screen.findByRole('heading', { level: 1, name: /build on/i });
    fireEvent.click(screen.getAllByRole('link', { name: 'Features' }).find((a) => a.closest('header'))!);
    expect(await screen.findByRole('heading', { level: 1, name: /living memory/i })).toBeInTheDocument();
    await waitFor(() => expect(scrolled).toContain('features'));
  });

  it('keeps the landing sections reachable from the footer as well', async () => {
    installFetch(signedIn());
    renderWithProviders(<App />, { route: '/about' });
    await screen.findByRole('heading', { level: 1, name: /brain that remembers/i });
    const footer = screen.getByRole('contentinfo');
    expect(footer.querySelector('a[href="/home#how"]')).not.toBeNull();
    expect(footer.querySelector('a[href="/home#features"]')).not.toBeNull();
  });

  it('shows the home page at /home to signed-in users, with a way into the workspace', async () => {
    installFetch(signedIn());
    renderWithProviders(<App />, { route: '/home' });
    expect(await screen.findByRole('heading', { level: 1, name: /living memory/i })).toBeInTheDocument();
    expect(screen.queryByText('Workspace stub')).not.toBeInTheDocument();
    expect(document.getElementById('how')).not.toBeNull();
    expect(document.getElementById('features')).not.toBeNull();
    expect(screen.getAllByRole('link', { name: /Open workspace/ }).length).toBeGreaterThan(1);
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('keeps the sign-up buttons for signed-out visitors at /home', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/home' });
    await screen.findByRole('heading', { level: 1, name: /living memory/i });
    expect(screen.getAllByRole('link', { name: 'Sign in' }).length).toBeGreaterThan(1);
    expect(screen.queryByRole('link', { name: /Open workspace/ })).not.toBeInTheDocument();
  });
});

describe('public pages', () => {
  it.each([
    ['/about', /brain that remembers/i],
    ['/how-to-use', /quick tour/i],
    ['/developers', /build on/i],
    ['/privacy', /stay in your control/i],
    ['/terms', /simple, fair terms/i],
    ['/request-access', /get your team into/i],
  ])('%s renders its heading for signed-out visitors', async (route, heading) => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route });
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(route);
    expect(document.title).toContain(BRAND.name);
  });

  it('how-to-use has an in-page contents list pointing at real sections', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/how-to-use' });
    const toc = await screen.findByRole('navigation', { name: 'On this page' });
    const links = Array.from(toc.querySelectorAll('a'));
    expect(links.length).toBeGreaterThan(8);
    for (const a of links) {
      expect(document.getElementById(a.getAttribute('href')!.slice(1))).not.toBeNull();
    }
  });

  it('how-to-use lists every REST endpoint and MCP tool with an example', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/how-to-use' });
    const section = (await screen.findByRole('heading', { level: 2, name: 'API and MCP for agents and integrations' })).closest('section')!;
    expect(reference.rest.map((g) => g.tag)).toEqual(['Auth', 'Documents', 'Folders', 'Search', 'Versions', 'Attachments']);
    for (const g of reference.rest) {
      const group = within(section).getByRole('group', { name: `${g.tag} endpoints` });
      expect(g.endpoints.length).toBeGreaterThan(0);
      for (const e of g.endpoints) {
        const entry = within(group).getByText(`${e.method} ${e.path}`).closest('details')!;
        expect(entry).toHaveTextContent(e.summary);
        expect(entry.querySelector('pre')!.textContent).toContain(`"${window.location.origin}/api/v1/`);
      }
    }
    expect(reference.tools).toHaveLength(15);
    const tools = within(section).getByRole('group', { name: 'MCP tools' });
    for (const t of reference.tools) {
      const entry = within(tools).getByText(t.name, { selector: 'summary code' }).closest('details')!;
      expect(entry.querySelector('pre')!.textContent).toBe(`${t.name} ${t.example}`);
      for (const a of t.args) expect(within(entry).getByText(a.name, { selector: 'li code' })).toBeInTheDocument();
    }
    expect(section.textContent).not.toContain('{base}');
    expect(section).toHaveTextContent('30 minutes without use');
    expect(section).toHaveTextContent('8 hours');
    expect(section).toHaveTextContent('600 requests per minute');
    expect(section).toHaveTextContent('up to 25 MB per file');
    expect(within(section).getByRole('link', { name: '/api/v1/openapi.json' })).toHaveAttribute('href', '/api/v1/openapi.json');
    expect(section).toHaveTextContent(`${window.location.origin}/mcp`);
  });

  it('how-to-use explains pasting, attaching and embedding in the editor', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/how-to-use' });
    const section = (await screen.findByRole('heading', { level: 2, name: 'Images, files and embeds' })).closest('section')!;
    for (const text of ['Ctrl+V', 'Paste image from clipboard', 'Drag and drop', 'Attach file', 'Embed a web page or video', '25 MB']) expect(section).toHaveTextContent(text);
  });

  it('developer guide documents the token flow and the MCP address, and is reachable from the nav', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/developers' });
    await screen.findByRole('heading', { level: 1, name: /build on/i });
    expect(screen.getAllByText(/\/api\/v1\/oauth\/token/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\/mcp/).length).toBeGreaterThan(0);
    expect(screen.getByText(/30 minutes without use/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /^Developers/ }).length).toBeGreaterThan(0);
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    for (const a of Array.from(toc.querySelectorAll('a'))) {
      expect(document.getElementById(a.getAttribute('href')!.slice(1))).not.toBeNull();
    }
  });

  it('privacy page states the real retention period and links to terms', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/privacy' });
    await screen.findByRole('heading', { level: 1, name: /stay in your control/i });
    expect(screen.getByText(/deleted after 90 days/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /terms of use/i }).length).toBeGreaterThan(0);
  });

  it('unknown routes still show the not-found page', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/nope' });
    expect(await screen.findByText(/page not found|not found/i)).toBeInTheDocument();
  });
});

describe('request access', () => {
  it('links to the LinkedIn profile safely in a new tab', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/request-access' });
    await screen.findByRole('heading', { level: 1, name: /get your team into/i });
    const link = screen.getByRole('link', { name: /message on linkedin/i });
    expect(link).toHaveAttribute('href', BRAND.linkedIn);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');
  });

  it('copies the message template to the clipboard and confirms it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/request-access' });
    fireEvent.click(await screen.findByRole('button', { name: 'Copy message' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(REQUEST_TEMPLATE));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('copied');
  });

  it('falls back to selecting the text when the clipboard is blocked', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/request-access' });
    fireEvent.click(await screen.findByRole('button', { name: 'Copy message' }));
    expect(await screen.findByText(/copying was blocked/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Message template')).toHaveFocus();
  });
});

describe('sign-in page links', () => {
  it('offers a way back home and to request access', async () => {
    installFetch(signedOut());
    renderWithProviders(<App />, { route: '/login' });
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(screen.getByRole('link', { name: /request access/i })).toHaveAttribute('href', '/request-access');
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
  });
});
