import { useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react';
import { copyText } from '../../app/utils';
import { renderMarkdown } from '../lib/markdown';
import { useToast } from '../ui/Toast';

/**
 * Model output as markdown. It always goes through renderMarkdown (markdown-it with html: false + DOMPurify); links
 * open in a new tab and every code block gets a copy button.
 */
export function MarkdownView({ text, className = '' }: { text: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const html = useMemo(() => (text ? renderMarkdown(text) : ''), [text]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = html;
    el.querySelectorAll('a').forEach((a) => {
      const href = a.getAttribute('href') ?? '';
      if (/^https?:/i.test(href)) {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
      }
    });
    el.querySelectorAll('pre').forEach((pre) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-code-copy';
      btn.textContent = 'Copy';
      btn.setAttribute('aria-label', 'Copy code');
      pre.appendChild(btn);
    });
  }, [html]);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const btn = target.closest<HTMLButtonElement>('.ai-code-copy');
    if (btn) {
      const code = btn.closest('pre')?.querySelector('code')?.textContent ?? '';
      void copyText(code).then((ok) => {
        if (ok) {
          btn.textContent = 'Copied';
          window.setTimeout(() => {
            btn.textContent = 'Copy';
          }, 1500);
        } else {
          toast.error('Could not copy to the clipboard.');
        }
      });
      return;
    }

    const link = target.closest('a');
    if (link && !/^https?:/i.test(link.getAttribute('href') ?? '')) {
      // relative / anchor links in model output must never navigate the workspace
      e.preventDefault();
    }
  };

  return <div ref={ref} className={`mdhub-preview ai-md ${className}`} onClick={onClick} />;
}
