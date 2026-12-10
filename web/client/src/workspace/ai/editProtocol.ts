export type EditScope = 'selection' | 'document' | 'insert';

export type Segment =
  | { type: 'text'; text: string }
  | { type: 'edit'; scope: EditScope; content: string; complete: boolean; index: number; cutOff?: boolean };

const OPEN_RE = /<mdhub_edit(?:\s+scope\s*=\s*(?:"([^"]*)"|'([^']*)'|([a-z]+)))?\s*>/i;
const CLOSE = '</mdhub_edit>';
const OPEN_PREFIX = '<mdhub_edit';

function toScope(raw: string | undefined): EditScope {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'selection' || v === 'document' || v === 'insert' ? v : 'insert';
}

/** Length of the longest suffix of `text` that is a proper prefix of `tag` (a tag that is still arriving). */
function partialTagSuffix(text: string, tag: string): number {
  const max = Math.min(text.length, tag.length - 1);
  for (let n = max; n > 0; n--) {
    if (text.endsWith(tag.slice(0, n))) {
      return n;
    }
  }

  return 0;
}

const FENCE_LINE = /^[ \t]{0,3}(?:```|~~~)/gm;

function insideFence(content: string, upTo: number): boolean {
  const matches = content.slice(0, upTo).match(FENCE_LINE);
  return (matches?.length ?? 0) % 2 === 1;
}

/** Position of the closing tag that ends the block: the first one outside a fenced code block, else the first one. */
function findClose(content: string): number {
  let first = -1;
  let from = 0;
  for (;;) {
    const at = content.indexOf(CLOSE, from);
    if (at < 0) {
      return first;
    }

    if (first < 0) {
      first = at;
    }

    if (!insideFence(content, at)) {
      return at;
    }

    from = at + CLOSE.length;
  }
}

function trimBlock(content: string): string {
  return content.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
}

/** Removes a code fence that the model wrapped around the whole tag, e.g. "```markdown\n<mdhub_edit>...</mdhub_edit>\n```". */
function unwrapOuterFence(before: string, after: string): [string, string] {
  const open = /(?:^|\n)[ \t]*(?:```|~~~)[\w-]*[ \t]*\n?$/.exec(before);
  const close = /^\n?[ \t]*(?:```|~~~)[ \t]*(?:\n|$)/.exec(after);
  if (open && close) {
    return [before.slice(0, open.index), after.slice(close[0].length)];
  }

  return [before, after];
}

/**
 * Splits assistant output into conversational text and edit proposals. An unterminated block (the closing tag has
 * not streamed in yet) is returned with `complete: false` and whatever content has arrived; once streaming has ended
 * such a block is flagged `cutOff` (the answer stopped early) instead of looking like it is still being drafted.
 */
export function parseAssistantText(raw: string, opts: { streaming?: boolean } = {}): Segment[] {
  const segments: Segment[] = [];
  let rest = raw;
  let index = 0;

  const pushText = (text: string) => {
    if (text.trim() !== '') {
      segments.push({ type: 'text', text });
    }
  };

  for (;;) {
    const open = OPEN_RE.exec(rest);
    if (!open) {
      if (opts.streaming) {
        rest = rest.slice(0, rest.length - partialTagSuffix(rest, OPEN_PREFIX));
      }

      pushText(rest);
      break;
    }

    let before = rest.slice(0, open.index);
    const afterOpen = rest.slice(open.index + open[0].length);
    const scope = toScope(open[1] ?? open[2] ?? open[3]);
    const closeAt = findClose(afterOpen);

    if (closeAt < 0) {
      let content = afterOpen;
      content = content.slice(0, content.length - partialTagSuffix(content, CLOSE));
      pushText(before);
      segments.push({ type: 'edit', scope, content: trimBlock(content), complete: false, index: index++, ...(opts.streaming ? {} : { cutOff: true }) });
      break;
    }

    let after = afterOpen.slice(closeAt + CLOSE.length);
    [before, after] = unwrapOuterFence(before, after);
    pushText(before);
    segments.push({ type: 'edit', scope, content: trimBlock(afterOpen.slice(0, closeAt)), complete: true, index: index++ });
    rest = after;
  }

  return segments;
}

export const editsOf = (segments: Segment[]) => segments.filter((s): s is Extract<Segment, { type: 'edit' }> => s.type === 'edit');
