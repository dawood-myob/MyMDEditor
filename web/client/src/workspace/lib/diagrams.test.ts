import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const render = vi.fn();
const initialize = vi.fn();
vi.mock('mermaid', () => ({ default: { initialize, render } }));

const { enhanceDiagrams, resetDiagramCache } = await import('./diagrams');

const html = (code: string, lang = 'mermaid') => `<pre data-line="4" class="hljs"><code class="hljs language-${lang}">${code}</code></pre>`;

function mount(markup: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = markup;
  document.body.append(root);
  return root;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  resetDiagramCache();
  render.mockReset();
  initialize.mockReset();
  document.documentElement.dataset.theme = 'light';
});
afterEach(() => document.body.replaceChildren());

describe('enhanceDiagrams', () => {
  it('replaces a mermaid block with the rendered diagram and keeps the source line', async () => {
    render.mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><g><text>Hi</text></g></svg>' });
    const root = mount(html('flowchart LR\n A--&gt;B'));
    const onChange = vi.fn();
    enhanceDiagrams(root, onChange);

    const figure = root.querySelector('figure.mdhub-diagram')!;
    expect(figure).not.toBeNull();
    expect(figure.getAttribute('data-line')).toBe('4');
    expect(figure.classList.contains('is-pending')).toBe(true);
    expect(root.querySelector('pre')).toBeNull();

    await flush();
    expect(figure.querySelector('svg')).not.toBeNull();
    expect(figure.classList.contains('is-pending')).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0][1]).toBe('flowchart LR\n A-->B');
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict', theme: 'default' }));
  });

  it('draws an unchanged diagram synchronously from the cache on the next render', async () => {
    render.mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>x</text></svg>' });
    enhanceDiagrams(mount(html('graph TD; A-->B')), vi.fn());
    await flush();

    const again = mount(html('graph TD; A--&gt;B'));
    enhanceDiagrams(again, vi.fn());
    expect(again.querySelector('figure svg')).not.toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('uses the dark theme and does not share cache entries between themes', async () => {
    render.mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
    enhanceDiagrams(mount(html('graph TD; A-->B')), vi.fn());
    await flush();

    document.documentElement.dataset.theme = 'dark';
    const dark = mount(html('graph TD; A-->B'));
    enhanceDiagrams(dark, vi.fn());
    expect(dark.querySelector('figure')!.classList.contains('is-pending')).toBe(true);
    await flush();
    expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' }));
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('shows the error and the source when the diagram is invalid', async () => {
    render.mockRejectedValue(new Error('Parse error on line 2\nmore detail'));
    const root = mount(html('flowchart ???'));
    const onChange = vi.fn();
    enhanceDiagrams(root, onChange);
    await flush();

    const figure = root.querySelector('figure')!;
    expect(figure.classList.contains('is-error')).toBe(true);
    expect(figure.querySelector('.mdhub-diagram__error')!.textContent).toBe('Diagram error: Parse error on line 2');
    expect(figure.querySelector('pre code')!.textContent).toBe('flowchart ???');
    expect(onChange).toHaveBeenCalled();
  });

  it('strips scripts and event handlers from the generated SVG', async () => {
    render.mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><text onclick="x()">ok</text></svg>',
    });
    const root = mount(html('graph TD; A-->B'));
    enhanceDiagrams(root, vi.fn());
    await flush();

    const out = root.querySelector('figure')!.innerHTML;
    expect(out).toContain('ok');
    expect(out).not.toMatch(/script|onload|onclick|foreignObject/i);
  });

  it('leaves other code blocks and empty diagrams alone', () => {
    const root = mount(html('console.log(1)', 'js') + html('   '));
    enhanceDiagrams(root, vi.fn());
    expect(root.querySelectorAll('pre').length).toBe(2);
    expect(root.querySelector('figure')).toBeNull();
    expect(render).not.toHaveBeenCalled();
  });

  it('skips drawing blocks that were replaced while waiting in the queue', async () => {
    let release: (v: { svg: string }) => void = () => undefined;
    render.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    render.mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });

    const root = mount(html('graph TD; A-->B') + html('graph TD; C-->D'));
    enhanceDiagrams(root, vi.fn());
    await flush(); // the first diagram is now being drawn, the second is waiting
    root.replaceChildren(); // a newer preview render replaced the content
    release({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
    await flush();
    await flush();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('draws several diagrams one after another', async () => {
    render.mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
    const root = mount(html('graph TD; A-->B') + html('graph TD; C-->D'));
    enhanceDiagrams(root, vi.fn());
    await flush();
    await flush();
    expect(root.querySelectorAll('figure svg').length).toBe(2);
    expect(render.mock.calls[0][0]).not.toBe(render.mock.calls[1][0]);
  });
});
