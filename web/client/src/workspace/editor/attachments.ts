import { EditorSelection, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { api } from '../../api/client';

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  kind: 'image' | 'file' | 'audio' | 'video';
  size: number;
  url: string;
  createdAt: string;
}

export function uploadAttachment(file: Blob, name: string): Promise<Attachment> {
  const form = new FormData();
  form.append('file', file, name);
  return api.upload<{ attachment: Attachment }>('/api/attachments', form).then((r) => r.attachment);
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp' };
const pad = (n: number): string => String(n).padStart(2, '0');

/** screenshot-20261215-135609.png */
export function screenshotName(mime: string, now: Date = new Date()): string {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `screenshot-${stamp}.${EXT[mime] ?? 'png'}`;
}

const GENERIC_PASTED_NAME = /^image\.(png|jpe?g|gif|webp|bmp)$/i;

/** The markdown that references an uploaded file: an image, an inline player for audio and video, or a normal link. */
export function attachmentMarkdown(a: Attachment): string {
  const stem = a.name.replace(/\.[^.]*$/, '').replace(/[[\]\\]/g, '') || 'file';
  const label = a.name.replace(/[[\]\\]/g, '');
  if (a.kind === 'audio' || a.kind === 'video') {
    return `@[${a.kind}](${a.url} "${a.name.replace(/["\r\n]/g, ' ').trim() || a.kind}")`;
  }

  return a.kind === 'image' ? `![${stem.startsWith('screenshot-') ? 'Screenshot' : stem}](${a.url})` : `[${label}](${a.url})`;
}

/** `@[audio](…)` / `@[video](…)` only render when they stand alone in a paragraph. */
const isBlockMarkdown = (md: string): boolean => md.startsWith('@[');

/** The change that swaps a placeholder for its markdown, adding blank lines around block syntax so it renders. */
export function replacementChange(doc: Text, at: number, length: number, md: string): { from: number; to: number; insert: string } {
  if (!isBlockMarkdown(md)) return { from: at, to: at + length, insert: md };
  const line = doc.lineAt(at);
  const end = doc.lineAt(at + length);
  const before = doc.sliceString(line.from, at);
  const after = doc.sliceString(at + length, end.to);
  const lead = before.trim() !== '' ? '\n\n' : line.number > 1 && doc.line(line.number - 1).text.trim() !== '' ? '\n' : '';
  const trail = after.trim() !== '' ? '\n\n' : end.number < doc.lines && doc.line(end.number + 1).text.trim() !== '' ? '\n' : '';
  // whitespace-only text before the marker would turn the line into an indented code block
  const from = before.trim() === '' ? line.from : at;
  return { from, to: at + length, insert: `${lead}${md}${trail}` };
}

/**
 * Files carried by a paste event. A pasted image is only taken when the clipboard has no text, so copying a cell range or a
 * formatted paragraph (which also carries a preview picture) still pastes the text as before.
 */
export function filesFromPaste(data: DataTransfer | null): File[] {
  if (!data || data.files.length === 0) return [];
  if (data.getData('text/plain').trim() !== '') return [];
  return Array.from(data.files).map((f) => (f.type.startsWith('image/') && GENERIC_PASTED_NAME.test(f.name) ? new File([f], screenshotName(f.type), { type: f.type }) : f));
}

export class ClipboardUnavailableError extends Error {
  constructor(public reason: 'unsupported' | 'denied') {
    super(reason === 'denied' ? 'Clipboard access was blocked by the browser' : 'This browser cannot read images from the clipboard');
  }
}

/** Reads images from the system clipboard (the "Paste image" button). Needs a secure page and the browser's permission. */
export async function readClipboardImages(): Promise<File[]> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.read) throw new ClipboardUnavailableError('unsupported');
  let items: ClipboardItems;
  try {
    items = await navigator.clipboard.read();
  } catch {
    throw new ClipboardUnavailableError('denied');
  }

  const files: File[] = [];
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith('image/'));
    if (!type) continue;
    const blob = await item.getType(type);
    files.push(new File([blob], screenshotName(type), { type }));
  }

  return files;
}

export interface UploadOutcome {
  uploaded: number;
  failed: { name: string; message: string }[];
}

const marker = (name: string): string => `\u27E6uploading ${Math.random().toString(36).slice(2, 8)} ${name.replace(/[\u27E6\u27E7\n\r]/g, ' ')}\u27E7`;

export interface UploadHooks {
  upload?: (file: Blob, name: string) => Promise<Attachment>;
  /** false once the view was replaced (another document opened); the swap then goes through `detached` */
  alive?: () => boolean;
  detached?: (marker: string, replacement: string) => void;
}

/**
 * Uploads files and inserts their markdown at the given range. A short placeholder goes in immediately (so collaborators and
 * the author see progress) and is swapped for the final markdown, or removed on failure, wherever it ended up.
 */
export async function insertUploads(view: EditorView, files: File[], from: number, to: number, hooks: UploadHooks = {}): Promise<UploadOutcome> {
  const { upload = uploadAttachment, alive = () => true, detached } = hooks;
  const jobs = files.map((file) => ({ file, marker: marker(file.name) }));
  const text = jobs.map((j) => j.marker).join('\n');
  view.dispatch({ changes: { from, to, insert: text }, selection: EditorSelection.cursor(from + text.length), scrollIntoView: true, userEvent: 'input.paste' });

  const outcome: UploadOutcome = { uploaded: 0, failed: [] };
  await Promise.all(
    jobs.map(async (job) => {
      let replacement = '';
      try {
        replacement = attachmentMarkdown(await upload(job.file, job.file.name));
        outcome.uploaded++;
      } catch (err) {
        outcome.failed.push({ name: job.file.name, message: err instanceof Error ? err.message : 'Upload failed' });
      }

      if (!alive()) {
        detached?.(job.marker, isBlockMarkdown(replacement) ? `\n\n${replacement}\n\n` : replacement);
        return;
      }

      const at = view.state.doc.toString().indexOf(job.marker);
      if (at >= 0) view.dispatch({ changes: replacement ? replacementChange(view.state.doc, at, job.marker.length, replacement) : { from: at, to: at + job.marker.length, insert: '' }, userEvent: 'input.paste' });
    }),
  );
  return outcome;
}
