import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  type ColorStandardSystem,
  findPantoneSwatchByRef,
  formatSwatchLabel,
  loadPantoneCatalog,
  type PantoneSwatch,
  searchPantoneSwatches,
  validateColorReferenceSyntax,
} from '../../domain/pantoneCatalog';

type SwatchSelection = {
  code: string;
  name: string;
  label: string;
  system: ColorStandardSystem;
  hex: string | null;
};

export type LibrarySwatchOption = {
  id: string;
  code: string;
  name: string;
  reference: string;
  hex: string | null;
  system?: ColorStandardSystem;
};

export type PantoneSwatchComboboxProps = {
  label: string;
  value: string;
  selectedSystem?: ColorStandardSystem;
  placeholder?: string;
  isReadOnly?: boolean;
  hideLabel?: boolean;
  compact?: boolean;
  inputTestId?: string;
  librarySwatches?: readonly LibrarySwatchOption[];
  /** When true, selecting a swatch passes `"19-4006 TCX Caviar"` instead of `"19-4006 TCX"`. */
  includeNameInValue?: boolean;
  onChange(value: string): void;
  onSelectSwatch(swatch: SwatchSelection): void;
  onBlur?: () => void;
};

/**
 * Searchable offline Pantone TCX / TPX / C (and optional brand library) swatch combobox.
 * Keeps free-text custom lab-dip entries editable while surfacing non-blocking Pantone/RAL syntax hints.
 */
export function PantoneSwatchCombobox({
  label,
  value,
  selectedSystem,
  placeholder = 'e.g. 19-4006 TCX',
  isReadOnly = false,
  hideLabel = false,
  compact = false,
  inputTestId,
  librarySwatches = [],
  includeNameInValue = false,
  onChange,
  onSelectSwatch,
  onBlur,
}: PantoneSwatchComboboxProps) {
  const inputId = useId();
  const listboxId = useId();
  const hintId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [catalog, setCatalog] = useState<readonly PantoneSwatch[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    let cancelled = false;
    void loadPantoneCatalog().then((items) => {
      if (!cancelled) setCatalog(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  const matchedCatalog = useMemo(() => findPantoneSwatchByRef(catalog, value), [catalog, value]);
  const validation = useMemo(() => validateColorReferenceSyntax(value, selectedSystem), [value, selectedSystem]);

  const filteredLibrary = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (librarySwatches.length === 0) return [];
    if (!q) return librarySwatches.slice(0, 6);
    return librarySwatches
      .filter((item) => `${item.code} ${item.name} ${item.reference}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [librarySwatches, value]);

  const filteredPantone = useMemo(() => searchPantoneSwatches(catalog, value, { limit: 12 }), [catalog, value]);

  const allOptions = useMemo(() => {
    const libItems = filteredLibrary.map((item) => ({
      key: `lib:${item.id}`,
      group: 'library' as const,
      code: item.reference || item.code,
      name: item.name,
      displayLabel: item.reference ? `${item.reference} · ${item.name}` : `${item.code} · ${item.name}`,
      system: item.system ?? ('customer_physical_swatch' as ColorStandardSystem),
      hex: item.hex,
    }));
    const pantoneItems = filteredPantone.map((item) => ({
      key: `pantone:${item.code}`,
      group: 'pantone' as const,
      code: item.code,
      name: item.name,
      displayLabel: formatSwatchLabel(item),
      system: item.system as ColorStandardSystem,
      hex: item.hex,
    }));
    return [...libItems, ...pantoneItems];
  }, [filteredLibrary, filteredPantone]);

  const selectOption = (option: (typeof allOptions)[number]) => {
    const nextLabel = includeNameInValue ? option.displayLabel : option.code;
    onSelectSwatch({
      code: option.code,
      name: option.name,
      label: nextLabel,
      system: option.system,
      hex: option.hex,
    });
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const activeDescendant =
    activeIndex >= 0 && activeIndex < allOptions.length ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <div ref={containerRef} className={`relative flex flex-col ${hideLabel ? '' : 'gap-2'}`}>
      {!hideLabel && (
        <label htmlFor={inputId} className="text-body font-semibold text-text">
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        {matchedCatalog ? (
          <span
            aria-hidden
            className="pointer-events-none absolute left-3 size-4 rounded-chip border border-line"
            style={{ backgroundColor: matchedCatalog.hex }}
          />
        ) : (
          <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-muted" />
        )}
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-label={hideLabel ? label : undefined}
          aria-expanded={!isReadOnly && isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendant}
          aria-describedby={!validation.valid ? hintId : undefined}
          data-ui
          data-testid={inputTestId}
          readOnly={isReadOnly}
          disabled={isReadOnly}
          placeholder={placeholder}
          value={value}
          onFocus={() => {
            if (!isReadOnly) setIsOpen(true);
          }}
          onChange={(event) => {
            onChange(event.currentTarget.value);
            if (!isReadOnly) {
              setIsOpen(true);
              setActiveIndex(-1);
            }
          }}
          onBlur={() => {
            onBlur?.();
          }}
          onKeyDown={(event) => {
            if (isReadOnly) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setIsOpen(true);
              setActiveIndex((prev) => (allOptions.length === 0 ? -1 : (prev + 1) % allOptions.length));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setIsOpen(true);
              setActiveIndex((prev) => (allOptions.length === 0 ? -1 : prev <= 0 ? allOptions.length - 1 : prev - 1));
            } else if (event.key === 'Enter' && isOpen && activeIndex >= 0 && activeIndex < allOptions.length) {
              event.preventDefault();
              selectOption(allOptions[activeIndex]);
            } else if (event.key === 'Escape' && isOpen) {
              event.preventDefault();
              setIsOpen(false);
              setActiveIndex(-1);
            }
          }}
          className={`w-full rounded-button border border-line-control bg-raised pl-9 pr-11 text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60 ${
            compact ? 'min-h-11 font-mono text-compact' : 'h-12 font-mono text-body'
          }`}
        />
        {!isReadOnly && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Toggle ${label} suggestions`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setIsOpen((prev) => !prev);
              inputRef.current?.focus();
            }}
            className="absolute right-0.5 flex size-11 cursor-pointer items-center justify-center rounded-button text-muted hover:text-text"
          >
            <ChevronsUpDown aria-hidden className="size-4" />
          </button>
        )}
      </div>

      {!validation.valid && validation.hint && (
        <p id={hintId} role="note" className="text-compact text-warning" data-testid="pantone-format-hint">
          {validation.hint}
        </p>
      )}

      {!isReadOnly && isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${label} options`}
          data-testid="pantone-swatch-popover"
          className="absolute top-full left-0 z-50 mt-1.5 max-h-72 min-w-72 w-full overflow-y-auto rounded-card bg-raised shadow-xl outline-1 outline-line"
        >
          {filteredLibrary.length > 0 && (
            <div>
              <div className="flex items-center justify-between bg-surface px-3 py-2 font-mono text-micro text-muted">
                <span>Brand colour library</span>
                <span>{filteredLibrary.length}</span>
              </div>
              {allOptions
                .filter((opt) => opt.group === 'library')
                .map((opt) => {
                  const idx = allOptions.indexOf(opt);
                  const isSelected = value.trim().toLowerCase() === opt.code.toLowerCase();
                  return (
                    <button
                      key={opt.key}
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectOption(opt)}
                      className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left text-compact text-text transition-colors hover:bg-wash ${
                        idx === activeIndex || isSelected ? 'bg-surface font-semibold' : ''
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden
                          className="size-5 shrink-0 rounded-chip border border-line bg-wash"
                          style={opt.hex ? { backgroundColor: opt.hex } : undefined}
                        />
                        <span className="truncate font-mono">{opt.displayLabel}</span>
                      </span>
                      {isSelected && <Check aria-hidden className="size-4 shrink-0 text-accent" />}
                    </button>
                  );
                })}
            </div>
          )}

          <div className="flex items-center justify-between bg-surface px-3 py-2 font-mono text-micro text-muted">
            <span>Pantone TCX / TPX / C library</span>
            <span>
              {filteredPantone.length} {filteredPantone.length === 1 ? 'match' : 'matches'}
            </span>
          </div>

          {filteredPantone.length === 0 ? (
            <p className="px-3 py-3 text-compact text-muted">
              No Pantone catalog match. Keep typing to save a custom lab-dip or supplier colour code.
            </p>
          ) : (
            allOptions
              .filter((opt) => opt.group === 'pantone')
              .map((opt) => {
                const idx = allOptions.indexOf(opt);
                const isSelected = matchedCatalog?.code === opt.code;
                return (
                  <button
                    key={opt.key}
                    id={`${listboxId}-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectOption(opt)}
                    className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left text-compact text-text transition-colors hover:bg-wash ${
                      idx === activeIndex || isSelected ? 'bg-surface font-semibold' : ''
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden
                        className="size-5 shrink-0 rounded-chip border border-line"
                        style={opt.hex ? { backgroundColor: opt.hex } : undefined}
                      />
                      <span className="truncate font-mono">{opt.displayLabel}</span>
                    </span>
                    {isSelected && <Check aria-hidden className="size-4 shrink-0 text-accent" />}
                  </button>
                );
              })
          )}
        </div>
      )}
    </div>
  );
}
