import { type KeyboardEvent, type Ref, useCallback, useId, useMemo, useRef, useState } from 'react';
import { TextField } from './TextField';

export type MentionOption = {
  handle: string;
  displayName: string;
  secondaryLabel: string;
};

export type ActiveMentionQuery = {
  query: string;
  startIndex: number;
  endIndex: number;
};

export function findActiveMentionQuery(text: string, caretIndex: number = text.length): ActiveMentionQuery | null {
  const safeCaret = Math.max(0, Math.min(caretIndex, text.length));
  const prefix = text.slice(0, safeCaret);
  const match = /(^|\s)@([a-zA-Z0-9._-]{0,40})$/.exec(prefix);
  if (!match) return null;
  const startIndex = match.index + match[1].length;
  return { query: match[2].toLowerCase(), startIndex, endIndex: safeCaret };
}

export function insertMentionAtQuery(
  text: string,
  handle: string,
  caretIndex: number = text.length,
): { nextText: string; nextCaret: number } {
  const active = findActiveMentionQuery(text, caretIndex);
  if (active) {
    const before = text.slice(0, active.startIndex);
    const after = text.slice(active.endIndex);
    const inserted = `@${handle} `;
    return {
      nextText: `${before}${inserted}${after}`,
      nextCaret: before.length + inserted.length,
    };
  }
  const separator = text.length === 0 || /\s$/.test(text) ? '' : ' ';
  const inserted = `${separator}@${handle} `;
  return {
    nextText: `${text}${inserted}`,
    nextCaret: text.length + inserted.length,
  };
}

export type MentionTextFieldProps = {
  label: string;
  value: string;
  onChange(next: string): void;
  candidates: MentionOption[];
  placeholder?: string;
  isDisabled?: boolean;
  inputTestId?: string;
  menuTestId: string;
  menuLabel: string;
  optionTestIdPrefix: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  inputLang?: string;
  inputDir?: 'ltr' | 'rtl' | 'auto';
};

/**
 * Multiline TextField with a WAI-ARIA 1.2 Combobox + Listbox `@mention` popup.
 * Keeps DOM focus inside the `<textarea>` via `aria-activedescendant`, supports
 * ArrowDown/ArrowUp/Home/End/Enter/Tab/Escape, restores caret position after
 * insertion, and announces match counts via a polite `role="status"` region.
 */
export function MentionTextField({
  label,
  value,
  onChange,
  candidates,
  placeholder,
  isDisabled,
  inputTestId,
  menuTestId,
  menuLabel,
  optionTestIdPrefix,
  inputRef,
  inputLang,
  inputDir,
}: MentionTextFieldProps) {
  const listboxId = useId();
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const [caretIndex, setCaretIndex] = useState<number | null>(null);
  const [dismissedQueryKey, setDismissedQueryKey] = useState<string | null>(null);
  const [selectionState, setSelectionState] = useState<{ queryKey: string | null; index: number }>({
    queryKey: null,
    index: 0,
  });

  const mergedRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      internalRef.current = node;
      if (typeof inputRef === 'function') {
        inputRef(node);
      } else if (inputRef && 'current' in inputRef) {
        inputRef.current = node;
      }
    },
    [inputRef],
  );

  const effectiveCaret = caretIndex === null ? value.length : Math.min(caretIndex, value.length);
  const activeQuery = useMemo(() => findActiveMentionQuery(value, effectiveCaret), [value, effectiveCaret]);
  const queryKey = activeQuery ? `${activeQuery.startIndex}:${activeQuery.query}` : null;
  const isDismissed = queryKey !== null && dismissedQueryKey === queryKey;

  const suggestions = useMemo(() => {
    if (!activeQuery) return [];
    const q = activeQuery.query;
    return candidates
      .filter((c) => c.handle.toLowerCase().includes(q) || c.displayName.toLowerCase().includes(q))
      .slice(0, 6);
  }, [activeQuery, candidates]);

  const isOpen = !isDisabled && activeQuery !== null && !isDismissed && suggestions.length > 0;
  const activeIndex =
    selectionState.queryKey === queryKey && suggestions.length > 0
      ? Math.min(selectionState.index, suggestions.length - 1)
      : 0;
  const activeCandidate = isOpen ? suggestions[activeIndex] : undefined;
  const activeOptionId = activeCandidate ? `${listboxId}-option-${activeCandidate.handle}` : undefined;

  const statusMessage = useMemo(() => {
    if (isDisabled || activeQuery === null || isDismissed) return '';
    if (suggestions.length === 0) return 'No matching teammates found.';
    if (suggestions.length === 1) return '1 mention suggestion available.';
    return `${suggestions.length} mention suggestions available.`;
  }, [isDisabled, activeQuery, isDismissed, suggestions.length]);

  const syncCaretFromDom = () => {
    const el = internalRef.current;
    if (!el) return;
    const pos = el.selectionStart;
    setCaretIndex(pos === el.value.length ? null : pos);
  };

  const selectCandidate = (candidate: MentionOption) => {
    const currentCaret = internalRef.current?.selectionStart ?? effectiveCaret;
    const { nextText, nextCaret } = insertMentionAtQuery(value, candidate.handle, currentCaret);
    setDismissedQueryKey(null);
    setCaretIndex(nextCaret === nextText.length ? null : nextCaret);
    onChange(nextText);
    window.requestAnimationFrame(() => {
      const el = internalRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isOpen) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectionState({ queryKey, index: (activeIndex + 1) % suggestions.length });
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectionState({ queryKey, index: (activeIndex - 1 + suggestions.length) % suggestions.length });
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setSelectionState({ queryKey, index: 0 });
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setSelectionState({ queryKey, index: suggestions.length - 1 });
      return;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      const chosen = suggestions[activeIndex];
      if (chosen) {
        event.preventDefault();
        selectCandidate(chosen);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDismissedQueryKey(queryKey);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <TextField
        label={label}
        value={value}
        onChange={(next) => {
          setDismissedQueryKey(null);
          const pos = internalRef.current?.selectionStart;
          setCaretIndex(pos === undefined || pos === next.length ? null : pos);
          onChange(next);
        }}
        multiline
        isDisabled={isDisabled}
        placeholder={placeholder}
        inputTestId={inputTestId}
        inputRef={mergedRef}
        inputLang={inputLang}
        inputDir={inputDir}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        onKeyDown={handleKeyDown}
        onKeyUp={syncCaretFromDom}
        onSelect={syncCaretFromDom}
        onInputClick={syncCaretFromDom}
        onFocus={() => setDismissedQueryKey(null)}
      />
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {statusMessage}
      </div>
      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={menuLabel}
          data-testid={menuTestId}
          className="flex flex-col gap-1 rounded-card border border-line bg-surface p-1.5 shadow-sm"
        >
          {suggestions.map((candidate, index) => {
            const isActive = index === activeIndex;
            const optionId = `${listboxId}-option-${candidate.handle}`;
            return (
              <div
                key={candidate.handle}
                id={optionId}
                role="option"
                tabIndex={-1}
                aria-selected={isActive}
                data-testid={`${optionTestIdPrefix}-${candidate.handle}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setSelectionState({ queryKey, index })}
                onClick={() => selectCandidate(candidate)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    selectCandidate(candidate);
                  }
                }}
                className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-button px-2.5 py-1.5 text-left text-compact hover:bg-wash ${
                  isActive ? 'bg-wash outline-3 outline-solid outline-focus' : ''
                }`}
              >
                <span className="font-semibold text-text">@{candidate.handle}</span>
                <span className="text-meta text-muted">{candidate.secondaryLabel}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
