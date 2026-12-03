import { describe, expect, it } from 'vitest';
import { appendToDocument, parseOutline, readSection, replaceSection } from '../src/modules/api/sections.js';

const DOC = ['# Title', 'intro', '', '## Setup', 'step one', '', '```', '# not a heading', '```', '', '## Usage', 'use it', '', '### Tips', 'tip', '', '## Setup', 'again', ''].join('\n');

describe('section helpers', () => {
  it('lists headings and ignores fenced code', () => {
    const o = parseOutline(DOC);
    expect(o.map((i) => `${i.level}:${i.title}`)).toEqual(['1:Title', '2:Setup', '2:Usage', '3:Tips', '2:Setup']);
    expect(o.map((i) => i.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it('reads a section up to the next heading of the same or higher level', () => {
    const s = readSection(DOC, { heading: 'Usage' });
    expect(s.text).toBe('## Usage\nuse it\n\n### Tips\ntip');
    expect(readSection(DOC, { heading: '### tips' }).text).toBe('### Tips\ntip');
  });

  it('rejects duplicate headings unless an index is given', () => {
    expect(() => readSection(DOC, { heading: 'Setup' })).toThrow(/index/);
    expect(readSection(DOC, { index: 4 }).text).toBe('## Setup\nagain');
  });

  it('reports a missing section and a missing reference', () => {
    expect(() => readSection(DOC, { heading: 'Nope' })).toThrow(/not found/i);
    expect(() => readSection(DOC, { index: 99 })).toThrow(/not found/i);
    expect(() => readSection(DOC, {})).toThrow();
  });

  it('replaces only the body under a heading', () => {
    const out = replaceSection(DOC, { heading: 'Usage' }, 'new body');
    expect(readSection(out, { heading: 'Usage' }).text).toBe('## Usage\n\nnew body');
    expect(out).toContain('# Title\nintro');
    expect(out).toContain('## Setup\nagain');
    expect(out).not.toContain('use it');
    expect(out).not.toContain('### Tips');
  });

  it('ignores a repeated heading so read, edit and write back does not duplicate it', () => {
    const read = readSection(DOC, { heading: 'Usage' }).text;
    const out = replaceSection(DOC, { heading: 'Usage' }, read.replace('use it', 'use it well'));
    expect(out.match(/^## Usage$/gm)).toHaveLength(1);
    expect(readSection(out, { heading: 'Usage' }).text).toBe('## Usage\n\nuse it well\n\n### Tips\ntip');
    expect(replaceSection(DOC, { heading: 'usage' }, '##   Usage  \n\nbody').match(/^## Usage$/gm)).toHaveLength(1);
  });

  it('keeps a leading heading that is a different heading or a different level', () => {
    expect(replaceSection(DOC, { heading: 'Usage' }, '### Usage\nsub')).toContain('## Usage\n\n### Usage\nsub');
    expect(replaceSection(DOC, { heading: 'Usage' }, '## Other\nx')).toContain('## Usage\n\n## Other\nx');
  });

  it('appends to the end of the document with one blank line', () => {
    expect(appendToDocument('# A\nx\n', 'more')).toBe('# A\nx\n\nmore\n');
    expect(appendToDocument('', 'first')).toBe('first\n');
    expect(appendToDocument('# A\n', '   ')).toBe('# A\n');
  });

  it('appends to the end of a section', () => {
    const out = appendToDocument('# A\na\n\n## B\nb\n\n## C\nc\n', 'extra', { heading: 'B' });
    expect(out).toBe('# A\na\n\n## B\nb\n\nextra\n\n## C\nc\n');
  });

  it('keeps CRLF line endings', () => {
    const md = '# A\r\na\r\n\r\n## B\r\nb\r\n';
    const out = appendToDocument(md, 'x\ny', { heading: 'B' });
    expect(out).not.toMatch(/[^\r]\n/);
    expect(replaceSection(md, { heading: 'B' }, 'n')).toBe('# A\r\na\r\n\r\n## B\r\n\r\nn\r\n');
  });
});
