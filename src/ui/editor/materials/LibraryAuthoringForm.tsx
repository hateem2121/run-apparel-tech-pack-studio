import { Info } from 'lucide-react';
import type { Key } from 'react-aria-components';
import {
  COLOR_STANDARD_SYSTEM_LABELS,
  type ColorStandardSystem,
  inferColorStandardSystem,
  PHYSICAL_LAB_DIP_DISCLAIMER,
} from '../../../domain/pantoneCatalog';
import {
  GARMENT_LAYER_LABELS,
  type GarmentLayer,
  type MaterialType,
  TRIM_SUBTYPE_LABELS,
  type TrimSubtype,
} from '../../../domain/schemas';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { PantoneSwatchCombobox } from '../../components/PantoneSwatchCombobox';
import { Select, SelectItem } from '../../components/Select';
import { TextField } from '../../components/TextField';
import { SwatchUploader } from '../../materials/SwatchUploader';
import {
  type ColorwayFormDraft,
  defaultMaterialTypeForConstruction,
  defaultMaterialTypeForTrimSubtype,
  FABRIC_CONSTRUCTION_LABELS,
  FABRIC_MATERIAL_TYPE_ORDER,
  type FabricConstruction,
  formatArchiveWarning,
  type MaterialFormDraft,
  TRIM_MATERIAL_TYPE_ORDER,
} from './libraryAuthoring';
import { MATERIAL_TYPE_NAMES } from './materialChanges';

const GARMENT_LAYER_KEYS = Object.keys(GARMENT_LAYER_LABELS) as GarmentLayer[];
const TRIM_SUBTYPE_KEYS = Object.keys(TRIM_SUBTYPE_LABELS) as TrimSubtype[];
const FABRIC_CONSTRUCTION_KEYS: readonly FabricConstruction[] = ['knit', 'woven', 'nonwoven'];

const CONSTRUCTION_LINKED_TYPES: ReadonlySet<MaterialType> = new Set([
  'knit_fabric',
  'woven_fabric',
  'nonwoven_interlining',
]);

export type LibraryMaterialFormProps = {
  kind: 'fabric' | 'trim';
  draft: MaterialFormDraft;
  isReadOnly?: boolean;
  compactSwatch?: boolean;
  onChange(updater: (prev: MaterialFormDraft) => MaterialFormDraft): void;
};

export function LibraryMaterialForm({
  kind,
  draft,
  isReadOnly = false,
  compactSwatch = false,
  onChange,
}: LibraryMaterialFormProps) {
  const materialTypeOrder = kind === 'trim' ? TRIM_MATERIAL_TYPE_ORDER : FABRIC_MATERIAL_TYPE_ORDER;

  return (
    <div className="grid gap-3.5 sm:grid-cols-2" data-testid="library-material-form">
      <div className="sm:col-span-2">
        <SwatchUploader
          assetIds={draft.supportingAssetIds}
          onChange={(supportingAssetIds) => onChange((prev) => ({ ...prev, supportingAssetIds }))}
          isReadOnly={isReadOnly}
          label={kind === 'trim' ? 'Trim swatch photo' : 'Fabric swatch photo'}
          compact={compactSwatch}
        />
      </div>

      {kind === 'fabric' ? (
        <>
          <Select
            label="Garment layer"
            value={draft.garmentLayer}
            isDisabled={isReadOnly}
            buttonTestId="library-garment-layer-select"
            onChange={(key: Key | null) => {
              if (!key) return;
              onChange((prev) => ({ ...prev, garmentLayer: key as GarmentLayer }));
            }}
          >
            {GARMENT_LAYER_KEYS.map((layer) => (
              <SelectItem key={layer} id={layer}>
                {GARMENT_LAYER_LABELS[layer]}
              </SelectItem>
            ))}
          </Select>

          <Select
            label="Construction"
            value={draft.knitOrWoven}
            isDisabled={isReadOnly}
            buttonTestId="library-construction-select"
            onChange={(key: Key | null) => {
              if (!key) return;
              const nextConstruction = key as FabricConstruction;
              onChange((prev) => ({
                ...prev,
                knitOrWoven: nextConstruction,
                materialType: CONSTRUCTION_LINKED_TYPES.has(prev.materialType)
                  ? defaultMaterialTypeForConstruction(nextConstruction)
                  : prev.materialType,
              }));
            }}
          >
            {FABRIC_CONSTRUCTION_KEYS.map((construction) => (
              <SelectItem key={construction} id={construction}>
                {FABRIC_CONSTRUCTION_LABELS[construction]}
              </SelectItem>
            ))}
          </Select>
        </>
      ) : (
        <Select
          label="Trim subtype"
          value={draft.trimSubtype}
          isDisabled={isReadOnly}
          buttonTestId="library-trim-subtype-select"
          onChange={(key: Key | null) => {
            if (!key) return;
            const nextSubtype = key as TrimSubtype;
            onChange((prev) => ({
              ...prev,
              trimSubtype: nextSubtype,
              materialType:
                prev.materialType === defaultMaterialTypeForTrimSubtype(prev.trimSubtype)
                  ? defaultMaterialTypeForTrimSubtype(nextSubtype)
                  : prev.materialType,
            }));
          }}
        >
          {TRIM_SUBTYPE_KEYS.map((subtype) => (
            <SelectItem key={subtype} id={subtype}>
              {TRIM_SUBTYPE_LABELS[subtype]}
            </SelectItem>
          ))}
        </Select>
      )}

      <Select
        label="Material type"
        value={draft.materialType}
        isDisabled={isReadOnly}
        buttonTestId="library-material-type-select"
        onChange={(key: Key | null) => {
          if (!key) return;
          onChange((prev) => ({ ...prev, materialType: key as MaterialType }));
        }}
      >
        {materialTypeOrder.map((type) => (
          <SelectItem key={type} id={type}>
            {MATERIAL_TYPE_NAMES[type]}
          </SelectItem>
        ))}
      </Select>

      <TextField
        label={kind === 'trim' ? 'Trim code' : 'Material code'}
        value={draft.materialCode}
        isReadOnly={isReadOnly}
        onChange={(materialCode) => onChange((prev) => ({ ...prev, materialCode }))}
      />

      <TextField
        label={kind === 'trim' ? 'Trim name' : 'Fabric name'}
        value={draft.materialName}
        isReadOnly={isReadOnly}
        placeholder={kind === 'trim' ? 'e.g. YKK #5 AquaGuard Zipper' : 'e.g. 420 GSM Heavyweight French Terry'}
        onChange={(materialName) => onChange((prev) => ({ ...prev, materialName }))}
      />

      <TextField
        label={kind === 'trim' ? 'Composition / material' : 'Composition'}
        value={draft.composition}
        isReadOnly={isReadOnly}
        placeholder={kind === 'trim' ? 'e.g. Matte black alloy' : 'e.g. 100% Organic Cotton'}
        onChange={(composition) => onChange((prev) => ({ ...prev, composition }))}
      />

      {kind === 'fabric' && (
        <TextField
          label="Weight (GSM)"
          value={draft.weightGsm}
          isReadOnly={isReadOnly}
          inputMode="decimal"
          placeholder="e.g. 420"
          onChange={(weightGsm) => onChange((prev) => ({ ...prev, weightGsm }))}
        />
      )}

      <TextField
        label="Supplier / mill"
        value={draft.supplierRef}
        isReadOnly={isReadOnly}
        placeholder="e.g. YKK Japan / Mill A"
        onChange={(supplierRef) => onChange((prev) => ({ ...prev, supplierRef }))}
      />

      <TextField
        label="Supplier code"
        value={draft.supplierMaterialCode}
        isReadOnly={isReadOnly}
        placeholder="e.g. YKK-5VG-BLK"
        onChange={(supplierMaterialCode) => onChange((prev) => ({ ...prev, supplierMaterialCode }))}
      />

      <TextField
        label="Default unit cost"
        value={draft.defaultUnitCost}
        isReadOnly={isReadOnly}
        inputMode="decimal"
        placeholder="e.g. 6.40"
        onChange={(defaultUnitCost) => onChange((prev) => ({ ...prev, defaultUnitCost }))}
      />

      <TextField
        label="Currency"
        value={draft.currency}
        isReadOnly={isReadOnly}
        placeholder="USD"
        onChange={(currency) => onChange((prev) => ({ ...prev, currency }))}
      />

      <TextField
        label="MOQ"
        value={draft.moq}
        isReadOnly={isReadOnly}
        placeholder="e.g. 300m"
        onChange={(moq) => onChange((prev) => ({ ...prev, moq }))}
      />

      <TextField
        label="Lead time (days)"
        value={draft.leadTimeDays}
        isReadOnly={isReadOnly}
        inputMode="numeric"
        placeholder="e.g. 18"
        onChange={(leadTimeDays) => onChange((prev) => ({ ...prev, leadTimeDays }))}
      />

      <TextField
        label="Finish / treatment"
        value={draft.finishTreatment}
        isReadOnly={isReadOnly}
        onChange={(finishTreatment) => onChange((prev) => ({ ...prev, finishTreatment }))}
      />

      <TextField
        label="Shrinkage note"
        value={draft.shrinkageNote}
        isReadOnly={isReadOnly}
        placeholder="e.g. ±3% warp/weft"
        onChange={(shrinkageNote) => onChange((prev) => ({ ...prev, shrinkageNote }))}
      />

      <div className="sm:col-span-2">
        <TextField
          label="Notes"
          value={draft.notes}
          isReadOnly={isReadOnly}
          onChange={(notes) => onChange((prev) => ({ ...prev, notes }))}
        />
      </div>
    </div>
  );
}

export type LibraryColorwayFormProps = {
  draft: ColorwayFormDraft;
  isReadOnly?: boolean;
  compactSwatch?: boolean;
  onChange(updater: (prev: ColorwayFormDraft) => ColorwayFormDraft): void;
};

export function LibraryColorwayForm({
  draft,
  isReadOnly = false,
  compactSwatch = false,
  onChange,
}: LibraryColorwayFormProps) {
  return (
    <div className="grid gap-3.5 sm:grid-cols-2" data-testid="library-colorway-form">
      <TextField
        label="Colour code"
        value={draft.code}
        isReadOnly={isReadOnly}
        onChange={(code) => onChange((prev) => ({ ...prev, code }))}
      />
      <TextField
        label="Colour name"
        value={draft.name}
        isReadOnly={isReadOnly}
        placeholder="e.g. Obsidian Black"
        onChange={(name) => onChange((prev) => ({ ...prev, name }))}
      />
      <PantoneSwatchCombobox
        label="Pantone / colour reference"
        value={draft.pantoneRef}
        selectedSystem={draft.colorStandardSystem}
        placeholder="e.g. 19-4006 TCX"
        isReadOnly={isReadOnly}
        inputTestId="library-pantone-combobox"
        onChange={(pantoneRef) =>
          onChange((prev) => ({
            ...prev,
            pantoneRef,
            colorStandardSystem: inferColorStandardSystem(pantoneRef) ?? prev.colorStandardSystem,
          }))
        }
        onSelectSwatch={(swatch) =>
          onChange((prev) => ({
            ...prev,
            pantoneRef: swatch.code,
            colorStandardSystem: swatch.system,
            hexPreview: swatch.hex ?? prev.hexPreview,
            name: prev.name.trim() ? prev.name : swatch.name,
          }))
        }
      />
      <Select
        label="Colour standard system"
        value={draft.colorStandardSystem ?? 'auto'}
        isDisabled={isReadOnly}
        onChange={(value) => {
          const chosen = String(value ?? 'auto');
          onChange((prev) => ({
            ...prev,
            colorStandardSystem: chosen === 'auto' ? undefined : (chosen as ColorStandardSystem),
          }));
        }}
      >
        <SelectItem id="auto">Auto-detect / custom</SelectItem>
        {Object.entries(COLOR_STANDARD_SYSTEM_LABELS).map(([id, label]) => (
          <SelectItem key={id} id={id}>
            {label}
          </SelectItem>
        ))}
      </Select>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            label="Screen preview hex (optional)"
            value={draft.hexPreview}
            placeholder="#1E1D1B"
            isReadOnly={isReadOnly}
            onChange={(hexPreview) => onChange((prev) => ({ ...prev, hexPreview }))}
          />
        </div>
        <span
          aria-hidden
          className="mb-0.5 size-12 shrink-0 rounded-button border border-line bg-wash"
          style={
            /^#[0-9A-Fa-f]{6}$/.test(draft.hexPreview.trim()) ? { backgroundColor: draft.hexPreview.trim() } : undefined
          }
        />
      </div>
      <div className="sm:col-span-2">
        <p className="flex items-start gap-2 text-compact text-muted">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{PHYSICAL_LAB_DIP_DISCLAIMER}</span>
        </p>
      </div>
      <div className="sm:col-span-2">
        <SwatchUploader
          assetIds={draft.supportingAssetIds}
          onChange={(supportingAssetIds) => onChange((prev) => ({ ...prev, supportingAssetIds }))}
          isReadOnly={isReadOnly}
          label="Colorway swatch photo"
          compact={compactSwatch}
        />
      </div>
      <div className="sm:col-span-2">
        <TextField
          label="Notes"
          value={draft.notes}
          isReadOnly={isReadOnly}
          onChange={(notes) => onChange((prev) => ({ ...prev, notes }))}
        />
      </div>
    </div>
  );
}

export type ArchiveTarget = {
  id: string;
  itemType: 'material' | 'colorway';
  kindLabel: 'fabric' | 'trim' | 'colour';
  code: string;
  name: string;
  whereUsedCount: number;
  linkedDraftCount: number;
};

export type LibraryArchiveConfirmDialogProps = {
  target: ArchiveTarget | null;
  isPending: boolean;
  onConfirm(): void;
  onCancel(): void;
};

export function LibraryArchiveConfirmDialog({
  target,
  isPending,
  onConfirm,
  onCancel,
}: LibraryArchiveConfirmDialogProps) {
  return (
    <ConfirmDialog
      isOpen={target !== null}
      title={target ? `Archive library ${target.kindLabel}?` : 'Archive library item?'}
      itemName={target ? `${target.code} · ${target.name}` : ''}
      warningText={target ? formatArchiveWarning(target.whereUsedCount, target.linkedDraftCount) : ''}
      isPending={isPending}
      confirmLabel="Archive item"
      pendingLabel="Archiving…"
      cancelLabel="Cancel"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
