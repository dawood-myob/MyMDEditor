export interface SseEvent { event: string; data: string }

/** Incremental Server-Sent-Events parser: feed decoded text chunks (any boundaries), get complete events back. */
export class SseParser {
  private buffer = '';
  private event = '';
  private data: string[] = [];

  push(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const out: SseEvent[] = [];
    let idx: number;
    // a line ends at \n, \r\n or a lone \r (a trailing \r may still be followed by \n, so it waits for more input)
    while ((idx = this.nextBreak()) >= 0) {
      const line = this.buffer.slice(0, idx);
      const skip = this.buffer[idx] === '\r' && this.buffer[idx + 1] === '\n' ? 2 : 1;
      this.buffer = this.buffer.slice(idx + skip);
      this.line(line, out);
    }

    return out;
  }

  /** Flushes a final event that was not terminated by a blank line. */
  end(): SseEvent[] {
    const out: SseEvent[] = [];
    if (this.buffer) {
      this.line(this.buffer.replace(/\r$/, ''), out);
      this.buffer = '';
    }

    this.dispatch(out);
    return out;
  }

  private nextBreak(): number {
    for (let i = 0; i < this.buffer.length; i++) {
      const c = this.buffer[i];
      if (c === '\n') {
        return i;
      }

      if (c === '\r') {
        return i + 1 < this.buffer.length ? i : -1;
      }
    }

    return -1;
  }

  private line(line: string, out: SseEvent[]): void {
    if (line === '') {
      this.dispatch(out);
      return;
    }

    if (line.startsWith(':')) {
      return;
    }

    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'event') {
      this.event = value;
    } else if (field === 'data') {
      this.data.push(value);
    }
  }

  private dispatch(out: SseEvent[]): void {
    if (this.data.length > 0 || this.event) {
      out.push({ event: this.event || 'message', data: this.data.join('\n') });
    }

    this.event = '';
    this.data = [];
  }
}
