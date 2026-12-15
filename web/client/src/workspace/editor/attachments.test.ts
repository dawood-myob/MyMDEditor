import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';
import { insertEmbed } from './commands';
import { attachmentMarkdown, filesFromPaste, insertUploads, replacementChange, screenshotName, type Attachment } from './attachments';

const att = (over: Partial<Attachment>): Attachment => ({ id: 'a1', name: 'x.png', mime: 'image/png', kind: 'image', size: 1, url: '/api/attachments/a1/x.png', createdAt: '', ...over });
const makeView = (doc: string, cursor = doc.length) => new EditorView({ state: EditorState.create({ doc, selection: { anchor: cursor } }) });

function data(files: File[], text = ''): DataTransfer {
  return { files, getData: (t: string) => (t === 'text/plain' ? text : '') } as unknown as DataTransfer;
}

describe('screenshotName', () => {
  it('stamps the local time and maps the mime to an extension', () => {
    expect(screenshotName('image/png', new Date(2026, 0, 2, 3, 4, 5))).toBe('screenshot-20260102-030405.png');
    expect(screenshotName('image/jpeg', new Date(2026, 0, 2, 3, 4, 5))).toBe('screenshot-20260102-030405.jpg');
    expect(screenshotName('image/unknown', new Date(2026, 0, 2, 3, 4, 5))).toMatch(/\.png$/);
  });
});

describe('attachmentMarkdown', () => {
  it('uses an image for pictures and a link for files', () => {
    expect(attachmentMarkdown(att({ name: 'diagram.png', url: '/api/attachments/a1/diagram.png' }))).toBe('![diagram](/api/attachments/a1/diagram.png)');
    expect(attachmentMarkdown(att({ name: 'screenshot-1.png' }))).toBe('![Screenshot](/api/attachments/a1/x.png)');
    expect(attachmentMarkdown(att({ kind: 'file', name: 'Q1 [final].pdf', url: '/api/attachments/a1/Q1.pdf' }))).toBe('[Q1 final.pdf](/api/attachments/a1/Q1.pdf)');
  });

  it('uses an inline player for audio and video, with a clean title', () => {
    expect(attachmentMarkdown(att({ kind: 'audio', name: 'song.mp3', url: '/api/attachments/a1/song.mp3' }))).toBe('@[audio](/api/attachments/a1/song.mp3 "song.mp3")');
    expect(attachmentMarkdown(att({ kind: 'video', name: 'my "best"\nclip.mp4', url: '/api/attachments/a1/x.mp4' }))).toBe('@[video](/api/attachments/a1/x.mp4 "my  best  clip.mp4")');
  });
});

describe('replacementChange', () => {
  const apply = (doc: string, mark: string, md: string): string => {
    const state = EditorState.create({ doc });
    const at = doc.indexOf(mark);
    const ch = replacementChange(state.doc, at, mark.length, md);
    return doc.slice(0, ch.from) + ch.insert + doc.slice(ch.to);
  };
  const VID = '@[video](/api/attachments/a1/c.mp4 "c.mp4")';

  it('leaves inline markdown untouched', () => {
    expect(apply('a MARK b', 'MARK', '![x](/y)')).toBe('a ![x](/y) b');
  });

  it('keeps block syntax on its own paragraph', () => {
    expect(apply('MARK', 'MARK', VID)).toBe(VID);
    expect(apply('text MARK', 'MARK', VID)).toBe(`text \n\n${VID}`);
    expect(apply('MARK tail', 'MARK', VID)).toBe(`${VID}\n\n tail`);
    expect(apply('above\nMARK\nbelow', 'MARK', VID)).toBe(`above\n\n${VID}\n\nbelow`);
    expect(apply('above\n\nMARK\n\nbelow', 'MARK', VID)).toBe(`above\n\n${VID}\n\nbelow`);
  });

  it('drops indentation that would make a code block', () => {
    expect(apply('    MARK', 'MARK', VID)).toBe(VID);
  });
});

describe('filesFromPaste', () => {
  const png = new File(['x'], 'image.png', { type: 'image/png' });

  it('names a pasted generic image like a screenshot', () => {
    const [file] = filesFromPaste(data([png]));
    expect(file!.name).toMatch(/^screenshot-\d{8}-\d{6}\.png$/);
    expect(file!.type).toBe('image/png');
  });

  it('keeps the original name of other files', () => {
    const doc = new File(['x'], 'report.pdf', { type: 'application/pdf' });
    expect(filesFromPaste(data([doc]))[0]!.name).toBe('report.pdf');
  });

  it('leaves text pastes alone, even when the clipboard also carries a picture', () => {
    expect(filesFromPaste(data([png], 'some copied text'))).toEqual([]);
    expect(filesFromPaste(null)).toEqual([]);
    expect(filesFromPaste(data([]))).toEqual([]);
  });
});

describe('insertUploads', () => {
  const file = (name: string) => new File(['x'], name, { type: 'image/png' });

  it('inserts a placeholder at once and swaps it for the markdown when the upload finishes', async () => {
    const view = makeView('Hello ', 6);
    let finish!: (a: Attachment) => void;
    const upload = vi.fn(() => new Promise<Attachment>((r) => (finish = r)));
    const done = insertUploads(view, [file('shot.png')], 6, 6, { upload });
    expect(view.state.doc.toString()).toMatch(/^Hello \u27E6uploading \w+ shot\.png\u27E7$/);

    view.dispatch({ changes: { from: 0, insert: '# Title\n' } }); // the user keeps typing meanwhile
    finish(att({ name: 'shot.png', url: '/api/attachments/a1/shot.png' }));
    const out = await done;
    expect(out).toEqual({ uploaded: 1, failed: [] });
    expect(view.state.doc.toString()).toBe('# Title\nHello ![shot](/api/attachments/a1/shot.png)');
    view.destroy();
  });

  it('removes the placeholder and reports a failed upload', async () => {
    const view = makeView('A');
    const out = await insertUploads(view, [file('a.png'), file('b.png')], 1, 1, {
      upload: async (_f, name) => {
        if (name === 'a.png') throw new Error('Too large');
        return att({ name, url: '/api/attachments/b/b.png' });
      },
    });
    expect(out.failed).toEqual([{ name: 'a.png', message: 'Too large' }]);
    expect(out.uploaded).toBe(1);
    expect(view.state.doc.toString()).toBe('A\n![b](/api/attachments/b/b.png)');
    view.destroy();
  });

  it('puts uploaded audio and video on their own paragraph, between other uploads', async () => {
    const view = makeView('Intro');
    await insertUploads(view, [file('a.png'), file('c.mp4'), file('b.png')], 5, 5, {
      upload: async (_f, name) => att(name.endsWith('mp4') ? { kind: 'video', name, url: '/api/attachments/v1/c.mp4' } : { name, url: `/api/attachments/i/${name}` }),
    });
    expect(view.state.doc.toString()).toBe('Intro![a](/api/attachments/i/a.png)\n\n@[video](/api/attachments/v1/c.mp4 "c.mp4")\n\n![b](/api/attachments/i/b.png)');
    view.destroy();
  });

  it('wraps block markdown handed to the fallback when the editor was replaced', async () => {
    const view = makeView('');
    const detached = vi.fn();
    await insertUploads(view, [file('c.mp4')], 0, 0, { upload: async () => att({ kind: 'audio', name: 'c.mp3', url: '/api/attachments/a1/c.mp3' }), alive: () => false, detached });
    expect(detached).toHaveBeenCalledWith(expect.stringContaining('c.mp4'), '\n\n@[audio](/api/attachments/a1/c.mp3 "c.mp3")\n\n');
    view.destroy();
  });

  it('hands the swap to the fallback when the editor was replaced', async () => {
    const view = makeView('');
    const detached = vi.fn();
    await insertUploads(view, [file('a.png')], 0, 0, { upload: async () => att({}), alive: () => false, detached });
    expect(detached).toHaveBeenCalledWith(expect.stringContaining('a.png'), '![x](/api/attachments/a1/x.png)');
    view.destroy();
  });
});

describe('insertEmbed', () => {
  it('inserts the embed block with the address selected', () => {
    const view = makeView('Intro');
    insertEmbed(view);
    expect(view.state.doc.toString()).toBe('Intro\n\n@[embed](https://)\n');
    const sel = view.state.selection.main;
    expect(view.state.sliceDoc(sel.from, sel.to)).toBe('https://');
    view.destroy();
  });

  it('uses the current line when it is blank', () => {
    const view = makeView('');
    insertEmbed(view);
    expect(view.state.doc.toString()).toBe('@[embed](https://)\n');
    view.destroy();
  });
});
