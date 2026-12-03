import DOMPurify from 'dompurify';

type MermaidApi = typeof import('mermaid').default;

const MAX_SOURCE = 20_000;
const MAX_CACHE = 60;

let loader: Promise<MermaidApi> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;
/** Rendered SVG by theme + source, so an unchanged diagram is re-inserted instantly when the preview re-renders. */
const cache = new Map<string, string>();

const currentTheme = (): 'dark' | 'default' => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default');
const cacheKey = (source: string): string => `${currentTheme()}\n${source}`;

function loadMermaid(): Promise<MermaidApi> {
  loader ??= import('mermaid').then((m) => m.default).catch((err: unknown) => {
    loader = null;
    throw err;
  });
  return loader;
}

function remember(key: string, svg: string): void {
  cache.delete(key);
  cache.set(key, svg);
  if (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
}

function sanitizeSvg(svg: string): string {
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['style'],
    FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed', 'form'],
  });
}

async function renderSvg(source: string): Promise<string> {
  const mermaid = await loadMermaid();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: currentTheme(),
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    fontFamily: 'inherit',
  });
  const id = `mdhub-mermaid-${++seq}`;
  try {
    const { svg } = await mermaid.render(id, source);
    return sanitizeSvg(svg);
  } finally {
    // mermaid leaves a scratch element behind when it fails
    document.getElementById(`d${id}`)?.remove();
    document.getElementById(id)?.remove();
  }
}

function showDiagram(figure: HTMLElement, svg: string): void {
  figure.classList.remove('is-pending', 'is-error');
  figure.innerHTML = svg;
}

function showError(figure: HTMLElement, source: string, error: unknown): void {
  const message = error instanceof Error ? error.message.split('\n')[0] : 'The diagram could not be drawn.';
  figure.classList.remove('is-pending');
  figure.classList.add('is-error');
  figure.replaceChildren();
  const note = document.createElement('p');
  note.className = 'mdhub-diagram__error';
  note.textContent = `Diagram error: ${message}`;
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  code.textContent = source;
  pre.append(code);
  figure.append(note, pre);
}

/**
 * Replaces every ```mermaid code block under `root` with a rendered diagram. Cached diagrams are drawn synchronously;
 * the rest are drawn one at a time in the background, and `onChange` fires after each one changes the layout.
 */
export function enhanceDiagrams(root: HTMLElement, onChange: () => void): void {
  const blocks = root.querySelectorAll<HTMLElement>('pre > code.language-mermaid');
  for (const code of Array.from(blocks)) {
    const pre = code.parentElement;
    const source = (code.textContent ?? '').trim();
    if (!pre || source === '' || source.length > MAX_SOURCE) {
      continue;
    }

    const figure = document.createElement('figure');
    figure.className = 'mdhub-diagram';
    figure.setAttribute('role', 'img');
    figure.setAttribute('aria-label', 'Diagram');
    const line = pre.getAttribute('data-line');
    if (line !== null) {
      figure.setAttribute('data-line', line);
    }

    pre.replaceWith(figure);

    const key = cacheKey(source);
    const hit = cache.get(key);
    if (hit !== undefined) {
      showDiagram(figure, hit);
      continue;
    }

    figure.classList.add('is-pending');
    figure.textContent = 'Drawing diagram…';
    queue = queue.then(async () => {
      if (!figure.isConnected) {
        return; // replaced by a newer render while waiting
      }

      try {
        const svg = await renderSvg(source);
        remember(key, svg);
        if (figure.isConnected) {
          showDiagram(figure, svg);
          onChange();
        }
      } catch (err) {
        if (figure.isConnected) {
          showError(figure, source, err);
          onChange();
        }
      }
    });
  }
}

/** For tests. */
export function resetDiagramCache(): void {
  cache.clear();
  loader = null;
  queue = Promise.resolve();
}
