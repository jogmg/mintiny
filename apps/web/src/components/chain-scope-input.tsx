'use client';

import { CHAIN_KEYS, CHAINS } from '@mintiny/chains';
import {
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { LuX } from 'react-icons/lu';
import {
  addChainTokens,
  filterChainOptions,
  findUnsupportedChainTokens,
  isSupportedChainInput,
  resolveChainToken,
  unsupportedChainMessage,
  type ChainOption,
} from '@/lib/chain-scope';

const CHAIN_OPTIONS: ChainOption[] = CHAIN_KEYS.map((key) => ({
  key,
  name: CHAINS[key].name,
}));

function chainNameFor(key: string): string {
  return CHAIN_OPTIONS.find((option) => option.key === key)?.name ?? key;
}

export function ChainScopeInput({
  id,
  value,
  onChange,
  placeholder = 'All chains (or e.g. base, ethereum)',
}: {
  id: string;
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const errorId = `${listboxId}-error`;

  const suggestions = useMemo(
    () => filterChainOptions(query, value, CHAIN_OPTIONS),
    [query, value],
  );
  const showSuggestions = open && query.trim().length > 0 && suggestions.length > 0;
  const resolvedIndex = Math.min(activeIndex, Math.max(suggestions.length - 1, 0));
  const activeSuggestion = suggestions[resolvedIndex];
  const trimmedQuery = query.trim();
  const queryUnsupported =
    trimmedQuery.length > 0 && !isSupportedChainInput(trimmedQuery, CHAIN_OPTIONS);
  const displayError = queryUnsupported
    ? unsupportedChainMessage([trimmedQuery])
    : error;

  function commitKey(key: string) {
    const next = addChainTokens(value, [key], CHAIN_OPTIONS);
    if (next.length !== value.length) onChange(next);
    setQuery('');
    setOpen(false);
    setActiveIndex(0);
    setError(null);
  }

  function removeChain(key: string) {
    onChange(value.filter((item) => item !== key));
    inputRef.current?.focus();
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    if (!raw.includes(',')) {
      setError(null);
      setQuery(raw);
      setOpen(raw.trim().length > 0);
      setActiveIndex(0);
      return;
    }

    const parts = raw.split(',');
    const remainder = parts.pop() ?? '';
    const unsupported = findUnsupportedChainTokens(parts, CHAIN_OPTIONS);
    const next = addChainTokens(value, parts, CHAIN_OPTIONS);
    if (next.length !== value.length) onChange(next);
    setQuery(remainder.replace(/^\s+/, ''));
    setOpen(remainder.trim().length > 0);
    setActiveIndex(0);
    setError(unsupported.length > 0 ? unsupportedChainMessage(unsupported) : null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const trimmed = query.trim();
    const candidateKey =
      (showSuggestions ? activeSuggestion?.key : undefined) ??
      (trimmed ? resolveChainToken(trimmed, CHAIN_OPTIONS) : null);

    if (event.key === 'ArrowDown') {
      if (suggestions.length === 0) return;
      event.preventDefault();
      if (!showSuggestions) {
        setOpen(true);
        setActiveIndex(0);
      } else {
        setActiveIndex((index) => (index + 1) % suggestions.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      event.preventDefault();
      if (!showSuggestions) {
        setOpen(true);
        setActiveIndex(suggestions.length - 1);
      } else {
        setActiveIndex((index) => (index - 1 + suggestions.length) % suggestions.length);
      }
      return;
    }

    if ((event.key === 'Tab' && !event.shiftKey) || event.key === 'Enter') {
      if (!candidateKey) {
        if (
          event.key === 'Enter' &&
          trimmed &&
          !isSupportedChainInput(trimmed, CHAIN_OPTIONS)
        ) {
          event.preventDefault();
          setError(unsupportedChainMessage([trimmed]));
        }
        return;
      }
      event.preventDefault();
      commitKey(candidateKey);
      return;
    }

    if (event.key === 'Escape' && showSuggestions) {
      event.preventDefault();
      setOpen(false);
      return;
    }

    if (event.key === 'Backspace' && query === '' && value.length > 0) {
      event.preventDefault();
      onChange(value.slice(0, -1));
    }
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
    }
  }

  return (
    <div className="chain-scope" onBlur={handleBlur}>
      <div className="chain-scope-input-area">
        <div className="chain-scope-control" onClick={() => inputRef.current?.focus()}>
          {value.map((key) => {
            const label = chainNameFor(key);
            return (
              <span key={key} className="chain-scope-chip">
                <span>{label}</span>
                <button
                  type="button"
                  className="chain-scope-chip-remove"
                  aria-label={`Remove ${label}`}
                  title={`Remove ${label}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    removeChain(key);
                  }}
                >
                  <LuX aria-hidden="true" />
                </button>
              </span>
            );
          })}
          <input
            ref={inputRef}
            id={id}
            className="chain-scope-field"
            role="combobox"
            aria-expanded={showSuggestions}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-invalid={displayError ? true : undefined}
            aria-describedby={displayError ? errorId : undefined}
            aria-activedescendant={
              showSuggestions ? `${listboxId}-option-${resolvedIndex}` : undefined
            }
            autoComplete="off"
            spellCheck={false}
            placeholder={value.length > 0 ? 'Add another chain' : placeholder}
            value={query}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              if (query.trim().length > 0) setOpen(true);
            }}
          />
        </div>
        {showSuggestions ? (
          <ul
            id={listboxId}
            role="listbox"
            aria-label="Chain suggestions"
            className="chain-scope-suggestions"
          >
            {suggestions.map((option, index) => (
              <li
                key={option.key}
                id={`${listboxId}-option-${index}`}
                role="option"
                aria-selected={index === resolvedIndex}
                className={`chain-scope-suggestion${index === resolvedIndex ? ' is-active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => commitKey(option.key)}
              >
                <span>{option.name}</span>
                <span className="chain-scope-suggestion-key">{option.key}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {displayError ? (
        <p id={errorId} className="chain-scope-error" role="alert">
          {displayError}
        </p>
      ) : null}
    </div>
  );
}
