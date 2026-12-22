import { useEffect, useState } from 'react';
import {
  BOM_QUANTITY_UNIT_LABELS,
  getApplicablePartSizes,
  isPartSizeAmount,
  type PartSizeAmount,
} from '../../../domain/bomUnits';
import { getBomMaterialLabel } from '../../../domain/materialReferences';
import { MAX_DIMENSION_MAGNITUDE } from '../../../domain/measurementEngine';
import {
  BOM_COMPONENT_CATEGORY_LABELS,
  type BomComponentCategory,
  type BomConsumptionUnit,
  type BomEntry,
  createUserTraceableString,
  type SizeEntry,
  type TechPackProject,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { parseMeasureInput } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { MATERIALS_STEP } from '../../copy/terms';
import {
  applyPartUnit,
  needsPartUnitConfirm,
  partRemovalDetails,
  partUnitDetails,
  setPartAmount,
  setPartWaste,
  UNIT_SELECT_LABELS,
  updatePart,
} from './materialChanges';

const now = () => new Date().toISOString();

export function ConfirmRemovePartDialog({
  project,
  part,
  onConfirm,
  onClose,
}: {
  project: TechPackProject;
  part: BomEntry | null;
  onConfirm(): void;
  onClose(): void;
}) {
  const activePart = useLastNonNull(part);
  const details = activePart ? partRemovalDetails(project, activePart) : null;
  return (
    <Dialog
      title={details?.title ?? ''}
      isOpen={Boolean(part)}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activePart &&
        details && (
          <div className="flex flex-col gap-4">
            <p>{details.summary}</p>
            {details.references.length > 0 && (
              <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto pl-5 text-label">
                {(() => {
                  const seen = new Map<string, number>();
                  return details.references.slice(0, 5).map((ref) => {
                    const n = seen.get(ref) ?? 0;
                    seen.set(ref, n + 1);
                    return (
                      <li key={n === 0 ? ref : `${ref}-${n}`} className="list-disc">
                        {ref}
                      </li>
                    );
                  });
                })()}
                {details.references.length > 5 && (
                  <li className="list-disc">Plus {details.references.length - 5} more</li>
                )}
              </ul>
            )}
            <div className="flex flex-wrap justify-end gap-3">
              <Button onPress={close}>{MATERIALS_STEP.cancel}</Button>
              <Button
                variant="primary"
                onPress={() => {
                  if (!part) return;
                  onConfirm();
                  close();
                }}
              >
                {MATERIALS_STEP.remove(activePart.partCode)}
              </Button>
            </div>
          </div>
        )
      }
    </Dialog>
  );
}

export function ConfirmUnitDialog({
  part,
  nextUnit,
  onConfirm,
  onClose,
}: {
  part: BomEntry | null;
  nextUnit: BomConsumptionUnit | null;
  onConfirm(): void;
  onClose(): void;
}) {
  const active = useLastNonNull(part && nextUnit ? { part, nextUnit } : null);
  const details = active ? partUnitDetails(active.part, active.nextUnit) : null;
  return (
    <Dialog
      title={details?.title ?? ''}
      isOpen={Boolean(part && nextUnit)}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        details && (
          <div className="flex flex-col gap-4">
            <p>{details.body}</p>
            <div className="flex flex-wrap justify-end gap-3">
              <Button onPress={close}>{MATERIALS_STEP.cancel}</Button>
              <Button
                variant="primary"
                onPress={() => {
                  if (!part || !nextUnit) return;
                  onConfirm();
                  close();
                }}
              >
                {MATERIALS_STEP.changeUnit}
              </Button>
            </div>
          </div>
        )
      }
    </Dialog>
  );
}

export function PartSizeAmountsDialog({
  part,
  sizes,
  isReadOnly,
  onApply,
  onClose,
}: {
  part: BomEntry | null;
  sizes: SizeEntry[];
  isReadOnly: boolean;
  onApply(amounts: PartSizeAmount[]): void;
  onClose(): void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const activePart = useLastNonNull(part);
  const partId = part?.id ?? null;

  useEffect(() => {
    if (!partId) return;
    setDrafts({});
    setError(null);
  }, [partId]);

  const applicableSizes = activePart ? getApplicablePartSizes(activePart, sizes) : [];
  const unit = activePart ? BOM_QUANTITY_UNIT_LABELS[activePart.consumptionUnit] : '';
  const usual = activePart ? (activePart.consumptionPerUnit.value ?? activePart.quantityPerUnit?.value ?? null) : null;
  const hasUsual = usual !== null && usual > 0 && isPartSizeAmount(usual);

  const readValue = (sizeCode: string) => {
    if (sizeCode in drafts) return drafts[sizeCode];
    const override = activePart?.sizeVariants?.[sizeCode]?.quantityOverride;
    return override == null ? '' : String(override);
  };

  return (
    <Dialog
      title={activePart ? `Amounts by size · ${activePart.partCode}` : ''}
      isOpen={Boolean(part)}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activePart && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!part) return;
              const out: PartSizeAmount[] = [];
              for (const size of applicableSizes) {
                const raw = readValue(size.code).trim();
                if (!raw) {
                  out.push({ sizeCode: size.code, amount: null });
                  continue;
                }
                const parsed = parseMeasureInput(raw, false);
                if ('error' in parsed || parsed.value === null || !isPartSizeAmount(parsed.value)) {
                  setError(
                    `Size ${size.code} needs an amount from 0 to ${MAX_DIMENSION_MAGNITUDE.toLocaleString('en')}.`,
                  );
                  return;
                }
                out.push({ sizeCode: size.code, amount: parsed.value });
              }
              onApply(out);
              close();
            }}
          >
            <p className="text-label text-muted">
              {hasUsual
                ? `Usual amount per garment is ${usual} ${unit}. Leave a size blank to use the usual amount, or type 0 for none.`
                : 'Leave a size blank if its amount is not set yet, or type 0 for none.'}
            </p>
            {error && (
              <p role="alert" className="text-label text-danger">
                {error}
              </p>
            )}
            <div className="flex max-h-72 flex-col gap-3 overflow-y-auto pr-1">
              {applicableSizes.map((size) => (
                <div key={size.id} className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3">
                  <span className="font-mono text-body font-semibold">{size.code}</span>
                  {isReadOnly ? (
                    <span className="font-mono text-label text-muted">
                      {activePart.sizeVariants?.[size.code]?.quantityOverride == null
                        ? hasUsual
                          ? `Uses usual (${usual} ${unit})`
                          : 'Not set'
                        : `${activePart.sizeVariants[size.code].quantityOverride} ${unit}`}
                    </span>
                  ) : (
                    <TextField
                      label={`Amount for size ${size.code}`}
                      inputMode="decimal"
                      placeholder={hasUsual ? String(usual) : 'Amount'}
                      value={readValue(size.code)}
                      onChange={(value) => {
                        setDrafts((prev) => ({ ...prev, [size.code]: value }));
                        if (error) setError(null);
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap justify-end gap-3">
              <Button onPress={close}>{isReadOnly ? MATERIALS_STEP.close : MATERIALS_STEP.cancel}</Button>
              {!isReadOnly && (
                <Button type="submit" variant="primary">
                  {MATERIALS_STEP.apply}
                </Button>
              )}
            </div>
          </form>
        )
      }
    </Dialog>
  );
}

export type PartSheetProps = {
  project: TechPackProject;
  part: BomEntry | null;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onRequestUnitChange(part: BomEntry, nextUnit: BomConsumptionUnit): void;
  onRequestRemove(part: BomEntry): void;
  onOpenSizeAmounts(part: BomEntry): void;
  onClose(): void;
};

export function PartSheet({
  project,
  part,
  isReadOnly,
  actorId,
  onChange,
  onRequestUnitChange,
  onRequestRemove,
  onOpenSizeAmounts,
  onClose,
}: PartSheetProps) {
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  const [wasteDraft, setWasteDraft] = useState<string | null>(null);
  const activePart = useLastNonNull(part);
  const partId = part?.id ?? null;

  useEffect(() => {
    if (!partId) return;
    setAmountDraft(null);
    setWasteDraft(null);
  }, [partId]);

  const materials = project.materials ?? [];
  const linked = activePart ? materials.find((m) => m.id === activePart.materialId) : undefined;
  const currentMaterialLabel = activePart ? getBomMaterialLabel(activePart, linked) : '';
  const amountValue = activePart
    ? (activePart.consumptionPerUnit.value ?? activePart.quantityPerUnit?.value ?? null)
    : null;
  const applicableSizes = activePart ? getApplicablePartSizes(activePart, project.sizeSystem.sizes) : [];
  const sizeOverrideCount = activePart
    ? Object.values(activePart.sizeVariants ?? {}).filter((s) => s.quantityOverride != null).length
    : 0;

  const commitChange = (next: TechPackProject) => {
    if (!part) return;
    onChange(next);
  };

  return (
    <Sheet
      title={activePart ? `${activePart.partCode} · ${activePart.componentName || 'Part'}` : ''}
      width="wide"
      isOpen={Boolean(part)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activePart && (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Part code"
                value={activePart.partCode}
                isReadOnly={isReadOnly}
                onChange={(value) =>
                  commitChange(updatePart(project, activePart.id, (p) => ({ ...p, partCode: value }), now()))
                }
              />
              <SelectWithCustom
                label="Part type"
                options={Object.entries(BOM_COMPONENT_CATEGORY_LABELS).map(([id, label]) => ({ id, label }))}
                customOptionId="custom_component"
                selectedKey={activePart.componentCategory}
                customValue={activePart.customPartCategoryLabel ?? ''}
                customFieldLabel="Describe your part type"
                customPlaceholder="e.g. Reflective piping"
                isDisabled={isReadOnly}
                onSelectChange={(val) =>
                  commitChange(
                    updatePart(
                      project,
                      activePart.id,
                      (p) => ({
                        ...p,
                        componentCategory: val as BomComponentCategory,
                        verificationStatus: 'unverified',
                      }),
                      now(),
                    ),
                  )
                }
                onCustomChange={(customPartCategoryLabel) =>
                  commitChange(updatePart(project, activePart.id, (p) => ({ ...p, customPartCategoryLabel }), now()))
                }
              />
              <TextField
                label="Part name"
                value={activePart.componentName}
                isReadOnly={isReadOnly}
                onChange={(value) =>
                  commitChange(updatePart(project, activePart.id, (p) => ({ ...p, componentName: value }), now()))
                }
              />
              <TextField
                label="Where it goes"
                value={activePart.placement}
                isReadOnly={isReadOnly}
                onChange={(value) =>
                  commitChange(updatePart(project, activePart.id, (p) => ({ ...p, placement: value }), now()))
                }
              />
            </div>

            <Select
              label="Linked material"
              value={linked ? `material:${linked.id}` : 'none'}
              isDisabled={isReadOnly}
              description={!linked && currentMaterialLabel ? `Saved link: ${currentMaterialLabel}` : undefined}
              onChange={(value) => {
                const chosen = String(value ?? 'none');
                const nextMat = materials.find((m) => `material:${m.id}` === chosen);
                commitChange(
                  updatePart(
                    project,
                    activePart.id,
                    (p) => ({
                      ...p,
                      materialId: nextMat?.id,
                      materialCode: nextMat?.materialCode ?? '',
                      verificationStatus: 'unverified',
                    }),
                    now(),
                  ),
                );
              }}
            >
              <SelectItem id="none">No linked material</SelectItem>
              {materials.map((m) => (
                <SelectItem key={m.id} id={`material:${m.id}`}>
                  {`${m.materialCode} · ${m.materialName}`}
                </SelectItem>
              ))}
            </Select>

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="What it is made of"
                placeholder="e.g. 80% cotton, 20% polyester"
                value={activePart.composition.value ?? ''}
                isReadOnly={isReadOnly}
                errorMessage={activePart.composition.value ? null : 'Write what this part is made of.'}
                onChange={(value) =>
                  commitChange(
                    updatePart(
                      project,
                      activePart.id,
                      (p) => ({ ...p, composition: createUserTraceableString(value, actorId, now()) }),
                      now(),
                    ),
                  )
                }
              />
              <TextField
                label="Weight"
                placeholder="e.g. 320 gsm"
                value={activePart.weightSpec.value ?? ''}
                isReadOnly={isReadOnly}
                onChange={(value) =>
                  commitChange(
                    updatePart(
                      project,
                      activePart.id,
                      (p) => ({ ...p, weightSpec: createUserTraceableString(value, actorId, now()) }),
                      now(),
                    ),
                  )
                }
              />
            </div>

            <section aria-labelledby="part-amount-title" className="flex flex-col gap-4 rounded-card bg-surface p-4">
              <h3 id="part-amount-title" className="text-body font-bold">
                Amount and waste
              </h3>
              <div className="grid gap-4 sm:grid-cols-3">
                <TextField
                  label="Amount per garment"
                  inputMode="decimal"
                  value={amountDraft ?? (amountValue === null ? '' : String(amountValue))}
                  isReadOnly={isReadOnly}
                  onChange={(raw) => {
                    if (!part) return;
                    setAmountDraft(raw);
                    const parsed = parseMeasureInput(raw, false);
                    if (!('error' in parsed)) {
                      onChange(setPartAmount(project, part.id, parsed.value, actorId, now()));
                    }
                  }}
                  onBlur={() => setAmountDraft(null)}
                />
                <Select
                  label="Unit"
                  value={activePart.consumptionUnit}
                  isDisabled={isReadOnly}
                  onChange={(value) => {
                    if (!part || !value) return;
                    const nextUnit = String(value) as BomConsumptionUnit;
                    if (needsPartUnitConfirm(part, nextUnit)) {
                      onRequestUnitChange(part, nextUnit);
                    } else {
                      onChange(applyPartUnit(project, part.id, nextUnit, actorId, now()));
                    }
                  }}
                >
                  {Object.entries(UNIT_SELECT_LABELS).map(([id, label]) => (
                    <SelectItem key={id} id={id}>
                      {label}
                    </SelectItem>
                  ))}
                </Select>
                <TextField
                  label="Waste (%)"
                  inputMode="decimal"
                  value={
                    wasteDraft ??
                    (activePart.wasteAllowancePct?.value == null ? '' : String(activePart.wasteAllowancePct.value))
                  }
                  isReadOnly={isReadOnly}
                  onChange={(raw) => {
                    if (!part) return;
                    setWasteDraft(raw);
                    const parsed = parseMeasureInput(raw, false);
                    if (!('error' in parsed) && (parsed.value === null || parsed.value <= 100)) {
                      onChange(setPartWaste(project, part.id, parsed.value, actorId, now()));
                    }
                  }}
                  onBlur={() => setWasteDraft(null)}
                />
              </div>

              {applicableSizes.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-label text-muted">
                    {sizeOverrideCount > 0
                      ? `${sizeOverrideCount} ${sizeOverrideCount === 1 ? 'size has' : 'sizes have'} a custom amount.`
                      : 'Every size uses the usual amount.'}
                  </p>
                  <Button
                    size="small"
                    onPress={() => {
                      if (part) onOpenSizeAmounts(part);
                    }}
                  >
                    {MATERIALS_STEP.bySize}
                  </Button>
                </div>
              )}
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isReadOnly ? (
                <Button
                  variant="quiet"
                  onPress={() => {
                    if (part) onRequestRemove(part);
                  }}
                >
                  {MATERIALS_STEP.remove(activePart.partCode)}
                </Button>
              ) : (
                <span />
              )}
              <Button variant="primary" onPress={close}>
                {MATERIALS_STEP.done}
              </Button>
            </div>
          </div>
        )
      }
    </Sheet>
  );
}
