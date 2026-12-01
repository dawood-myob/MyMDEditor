import type { AiAction } from '../../api/types';

export interface QuickAction {
  id: Exclude<AiAction, 'custom'>;
  label: string;
  /** prompt sent to the model; `{target}` reads "the selected text" or "the document" */
  prompt: string;
  /** asks for a target language before sending */
  needsLanguage?: boolean;
}

export const QUICK_ACTIONS: readonly QuickAction[] = [
  { id: 'improve', label: 'Improve writing', prompt: 'Improve the writing of {target}.' },
  { id: 'fix', label: 'Fix grammar & spelling', prompt: 'Fix grammar and spelling in {target}.' },
  { id: 'shorten', label: 'Make shorter', prompt: 'Make {target} shorter and more concise.' },
  { id: 'expand', label: 'Expand', prompt: 'Expand {target} with more detail.' },
  { id: 'simplify', label: 'Simplify', prompt: 'Simplify {target} so it is easy to understand.' },
  { id: 'tone-professional', label: 'Professional tone', prompt: 'Rewrite {target} in a professional tone.' },
  { id: 'tone-friendly', label: 'Friendly tone', prompt: 'Rewrite {target} in a friendly tone.' },
  { id: 'summarize', label: 'Summarise', prompt: 'Summarise {target}.' },
  { id: 'outline', label: 'Generate outline', prompt: 'Generate an outline for {target}.' },
  { id: 'translate', label: 'Translate', prompt: 'Translate {target} into {language}.', needsLanguage: true },
  { id: 'continue', label: 'Continue writing', prompt: 'Continue writing from where {target} ends.' },
  { id: 'table', label: 'Turn into table', prompt: 'Turn {target} into a Markdown table.' },
];

export const EXAMPLE_PROMPTS: readonly string[] = [
  'Draft an onboarding policy outline',
  'Turn these notes into an FAQ',
  'Write a short introduction for this document',
  'Create a checklist from the steps above',
];

export function buildActionPrompt(action: QuickAction, hasSelection: boolean, language?: string): string {
  return action.prompt
    .replace('{target}', hasSelection ? 'the selected text' : 'the document')
    .replace('{language}', language?.trim() || 'English');
}

export function matchActions(query: string): QuickAction[] {
  const q = query.trim().toLowerCase();
  return q ? QUICK_ACTIONS.filter((a) => a.label.toLowerCase().includes(q) || a.id.includes(q)) : [...QUICK_ACTIONS];
}
