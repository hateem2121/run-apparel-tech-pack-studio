import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button as AriaButton, Dialog, DialogTrigger } from 'react-aria-components';
import type { LibraryColorwayRecord } from '../../../domain/materialLibrarySchemas';
import {
  findPantoneSwatchByRef,
  formatSwatchLabel,
  type PantoneSwatch,
  searchPantoneSwatches,
} from '../../../domain/pantoneCatalog';
import type { ColorwayVariant } from '../../../domain/schemas';
import { Popover } from '../../components/Popover';

export type MatrixShadePickerProps = {
  ariaLabel: string;
  value: string;
  placeholder: string;
  isReadOnly: boolean;
  rowColorway: ColorwayVariant;
  projectColorways: readonly ColorwayVariant[];
  libraryColorways: readonly LibraryColorwayRecord[];
  pantoneCatalog: readonly PantoneSwatch[];
  onChange(shade: string): void;
};

type PickerOption = {
  key: string;
  label: string;
  value: string;
  hex: string | null;
  meta?: string;
};

function resolveShadeHex(
  shade: string,
  rowColorway: ColorwayVariant,
  projectColorways: readonly ColorwayVariant[],
  libraryColorways: readonly LibraryColorwayRecord[],
  pantoneCatalog: readonly PantoneSwatch[],
): string | null {
  const trimmed = shade.trim();
  if (!trimmed) return null;

  const pantone = findPantoneSwatchByRef(pantoneCatalog, trimmed);
  if (pantone) return pantone.hex;

  const lower = trimmed.toLowerCase();

  if (lower.startsWith('dtm')) {
    if (rowColorway.hexPreview) return rowColorway.hexPreview;
    const rowPantone = findPantoneSwatchByRef(pantoneCatalog, rowColorway.pantoneOrColorRef.value ?? '');
    if (rowPantone) return rowPantone.hex;
  }

  for (const cw of projectColorways) {
    const cwRef = (cw.pantoneOrColorRef.value ?? '').trim().toLowerCase();
    const cwName = cw.name.trim().toLowerCase();
    const cwCode = cw.code.trim().toLowerCase();
    if (
      (cwRef && lower.includes(cwRef)) ||
      (cwName && (lower === cwName || lower.includes(cwName))) ||
      (cwCode && lower.includes(cwCode))
    ) {
      if (cw.hexPreview) return cw.hexPreview;
    }
  }

  for (const lib of libraryColorways) {
    const libRef = lib.pantoneOrColorRef.trim().toLowerCase();
    const libName = lib.name.trim().toLowerCase();
    if ((libRef && lower.includes(libRef)) || (libName && lower.includes(libName))) {
      if (lib.hexPreview) return lib.hexPreview;
    }
  }

  return null;
}

/**
 * Swatch-backed combobox cell for the Colourway Shade Matrix.
 * Uses a portaled React Aria Popover so it never clips inside horizontal-scroll tables.
 */
export function MatrixShadePicker({
  ariaLabel,
  value,
  placeholder,
  isReadOnly,
  rowColorway,
  projectColorways,
  libraryColorways,
  pantoneCatalog,
  onChange,
}: MatrixShadePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');

  const resolvedHex = useMemo(
    () => resolveShadeHex(value, rowColorway, projectColorways, libraryColorways, pantoneCatalog),
    [value, rowColorway, projectColorways, libraryColorways, pantoneCatalog],
  );

  const rowRef = rowColorway.pantoneOrColorRef.value?.trim() ?? '';
  const rowHex =
    rowColorway.hexPreview ?? (rowRef ? (findPantoneSwatchByRef(pantoneCatalog, rowRef)?.hex ?? null) : null);

  const dtmOptions = useMemo<PickerOption[]>(() => {
    const primaryTarget = rowRef || rowColorway.name || rowColorway.code;
    const opts: PickerOption[] = [
      {
        key: 'dtm-primary',
        label: `DTM — ${primaryTarget}`,
        value: `DTM — ${primaryTarget}`,
        hex: rowHex,
        meta: 'Dye to match colorway',
      },
    ];
    if (rowRef && rowColorway.name && rowRef !== rowColorway.name) {
      opts.push({
        key: 'dtm-name',
        label: `DTM — ${rowColorway.name} (${rowRef})`,
        value: `DTM — ${rowColorway.name} (${rowRef})`,
        hex: rowHex,
        meta: 'Dye to match with name',
      });
    }
    const q = query.trim().toLowerCase();
    return q ? opts.filter((o) => `${o.label} ${o.meta ?? ''}`.toLowerCase().includes(q)) : opts;
  }, [query, rowColorway.code, rowColorway.name, rowHex, rowRef]);

  const projectOptions = useMemo<PickerOption[]>(() => {
    const q = query.trim().toLowerCase();
    return projectColorways
      .map((cw) => {
        const ref = cw.pantoneOrColorRef.value?.trim() ?? '';
        const label = ref ? `${ref} ${cw.name}` : `${cw.code} · ${cw.name}`;
        const hex = cw.hexPreview ?? (ref ? (findPantoneSwatchByRef(pantoneCatalog, ref)?.hex ?? null) : null);
        return {
          key: `cw:${cw.id}`,
          label,
          value: ref ? `${ref} ${cw.name}` : cw.name,
          hex,
          meta: cw.code,
        };
      })
      .filter((o) => !q || `${o.label} ${o.meta ?? ''}`.toLowerCase().includes(q));
  }, [pantoneCatalog, projectColorways, query]);

  const libraryOptions = useMemo<PickerOption[]>(() => {
    const q = query.trim().toLowerCase();
    return libraryColorways
      .filter((item) => !item.isArchived)
      .map((item) => {
        const ref = item.pantoneOrColorRef.trim();
        const label = ref ? `${ref} ${item.name}` : `${item.code} · ${item.name}`;
        const hex = item.hexPreview ?? (ref ? (findPantoneSwatchByRef(pantoneCatalog, ref)?.hex ?? null) : null);
        return {
          key: `lib:${item.id}`,
          label,
          value: ref ? `${ref} ${item.name}` : item.name,
          hex,
          meta: `Library v${item.version}`,
        };
      })
      .filter((o) => !q || `${o.label} ${o.meta ?? ''}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [libraryColorways, pantoneCatalog, query]);

  const pantoneOptions = useMemo<PickerOption[]>(() => {
    return searchPantoneSwatches(pantoneCatalog, query, { limit: 10 }).map((swatch) => {
      const label = formatSwatchLabel(swatch);
      return {
        key: `pantone:${swatch.code}`,
        label,
        value: label,
        hex: swatch.hex,
      };
    });
  }, [pantoneCatalog, query]);

  const commit = (nextValue: string) => {
    onChange(nextValue);
    setIsOpen(false);
    setQuery('');
  };

  const trimmedQuery = query.trim();

  return (
    <DialogTrigger
      isOpen={!isReadOnly && isOpen}
      onOpenChange={(open) => {
        if (isReadOnly) return;
        setIsOpen(open);
        if (open) setQuery(value);
      }}
    >
      <AriaButton
        isDisabled={isReadOnly}
        aria-label={`${value.trim() || placeholder} — ${ariaLabel}`}
        data-testid="matrix-shade-trigger"
        className="flex min-h-11 w-full min-w-40 cursor-pointer items-center justify-between gap-2 rounded-button border border-line-control bg-raised px-2.5 py-1.5 text-left text-compact text-text outline-hidden hover:bg-surface data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-focus data-disabled:cursor-not-allowed data-disabled:opacity-60"
      >
        <span className="flex min-w-0 items-center gap-2">
          {value.trim() && (
            <span
              aria-hidden
              data-testid="matrix-swatch-chip"
              className="size-4 shrink-0 rounded-chip border border-line bg-wash"
              style={resolvedHex ? { backgroundColor: resolvedHex } : undefined}
            />
          )}
          <span className={`truncate ${value.trim() ? 'font-mono text-micro text-text' : 'text-micro text-muted'}`}>
            {value.trim() || placeholder}
          </span>
        </span>
        {!isReadOnly && <ChevronDown aria-hidden className="size-4 shrink-0 text-muted" />}
      </AriaButton>

      <Popover placement="bottom start" className="w-80 max-w-[92vw] p-0">
        <Dialog aria-label={ariaLabel} className="flex max-h-96 flex-col outline-hidden">
          <div className="flex items-center gap-2 border-b border-line p-2">
            <div className="relative flex flex-1 items-center">
              <Search aria-hidden className="pointer-events-none absolute left-2.5 size-4 text-muted" />
              <input
                type="text"
                autoFocus
                aria-label="Search swatch or type custom shade"
                placeholder="Search Pantone, DTM, or custom shade…"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && trimmedQuery) {
                    event.preventDefault();
                    commit(trimmedQuery);
                  }
                }}
                className="min-h-11 w-full rounded-button border border-line-control bg-raised pl-8 pr-3 text-compact text-text outline-hidden placeholder:text-muted focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
              />
            </div>
            {value.trim() && (
              <button
                type="button"
                aria-label="Clear shade"
                onClick={() => commit('')}
                className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-button text-muted hover:bg-wash hover:text-text"
              >
                <X aria-hidden className="size-4" />
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5">
            {trimmedQuery && (
              <button
                type="button"
                onClick={() => commit(trimmedQuery)}
                className="mb-1 flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-button bg-surface px-2.5 py-2 text-left text-compact text-text hover:bg-wash"
                data-testid="matrix-use-custom-shade"
              >
                <span className="truncate">
                  Use custom shade: <strong className="font-mono">{trimmedQuery}</strong>
                </span>
              </button>
            )}

            {dtmOptions.length > 0 && (
              <OptionGroup title="Dye-to-Match (DTM)" options={dtmOptions} selectedValue={value} onSelect={commit} />
            )}

            {projectOptions.length > 0 && (
              <OptionGroup
                title="Project colourways"
                options={projectOptions}
                selectedValue={value}
                onSelect={commit}
              />
            )}

            {libraryOptions.length > 0 && (
              <OptionGroup
                title="Brand colour library"
                options={libraryOptions}
                selectedValue={value}
                onSelect={commit}
              />
            )}

            {pantoneOptions.length > 0 && (
              <OptionGroup
                title="Pantone TCX / TPX / C library"
                options={pantoneOptions}
                selectedValue={value}
                onSelect={commit}
              />
            )}
          </div>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

function OptionGroup({
  title,
  options,
  selectedValue,
  onSelect,
}: {
  title: string;
  options: readonly PickerOption[];
  selectedValue: string;
  onSelect(val: string): void;
}) {
  return (
    <div className="mb-1.5 last:mb-0">
      <p className="px-2.5 py-1.5 font-mono text-micro text-muted">{title}</p>
      <ul className="flex flex-col gap-0.5">
        {options.map((opt) => {
          const isSelected = selectedValue.trim().toLowerCase() === opt.value.trim().toLowerCase();
          return (
            <li key={opt.key}>
              <button
                type="button"
                onClick={() => onSelect(opt.value)}
                className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-button px-2.5 py-1.5 text-left text-compact text-text hover:bg-wash ${
                  isSelected ? 'bg-surface font-semibold' : ''
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-4 shrink-0 rounded-chip border border-line bg-wash"
                    style={opt.hex ? { backgroundColor: opt.hex } : undefined}
                  />
                  <span className="truncate font-mono text-micro">{opt.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {opt.meta && <span className="text-micro text-muted">{opt.meta}</span>}
                  {isSelected && <Check aria-hidden className="size-4 text-accent" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
