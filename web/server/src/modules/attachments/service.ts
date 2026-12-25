import fs from 'node:fs';
import path from 'node:path';
import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { UUID_RE, newId, nowIso } from '../../lib/ids.js';
import type { Actor } from '../../lib/models.js';

export interface AttachmentRow {
  id: string;
  company_id: string;
  name: string;
  mime: string;
  kind: 'image' | 'file';
  size: number;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
}

export interface AttachmentDto {
  id: string;
  name: string;
  mime: string;
  kind: AttachmentKind;
  size: number;
  url: string;
  createdAt: string;
}

/** `audio` and `video` are derived from the stored type; the table itself only holds image / file. */
export type AttachmentKind = 'image' | 'file' | 'audio' | 'video';

export interface AdminAttachmentDto extends AttachmentDto {
  createdByName: string | null;
  /** documents that currently link to this file */
  references: number;
}

export interface AttachmentUsage {
  usedBytes: number;
  quotaBytes: number;
  /** false while the company uses the server default */
  quotaCustom: boolean;
  fileCount: number;
  maxFileBytes: number;
}

const GENERIC_MIME = 'application/octet-stream';
const ATTACHMENT_URL = /^\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

/** Only raster images are ever served inline; the type comes from the file's own bytes, never from the client. */
export function sniffImageMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString('latin1');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('latin1');
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  return null;
}

/** Audio / video the browser can play. Detected from the file's own bytes; never SVG, HTML or anything scriptable. */
export function sniffMediaMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  const at = (start: number, end: number) => buf.subarray(start, end).toString('latin1');
  if (at(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0 && (buf[1]! & 0x06) !== 0)) return 'audio/mpeg';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WAVE') return 'audio/wav';
  if (at(0, 4) === 'OggS') return 'audio/ogg';
  if (at(0, 4) === 'fLaC') return 'audio/flac';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
  if (at(4, 8) === 'ftyp') {
    const brand = at(8, 12);
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
    if (['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash'].includes(brand)) return 'video/mp4';
  }
  return null;
}

export const kindOf = (row: { kind: 'image' | 'file'; mime: string }): AttachmentKind =>
  row.kind === 'image' ? 'image' : row.mime.startsWith('audio/') ? 'audio' : row.mime.startsWith('video/') ? 'video' : 'file';

/** Strips any path and characters that are unsafe in headers or file systems. */
export function cleanAttachmentName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 150);
  return cleaned || 'file';
}

export function attachmentUrl(id: string, name: string): string {
  const encoded = encodeURIComponent(name).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `/api/attachments/${id}/${encoded}`;
}

export class AttachmentService {
  constructor(private ctx: AppContext) {}

  private dir(companyId: string): string {
    return path.join(this.ctx.mirror.companyDir(companyId), 'attachments');
  }

  filePath(companyId: string, id: string): string {
    if (!UUID_RE.test(id)) throw errors.notFound('Attachment not found');
    return path.join(this.dir(companyId), id);
  }

  toDto(row: AttachmentRow): AttachmentDto {
    return { id: row.id, name: row.name, mime: row.mime, kind: kindOf(row), size: row.size, url: attachmentUrl(row.id, row.name), createdAt: row.created_at };
  }

  storageUsed(companyId: string): number {
    return this.ctx.db.get<{ n: number | null }>('SELECT SUM(size) AS n FROM attachments WHERE company_id = ?', companyId)?.n ?? 0;
  }

  /** The company's own limit when the platform administrator set one, otherwise the server default. */
  quota(companyId: string): { bytes: number; custom: boolean } {
    const row = this.ctx.db.get<{ q: number | null }>('SELECT attachment_quota_bytes AS q FROM companies WHERE id = ?', companyId);
    return row?.q === null || row?.q === undefined ? { bytes: this.ctx.config.attachments.maxCompanyBytes, custom: false } : { bytes: row.q, custom: true };
  }

  usage(companyId: string): AttachmentUsage {
    const n = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM attachments WHERE company_id = ?', companyId)?.n ?? 0;
    const q = this.quota(companyId);
    return { usedBytes: this.storageUsed(companyId), quotaBytes: q.bytes, quotaCustom: q.custom, fileCount: n, maxFileBytes: this.ctx.config.attachments.maxBytes };
  }

  /** Files of one company for the admin screen, newest first by default, with how many documents link to each. */
  list(companyId: string, opts: { search?: string; sort?: 'date' | 'size' | 'name'; limit: number; offset: number }): { total: number; items: AdminAttachmentDto[] } {
    const { db } = this.ctx;
    const like = opts.search ? `%${opts.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const where = like ? "company_id = ? AND name LIKE ? ESCAPE '\\'" : 'company_id = ?';
    const args = like ? [companyId, like] : [companyId];
    const order = opts.sort === 'size' ? 'size DESC, created_at DESC' : opts.sort === 'name' ? 'name COLLATE NOCASE, created_at DESC' : 'created_at DESC';
    const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM attachments WHERE ${where}`, ...args)?.n ?? 0;
    const rows = db.all<AttachmentRow>(`SELECT * FROM attachments WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, opts.limit, opts.offset);
    return {
      total,
      items: rows.map((row) => ({
        ...this.toDto(row),
        createdByName: row.created_by_name,
        // ids are validated UUIDs, so they contain no LIKE wildcards
        references: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM documents WHERE company_id = ? AND instr(content, ?) > 0', companyId, `/api/attachments/${row.id}`)?.n ?? 0,
      })),
    };
  }

  /** Frees the space. Documents that still link to it will show a broken image / dead link. */
  remove(companyId: string, id: string): void {
    const row = this.ctx.db.get<AttachmentRow>('SELECT * FROM attachments WHERE id = ? AND company_id = ?', id, companyId);
    if (!row) throw errors.notFound('Attachment not found');
    this.ctx.db.run('DELETE FROM attachments WHERE id = ? AND company_id = ?', id, companyId);
    fs.rmSync(this.filePath(companyId, id), { force: true });
  }

  /** `documentId`, when given, must already be known to belong to the company. */
  create(companyId: string, actor: Actor, filename: string, data: Buffer, documentId: string | null = null): AttachmentDto {
    const { config, db } = this.ctx;
    if (data.length === 0) throw errors.validation('The file is empty');
    if (data.length > config.attachments.maxBytes) {
      throw errors.tooLarge(`Attachment exceeds ${Math.floor(config.attachments.maxBytes / 1024 / 1024)} MB limit`, { quota: 'attachment_size' });
    }
    const quota = this.quota(companyId);
    if (this.storageUsed(companyId) + data.length > quota.bytes) {
      throw errors.tooLarge('Your company has used all of its attachment storage. Ask an administrator to delete files or raise the limit.', { quota: 'attachment_storage' });
    }
    const imageMime = sniffImageMime(data);
    const mime = imageMime ?? sniffMediaMime(data) ?? GENERIC_MIME;
    const id = newId();
    const row: AttachmentRow = {
      id,
      company_id: companyId,
      name: cleanAttachmentName(filename),
      mime,
      kind: imageMime ? 'image' : 'file',
      size: data.length,
      created_at: nowIso(),
      created_by: actor.id,
      created_by_name: actor.name,
    };
    const file = this.filePath(companyId, id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data, { flag: 'wx' });
    try {
      db.run(
        'INSERT INTO attachments (id, company_id, name, mime, kind, size, created_at, created_by, created_by_name, document_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        row.id,
        row.company_id,
        row.name,
        row.mime,
        row.kind,
        row.size,
        row.created_at,
        row.created_by,
        row.created_by_name,
        documentId,
      );
    } catch (err) {
      fs.rmSync(file, { force: true });
      throw err;
    }
    return this.toDto(row);
  }

  /** Company-scoped lookup: another company's attachment id is simply "not found". */
  get(companyId: string, id: string): AttachmentRow {
    if (!UUID_RE.test(id)) throw errors.notFound('Attachment not found');
    const row = this.ctx.db.get<AttachmentRow>('SELECT * FROM attachments WHERE id = ? AND company_id = ?', id, companyId);
    if (!row || !fs.existsSync(this.filePath(companyId, id))) throw errors.notFound('Attachment not found');
    return row;
  }

  /** Used by HTML / PDF / DOCX export: turns an attachment image URL into a self-contained data URI. */
  imageDataUri(companyId: string, src: string): string | null {
    const m = ATTACHMENT_URL.exec(src.trim());
    if (!m) return null;
    try {
      const row = this.get(companyId, m[1]!);
      if (row.kind !== 'image') return null;
      return `data:${row.mime};base64,${fs.readFileSync(this.filePath(companyId, row.id)).toString('base64')}`;
    } catch {
      return null;
    }
  }
}
