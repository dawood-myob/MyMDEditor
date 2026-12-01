import { describe, expect, it } from 'vitest';
import { applyChanges } from '../changeSet';
import { planEdit, targetTextOf } from '../applyEdit';

const none = { from: 0, to: 0 };

function run(doc: string, plan: ReturnType<typeof planEdit>): string {
  if (!plan.ok) throw new Error(`plan failed: ${plan.reason}`);
  return applyChanges(doc, plan.changes);
}

describe('planEdit', () => {
  const doc = 'Intro line\n\nThe quick brown fox.\n\nOutro\n';
  const context = { selection: { from: 12, to: 31, text: 'The quick brown fox.' } } as never;

  it('replaces the original selection range', () => {
    const plan = planEdit({ scope: 'selection', content: 'A fast red fox.' }, context, { doc, selection: none, cursor: 0 });
    expect(run(doc, plan)).toBe('Intro line\n\nA fast red fox.\n\nOutro\n');
  });

  it('finds the selected text when the document shifted', () => {
    const moved = `Added at the top\n\n${doc}`;
    const plan = planEdit({ scope: 'selection', content: 'Changed.' }, context, { doc: moved, selection: none, cursor: 0 });
    expect(run(moved, plan)).toBe('Added at the top\n\nIntro line\n\nChanged.\n\nOutro\n');
  });

  it('reports target-moved (with the live selection as fallback) when the text is gone', () => {
    const edited = 'Totally different\n';
    const plan = planEdit({ scope: 'selection', content: 'x' }, context, { doc: edited, selection: { from: 0, to: 5 }, cursor: 5 });
    expect(plan).toEqual({ ok: false, reason: 'target-moved', fallback: { from: 0, to: 5 } });
    const forced = planEdit({ scope: 'selection', content: 'Hello' }, context, { doc: edited, selection: { from: 0, to: 5 }, cursor: 5 }, 'apply', true);
    expect(run(edited, forced)).toBe('Helloly different\n');
  });

  it('replaces the document with a minimal change set and keeps the trailing newline', () => {
    const plan = planEdit({ scope: 'document', content: 'Intro line\n\nThe slow brown fox.\n\nOutro' }, undefined, { doc, selection: none, cursor: 0 });
    expect(plan.ok && plan.changes.length).toBe(1);
    if (plan.ok) expect(plan.changes[0].to - plan.changes[0].from).toBeLessThan(doc.length / 2);
    expect(run(doc, plan)).toBe('Intro line\n\nThe slow brown fox.\n\nOutro\n');
  });

  it('is a no-op when nothing would change', () => {
    expect(planEdit({ scope: 'document', content: doc }, undefined, { doc, selection: none, cursor: 0 })).toEqual({ ok: false, reason: 'unchanged' });
  });

  it('inserts at the cursor or appends to the end', () => {
    const at = planEdit({ scope: 'insert', content: 'NEW' }, undefined, { doc, selection: none, cursor: 10 }, 'cursor');
    expect(run(doc, at)).toBe('Intro lineNEW\n\nThe quick brown fox.\n\nOutro\n');
    const end = planEdit({ scope: 'insert', content: 'NEW' }, undefined, { doc, selection: none, cursor: 0 }, 'append');
    expect(run(doc, end)).toBe(`${doc}\nNEW\n`);
  });

  it('exposes the current text of the target', () => {
    expect(targetTextOf({ scope: 'insert', content: 'x' }, doc, undefined)).toBe('');
    expect(targetTextOf({ scope: 'document', content: 'x' }, doc, undefined)).toBe(doc);
    expect(targetTextOf({ scope: 'selection', content: 'x' }, doc, context)).toBe('The quick brown fox.');
  });
});
