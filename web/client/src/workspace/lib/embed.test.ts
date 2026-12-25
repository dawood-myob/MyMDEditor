import { describe, expect, it } from 'vitest';
import { enhanceEmbeds, isAttachmentPath, normalizeEmbedUrl, parseEmbed, parseMedia, patchContent } from './embed';
import { renderMarkdown } from './markdown';

describe('normalizeEmbedUrl', () => {
  it('rewrites share links to embeddable addresses', () => {
    expect(normalizeEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'app.test')?.src).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(normalizeEmbedUrl('https://youtu.be/dQw4w9WgXcQ?t=4', 'app.test')?.src).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(normalizeEmbedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ', 'app.test')?.src).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(normalizeEmbedUrl('https://vimeo.com/123456789', 'app.test')?.src).toBe('https://player.vimeo.com/video/123456789');
    expect(normalizeEmbedUrl('https://www.loom.com/share/abcdef1234567890', 'app.test')?.src).toBe('https://www.loom.com/embed/abcdef1234567890');
  });

  it('keeps other https addresses', () => {
    expect(normalizeEmbedUrl('https://example.com/a?b=1', 'app.test')).toEqual({ src: 'https://example.com/a?b=1', host: 'example.com' });
  });

  it.each([
    'http://example.com',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://user:pw@example.com/',
    'https://app.test/api/documents',
    'not a url',
    'https://',
    '',
  ])('rejects %s', (raw) => {
    expect(normalizeEmbedUrl(raw, 'app.test')).toBeNull();
  });
});

describe('parseEmbed', () => {
  it('reads the directive with and without a title', () => {
    expect(parseEmbed('@[embed](https://example.com/x)', 'app.test')).toEqual({ src: 'https://example.com/x', host: 'example.com', title: '' });
    expect(parseEmbed('@[iframe](https://example.com/x "My frame")', 'app.test')?.title).toBe('My frame');
  });

  it('reads only src and title from a pasted iframe snippet', () => {
    const html = '<iframe width="560" src="https://www.youtube.com/embed/dQw4w9WgXcQ?si=a&amp;b=1" title="Demo" onload="alert(1)" srcdoc="x"></iframe>';
    const spec = parseEmbed(html, 'app.test');
    expect(spec?.src).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(spec?.title).toBe('Demo');
  });

  it('rejects snippets without a closing tag, trailing content or unsafe addresses', () => {
    expect(parseEmbed('<iframe src="https://example.com">', 'app.test')).toBeNull();
    expect(parseEmbed('<iframe src="https://example.com"></iframe><script>x</script>', 'app.test')).toBeNull();
    expect(parseEmbed('<iframe src="javascript:alert(1)"></iframe>', 'app.test')).toBeNull();
    expect(parseEmbed('@[embed](https://)', 'app.test')).toBeNull();
    expect(parseEmbed('plain text', 'app.test')).toBeNull();
  });
});

describe('embeds in markdown', () => {
  it('renders an inert placeholder with a fallback link, never an iframe', () => {
    const html = renderMarkdown('Before\n\n@[embed](https://example.com/x "Demo")\n\nAfter');
    expect(html).toContain('class="mdhub-embed"');
    expect(html).toContain('data-embed-src="https://example.com/x"');
    expect(html).toContain('>Demo</a>');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('<p');
  });

  it('turns a multi-line iframe snippet into one placeholder', () => {
    const html = renderMarkdown('<iframe\n  src="https://example.com/x"\n  title="T"></iframe>\n\ntext');
    expect(html).toContain('data-embed-src="https://example.com/x"');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('text');
  });

  it('leaves unsafe or unfinished embeds as ordinary text', () => {
    for (const src of ['@[embed](javascript:alert(1))', '@[embed](http://example.com)', '<iframe src="https://example.com"></iframe> trailing']) {
      const html = renderMarkdown(src);
      expect(html).not.toContain('mdhub-embed');
      expect(html).not.toContain('<iframe');
    }
  });

  it('does not treat embeds in code blocks as embeds', () => {
    expect(renderMarkdown('```\n@[embed](https://example.com)\n```')).not.toContain('mdhub-embed');
  });

  it('keeps attachment links safe for opening in a new tab', () => {
    const html = renderMarkdown('[report.pdf](/api/attachments/abc/report.pdf)');
    expect(html).toContain('href="/api/attachments/abc/report.pdf"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('noopener');
  });

  it('renders uploaded images inline', () => {
    expect(renderMarkdown('![Screenshot](/api/attachments/abc/shot.png)')).toContain('<img src="/api/attachments/abc/shot.png"');
  });

  it('shows the markdown line that the API and MCP uploads return', () => {
    const url = '/api/attachments/0b8f6a52-6c1e-4b7e-9d53-0f2f4f5c1a11';
    expect(renderMarkdown(`# Owl\n\n![owl.png](${url})\n`)).toContain(`<img src="${url}" alt="owl.png"`);
    expect(renderMarkdown(`[notes.pdf](${url})`)).toContain(`href="${url}"`);
    expect(renderMarkdown(`@[audio](${url})`)).toContain(`data-embed-kind="audio" data-embed-src="${url}"`);
  });
});

describe('enhanceEmbeds / patchContent', () => {
  const page = (embed: string) => renderMarkdown(`# T\n\n${embed}\n\nend`);

  it('hydrates placeholders into sandboxed iframes with a fallback link', () => {
    const root = document.createElement('div');
    root.innerHTML = page('@[embed](https://example.com/x "Demo")');
    enhanceEmbeds(root);
    const frame = root.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe('https://example.com/x');
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-top-navigation');
    expect(frame.title).toBe('Demo');
    expect(frame.referrerPolicy).toBe('no-referrer');
    expect(root.querySelector('.mdhub-embed-caption a')?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('refuses to hydrate a tampered placeholder', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="mdhub-embed" data-embed-src="javascript:alert(1)"></div>';
    enhanceEmbeds(root);
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('keeps live frames untouched when other blocks change', () => {
    const root = document.createElement('div');
    const first = page('@[embed](https://example.com/x)');
    patchContent(root, first);
    enhanceEmbeds(root);
    const frame = root.querySelector('iframe');
    expect(frame).not.toBeNull();

    // only the trailing paragraph changes (the embed's line numbers stay the same)
    patchContent(root, first.replace('end', 'the end'));
    enhanceEmbeds(root);
    expect(root.querySelector('iframe')).toBe(frame);
    expect(root.textContent).toContain('the end');
  });

  it('replaces a frame whose address changed', () => {
    const root = document.createElement('div');
    patchContent(root, page('@[embed](https://example.com/x)'));
    enhanceEmbeds(root);
    patchContent(root, page('@[embed](https://example.com/y)'));
    enhanceEmbeds(root);
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
    expect(root.querySelector('iframe')!.getAttribute('src')).toBe('https://example.com/y');
  });

  it('removes the frame when the embed is deleted', () => {
    const root = document.createElement('div');
    patchContent(root, page('@[embed](https://example.com/x)'));
    enhanceEmbeds(root);
    patchContent(root, renderMarkdown('# T\n\nend'));
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.innerHTML).toBe(renderMarkdown('# T\n\nend'));
  });
});

const ID = '3f2b8c1e-5a4d-4e8f-9b1a-0c2d3e4f5a6b';

describe('isAttachmentPath / parseMedia', () => {
  it('accepts only this app\'s attachment paths', () => {
    expect(isAttachmentPath(`/api/attachments/${ID}`)).toBe(true);
    expect(isAttachmentPath(`/api/attachments/${ID}/song%20one.mp3`)).toBe(true);
    for (const bad of [
      'https://evil.test/a.mp3',
      '//evil.test/a.mp3',
      `/api/attachments/${ID}/../../secret`,
      `/api/attachments/${ID}/%2E%2E`,
      `/api/attachments/${ID}//x`,
      `/api/attachments/${ID}/x?y=1`,
      `/api/attachments/${ID}/x#frag`,
      '/api/attachments/short',
      '/api/admin/attachments/' + ID,
      'javascript:alert(1)',
      '',
    ]) {
      expect(isAttachmentPath(bad), bad).toBe(false);
    }
  });

  it('reads audio and video directives with an optional title', () => {
    expect(parseMedia(`@[audio](/api/attachments/${ID}/a.mp3 "Podcast")`)).toEqual({ kind: 'audio', src: `/api/attachments/${ID}/a.mp3`, title: 'Podcast' });
    expect(parseMedia(`@[VIDEO](/api/attachments/${ID}/a.mp4)`)).toEqual({ kind: 'video', src: `/api/attachments/${ID}/a.mp4`, title: '' });
  });

  it('rejects external addresses and malformed directives', () => {
    expect(parseMedia('@[video](https://example.com/a.mp4)')).toBeNull();
    expect(parseMedia('@[audio](javascript:alert(1))')).toBeNull();
    expect(parseMedia(`@[audio](/api/attachments/${ID}/a.mp3`)).toBeNull();
    expect(parseMedia(`@[audio] (/api/attachments/${ID})`)).toBeNull();
    expect(parseMedia(`@[audio](/api/attachments/${ID}) trailing`)).toBeNull();
  });
});

describe('media in markdown', () => {
  const url = `/api/attachments/${ID}/clip.mp4`;

  it('renders an inert placeholder with a download link', () => {
    const html = renderMarkdown(`Before\n\n@[video](${url} "Clip <b>")\n\nAfter`);
    expect(html).toContain('class="mdhub-embed mdhub-media"');
    expect(html).toContain('data-embed-kind="video"');
    expect(html).toContain(`data-embed-src="${url}"`);
    expect(html).toMatch(new RegExp(`<a href="${url}"[^>]*>Clip &lt;b&gt;</a>`));
    expect(html).not.toMatch(/<(video|audio|iframe)/i);
  });

  it('does not render external or unsafe media', () => {
    for (const src of ['@[video](https://example.com/a.mp4)', '@[audio](//evil.test/a.mp3)', `@[audio](/api/attachments/${ID}/..%2f..%2fx)`]) {
      expect(renderMarkdown(src), src).not.toContain('mdhub-embed');
    }
  });

  it('needs its own paragraph', () => {
    expect(renderMarkdown(`text\n@[audio](/api/attachments/${ID}/a.mp3)`)).not.toContain('mdhub-embed');
  });

  it('becomes a native player and keeps a fallback link', () => {
    const root = document.createElement('div');
    patchContent(root, renderMarkdown(`@[audio](/api/attachments/${ID}/a.mp3 "Talk")\n\n@[video](${url})`));
    enhanceEmbeds(root);
    const audio = root.querySelector('audio')!;
    expect(audio.getAttribute('src')).toBe(`/api/attachments/${ID}/a.mp3`);
    expect(audio.controls).toBe(true);
    expect(audio.getAttribute('aria-label')).toBe('Talk');
    expect(root.querySelector('video')!.getAttribute('src')).toBe(url);
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.querySelectorAll('.mdhub-embed-caption a')).toHaveLength(2);
  });

  it('never plays a tampered address', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="mdhub-embed mdhub-media" data-embed-kind="video" data-embed-src="https://evil.test/a.mp4"></div>';
    enhanceEmbeds(root);
    expect(root.querySelector('video')).toBeNull();
  });

  it('keeps a playing element when only the text below changes', () => {
    const root = document.createElement('div');
    const page = (tail: string) => renderMarkdown(`# T\n\n@[audio](/api/attachments/${ID}/a.mp3)\n\n${tail}`);
    patchContent(root, page('one'));
    enhanceEmbeds(root);
    const player = root.querySelector('audio')!;
    patchContent(root, page('two'));
    enhanceEmbeds(root);
    expect(root.querySelector('audio')).toBe(player);
  });
});
