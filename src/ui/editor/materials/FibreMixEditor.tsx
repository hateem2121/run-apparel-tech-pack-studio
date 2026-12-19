import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { STUDIO_FIBRE_OPTIONS } from '../../../domain/fibreNames';
import { validateMaterialFiberComposition } from '../../../domain/manufacturingEngine';
import type { MaterialSpec, TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { parseMeasureInput } from '../../components/measureInput';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { StatusChip } from '../../components/StatusChip';
import {
  addMaterialFiber,
  remainingFiberPercentage,
  removeMaterialFiber,
  updateMaterialFiber,
} from './materialChanges';

export type FibreMixEditorProps = {
  project: TechPackProject;
  material: MaterialSpec;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
};

const now = () => new Date().toISOString();
const KNOWN_FIBRE_LABELS = new Set(STUDIO_FIBRE_OPTIONS.map(o => o.label));

/**
 * Smart 100%-locking Fibre Mix Editor:
 * - Uses the curated legal fibre dropdown (`STUDIO_FIBRE_OPTIONS`) with "Not listed — type your own…"
 * - Pre-fills the next row with the remaining percentage (100% on first row; e.g. 20% after 80%)
 * - Picking a fibre from the dropdown immediately commits it (zero forgotten "Add" button clicks!)
 * - Hides the Add row automatically once total reaches 100% and marks the mix complete.
 */
export function FibreMixEditor({
  project,
  material,
  isReadOnly,
  actorId,
  onChange,
}: FibreMixEditorProps) {
  const remaining = remainingFiberPercentage(material);
  const [newPctText, setNewPctText] = useState(remaining > 0 ? String(remaining) : '');
  const [newSelectedKey, setNewSelectedKey] = useState('');
  const [newCustomText, setNewCustomText] = useState('');
  const [pctDrafts, setPctDrafts] = useState<Record<number, string>>({});
  const [customRows, setCustomRows] = useState<Record<number, boolean>>({});
  const [customDrafts, setCustomDrafts] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNewPctText(remaining > 0 ? String(remaining) : '');
    setNewSelectedKey('');
    setNewCustomText('');
    setPctDrafts({});
    setError(null);
  }, [material.id, remaining]);

  useEffect(() => {
    setCustomRows({});
    setCustomDrafts({});
  }, [material.id]);

  const fiberCheck = validateMaterialFiberComposition(material);
  const isComplete = fiberCheck.status === 'valid_complete_100';
  const fiberTone = isComplete
    ? 'done'
    : fiberCheck.status === 'invalid_exceeds_100' ||
        fiberCheck.status === 'invalid_negative_fiber' ||
        fiberCheck.status === 'invalid_marked_complete_total'
      ? 'error'
      : 'warning';
  const fiberStatusText =
    fiberCheck.status === 'empty_draft'
      ? 'No fibre mix entered'
      : isComplete
        ? '100% — Complete'
        : `${fiberCheck.totalPercentage}% total · ${remaining}% remaining`;

  const usedLower = new Set(material.compositionFibers.map(f => f.fiberName.trim().toLowerCase()));
  const availableOptions = STUDIO_FIBRE_OPTIONS.filter(
    opt => !usedLower.has(opt.label.toLowerCase()),
  );

  const commitNewFibre = (fibreName: string, pctRaw: string) => {
    const trimmed = fibreName.trim();
    if (!trimmed) return;
    const parsed = parseMeasureInput(pctRaw || String(remaining), { allowZero: false });
    const pct = 'error' in parsed || parsed.value === null ? remaining : parsed.value;
    const result = addMaterialFiber(project, material.id, trimmed, pct, actorId, now());
    if ('error' in result) {
      setError(result.error);
    } else {
      setError(null);
      setNewSelectedKey('');
      setNewCustomText('');
      onChange(result.project);
    }
  };

  return (
    <section
      aria-labelledby="material-fibres-title"
      className="flex flex-col gap-4 rounded-card bg-surface p-4"
      data-testid="fibre-mix-editor"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="material-fibres-title" className="text-body font-bold">
          Fibre mix
        </h3>
        <div role="status" aria-live="polite">
          <StatusChip tone={fiberTone}>{fiberStatusText}</StatusChip>
        </div>
      </div>
      <p className="text-[15px] text-muted">
        Pick each fibre in this fabric. Percentages lock automatically once they add up to 100%.
      </p>

      {/* Existing fibre rows — inline editable */}
      {material.compositionFibers.length > 0 && (
        <ul className="flex flex-col gap-3">
          {material.compositionFibers.map((fiber, index) => {
            const isKnown = KNOWN_FIBRE_LABELS.has(fiber.fiberName);
            const isCustomMode = Boolean(customRows[index]) || !isKnown;
            const rowOptions = STUDIO_FIBRE_OPTIONS.filter(
              opt =>
                opt.label.toLowerCase() === fiber.fiberName.toLowerCase() ||
                !usedLower.has(opt.label.toLowerCase()),
            );
            const pctValue =
              index in pctDrafts ? pctDrafts[index] : String(fiber.percentage);
            const customDisplayValue =
              index in customDrafts
                ? customDrafts[index]
                : isKnown
                  ? ''
                  : fiber.fiberName;

            return (
              <li
                key={index}
                className="grid gap-3 rounded-card bg-raised p-3 sm:grid-cols-[minmax(0,1fr)_6.5rem_auto] sm:items-end"
              >
                <SelectWithCustom
                  label={`Fibre ${index + 1}`}
                  options={rowOptions}
                  customOptionId="__custom__"
                  selectedKey={isCustomMode ? '__custom__' : fiber.fiberName}
                  customValue={isCustomMode ? customDisplayValue : ''}
                  customFieldLabel="Type fibre name"
                  customPlaceholder="e.g. Modal-Silk blend"
                  isDisabled={isReadOnly}
                  onSelectChange={nextKey => {
                    if (nextKey === '__custom__') {
                      setCustomRows(prev => ({ ...prev, [index]: true }));
                      setCustomDrafts(prev => ({ ...prev, [index]: isKnown ? '' : fiber.fiberName }));
                      setError(null);
                      return;
                    }
                    setCustomRows(prev => {
                      const next = { ...prev };
                      delete next[index];
                      return next;
                    });
                    setCustomDrafts(prev => {
                      const next = { ...prev };
                      delete next[index];
                      return next;
                    });
                    const res = updateMaterialFiber(
                      project,
                      material.id,
                      index,
                      { fiberName: nextKey },
                      actorId,
                      now(),
                    );
                    if ('error' in res) setError(res.error);
                    else {
                      setError(null);
                      onChange(res.project);
                    }
                  }}
                  onCustomChange={customName => {
                    setCustomDrafts(prev => ({ ...prev, [index]: customName }));
                    if (!customName.trim()) return;
                    const res = updateMaterialFiber(
                      project,
                      material.id,
                      index,
                      { fiberName: customName },
                      actorId,
                      now(),
                    );
                    if ('error' in res) setError(res.error);
                    else {
                      setError(null);
                      onChange(res.project);
                    }
                  }}
                />
                <label className="flex flex-col gap-1 text-[14px] font-semibold text-text">
                  <span>%</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isReadOnly}
                    aria-label={`Percentage for ${fiber.fiberName}`}
                    value={pctValue}
                    onChange={event => {
                      const raw = event.target.value;
                      setPctDrafts(prev => ({ ...prev, [index]: raw }));
                      const parsed = parseMeasureInput(raw, { allowZero: false });
                      if (!('error' in parsed) && parsed.value !== null) {
                        const res = updateMaterialFiber(
                          project,
                          material.id,
                          index,
                          { percentage: parsed.value },
                          actorId,
                          now(),
                        );
                        if ('error' in res) setError(res.error);
                        else {
                          setError(null);
                          onChange(res.project);
                        }
                      }
                    }}
                    onBlur={() =>
                      setPctDrafts(prev => {
                        const next = { ...prev };
                        delete next[index];
                        return next;
                      })
                    }
                    className="h-11 w-full rounded-button border border-line-control bg-surface px-3 font-mono text-[15px] text-text tabular-nums outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  />
                </label>
                {!isReadOnly && (
                  <Button
                    size="small"
                    variant="quiet"
                    aria-label={`Remove ${fiber.fiberName}`}
                    onPress={() => {
                      setError(null);
                      setCustomRows({});
                      setCustomDrafts({});
                      onChange(removeMaterialFiber(project, material.id, index, actorId, now()));
                    }}
                  >
                    <Trash2 aria-hidden className="size-4" />
                    Remove
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Next fibre row — hidden automatically once total hits 100%! */}
      {!isReadOnly && !isComplete && remaining > 0 && (
        <div
          className="grid gap-3 rounded-card border border-dashed border-line-control bg-wash/40 p-3 sm:grid-cols-[minmax(0,1fr)_6.5rem_auto] sm:items-end"
          data-testid="fibre-mix-add-row"
        >
          <SelectWithCustom
            label={
              material.compositionFibers.length === 0
                ? 'Choose main fibre'
                : `Add remaining fibre (${remaining}% left)`
            }
            options={[{ id: '', label: 'Select a fibre…' }, ...availableOptions]}
            customOptionId="__custom__"
            selectedKey={newSelectedKey}
            customValue={newCustomText}
            customFieldLabel="Type your custom fibre"
            customPlaceholder="e.g. Merino-Cashmere, Bamboo lyocell"
            onSelectChange={nextKey => {
              setNewSelectedKey(nextKey);
              setError(null);
              if (nextKey && nextKey !== '__custom__') {
                commitNewFibre(nextKey, newPctText);
              }
            }}
            onCustomChange={val => {
              setNewCustomText(val);
              setError(null);
            }}
          />
          <label className="flex flex-col gap-1 text-[14px] font-semibold text-text">
            <span>%</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label="New fibre percentage"
              value={newPctText}
              onChange={event => {
                setNewPctText(event.target.value);
                setError(null);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && newSelectedKey === '__custom__' && newCustomText.trim()) {
                  event.preventDefault();
                  commitNewFibre(newCustomText, newPctText);
                }
              }}
              className="h-11 w-full rounded-button border border-line-control bg-raised px-3 font-mono text-[15px] text-text tabular-nums outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
            />
          </label>
          {newSelectedKey === '__custom__' && (
            <Button
              size="small"
              isDisabled={!newCustomText.trim()}
              onPress={() => commitNewFibre(newCustomText, newPctText)}
            >
              Add
            </Button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-[15px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
