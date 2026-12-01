import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { IconSend, IconStop } from '../ui/icons';
import { matchActions, QUICK_ACTIONS, type QuickAction } from './actions';
import { MAX_INPUT_CHARS } from './useAiChat';

export interface QuickActionsBarProps {
  disabled: boolean;
  disabledReason?: string;
  onPick: (action: QuickAction, language?: string) => void;
  /** acts on the selection (true) or on the whole document (false); drives the tooltip */
  hasSelection: boolean;
}

/** Row of quick-action chips. "Translate" swaps the row for a one-line language prompt. */
export function QuickActionsBar({ disabled, disabledReason, onPick, hasSelection }: QuickActionsBarProps) {
  const [askLanguage, setAskLanguage] = useState<QuickAction | null>(null);
  const [language, setLanguage] = useState('');
  const langRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (askLanguage) langRef.current?.focus();
  }, [askLanguage]);

  if (askLanguage) {
    const submit = () => {
      const lang = language.trim();
      if (!lang) {
        langRef.current?.focus();
        return;
      }

      onPick(askLanguage, lang);
      setAskLanguage(null);
      setLanguage('');
    };

    return (
      <form
        className="ai-lang"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setAskLanguage(null);
          }
        }}
      >
        <label className="ai-lang-label" htmlFor="ai-lang-input">
          Translate into
        </label>
        <input ref={langRef} id="ai-lang-input" className="input" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="e.g. German, Spanish, Japanese" maxLength={60} autoComplete="off" />
        <button type="submit" className="btn btn-primary" disabled={!language.trim()}>
          Translate
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setAskLanguage(null)}>
          Cancel
        </button>
      </form>
    );
  }

  return (
    <div className="ai-quick" role="toolbar" aria-label={`Quick actions (act on ${hasSelection ? 'the selection' : 'the whole document'})`}>
      {QUICK_ACTIONS.map((a) => (
        <button
          key={a.id}
          type="button"
          className="ai-chip"
          disabled={disabled}
          title={disabled ? disabledReason : `${a.label} — ${hasSelection ? 'selection' : 'whole document'}`}
          onClick={() => (a.needsLanguage ? setAskLanguage(a) : onPick(a))}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

export interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  onPickAction: (a: QuickAction) => void;
  streaming: boolean;
  disabled: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}

/** Autosizing message box: Enter sends, Shift+Enter inserts a newline, "/" at the start opens the quick-action menu. */
export function Composer({ value, onChange, onSend, onStop, onPickAction, streaming, disabled, inputRef }: ComposerProps) {
  const listId = useId();
  const [active, setActive] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const slash = value.startsWith('/') && !/\s/.test(value);
  const matches = slash ? matchActions(value.slice(1)) : [];
  const menuOpen = slash && !menuClosed && !streaming && matches.length > 0;
  const idx = Math.min(active, Math.max(matches.length - 1, 0));

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value, inputRef]);

  useEffect(() => {
    if (!slash) setMenuClosed(false);
  }, [slash]);

  const pick = (a: QuickAction) => {
    onChange('');
    onPickAction(a);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menuOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((idx + 1) % matches.length);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((idx - 1 + matches.length) % matches.length);
        return;
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(matches[idx]);
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMenuClosed(true);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!streaming && !disabled && value.trim()) onSend();
    }
  };

  const over = value.length > MAX_INPUT_CHARS;
  const near = value.length > MAX_INPUT_CHARS * 0.8;

  return (
    <div className="ai-composer">
      {menuOpen && (
        <ul id={listId} className="ai-slash" role="listbox" aria-label="Quick actions">
          {matches.map((a, i) => (
            <li key={a.id} id={`${listId}-${a.id}`} role="option" aria-selected={i === idx} className={i === idx ? 'is-active' : ''} onMouseDown={(e) => { e.preventDefault(); pick(a); }}>
              {a.label}
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={inputRef}
        className="input ai-input"
        rows={1}
        value={value}
        placeholder="Ask the AI to write or edit…  (Enter to send, Shift+Enter for a new line, / for quick actions)"
        aria-label="Message to the AI Assistant"
        role="combobox"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? listId : undefined}
        aria-activedescendant={menuOpen ? `${listId}-${matches[idx].id}` : undefined}
        aria-autocomplete="list"
        aria-invalid={over || undefined}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {streaming ? (
        <button type="button" className="btn ai-send" onClick={onStop} aria-label="Stop generating" title="Stop (Esc)">
          <IconStop size={15} /> Stop
        </button>
      ) : (
        <button type="button" className="btn btn-primary ai-send" onClick={onSend} disabled={disabled || !value.trim() || over} aria-label="Send message" title="Send (Enter)">
          <IconSend size={15} /> Send
        </button>
      )}
      {near && (
        <span className={`ai-charcount${over ? ' is-over' : ''}`} role={over ? 'alert' : undefined}>
          {value.length}/{MAX_INPUT_CHARS}
        </span>
      )}
    </div>
  );
}
