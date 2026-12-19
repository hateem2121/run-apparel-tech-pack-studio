import { BookMarked, Link2, Trash2, Unlink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { extractLibraryMaterialSpec } from '../../../domain/materialLibrarySync';
import { getDuplicateMaterialCodes, normalizeMaterialCode } from '../../../domain/materialReferences';
import { techPackApiClient } from '../../../services/apiClient';
import {
  createUserTraceableString,
  TRIM_SUBTYPE_LABELS,
  type BomConsumptionUnit,
  type MaterialSpec,
  type TechPackProject,
  type TrimSubtype,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { DecimalField } from '../../components/DecimalField';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { MATERIALS_STEP } from '../../copy/terms';
import {
  applyPartUnit,
  deleteMaterial,
  setPartAmount,
  setPartWaste,
  UNIT_SELECT_LABELS,
  updateMaterial,
  updateMaterialCode,
} from './materialChanges';

export type TrimSheetProps = {
  project: TechPackProject;
  trim: MaterialSpec | null;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onClose(): void;
};

const now = () => new Date().toISOString();

/**
 * Trim & Hardware editor sheet (zippers, buttons, snaps, drawcords, elastic, labels, thread).
 * Hides irrelevant fabric properties (GSM, cuttable width, fibre percentages) and syncs directly
 * to the underlying Factory BOM row.
 */
export function TrimSheet({
  project,
  trim,
  isReadOnly,
  actorId,
  onChange,
  onClose,
}: TrimSheetProps) {
  const [librarySaving, setLibrarySaving] = useState(false);
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);
  const trimId = trim?.id ?? null;
  useEffect(() => {
    setLibraryNotice(null);
  }, [trimId]);

  if (!trim) return null;

  const duplicateCodes = getDuplicateMaterialCodes(project.materials ?? []);
  const normalizedCode = normalizeMaterialCode(trim.materialCode);
  const codeError = !normalizedCode
    ? 'Type a trim code.'
    : duplicateCodes.has(normalizedCode)
      ? 'Another fabric or trim uses this code.'
      : null;

  const specs = trim.trimSpecs ?? { subtype: 'hardware_other' as TrimSubtype };
  const syncedBom = project.bomEntries.find(
    b => b.materialId === trim.id || normalizeMaterialCode(b.partCode) === normalizedCode,
  );

  const patchTrim = (updater: (m: MaterialSpec) => MaterialSpec) => {
    onChange(updateMaterial(project, trim.id, updater, now(), actorId));
  };

  return (
    <Sheet
      title={`${trim.materialCode} · ${trim.materialName || 'Trim & Hardware'}`}
      width="wide"
      isOpen
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      {close => (
        <div className="flex flex-col gap-6">
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3"
            data-testid="trim-library-banner"
          >
            <div className="flex items-center gap-2 text-compact">
              {trim.libraryItemId && trim.syncMode !== 'detached' ? (
                <>
                  <Link2 aria-hidden className="size-4 text-accent" />
                  <span>
                    <strong>Linked to brand library</strong> (v{trim.libraryVersion ?? 1})
                  </span>
                </>
              ) : trim.syncMode === 'detached' ? (
                <>
                  <Unlink aria-hidden className="size-4 text-muted" />
                  <span className="text-muted">
                    <strong>Local copy</strong> — detached from brand library updates
                  </span>
                </>
              ) : (
                <>
                  <BookMarked aria-hidden className="size-4 text-muted" />
                  <span className="text-muted">Project-local trim</span>
                </>
              )}
            </div>
            {!isReadOnly && (
              <div className="flex flex-wrap items-center gap-2">
                {trim.libraryItemId && trim.syncMode !== 'detached' ? (
                  <Button
                    size="small"
                    variant="quiet"
                    data-testid="btn-detach-library-trim"
                    onPress={() => {
                      patchTrim(m => ({ ...m, syncMode: 'detached' }));
                      setLibraryNotice('Detached from library. Future library updates will skip this style.');
                    }}
                  >
                    <Unlink aria-hidden className="size-4" />
                    Detach from library
                  </Button>
                ) : (
                  <Button
                    size="small"
                    isDisabled={librarySaving}
                    data-testid="btn-save-library-trim"
                    onPress={async () => {
                      setLibrarySaving(true);
                      setLibraryNotice(null);
                      try {
                        const { material: saved } = await techPackApiClient.createLibraryMaterial(
                          extractLibraryMaterialSpec(trim),
                        );
                        patchTrim(m => ({
                          ...m,
                          libraryItemId: saved.id,
                          libraryVersion: saved.version,
                          syncMode: 'linked',
                        }));
                        setLibraryNotice(`Saved to brand library (v${saved.version}) and linked.`);
                      } catch (err) {
                        setLibraryNotice(
                          err instanceof Error ? err.message : 'Could not save trim to brand library.',
                        );
                      } finally {
                        setLibrarySaving(false);
                      }
                    }}
                  >
                    <BookMarked aria-hidden className="size-4" />
                    {librarySaving ? 'Saving…' : 'Save to library'}
                  </Button>
                )}
              </div>
            )}
          </div>
          {libraryNotice && (
            <p role="status" className="text-compact text-muted">
              {libraryNotice}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Trim code"
              value={trim.materialCode}
              maxLength={48}
              isReadOnly={isReadOnly}
              errorMessage={codeError}
              onChange={value => onChange(updateMaterialCode(project, trim.id, value, now()))}
            />
            <TextField
              label="Trim or hardware name"
              placeholder="e.g. YKK #5 AquaGuard Centre-Front Zipper"
              value={trim.materialName}
              maxLength={140}
              isReadOnly={isReadOnly}
              onChange={materialName => patchTrim(m => ({ ...m, materialName }))}
            />
            <SelectWithCustom
              label="Kind of trim"
              options={Object.entries(TRIM_SUBTYPE_LABELS).map(([id, label]) => ({ id, label }))}
              customOptionId="hardware_other"
              selectedKey={specs.subtype}
              customValue={specs.customSubtypeLabel ?? ''}
              customFieldLabel="Describe your trim or hardware"
              customPlaceholder="e.g. Magnetic fidlock buckle"
              isDisabled={isReadOnly}
              onSelectChange={nextKey =>
                patchTrim(m => ({
                  ...m,
                  materialClass: 'trim',
                  trimSpecs: { ...specs, subtype: nextKey as TrimSubtype },
                }))
              }
              onCustomChange={customSubtypeLabel =>
                patchTrim(m => ({
                  ...m,
                  materialClass: 'trim',
                  trimSpecs: { ...specs, customSubtypeLabel },
                }))
              }
            />
            <TextField
              label="Where on the garment"
              placeholder="e.g. Centre front, hood drawcord, cuffs"
              value={trim.placementUsage}
              maxLength={200}
              isReadOnly={isReadOnly}
              onChange={placementUsage => patchTrim(m => ({ ...m, placementUsage }))}
            />
            <TextField
              label="Size or gauge"
              placeholder="e.g. #5 coil, 18 mm, 25 mm wide"
              value={specs.sizeOrGauge ?? ''}
              maxLength={80}
              isReadOnly={isReadOnly}
              onChange={sizeOrGauge =>
                patchTrim(m => ({ ...m, trimSpecs: { ...specs, sizeOrGauge } }))
              }
            />
            <TextField
              label="Length or dimensions"
              placeholder="e.g. 68 cm open-end, or varies by size"
              value={specs.lengthSpec ?? ''}
              maxLength={80}
              isReadOnly={isReadOnly}
              onChange={lengthSpec =>
                patchTrim(m => ({ ...m, trimSpecs: { ...specs, lengthSpec } }))
              }
            />
            <TextField
              label="Material & finish"
              placeholder="e.g. Matte black alloy, recycled nylon tape"
              value={trim.compositionSummary.value ?? ''}
              maxLength={200}
              isReadOnly={isReadOnly}
              onChange={val =>
                patchTrim(m => ({
                  ...m,
                  compositionSummary: createUserTraceableString(val, actorId, now()),
                }))
              }
            />
            <TextField
              label="Colour / plating finish"
              placeholder="e.g. Gunmetal, DTM (Dye to match)"
              value={specs.finishNote ?? trim.finishTreatment}
              maxLength={140}
              isReadOnly={isReadOnly}
              onChange={finishNote =>
                patchTrim(m => ({
                  ...m,
                  finishTreatment: finishNote,
                  trimSpecs: { ...specs, finishNote },
                }))
              }
            />
          </div>

          <TextField
            label="Attachment & notes"
            multiline
            placeholder="e.g. Custom engraved puller, bar-tack top and bottom"
            value={trim.notes}
            maxLength={500}
            isReadOnly={isReadOnly}
            onChange={notes => patchTrim(m => ({ ...m, notes }))}
          />

          <MediaAttachmentStrip
            projectId={project.id}
            assetIds={trim.supportingAssetIds ?? []}
            category="reference_image"
            label="Trim / hardware reference photo (optional)"
            helpText="Upload a photo or drawing of the zipper puller, button, snap, cord lock, or buckle."
            isReadOnly={isReadOnly}
            onChange={supportingAssetIds => patchTrim(m => ({ ...m, supportingAssetIds }))}
          />

          <TechnicalDetailsDisclosure
            title="Supplier SKU, quantity per garment & waste % (optional — RUN APPAREL can fill these)"
            hint="Factory purchasing details synced directly to the Factory BOM."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Supplier / trim brand"
                placeholder="e.g. YKK, SBS, Prym, Coats"
                value={trim.supplierRef}
                maxLength={140}
                isReadOnly={isReadOnly}
                onChange={supplierRef => patchTrim(m => ({ ...m, supplierRef }))}
              />
              <TextField
                label="Supplier article / SKU"
                value={trim.supplierMaterialCode}
                maxLength={80}
                isReadOnly={isReadOnly}
                onChange={supplierMaterialCode => patchTrim(m => ({ ...m, supplierMaterialCode }))}
              />
              {syncedBom && (
                <>
                  <DecimalField
                    label="Quantity per garment"
                    value={syncedBom.consumptionPerUnit.value}
                    isReadOnly={isReadOnly}
                    onCommit={val => onChange(setPartAmount(project, syncedBom.id, val, actorId, now()))}
                  />
                  <Select
                    label="Quantity unit"
                    value={syncedBom.consumptionUnit}
                    isDisabled={isReadOnly}
                    onChange={v => {
                      if (!v) return;
                      onChange(
                        applyPartUnit(
                          project,
                          syncedBom.id,
                          String(v) as BomConsumptionUnit,
                          actorId,
                          now(),
                        ),
                      );
                    }}
                  >
                    {Object.entries(UNIT_SELECT_LABELS).map(([id, label]) => (
                      <SelectItem key={id} id={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </Select>
                  <DecimalField
                    label="Waste allowance (%)"
                    value={syncedBom.wasteAllowancePct?.value ?? null}
                    max={100}
                    isReadOnly={isReadOnly}
                    onCommit={val => onChange(setPartWaste(project, syncedBom.id, val, actorId, now()))}
                  />
                </>
              )}
            </div>
          </TechnicalDetailsDisclosure>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {!isReadOnly ? (
              <Button
                variant="quiet"
                className="text-danger"
                data-testid="btn-delete-trim"
                onPress={() => {
                  const res = deleteMaterial(project, trim.id, now(), { cascade: true });
                  if ('project' in res) {
                    onChange(res.project);
                    close();
                  }
                }}
              >
                <Trash2 aria-hidden className="size-4" />
                Delete {trim.materialCode}
              </Button>
            ) : (
              <span />
            )}
            <Button variant="primary" onPress={close}>
              {MATERIALS_STEP.done}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
