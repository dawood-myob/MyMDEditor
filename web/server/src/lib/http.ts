/** RFC 6266 attachment header with an ASCII fallback and a UTF-8 filename*. */
export function attachment(filename: string): string {
  return disposition('attachment', filename);
}

/** Same as {@link attachment} but lets the browser display the file (used for raster images only). */
export function inlineFile(filename: string): string {
  return disposition('inline', filename);
}

function disposition(kind: 'attachment' | 'inline', filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
