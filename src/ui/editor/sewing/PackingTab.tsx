import { useEffect, useState } from 'react';
import { EndOfLifeSchema, type PackagingComponent } from '../../../domain/complianceSchemas';
import { endOfLifeSummary } from '../../../domain/productSafetyEngine';
import { createUserTraceableString, type PackagingConfiguration, type TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { parseMeasureInput } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { SEWING_STEP } from '../../copy/terms';
import {
  addPackagingPart,
  ensurePackagingConfig,
  PACKAGING_MODE_NAMES,
  PACKAGING_PART_KIND_NAMES,
  PACKAGING_PART_MATERIAL_NAMES,
  readComplianceProfile,
  removePackagingPart,
  setUnitsPerCarton,
  updateEndOfLife,
  updatePackagingConfig,
  updatePackagingPart,
} from './sewingChanges';

export type PackingTabProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
};

const now = () => new Date().toISOString();

function PackagingPartSheet({
  project,
  part,
  isReadOnly,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  part: PackagingComponent | null;
  isReadOnly: boolean;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const [weightDraft, setWeightDraft] = useState<string | null>(null);
  const [recycledDraft, setRecycledDraft] = useState<string | null>(null);
  const activePart = useLastNonNull(part);
  const partId = part?.id ?? null;

  useEffect(() => {
    if (!partId) return;
    setWeightDraft(null);
    setRecycledDraft(null);
  }, [partId]);

  const commitChange = (next: TechPackProject) => {
    if (!part) return;
    onChange(next);
  };

  return (
    <Sheet
      title={activePart ? PACKAGING_PART_KIND_NAMES[activePart.kind] : ''}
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
              <SelectWithCustom
                label="Packaging part"
                options={Object.entries(PACKAGING_PART_KIND_NAMES).map(([id, name]) => ({ id, label: name }))}
                customOptionId="other"
                selectedKey={activePart.kind}
                customValue={activePart.customKindLabel ?? ''}
                customFieldLabel="What packaging part is this?"
                customPlaceholder="e.g. Cornstarch mailer"
                isDisabled={isReadOnly}
                onSelectChange={(v) =>
                  commitChange(
                    updatePackagingPart(project, activePart.id, { kind: v as PackagingComponent['kind'] }, now()),
                  )
                }
                onCustomChange={(customKindLabel) =>
                  commitChange(updatePackagingPart(project, activePart.id, { customKindLabel }, now()))
                }
              />
              <SelectWithCustom
                label="Material"
                options={Object.entries(PACKAGING_PART_MATERIAL_NAMES).map(([id, name]) => ({ id, label: name }))}
                customOptionId="other_plastic"
                selectedKey={activePart.material}
                customValue={activePart.customMaterialLabel ?? ''}
                customFieldLabel="What packaging material?"
                customPlaceholder="e.g. PLA bio-film"
                isDisabled={isReadOnly}
                onSelectChange={(v) =>
                  commitChange(
                    updatePackagingPart(
                      project,
                      activePart.id,
                      { material: v as PackagingComponent['material'] },
                      now(),
                    ),
                  )
                }
                onCustomChange={(customMaterialLabel) =>
                  commitChange(updatePackagingPart(project, activePart.id, { customMaterialLabel }, now()))
                }
              />
              <TextField
                label="Weight (g)"
                inputMode="decimal"
                value={weightDraft ?? (activePart.weightGrams === null ? '' : String(activePart.weightGrams))}
                isReadOnly={isReadOnly}
                onChange={(raw) => {
                  if (!part) return;
                  setWeightDraft(raw);
                  const parsed = parseMeasureInput(raw, false);
                  if (!('error' in parsed)) {
                    onChange(updatePackagingPart(project, part.id, { weightGrams: parsed.value }, now()));
                  }
                }}
                onBlur={() => setWeightDraft(null)}
              />
              <TextField
                label="Post-consumer recycled (%)"
                inputMode="decimal"
                value={
                  recycledDraft ??
                  (activePart.postConsumerRecycledPct ? String(activePart.postConsumerRecycledPct) : '')
                }
                isReadOnly={isReadOnly}
                onChange={(raw) => {
                  if (!part) return;
                  setRecycledDraft(raw);
                  const parsed = parseMeasureInput(raw, false);
                  if (!('error' in parsed)) {
                    const pct = Math.min(100, Math.max(0, parsed.value ?? 0));
                    onChange(updatePackagingPart(project, part.id, { postConsumerRecycledPct: pct }, now()));
                  }
                }}
                onBlur={() => setRecycledDraft(null)}
              />
              <Select
                label="Recyclable"
                value={activePart.recyclable}
                isDisabled={isReadOnly}
                onChange={(v) =>
                  v &&
                  commitChange(
                    updatePackagingPart(
                      project,
                      activePart.id,
                      { recyclable: String(v) as PackagingComponent['recyclable'] },
                      now(),
                    ),
                  )
                }
              >
                <SelectItem id="unknown">Not known</SelectItem>
                <SelectItem id="yes">Yes</SelectItem>
                <SelectItem id="no">No</SelectItem>
              </Select>
            </div>
            <TextField
              label="Printed marking (maker, batch, material)"
              value={activePart.marking}
              maxLength={200}
              isReadOnly={isReadOnly}
              onChange={(marking) => commitChange(updatePackagingPart(project, activePart.id, { marking }, now()))}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isReadOnly ? (
                <Button
                  variant="quiet"
                  onPress={() => {
                    commitChange(removePackagingPart(project, activePart.id, now()));
                    close();
                  }}
                >
                  {SEWING_STEP.remove(PACKAGING_PART_KIND_NAMES[activePart.kind])}
                </Button>
              ) : (
                <span />
              )}
              <Button variant="primary" onPress={close}>
                {SEWING_STEP.done}
              </Button>
            </div>
          </div>
        )
      }
    </Sheet>
  );
}

function EndOfLifeSheet({
  project,
  isOpen,
  isReadOnly,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  isOpen: boolean;
  isReadOnly: boolean;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const profile = readComplianceProfile(project);
  const endOfLife = profile.endOfLife ?? EndOfLifeSchema.parse({});
  const commitChange = (next: TechPackProject) => {
    if (!isOpen) return;
    onChange(next);
  };

  return (
    <Sheet
      title="End of life and take-back"
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <p className="text-label text-muted">
            Record take-back and recycling facts used for EU and California textile schemes.
          </p>
          <CheckboxRow
            label="Designed to come apart for recycling"
            isSelected={endOfLife.designedForDisassembly}
            isDisabled={isReadOnly}
            onChange={(designedForDisassembly) =>
              commitChange(updateEndOfLife(project, { designedForDisassembly }, now()))
            }
          />
          <Select
            label="Trims removable"
            value={endOfLife.trimsRemovable}
            isDisabled={isReadOnly}
            onChange={(v) =>
              v &&
              commitChange(
                updateEndOfLife(project, { trimsRemovable: String(v) as typeof endOfLife.trimsRemovable }, now()),
              )
            }
          >
            <SelectItem id="unknown">Not known</SelectItem>
            <SelectItem id="yes">Yes</SelectItem>
            <SelectItem id="no">No</SelectItem>
          </Select>
          <TextField
            label="Durability (tests, washes)"
            value={endOfLife.durabilityNote}
            maxLength={300}
            isReadOnly={isReadOnly}
            onChange={(durabilityNote) => commitChange(updateEndOfLife(project, { durabilityNote }, now()))}
          />
          <TextField
            label="Repair information"
            value={endOfLife.repairInformation}
            maxLength={300}
            isReadOnly={isReadOnly}
            onChange={(repairInformation) => commitChange(updateEndOfLife(project, { repairInformation }, now()))}
          />
          <TextField
            label="Recyclability note"
            multiline
            value={endOfLife.recyclabilityNote}
            maxLength={300}
            isReadOnly={isReadOnly}
            onChange={(recyclabilityNote) => commitChange(updateEndOfLife(project, { recyclabilityNote }, now()))}
          />
          <div className="flex justify-end">
            <Button variant="primary" onPress={close}>
              {SEWING_STEP.done}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

export function PackingTab({ project, isReadOnly, actorId, onChange }: PackingTabProps) {
  const [cartonDraft, setCartonDraft] = useState<string | null>(null);
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  const [eolOpen, setEolOpen] = useState(false);

  const packaging = ensurePackagingConfig(project, actorId, now());
  const profile = readComplianceProfile(project);
  const parts = profile.packagingComponents;
  const editingPart = parts.find((p) => p.id === editingPartId) ?? null;
  const summary = endOfLifeSummary(project, profile);
  const weights = Object.entries(summary.totalWeightBySize);

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Garment packing */}
      <section
        aria-labelledby="sewing-packing-title"
        className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-col gap-1">
          <h3 id="sewing-packing-title" className="text-body font-bold">
            {SEWING_STEP.packingTitle}
          </h3>
          <p className="text-label text-muted">{SEWING_STEP.packingHelp}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Packing style"
            value={packaging.applicabilityMode}
            isDisabled={isReadOnly}
            onChange={(v) => {
              if (!v) return;
              onChange(
                updatePackagingConfig(
                  project,
                  actorId,
                  { applicabilityMode: String(v) as PackagingConfiguration['applicabilityMode'] },
                  now(),
                ),
              );
            }}
          >
            {Object.entries(PACKAGING_MODE_NAMES).map(([id, label]) => (
              <SelectItem key={id} id={id}>
                {label}
              </SelectItem>
            ))}
          </Select>

          {packaging.applicabilityMode === 'custom' && (
            <TextField
              label="Describe your packing style"
              placeholder="e.g. Rigid magnetic gift box"
              value={packaging.customPackingStyleLabel ?? ''}
              maxLength={120}
              isReadOnly={isReadOnly}
              onChange={(customPackingStyleLabel) =>
                onChange(updatePackagingConfig(project, actorId, { customPackingStyleLabel }, now()))
              }
            />
          )}

          <TextField
            label="Folding or stuffing method"
            placeholder="e.g. 28 × 35 cm flat fold"
            value={packaging.foldingInstructions.value ?? ''}
            isReadOnly={isReadOnly}
            onChange={(val) =>
              onChange(
                updatePackagingConfig(
                  project,
                  actorId,
                  { foldingInstructions: createUserTraceableString(val, actorId, now()) },
                  now(),
                ),
              )
            }
          />

          <TextField
            label="Polybag and warning"
            placeholder="e.g. Recycled LDPE bag with warning"
            value={packaging.polybagDimensionsAndWarning.value ?? ''}
            isReadOnly={isReadOnly}
            onChange={(val) =>
              onChange(
                updatePackagingConfig(
                  project,
                  actorId,
                  { polybagDimensionsAndWarning: createUserTraceableString(val, actorId, now()) },
                  now(),
                ),
              )
            }
          />

          <TextField
            label="Size ratio per carton"
            placeholder="e.g. S:4, M:8, L:8, XL:4"
            value={packaging.assortmentRatioSpec}
            maxLength={240}
            isReadOnly={isReadOnly}
            onChange={(assortmentRatioSpec) =>
              onChange(updatePackagingConfig(project, actorId, { assortmentRatioSpec }, now()))
            }
          />
        </div>

        <TextField
          label="Extra packing notes"
          multiline
          value={packaging.packingNotes}
          maxLength={500}
          isReadOnly={isReadOnly}
          onChange={(packingNotes) => onChange(updatePackagingConfig(project, actorId, { packingNotes }, now()))}
        />

        <MediaAttachmentStrip
          projectId={project.id}
          assetIds={packaging.supportingAssetIds ?? []}
          category="reference_image"
          label="Folding / packaging reference images (optional)"
          helpText="Upload polybag artwork, folding diagram, box layout, or carton sticker mockup."
          isReadOnly={isReadOnly}
          onChange={(supportingAssetIds) =>
            onChange(updatePackagingConfig(project, actorId, { supportingAssetIds }, now()))
          }
        />
      </section>

      <TechnicalDetailsDisclosure
        title={`Master carton & EU packaging compliance (${parts.length} ${parts.length === 1 ? 'part' : 'parts'} · optional — RUN APPAREL can fill these)`}
        hint="Export master carton dimensions, EU 2025/40 packaging material breakdown, and end-of-life recycling details."
      >
        <div className="grid gap-4 sm:grid-cols-2 rounded-card bg-surface p-4">
          <TextField
            label="Pieces per master carton"
            inputMode="numeric"
            placeholder="e.g. 24"
            value={
              cartonDraft ?? (packaging.unitsPerCarton.value === null ? '' : String(packaging.unitsPerCarton.value))
            }
            isReadOnly={isReadOnly}
            onChange={(raw) => {
              setCartonDraft(raw);
              const parsed = parseMeasureInput(raw, false);
              if (!('error' in parsed)) {
                onChange(setUnitsPerCarton(project, parsed.value, actorId, now()));
              }
            }}
            onBlur={() => setCartonDraft(null)}
          />
          <TextField
            label="Master carton size"
            placeholder="e.g. 60 × 40 × 35 cm"
            value={packaging.masterCartonDimensionsSpec.value ?? ''}
            isReadOnly={isReadOnly}
            onChange={(val) =>
              onChange(
                updatePackagingConfig(
                  project,
                  actorId,
                  { masterCartonDimensionsSpec: createUserTraceableString(val, actorId, now()) },
                  now(),
                ),
              )
            }
          />
          <TextField
            label="Individual bag / wrap material"
            placeholder="e.g. 40 micron recycled LDPE or glassine paper"
            value={packaging.individualPackagingMaterial.value ?? ''}
            isReadOnly={isReadOnly}
            onChange={(val) =>
              onChange(
                updatePackagingConfig(
                  project,
                  actorId,
                  { individualPackagingMaterial: createUserTraceableString(val, actorId, now()) },
                  now(),
                ),
              )
            }
          />
          <TextField
            label="Barcode / SKU sticker format"
            placeholder="e.g. EAN-13 + style/colour/size sticker on bag"
            value={packaging.barcodeOrCustomerRefFormat ?? ''}
            maxLength={200}
            isReadOnly={isReadOnly}
            onChange={(barcodeOrCustomerRefFormat) =>
              onChange(updatePackagingConfig(project, actorId, { barcodeOrCustomerRefFormat }, now()))
            }
          />
        </div>

        {/* 2. Packaging parts (EU 2025/40) */}
        <section
          aria-labelledby="sewing-pkgparts-title"
          className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h3 id="sewing-pkgparts-title" className="text-body font-bold">
                {SEWING_STEP.packingPartsTitle} ({parts.length})
              </h3>
              <p className="text-label text-muted">
                EU rules ask for each bag, carton and hang tag’s material and recycled share.
              </p>
            </div>
            {!isReadOnly && (
              <Button
                size="small"
                onPress={() => {
                  const { project: next, created } = addPackagingPart(project, now());
                  onChange(next);
                  setEditingPartId(created.id);
                }}
              >
                {SEWING_STEP.addPackingPart}
              </Button>
            )}
          </div>

          {parts.length === 0 ? (
            <p className="text-label text-muted">{SEWING_STEP.noPackingParts}</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {parts.map((part, idx) => (
                <li key={part.id} className="flex flex-col justify-between gap-3 rounded-card bg-raised p-4">
                  <div className="flex flex-col gap-1">
                    <p className="font-semibold text-body">
                      {PACKAGING_PART_KIND_NAMES[part.kind]} · {PACKAGING_PART_MATERIAL_NAMES[part.material]}
                    </p>
                    <p className="text-label text-muted">
                      {part.weightGrams === null ? 'Weight not set' : `${part.weightGrams} g`} ·{' '}
                      {part.postConsumerRecycledPct}% recycled
                    </p>
                  </div>
                  <div className="flex justify-end">
                    <Button size="small" onPress={() => setEditingPartId(part.id)}>
                      {SEWING_STEP.edit(`part ${idx + 1}`)}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 3. End of life & take-back */}
        <section aria-labelledby="sewing-eol-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 id="sewing-eol-title" className="text-body font-bold">
              {SEWING_STEP.endOfLifeTitle}
            </h3>
            <Button size="small" onPress={() => setEolOpen(true)}>
              {SEWING_STEP.editEndOfLife}
            </Button>
          </div>
          <dl className="grid gap-3 rounded-card bg-raised p-4 text-label sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-muted">Garment weight per size</dt>
              <dd className="text-text">
                {weights.length > 0 ? weights.map(([s, g]) => `${s} ${g} g`).join(' · ') : 'Not entered yet'}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-muted">Main fabric mix</dt>
              <dd className="text-text">{summary.mainFabricMix || 'No fibre mix on shell material'}</dd>
            </div>
            <div>
              <dt className="font-semibold text-muted">Single fibre (95% or more)</dt>
              <dd className="text-text">{summary.monoMaterial ? 'Yes' : 'No'}</dd>
            </div>
            <div>
              <dt className="font-semibold text-muted">Plastic packaging per garment</dt>
              <dd className="text-text">
                {summary.plasticPackagingGrams === null ? 'Not complete' : `${summary.plasticPackagingGrams} g`}
              </dd>
            </div>
          </dl>
        </section>
      </TechnicalDetailsDisclosure>

      <PackagingPartSheet
        project={project}
        part={editingPart}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setEditingPartId(null)}
      />

      <EndOfLifeSheet
        project={project}
        isOpen={eolOpen}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setEolOpen(false)}
      />
    </div>
  );
}
