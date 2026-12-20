import { RefreshCw } from 'lucide-react';
import type { Key } from 'react-aria-components';
import type { LibraryWhereUsedEntry } from '../../../domain/materialLibrarySchemas';
import {
  GARMENT_LAYER_LABELS,
  type GarmentLayer,
  type MaterialType,
  TRIM_SUBTYPE_LABELS,
  type TrimSubtype,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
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
  onChange(updater: (prev: MaterialFormDraft) => MaterialFormDraft): void;
};

export function LibraryMaterialForm({ kind, draft, onChange }: LibraryMaterialFormProps) {
  const materialTypeOrder = kind === 'trim' ? TRIM_MATERIAL_TYPE_ORDER : FABRIC_MATERIAL_TYPE_ORDER;

  return (
    <div className="grid gap-3.5 sm:grid-cols-2" data-testid="library-material-form">
      {kind === 'fabric' ? (
        <>
          <Select
            label="Garment layer"
            value={draft.garmentLayer}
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
        onChange={(materialCode) => onChange((prev) => ({ ...prev, materialCode }))}
      />

      <TextField
        label={kind === 'trim' ? 'Trim name' : 'Fabric name'}
        value={draft.materialName}
        placeholder={kind === 'trim' ? 'e.g. YKK #5 AquaGuard Zipper' : 'e.g. 420 GSM Heavyweight French Terry'}
        onChange={(materialName) => onChange((prev) => ({ ...prev, materialName }))}
      />

      <TextField
        label={kind === 'trim' ? 'Composition / material' : 'Composition'}
        value={draft.composition}
        placeholder={kind === 'trim' ? 'e.g. Matte black alloy' : 'e.g. 100% Organic Cotton'}
        onChange={(composition) => onChange((prev) => ({ ...prev, composition }))}
      />

      {kind === 'fabric' && (
        <TextField
          label="Weight (GSM)"
          value={draft.weightGsm}
          inputMode="decimal"
          placeholder="e.g. 420"
          onChange={(weightGsm) => onChange((prev) => ({ ...prev, weightGsm }))}
        />
      )}

      <TextField
        label="Supplier / mill"
        value={draft.supplierRef}
        placeholder="e.g. YKK Japan / Mill A"
        onChange={(supplierRef) => onChange((prev) => ({ ...prev, supplierRef }))}
      />

      <TextField
        label="Supplier code"
        value={draft.supplierMaterialCode}
        placeholder="e.g. YKK-5VG-BLK"
        onChange={(supplierMaterialCode) => onChange((prev) => ({ ...prev, supplierMaterialCode }))}
      />

      <TextField
        label="Finish / treatment"
        value={draft.finishTreatment}
        onChange={(finishTreatment) => onChange((prev) => ({ ...prev, finishTreatment }))}
      />

      <TextField
        label="Shrinkage note"
        value={draft.shrinkageNote}
        placeholder="e.g. ±3% warp/weft"
        onChange={(shrinkageNote) => onChange((prev) => ({ ...prev, shrinkageNote }))}
      />

      <div className="sm:col-span-2">
        <TextField label="Notes" value={draft.notes} onChange={(notes) => onChange((prev) => ({ ...prev, notes }))} />
      </div>
    </div>
  );
}

export type LibraryColorwayFormProps = {
  draft: ColorwayFormDraft;
  onChange(updater: (prev: ColorwayFormDraft) => ColorwayFormDraft): void;
};

export function LibraryColorwayForm({ draft, onChange }: LibraryColorwayFormProps) {
  return (
    <div className="grid gap-3.5 sm:grid-cols-2" data-testid="library-colorway-form">
      <TextField label="Colour code" value={draft.code} onChange={(code) => onChange((prev) => ({ ...prev, code }))} />
      <TextField
        label="Colour name"
        value={draft.name}
        placeholder="e.g. Obsidian Black"
        onChange={(name) => onChange((prev) => ({ ...prev, name }))}
      />
      <TextField
        label="Pantone / colour reference"
        value={draft.pantoneRef}
        placeholder="e.g. 19-4006 TCX"
        onChange={(pantoneRef) => onChange((prev) => ({ ...prev, pantoneRef }))}
      />
      <TextField
        label="Hex preview (optional)"
        value={draft.hexPreview}
        placeholder="#1D1F1A"
        onChange={(hexPreview) => onChange((prev) => ({ ...prev, hexPreview }))}
      />
      <div className="sm:col-span-2">
        <TextField label="Notes" value={draft.notes} onChange={(notes) => onChange((prev) => ({ ...prev, notes }))} />
      </div>
    </div>
  );
}

export type LibraryWhereUsedPanelProps = {
  whereUsed: LibraryWhereUsedEntry[];
  propagating: boolean;
  onPropagate(): void;
};

export function LibraryWhereUsedPanel({ whereUsed, propagating, onPropagate }: LibraryWhereUsedPanelProps) {
  const eligibleDraftEntries = whereUsed.filter((w) => w.isDraftEligible);
  const nonDraftOrDetachedEntries = whereUsed.filter((w) => !w.isDraftEligible);

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4" data-testid="library-where-used-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-label font-bold text-text">Where used ({whereUsed.length})</h3>
          <p className="text-meta text-muted">
            {eligibleDraftEntries.length} linked draft {eligibleDraftEntries.length === 1 ? 'style' : 'styles'} eligible
            for update
            {nonDraftOrDetachedEntries.length > 0
              ? ` · ${nonDraftOrDetachedEntries.length} skipped (submitted or detached)`
              : ''}
          </p>
        </div>
        {eligibleDraftEntries.length > 0 && (
          <Button
            size="small"
            variant="primary"
            isDisabled={propagating}
            data-testid="btn-propagate-library-item"
            onPress={onPropagate}
          >
            <RefreshCw aria-hidden className="size-4" />
            {propagating
              ? 'Updating drafts…'
              : `Push update to ${eligibleDraftEntries.length} draft${eligibleDraftEntries.length === 1 ? '' : 's'}`}
          </Button>
        )}
      </div>

      {whereUsed.length === 0 ? (
        <p className="text-compact text-muted">Not linked to any tech packs yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {whereUsed.map((entry) => (
            <li
              key={`${entry.projectId}_${entry.projectItemId}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-button bg-wash px-3 py-2 text-compact"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-text">
                  <span className="font-mono">{entry.styleCode}</span> · {entry.styleName}
                </span>
                <span className="text-meta text-muted">
                  Item {entry.projectItemCode || entry.projectItemId} · linked v{entry.linkedVersion}
                </span>
              </div>
              <StatusChip tone={entry.isDraftEligible ? 'done' : 'todo'}>
                {entry.syncMode === 'detached'
                  ? 'Detached (skipped)'
                  : entry.isDraftEligible
                    ? `Draft (${entry.lifecycleState})`
                    : `${entry.lifecycleState} (protected)`}
              </StatusChip>
            </li>
          ))}
        </ul>
      )}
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
