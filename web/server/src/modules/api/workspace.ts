import crypto from 'node:crypto';
import type { AppContext } from '../../context.js';
import { errors } from '../../lib/errors.js';
import { nameKey } from '../../lib/names.js';
import { toDocMeta, DOC_META_COLS, type Actor, type DocumentFull, type DocumentMeta, type Folder, type SearchHit, type VersionFull, type VersionMeta } from '../../lib/models.js';
import type { AttachmentService } from '../attachments/service.js';
import type { DocumentService } from '../documents/service.js';
import type { SearchService } from '../search/service.js';
import type { TreeService } from '../tree/service.js';
import { appendToDocument, parseOutline, readSection, replaceSection, type OutlineItem, type SectionRef } from './sections.js';
import type { ApiAuth } from './clients.js';

export interface ApiDocument extends DocumentMeta {
  path: string;
  etag: string;
  content?: string;
}

export interface ApiAttachment {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  url: string;
  /** ready to paste into a document: an image embed, or a link for any other type */
  markdown: string;
}

export const etagOf = (content: string): string => crypto.createHash('sha256').update(content).digest('hex').slice(0, 32);

const cleanEtag = (v: string): string => v.trim().replace(/^W\//, '').replace(/^"|"$/g, '');

export const actorFor = (api: ApiAuth): Actor => ({ id: `api:${api.clientPk}`, name: `API: ${api.clientName}`.slice(0, 100) });

export function splitPath(path: string): string[] {
  return path
    .normalize('NFC')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Domain operations for the public API and MCP. Every call is scoped to one company. */
export class ApiWorkspace {
  constructor(
    private ctx: AppContext,
    private tree: TreeService,
    private docs: DocumentService,
    private search: SearchService,
    private attachments: AttachmentService,
  ) {}

  private view(full: DocumentFull, withContent: boolean): ApiDocument {
    const { content, ...rest } = full;
    return { ...rest, etag: etagOf(content), ...(withContent ? { content } : {}) };
  }

  getTree(companyId: string) {
    return this.tree.tree(companyId);
  }

  listDocuments(companyId: string, opts: { folderId?: string | undefined; limit: number; offset: number }): { documents: (DocumentMeta & { path: string })[]; total: number } {
    const { db, mirror } = this.ctx;
    let where = 'company_id = ?';
    const params: (string | number)[] = [companyId];
    if (opts.folderId === 'root') where += ' AND folder_id IS NULL';
    else if (opts.folderId) {
      where += ' AND folder_id = ?';
      params.push(opts.folderId);
    }
    const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM documents WHERE ${where}`, ...params)!.n;
    const rows = db.all<Parameters<typeof toDocMeta>[0]>(`SELECT ${DOC_META_COLS} FROM documents WHERE ${where} ORDER BY name_key LIMIT ? OFFSET ?`, ...params, opts.limit, opts.offset);
    return { documents: rows.map((r) => ({ ...toDocMeta(r), path: mirror.displayPath(r.folder_id, r.name) })), total };
  }

  private folderByPath(companyId: string, segs: string[], create: boolean): string | null {
    let parent: string | null = null;
    for (const seg of segs) {
      const row: { id: string } | undefined = this.ctx.db.get<{ id: string }>(
        "SELECT id FROM folders WHERE company_id = ? AND COALESCE(parent_id, '') = ? AND name_key = ?",
        companyId,
        parent ?? '',
        nameKey(seg),
      );
      if (row) parent = row.id;
      else if (create) parent = this.tree.createFolder(companyId, { parentId: parent, name: seg }).id;
      else throw errors.notFound(`Folder "${seg.slice(0, 60)}" not found`);
    }
    return parent;
  }

  /** Looks up an existing folder by its path segments; throws not-found when missing. */
  folderIdFromPath(companyId: string, segs: string[]): string | null {
    return this.folderByPath(companyId, segs, false);
  }

  /** Finds a document by id or by a path such as "Handbook/Onboarding" (the .md extension is optional). */
  resolveId(companyId: string, ref: { id?: string | undefined; path?: string | undefined }): string {
    if (ref.id) return this.docs.requireRow(companyId, ref.id).id;
    const segs = splitPath(ref.path ?? '');
    if (segs.length === 0) throw errors.validation('Provide a document id or path', { field: 'path' });
    const name = segs.pop()!;
    const folderId = this.folderByPath(companyId, segs, false);
    const keys = [nameKey(name), nameKey(name.toLowerCase().endsWith('.md') ? name : `${name}.md`)];
    const row = this.ctx.db.get<{ id: string }>(
      "SELECT id FROM documents WHERE company_id = ? AND COALESCE(folder_id, '') = ? AND name_key IN (?, ?)",
      companyId,
      folderId ?? '',
      keys[0]!,
      keys[1]!,
    );
    if (!row) throw errors.notFound('Document not found');
    return row.id;
  }

  /** Stores a file exactly as the editor upload does. A `documentId` from another company is simply "not found". */
  uploadAttachment(companyId: string, actor: Actor, input: { fileName: string; data: Buffer; documentId?: string | undefined }): ApiAttachment {
    const documentId = input.documentId === undefined ? null : this.docs.requireRow(companyId, input.documentId).id;
    const a = this.attachments.create(companyId, actor, input.fileName, input.data, documentId);
    const url = `/api/attachments/${a.id}`;
    const label = a.name.replace(/[[\]\\]/g, '') || 'file';
    return { id: a.id, fileName: a.name, contentType: a.mime, sizeBytes: a.size, url, markdown: `${a.kind === 'image' ? '!' : ''}[${label}](${url})` };
  }

  getDocument(companyId: string, ref: { id?: string | undefined; path?: string | undefined }): ApiDocument {
    return this.view(this.docs.get(companyId, this.resolveId(companyId, ref)), true);
  }

  createDocument(
    companyId: string,
    actor: Actor,
    input: { folderId?: string | null | undefined; path?: string | undefined; name?: string | undefined; content?: string | undefined; createFolders?: boolean | undefined },
  ): ApiDocument {
    let folderId = input.folderId ?? null;
    let name = input.name ?? '';
    if (input.path) {
      const segs = splitPath(input.path);
      name = segs.pop() ?? '';
      folderId = this.folderByPath(companyId, segs, input.createFolders !== false);
    }
    const doc = this.docs.create(companyId, actor, { folderId, name, ...(input.content !== undefined ? { content: input.content } : {}) });
    return this.view(doc, true);
  }

  private checkIfMatch(current: string, ifMatch: string | null | undefined): void {
    if (ifMatch === null || ifMatch === undefined) return;
    const want = cleanEtag(ifMatch);
    if (want === '*') return;
    if (want !== etagOf(current)) throw errors.preconditionFailed('The document changed since you read it', { currentEtag: etagOf(current) });
  }

  /** Keeps a restore point of what the API is about to overwrite. */
  private snapshot(companyId: string, id: string, content: string, actor: Actor): void {
    this.ctx.versions.create(companyId, id, content, { kind: 'auto', label: `Before API write by ${actor.name}`.slice(0, 120), author: actor, skipIfIdentical: true });
  }

  putContent(companyId: string, actor: Actor, id: string, content: string, ifMatch?: string | null): ApiDocument {
    const cur = this.docs.get(companyId, id);
    this.checkIfMatch(cur.content, ifMatch);
    if (cur.content === content) return this.view(cur, true);
    this.snapshot(companyId, id, cur.content, actor);
    return this.view(this.docs.putContent(companyId, id, actor, content), true);
  }

  append(companyId: string, actor: Actor, id: string, text: string, ref?: SectionRef): ApiDocument {
    const cur = this.docs.get(companyId, id);
    const next = appendToDocument(cur.content, text, ref);
    if (next === cur.content) return this.view(cur, true);
    return this.view(this.docs.putContent(companyId, id, actor, next), true);
  }

  outline(companyId: string, id: string): { documentId: string; etag: string; outline: OutlineItem[] } {
    const doc = this.docs.get(companyId, id);
    return { documentId: id, etag: etagOf(doc.content), outline: parseOutline(doc.content) };
  }

  getSection(companyId: string, id: string, ref: SectionRef) {
    const doc = this.docs.get(companyId, id);
    return { ...readSection(doc.content, ref), etag: etagOf(doc.content) };
  }

  putSection(companyId: string, actor: Actor, id: string, ref: SectionRef, body: string, ifMatch?: string | null): ApiDocument {
    const cur = this.docs.get(companyId, id);
    this.checkIfMatch(cur.content, ifMatch);
    const next = replaceSection(cur.content, ref, body);
    if (next === cur.content) return this.view(cur, true);
    this.snapshot(companyId, id, cur.content, actor);
    return this.view(this.docs.putContent(companyId, id, actor, next), true);
  }

  updateDocument(companyId: string, id: string, input: { name?: string | undefined; folderId?: string | null | undefined }): ApiDocument {
    return this.view(this.docs.update(companyId, id, input), false);
  }

  deleteDocument(companyId: string, id: string): void {
    this.docs.remove(companyId, id);
  }

  searchDocuments(companyId: string, q: string, limit: number): SearchHit[] {
    return this.search.search(companyId, q, limit);
  }

  createFolder(companyId: string, input: { parentId?: string | null | undefined; path?: string | undefined; name?: string | undefined }): Folder {
    if (input.path) {
      const segs = splitPath(input.path);
      if (segs.length === 0) throw errors.validation('Provide a folder path', { field: 'path' });
      const id = this.folderByPath(companyId, segs, true)!;
      return this.tree.tree(companyId).folders.find((f) => f.id === id)!;
    }
    return this.tree.createFolder(companyId, { parentId: input.parentId ?? null, name: input.name ?? '' });
  }

  updateFolder(companyId: string, id: string, input: { name?: string | undefined; parentId?: string | null | undefined }): Folder {
    return this.tree.updateFolder(companyId, id, input);
  }

  deleteFolder(companyId: string, id: string): void {
    this.tree.deleteFolder(companyId, id);
  }

  listVersions(companyId: string, docId: string): VersionMeta[] {
    return this.ctx.versions.list(companyId, docId);
  }

  getVersion(companyId: string, docId: string, versionId: string): VersionFull {
    return this.ctx.versions.get(companyId, docId, versionId);
  }

  snapshotDocument(companyId: string, actor: Actor, docId: string, label: string | null): VersionMeta {
    const doc = this.docs.get(companyId, docId);
    const v = this.ctx.versions.create(companyId, docId, doc.content, { kind: 'manual', label, author: actor });
    if (!v) throw errors.internal();
    return v;
  }

  restoreVersion(companyId: string, actor: Actor, docId: string, versionId: string): ApiDocument {
    const target = this.ctx.versions.get(companyId, docId, versionId);
    const cur = this.docs.get(companyId, docId);
    this.ctx.versions.create(companyId, docId, cur.content, { kind: 'restore', label: `Before restoring version of ${target.createdAt}`, author: actor, skipIfIdentical: true });
    return this.view(this.docs.putContent(companyId, docId, actor, target.content), true);
  }
}
