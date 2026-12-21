import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { extractLibraryMaterialSpec } from '../../../domain/materialLibrarySync';
import { getDuplicateMaterialCodes, normalizeMaterialCode } from '../../../domain/materialReferences';
import { convertFabricWeight } from '../../../domain/measurementEngine';
import {
  createUserTraceableNumber,
  createUserTraceableString,
  GARMENT_LAYER_LABELS,
  type GarmentLayer,
  type MaterialSpec,
  type MaterialType,
  type TechPackProject,
} from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { parseMeasureInput } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { MATERIALS_STEP } from '../../copy/terms';
import { FibreMixEditor } from './FibreMixEditor';
import { LibraryLinkBar } from './LibraryLinkBar';
import { deleteMaterial, MATERIAL_TYPE_NAMES, updateMaterial, updateMaterialCode } from './materialChanges';

export type MaterialSheetProps = {
  project: TechPackProject;
  material: MaterialSpec | null;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onClose(): void;
};

const now = () => new Date().toISOString();

export function MaterialSheet({ project, material, isReadOnly, actorId, onChange, onClose }: MaterialSheetProps) {
  const [weightDraft, setWeightDraft] = useState<string | null>(null);
  const [widthDraft, setWidthDraft] = useState<string | null>(null);

  const materialId = material?.id ?? null;
  useEffect(() => {
    void materialId;
    setWeightDraft(null);
    setWidthDraft(null);
  }, [materialId]);

  if (!material) return null;

  const duplicateCodes = getDuplicateMaterialCodes(project.materials ?? []);
  const normalizedCode = normalizeMaterialCode(material.materialCode);
  const codeError = !normalizedCode
    ? 'Type a material code.'
    : duplicateCodes.has(normalizedCode)
      ? 'Another material uses this code.'
      : null;

  const patchMaterial = (updater: (m: MaterialSpec) => MaterialSpec) => {
    onChange(updateMaterial(project, material.id, updater, now(), actorId));
  };

  const commitNumber = (field: 'weightSpec' | 'usableWidth', raw: string) => {
    const parsed = parseMeasureInput(raw, false);
    if ('error' in parsed) return;
    patchMaterial((m) => ({ ...m, [field]: createUserTraceableNumber(parsed.value, actorId, now()) }));
  };

  return (
    <Sheet
      title={`${material.materialCode} · ${material.materialName || 'Material'}`}
      width="wide"
      isOpen
      onOpenChange={(open) => {
        if (!open) {
          setWeightDraft(null);
          setWidthDraft(null);
          onClose();
        }
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <LibraryLinkBar
            itemId={material.id}
            libraryItemId={material.libraryItemId}
            libraryVersion={material.libraryVersion}
            syncMode={material.syncMode}
            entityLabel="fabric"
            testIdPrefix="material"
            isReadOnly={isReadOnly}
            onDetach={() => patchMaterial((m) => ({ ...m, syncMode: 'detached' }))}
            onSave={async () => {
              const { material: saved } = await techPackApiClient.createLibraryMaterial(
                extractLibraryMaterialSpec(material),
              );
              return saved;
            }}
            onLink={(saved) =>
              patchMaterial((m) => ({
                ...m,
                libraryItemId: saved.id,
                libraryVersion: saved.version,
                syncMode: 'linked',
              }))
            }
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Material code"
              value={material.materialCode}
              maxLength={48}
              isReadOnly={isReadOnly}
              errorMessage={codeError}
              onChange={(value) => onChange(updateMaterialCode(project, material.id, value, now()))}
            />
            <TextField
              label="Material name"
              value={material.materialName}
              isReadOnly={isReadOnly}
              onChange={(value) => patchMaterial((m) => ({ ...m, materialName: value }))}
            />
            <SelectWithCustom
              label="Garment layer"
              options={Object.entries(GARMENT_LAYER_LABELS).map(([id, label]) => ({ id, label }))}
              customOptionId="other_layer"
              selectedKey={material.garmentLayer ?? 'outer_shell'}
              customValue={material.customLayerLabel ?? ''}
              customFieldLabel="Describe this garment layer"
              customPlaceholder="e.g. Hood fleece lining, Underarm gusset"
              isDisabled={isReadOnly}
              onSelectChange={(nextKey) =>
                patchMaterial((m) => ({ ...m, materialClass: 'fabric', garmentLayer: nextKey as GarmentLayer }))
              }
              onCustomChange={(customLayerLabel) => patchMaterial((m) => ({ ...m, customLayerLabel }))}
            />
            <SelectWithCustom
              label="Kind of material"
              options={Object.entries(MATERIAL_TYPE_NAMES).map(([id, name]) => ({ id, label: name }))}
              customOptionId="other"
              selectedKey={material.materialType}
              customValue={material.customMaterialTypeLabel ?? ''}
              customFieldLabel="Describe your material type"
              customPlaceholder="e.g. 3-Layer Bonded Softshell"
              isDisabled={isReadOnly}
              onSelectChange={(nextKey) => patchMaterial((m) => ({ ...m, materialType: nextKey as MaterialType }))}
              onCustomChange={(customMaterialTypeLabel) => patchMaterial((m) => ({ ...m, customMaterialTypeLabel }))}
            />
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2 items-end">
                <TextField
                  label={`Weight (${material.weightUnit === 'oz_yd2' ? 'oz/yd²' : material.weightUnit === 'gsm' ? 'GSM' : material.weightUnit})`}
                  value={weightDraft ?? (material.weightSpec.value === null ? '' : String(material.weightSpec.value))}
                  isReadOnly={isReadOnly}
                  inputMode="decimal"
                  onChange={(raw) => {
                    setWeightDraft(raw);
                    commitNumber('weightSpec', raw);
                  }}
                  onBlur={() => setWeightDraft(null)}
                />
                <Select
                  label="Weight unit"
                  value={material.weightUnit}
                  isDisabled={isReadOnly}
                  onChange={(v) => {
                    if (!v) return;
                    const nextUnit = String(v) as MaterialSpec['weightUnit'];
                    const cur = material.weightSpec.value;
                    let converted = cur;
                    if (
                      cur !== null &&
                      (material.weightUnit === 'gsm' || material.weightUnit === 'oz_yd2') &&
                      (nextUnit === 'gsm' || nextUnit === 'oz_yd2')
                    ) {
                      converted = convertFabricWeight(cur, material.weightUnit, nextUnit);
                    }
                    setWeightDraft(null);
                    patchMaterial((m) => ({
                      ...m,
                      weightUnit: nextUnit,
                      weightSpec: createUserTraceableNumber(converted, actorId, now()),
                    }));
                  }}
                >
                  <SelectItem id="gsm">GSM (g/m²)</SelectItem>
                  <SelectItem id="oz_yd2">oz/yd²</SelectItem>
                  <SelectItem id="g_m">g/m</SelectItem>
                  <SelectItem id="not_applicable">N/A</SelectItem>
                </Select>
              </div>
              {material.weightSpec.value !== null &&
                (material.weightUnit === 'gsm' || material.weightUnit === 'oz_yd2') && (
                  <p className="font-mono text-meta text-muted" data-testid="fabric-weight-conversion">
                    {material.weightUnit === 'oz_yd2'
                      ? `${material.weightSpec.value} oz/yd² ≈ ${convertFabricWeight(material.weightSpec.value, 'oz_yd2', 'gsm')} GSM`
                      : `${material.weightSpec.value} GSM ≈ ${convertFabricWeight(material.weightSpec.value, 'gsm', 'oz_yd2')} oz/yd²`}
                  </p>
                )}
            </div>
            <TextField
              label="Finish or treatment"
              value={material.finishTreatment}
              isReadOnly={isReadOnly}
              onChange={(value) => patchMaterial((m) => ({ ...m, finishTreatment: value }))}
            />
          </div>

          <TechnicalDetailsDisclosure
            title="Technical & mill details (optional — RUN APPAREL can fill these for you)"
            hint="Cuttable width, shrinkage limits, and internal mill codes are usually confirmed by the factory."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2 items-end">
                <TextField
                  label={`Cuttable width (${material.widthUnit})`}
                  value={widthDraft ?? (material.usableWidth.value === null ? '' : String(material.usableWidth.value))}
                  isReadOnly={isReadOnly}
                  inputMode="decimal"
                  onChange={(raw) => {
                    setWidthDraft(raw);
                    commitNumber('usableWidth', raw);
                  }}
                  onBlur={() => setWidthDraft(null)}
                />
                <Select
                  label="Unit"
                  value={material.widthUnit}
                  isDisabled={isReadOnly}
                  onChange={(v) => {
                    if (!v) return;
                    patchMaterial((m) => ({ ...m, widthUnit: String(v) as MaterialSpec['widthUnit'] }));
                  }}
                >
                  <SelectItem id="cm">cm</SelectItem>
                  <SelectItem id="in">in</SelectItem>
                  <SelectItem id="mm">mm</SelectItem>
                  <SelectItem id="not_applicable">N/A</SelectItem>
                </Select>
              </div>
              <TextField
                label="Shrinkage limit"
                placeholder="e.g. ±3% length / ±3% width"
                value={material.shrinkageRequirement.value ?? ''}
                isReadOnly={isReadOnly}
                onChange={(value) =>
                  patchMaterial((m) => ({
                    ...m,
                    shrinkageRequirement: createUserTraceableString(value, actorId, now()),
                  }))
                }
              />
              <TextField
                label="Mill or supplier name"
                value={material.supplierRef}
                maxLength={140}
                isReadOnly={isReadOnly}
                onChange={(supplierRef) => patchMaterial((m) => ({ ...m, supplierRef }))}
              />
              <TextField
                label="Mill article / fabric code"
                value={material.supplierMaterialCode}
                maxLength={80}
                isReadOnly={isReadOnly}
                onChange={(supplierMaterialCode) => patchMaterial((m) => ({ ...m, supplierMaterialCode }))}
              />
            </div>
          </TechnicalDetailsDisclosure>

          <FibreMixEditor
            project={project}
            material={material}
            isReadOnly={isReadOnly}
            actorId={actorId}
            onChange={onChange}
          />

          <MediaAttachmentStrip
            projectId={project.id}
            assetIds={material.supportingAssetIds ?? []}
            category="color_swatch"
            label="Fabric texture / swatch photos (optional)"
            helpText="Upload a close-up photo of the fabric texture, weave, knit grain, or mill swatch card."
            isReadOnly={isReadOnly}
            onChange={(supportingAssetIds) =>
              onChange(updateMaterial(project, material.id, (m) => ({ ...m, supportingAssetIds }), now(), actorId))
            }
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            {!isReadOnly ? (
              <Button
                variant="quiet"
                className="text-danger"
                data-testid="btn-delete-material"
                onPress={() => {
                  const result = deleteMaterial(project, material.id, now(), { cascade: true });
                  if ('project' in result) {
                    onChange(result.project);
                    close();
                  }
                }}
              >
                <Trash2 aria-hidden className="size-4" />
                Delete {material.materialCode}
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
