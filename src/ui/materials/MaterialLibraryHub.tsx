import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  Download,
  ImagePlus,
  LayoutGrid,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Scissors,
  SwatchBook,
  Table2,
  TableProperties,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  LibraryColorwayRecord,
  LibraryColorwaySpec,
  LibraryMaterialRecord,
  LibraryMaterialSpec,
  LibraryWhereUsedEntry,
} from '../../domain/materialLibrarySchemas';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  GARMENT_LAYER_LABELS,
  type GarmentLayer,
  TRIM_SUBTYPE_LABELS,
  type TrimSubtype,
} from '../../domain/schemas';
import { techPackApiClient } from '../../services/apiClient';
import { blobToBase64, resolveUploadMimeType } from '../../services/browserUpload';
import type { ActorIdentity } from '../../services/contracts';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { SearchField } from '../components/SearchField';
import { StatusMessage } from '../components/StatusMessage';
import { TextField } from '../components/TextField';
import { MaterialLibraryImportDialog } from './MaterialLibraryImportDialog';
import { getPrimarySwatchAssetId, resolveSwatchAssetUrl, SwatchUploader } from './SwatchUploader';

type HubCategory = 'fabric' | 'trim' | 'colorway';
type HubViewMode = 'grid' | 'table';

type MaterialEditorDraft = {
  materialCode: string;
  materialName: string;
  garmentLayer: GarmentLayer;
  trimSubtype: TrimSubtype;
  composition: string;
  weightGsm: string;
  supplierRef: string;
  supplierMaterialCode: string;
  defaultUnitCost: string;
  currency: string;
  moq: string;
  leadTimeDays: string;
  finishTreatment: string;
  shrinkageNote: string;
  placementUsage: string;
  notes: string;
  supportingAssetIds: string[];
};

type ColorwayEditorDraft = {
  code: string;
  name: string;
  pantoneRef: string;
  hexPreview: string;
  notes: string;
  supportingAssetIds: string[];
};

export type MaterialLibraryHubProps = {
  activeActor: ActorIdentity;
  onOpenProject?: (projectId: string) => void;
};

const now = () => new Date().toISOString();

function formatCurrencyCost(cost?: number, currency?: string): string | null {
  if (cost === undefined || cost === null || !Number.isFinite(cost)) return null;
  const ccy = (currency ?? 'USD').trim().toUpperCase();
  const symbol = ccy === 'EUR' ? '€' : ccy === 'GBP' ? '£' : ccy === 'USD' ? '$' : `${ccy} `;
  return `${symbol}${cost.toFixed(2)}`;
}

function formatSourcingLine(spec: LibraryMaterialSpec): string {
  const parts: string[] = [];
  const cost = formatCurrencyCost(spec.defaultUnitCost, spec.currency);
  if (cost) parts.push(cost);
  if (spec.moq?.trim()) parts.push(`MOQ ${spec.moq.trim()}`);
  if (spec.leadTimeDays !== undefined && spec.leadTimeDays !== null) {
    parts.push(`${spec.leadTimeDays}d lead`);
  }
  return parts.join(' · ');
}

function emptyMaterialDraft(kind: 'fabric' | 'trim'): MaterialEditorDraft {
  return {
    materialCode: kind === 'trim' ? 'LIB-TRM-01' : 'LIB-FAB-01',
    materialName: '',
    garmentLayer: 'outer_shell',
    trimSubtype: 'zipper',
    composition: '',
    weightGsm: '',
    supplierRef: '',
    supplierMaterialCode: '',
    defaultUnitCost: '',
    currency: 'USD',
    moq: '',
    leadTimeDays: '',
    finishTreatment: '',
    shrinkageNote: '',
    placementUsage: '',
    notes: '',
    supportingAssetIds: [],
  };
}

function draftFromMaterial(record: LibraryMaterialRecord): MaterialEditorDraft {
  return {
    materialCode: record.spec.materialCode,
    materialName: record.spec.materialName,
    garmentLayer: record.spec.garmentLayer ?? 'outer_shell',
    trimSubtype: record.spec.trimSpecs?.subtype ?? 'hardware_other',
    composition:
      record.spec.compositionFibers.length > 0
        ? record.spec.compositionFibers.map((f) => `${f.percentage}% ${f.fiberName}`).join(', ')
        : (record.spec.compositionSummary.value ?? ''),
    weightGsm: record.spec.weightSpec.value !== null ? String(record.spec.weightSpec.value) : '',
    supplierRef: record.spec.supplierRef ?? '',
    supplierMaterialCode: record.spec.supplierMaterialCode ?? '',
    defaultUnitCost: record.spec.defaultUnitCost !== undefined ? String(record.spec.defaultUnitCost) : '',
    currency: record.spec.currency ?? 'USD',
    moq: record.spec.moq ?? '',
    leadTimeDays: record.spec.leadTimeDays !== undefined ? String(record.spec.leadTimeDays) : '',
    finishTreatment: record.spec.finishTreatment ?? '',
    shrinkageNote: record.spec.shrinkageRequirement.value ?? '',
    placementUsage: record.spec.placementUsage ?? '',
    notes: record.spec.notes ?? '',
    supportingAssetIds: [...(record.spec.supportingAssetIds ?? [])],
  };
}

function buildMaterialSpec(
  draft: MaterialEditorDraft,
  kind: 'fabric' | 'trim',
  actorId: string,
  baseSpec?: LibraryMaterialSpec,
): LibraryMaterialSpec {
  const ts = now();
  const parsedWeight = draft.weightGsm.trim() ? Number(draft.weightGsm.trim()) : null;
  const weightSpec =
    parsedWeight !== null && Number.isFinite(parsedWeight)
      ? createUserTraceableNumber(parsedWeight, actorId, ts)
      : (baseSpec?.weightSpec ?? createMissingTraceableNumber(actorId, ts));

  const parsedCost = draft.defaultUnitCost.trim() ? Number(draft.defaultUnitCost.trim()) : undefined;
  const parsedLead = draft.leadTimeDays.trim() ? Number.parseInt(draft.leadTimeDays.trim(), 10) : undefined;

  const compText = draft.composition.trim();
  const shrinkText = draft.shrinkageNote.trim();

  return {
    ...(baseSpec ?? {
      materialClass: kind,
      materialType: kind === 'trim' ? 'hardware_metal_plastic' : 'knit_fabric',
      knitOrWoven: kind === 'trim' ? 'not_applicable' : 'knit',
      structureDescription: '',
      compositionFibers: [],
      weightUnit: kind === 'trim' ? 'not_applicable' : 'gsm',
      fullWidth: createMissingTraceableNumber(actorId, ts),
      usableWidth: createMissingTraceableNumber(actorId, ts),
      widthUnit: kind === 'trim' ? 'not_applicable' : 'cm',
      colorOrShadeNote: '',
      coatingOrLamination: '',
      stretchProperties: '',
      performanceProperties: '',
      approvedAlternatives: [],
      testingRequirements: '',
      verificationStatus: 'unverified',
    }),
    materialCode: draft.materialCode.trim() || (kind === 'trim' ? 'LIB-TRM' : 'LIB-FAB'),
    materialName: draft.materialName.trim() || (kind === 'trim' ? 'Library Trim' : 'Library Fabric'),
    materialClass: kind,
    garmentLayer: kind === 'fabric' ? draft.garmentLayer : undefined,
    trimSpecs: kind === 'trim' ? { ...(baseSpec?.trimSpecs ?? {}), subtype: draft.trimSubtype } : undefined,
    compositionSummary: compText
      ? createUserTraceableString(compText, actorId, ts)
      : createMissingTraceableString(actorId, ts),
    weightSpec,
    finishTreatment: draft.finishTreatment.trim(),
    shrinkageRequirement: shrinkText
      ? createUserTraceableString(shrinkText, actorId, ts)
      : createMissingTraceableString(actorId, ts),
    placementUsage: draft.placementUsage.trim(),
    supplierRef: draft.supplierRef.trim(),
    supplierMaterialCode: draft.supplierMaterialCode.trim(),
    defaultUnitCost:
      parsedCost !== undefined && Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : undefined,
    currency: draft.currency.trim() ? draft.currency.trim().toUpperCase() : undefined,
    moq: draft.moq.trim() || undefined,
    leadTimeDays:
      parsedLead !== undefined && Number.isFinite(parsedLead) && parsedLead >= 0 ? Math.trunc(parsedLead) : undefined,
    supportingAssetIds: draft.supportingAssetIds,
    notes: draft.notes.trim(),
  };
}

function emptyColorwayDraft(): ColorwayEditorDraft {
  return {
    code: 'LIB-CW-01',
    name: '',
    pantoneRef: '',
    hexPreview: '#1D1F1A',
    notes: '',
    supportingAssetIds: [],
  };
}

function draftFromColorway(record: LibraryColorwayRecord): ColorwayEditorDraft {
  return {
    code: record.spec.code,
    name: record.spec.name,
    pantoneRef: record.spec.pantoneOrColorRef.value ?? '',
    hexPreview: record.spec.hexPreview ?? '',
    notes: record.spec.notes ?? '',
    supportingAssetIds: [...(record.spec.supportingAssetIds ?? [])],
  };
}

function buildColorwaySpec(
  draft: ColorwayEditorDraft,
  actorId: string,
  baseSpec?: LibraryColorwaySpec,
): LibraryColorwaySpec {
  const ts = now();
  const ref = draft.pantoneRef.trim();
  const hex = /^#[0-9A-Fa-f]{6}$/.test(draft.hexPreview.trim()) ? draft.hexPreview.trim() : null;
  return {
    ...(baseSpec ?? {
      status: 'active' as const,
      notes: '',
    }),
    code: draft.code.trim() || 'LIB-CW',
    name: draft.name.trim() || 'Library Colour',
    pantoneOrColorRef: ref ? createUserTraceableString(ref, actorId, ts) : createMissingTraceableString(actorId, ts),
    hexPreview: hex,
    supportingAssetIds: draft.supportingAssetIds.length > 0 ? draft.supportingAssetIds : undefined,
    notes: draft.notes.trim(),
  };
}

export function MaterialLibraryHub({ activeActor, onOpenProject }: MaterialLibraryHubProps) {
  const isReadOnly =
    activeActor.role === 'factory' || (activeActor.role === 'customer' && activeActor.brandRole === 'viewer');

  const [category, setCategory] = useState<HubCategory>('fabric');
  const [viewMode, setViewMode] = useState<HubViewMode>('grid');
  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [subtypeFilter, setSubtypeFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [materials, setMaterials] = useState<LibraryMaterialRecord[]>([]);
  const [colorways, setColorways] = useState<LibraryColorwayRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [whereUsed, setWhereUsed] = useState<LibraryWhereUsedEntry[]>([]);
  const [loadingWhereUsed, setLoadingWhereUsed] = useState(false);
  const [propagating, setPropagating] = useState(false);
  const [replacingSwatch, setReplacingSwatch] = useState(false);
  const quickSwatchInputRef = useRef<HTMLInputElement>(null);

  // Modals
  const [importOpen, setImportOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<LibraryMaterialRecord | null>(null);
  const [editingColorway, setEditingColorway] = useState<LibraryColorwayRecord | null>(null);
  const [materialDraft, setMaterialDraft] = useState<MaterialEditorDraft>(() => emptyMaterialDraft('fabric'));
  const [colorwayDraft, setColorwayDraft] = useState<ColorwayEditorDraft>(() => emptyColorwayDraft());
  const [saving, setSaving] = useState(false);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [matRes, cwRes] = await Promise.all([
        techPackApiClient.listLibraryMaterials({ includeArchived: showArchived }),
        techPackApiClient.listLibraryColorways({ includeArchived: showArchived }),
      ]);
      setMaterials(matRes.materials);
      setColorways(cwRes.colorways);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load material library.');
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const fabrics = useMemo(() => materials.filter((m) => m.materialClass === 'fabric'), [materials]);
  const trims = useMemo(() => materials.filter((m) => m.materialClass === 'trim'), [materials]);

  const activeMaterialPool = category === 'fabric' ? fabrics : category === 'trim' ? trims : [];

  const availableSuppliers = useMemo(() => {
    const set = new Set<string>();
    for (const m of activeMaterialPool) {
      if (m.spec.supplierRef?.trim()) set.add(m.spec.supplierRef.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeMaterialPool]);

  const filteredMaterials = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeMaterialPool.filter((m) => {
      if (supplierFilter && m.spec.supplierRef.trim() !== supplierFilter) return false;
      if (subtypeFilter) {
        if (category === 'fabric' && (m.spec.garmentLayer ?? 'outer_shell') !== subtypeFilter) return false;
        if (category === 'trim' && (m.spec.trimSpecs?.subtype ?? 'hardware_other') !== subtypeFilter) return false;
      }
      if (!q) return true;
      const haystack = [
        m.materialCode,
        m.materialName,
        m.spec.supplierRef,
        m.spec.supplierMaterialCode,
        m.spec.compositionSummary.value ?? '',
        m.spec.finishTreatment,
        m.spec.notes,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [activeMaterialPool, category, search, subtypeFilter, supplierFilter]);

  const filteredColorways = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return colorways;
    return colorways.filter((c) =>
      [c.code, c.name, c.pantoneOrColorRef, c.spec.notes].join(' ').toLowerCase().includes(q),
    );
  }, [colorways, search]);

  // Keep selectedId in sync with active list
  useEffect(() => {
    const list = category === 'colorway' ? filteredColorways : filteredMaterials;
    if (list.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !list.some((item) => item.id === selectedId)) {
      setSelectedId(list[0].id);
    }
  }, [category, filteredColorways, filteredMaterials, selectedId]);

  const selectedMaterial = useMemo(
    () => (category === 'colorway' ? null : (filteredMaterials.find((m) => m.id === selectedId) ?? null)),
    [category, filteredMaterials, selectedId],
  );

  const selectedColorway = useMemo(
    () => (category === 'colorway' ? (filteredColorways.find((c) => c.id === selectedId) ?? null) : null),
    [category, filteredColorways, selectedId],
  );

  // Load where-used when selection changes
  useEffect(() => {
    if (!selectedId) {
      setWhereUsed([]);
      return;
    }
    let cancelled = false;
    setLoadingWhereUsed(true);
    const itemType = category === 'colorway' ? 'colorway' : 'material';
    techPackApiClient
      .getLibraryItemWhereUsed(selectedId, itemType)
      .then((res) => {
        if (!cancelled) setWhereUsed(res.whereUsed);
      })
      .catch(() => {
        if (!cancelled) setWhereUsed([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingWhereUsed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, selectedId]);

  const openCreateModal = () => {
    setEditingMaterial(null);
    setEditingColorway(null);
    if (category === 'colorway') {
      setColorwayDraft(emptyColorwayDraft());
    } else {
      setMaterialDraft(emptyMaterialDraft(category));
    }
    setEditorOpen(true);
  };

  const openEditModal = () => {
    if (selectedMaterial) {
      setEditingMaterial(selectedMaterial);
      setEditingColorway(null);
      setMaterialDraft(draftFromMaterial(selectedMaterial));
      setEditorOpen(true);
    } else if (selectedColorway) {
      setEditingColorway(selectedColorway);
      setEditingMaterial(null);
      setColorwayDraft(draftFromColorway(selectedColorway));
      setEditorOpen(true);
    }
  };

  const handleSaveEditor = async () => {
    setSaving(true);
    setError(null);
    try {
      if (category === 'colorway') {
        const spec = buildColorwaySpec(colorwayDraft, activeActor.userId, editingColorway?.spec);
        if (editingColorway) {
          const { colorway } = await techPackApiClient.updateLibraryColorway(editingColorway.id, spec);
          setStatusMessage(`Saved ${colorway.code} (v${colorway.version}).`);
          setSelectedId(colorway.id);
        } else {
          const { colorway } = await techPackApiClient.createLibraryColorway(spec);
          setStatusMessage(`Created library colorway ${colorway.code}.`);
          setSelectedId(colorway.id);
        }
      } else {
        const spec = buildMaterialSpec(materialDraft, category, activeActor.userId, editingMaterial?.spec);
        if (editingMaterial) {
          const { material } = await techPackApiClient.updateLibraryMaterial(editingMaterial.id, spec);
          setStatusMessage(`Saved ${material.materialCode} (v${material.version}).`);
          setSelectedId(material.id);
        } else {
          const { material } = await techPackApiClient.createLibraryMaterial(spec);
          setStatusMessage(`Created library ${category} ${material.materialCode}.`);
          setSelectedId(material.id);
        }
      }
      setEditorOpen(false);
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save library item.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickReplaceSwatch = async (file: File | null | undefined) => {
    if (!file || isReadOnly) return;
    if (!selectedMaterial && !selectedColorway) return;
    setReplacingSwatch(true);
    setError(null);
    try {
      const mimeType = resolveUploadMimeType(file);
      const contentBase64OrUtf8 = await blobToBase64(file);
      const { asset } = await techPackApiClient.uploadLibraryAsset({
        fileName: file.name,
        mimeType,
        contentBase64OrUtf8,
        encoding: 'base64',
      });

      if (selectedMaterial) {
        const nextSpec: LibraryMaterialSpec = {
          ...selectedMaterial.spec,
          supportingAssetIds: [asset.id],
        };
        const { material } = await techPackApiClient.updateLibraryMaterial(selectedMaterial.id, nextSpec);
        setStatusMessage(`Updated swatch for ${material.materialCode} (v${material.version}).`);
      } else if (selectedColorway) {
        const nextSpec: LibraryColorwaySpec = {
          ...selectedColorway.spec,
          supportingAssetIds: [asset.id],
        };
        const { colorway } = await techPackApiClient.updateLibraryColorway(selectedColorway.id, nextSpec);
        setStatusMessage(`Updated swatch for ${colorway.code} (v${colorway.version}).`);
      }
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to replace swatch image.');
    } finally {
      setReplacingSwatch(false);
    }
  };

  const handleArchiveToggle = async () => {
    setError(null);
    try {
      if (selectedMaterial) {
        const nextArchived = !selectedMaterial.isArchived;
        await techPackApiClient.archiveLibraryMaterial(selectedMaterial.id, nextArchived);
        setStatusMessage(
          nextArchived ? `Archived ${selectedMaterial.materialCode}.` : `Restored ${selectedMaterial.materialCode}.`,
        );
      } else if (selectedColorway) {
        const nextArchived = !selectedColorway.isArchived;
        await techPackApiClient.archiveLibraryColorway(selectedColorway.id, nextArchived);
        setStatusMessage(nextArchived ? `Archived ${selectedColorway.code}.` : `Restored ${selectedColorway.code}.`);
      }
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update archive status.');
    }
  };

  const handlePropagate = async () => {
    if (!selectedId) return;
    setPropagating(true);
    setError(null);
    try {
      const itemType = category === 'colorway' ? 'colorway' : 'material';
      const { result } = await techPackApiClient.propagateLibraryItem(selectedId, { itemType });
      setStatusMessage(
        `Propagated v${result.libraryVersion} to ${result.updatedProjectIds.length} draft ${
          result.updatedProjectIds.length === 1 ? 'style' : 'styles'
        }${result.skippedProjects.length > 0 ? ` (${result.skippedProjects.length} skipped)` : ''}.`,
      );
      await loadCatalog();
      const refreshed = await techPackApiClient.getLibraryItemWhereUsed(selectedId, itemType);
      setWhereUsed(refreshed.whereUsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Propagation failed.');
    } finally {
      setPropagating(false);
    }
  };

  const eligibleDraftEntries = whereUsed.filter((w) => w.isDraftEligible && w.syncMode === 'linked');
  const exportClass = category === 'colorway' ? undefined : category;
  const newItemLabel =
    category === 'fabric'
      ? '+ New library fabric'
      : category === 'trim'
        ? '+ New library trim'
        : '+ New library colorway';

  return (
    <section
      className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-2 py-2 sm:px-4 sm:py-4"
      data-testid="material-library-hub"
    >
      {/* Header Row */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-micro font-medium tracking-wider text-muted uppercase">
            {activeActor.organizationName || 'BRAND LIBRARY'}
          </span>
          <h1 className="m-0 text-title font-bold text-text">Material library</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={techPackApiClient.libraryMaterialsExportUrl({
              format: 'xlsx',
              materialClass: exportClass,
              search,
              includeArchived: showArchived,
            })}
            download
            data-testid="btn-export-library-xlsx"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-button px-3 text-label font-semibold text-muted transition-colors duration-(--ui) ease-ui hover:bg-wash hover:text-text"
          >
            <Download aria-hidden className="size-4" />
            Export XLSX
          </a>
          <a
            href={techPackApiClient.libraryMaterialsExportUrl({
              format: 'csv',
              materialClass: exportClass,
              search,
              includeArchived: showArchived,
            })}
            download
            data-testid="btn-export-library-csv"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-button px-3 text-label font-semibold text-muted transition-colors duration-(--ui) ease-ui hover:bg-wash hover:text-text"
          >
            CSV
          </a>
          {!isReadOnly && (
            <>
              <Button variant="secondary" data-testid="btn-open-import-spreadsheet" onPress={() => setImportOpen(true)}>
                <TableProperties aria-hidden className="size-4" />
                Import spreadsheet
              </Button>
              <Button variant="primary" data-testid="btn-hub-new-material" onPress={openCreateModal}>
                <Plus aria-hidden className="size-4" />
                {newItemLabel.replace(/^\+\s*/, '')}
              </Button>
            </>
          )}
        </div>
      </div>

      {statusMessage && <StatusMessage message={statusMessage} tone="success" />}
      {error && <StatusMessage message={error} tone="error" />}

      {/* Sub-bar: Segmented Category Tabs + Search, Filters & View Toggle */}
      <div className="flex flex-col justify-between gap-3 border-b border-line pb-4 lg:flex-row lg:items-center">
        <div
          role="tablist"
          aria-label="Material library categories"
          className="inline-flex items-center self-start rounded-card border border-line bg-wash p-1"
        >
          {(
            [
              { id: 'fabric' as const, label: `Fabrics (${fabrics.length})` },
              { id: 'trim' as const, label: `Trims (${trims.length})` },
              { id: 'colorway' as const, label: `Colorways (${colorways.length})` },
            ] as const
          ).map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`hub-tab-${tab.id}`}
                onClick={() => {
                  setCategory(tab.id);
                  setSupplierFilter('');
                  setSubtypeFilter('');
                }}
                className={`min-h-9 cursor-pointer rounded-button px-3.5 text-label font-semibold transition-colors duration-(--ui) ease-ui ${
                  active ? 'border border-line bg-raised text-text shadow-xs' : 'text-muted hover:text-text'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[220px] flex-1 sm:w-64 sm:flex-initial">
            <SearchField
              label={`Search ${category}s`}
              hideLabel
              value={search}
              onChange={setSearch}
              placeholder={`Search ${category}s by code, name, or supplier…`}
              inputTestId="hub-search-input"
            />
          </div>

          {category !== 'colorway' && (
            <>
              <select
                aria-label="Filter by supplier"
                data-testid="hub-supplier-filter"
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
                className="min-h-11 rounded-button border border-line-control bg-raised px-3 text-compact text-text"
              >
                <option value="">All suppliers</option>
                {availableSuppliers.map((sup) => (
                  <option key={sup} value={sup}>
                    {sup}
                  </option>
                ))}
              </select>

              <select
                aria-label={category === 'fabric' ? 'Filter by garment layer' : 'Filter by trim subtype'}
                data-testid="hub-subtype-filter"
                value={subtypeFilter}
                onChange={(e) => setSubtypeFilter(e.target.value)}
                className="min-h-11 rounded-button border border-line-control bg-raised px-3 text-compact text-text"
              >
                <option value="">{category === 'fabric' ? 'All layers' : 'All subtypes'}</option>
                {category === 'fabric'
                  ? (Object.entries(GARMENT_LAYER_LABELS) as Array<[GarmentLayer, string]>).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))
                  : (Object.entries(TRIM_SUBTYPE_LABELS) as Array<[TrimSubtype, string]>).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
              </select>
            </>
          )}

          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 px-2 text-compact text-muted select-none">
            <input
              type="checkbox"
              checked={showArchived}
              data-testid="hub-show-archived"
              onChange={(e) => setShowArchived(e.target.checked)}
              className="size-4 rounded border-line-control accent-accent"
            />
            <span>Show archived</span>
          </label>

          <div className="inline-flex items-center rounded-button border border-line bg-raised p-0.5">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              data-testid="hub-view-grid"
              onClick={() => setViewMode('grid')}
              className={`min-h-9 min-w-9 cursor-pointer rounded-chip p-1.5 ${
                viewMode === 'grid' ? 'bg-wash text-text' : 'text-muted hover:text-text'
              }`}
            >
              <LayoutGrid aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              aria-label="Table view"
              aria-pressed={viewMode === 'table'}
              data-testid="hub-view-table"
              onClick={() => setViewMode('table')}
              className={`min-h-9 min-w-9 cursor-pointer rounded-chip p-1.5 ${
                viewMode === 'table' ? 'bg-wash text-text' : 'text-muted hover:text-text'
              }`}
            >
              <Table2 aria-hidden className="size-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="flex flex-col items-start gap-5 lg:flex-row">
        {/* Left/Center Catalog (70%) */}
        <div className="w-full lg:w-[70%]">
          {loading ? (
            <p className="text-label text-muted">Loading brand material library…</p>
          ) : category === 'colorway' ? (
            filteredColorways.length === 0 ? (
              <div className="rounded-card border border-line bg-raised p-8 text-center">
                <Palette aria-hidden className="mx-auto size-8 text-muted" />
                <p className="mt-2 font-semibold text-body text-text">No colorways in your library yet</p>
                <p className="mt-1 text-label text-muted">
                  Create a brand colorway with Pantone reference and physical swatch photo to reuse across styles.
                </p>
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filteredColorways.map((item) => {
                  const isSelected = item.id === selectedId;
                  const swatchId = getPrimarySwatchAssetId(item.spec.supportingAssetIds);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`hub-card-${item.code}`}
                      onClick={() => setSelectedId(item.id)}
                      className={`flex cursor-pointer flex-col overflow-hidden rounded-card bg-raised text-left transition-colors duration-(--ui) ease-ui ${
                        isSelected ? 'border-2 border-accent' : 'border border-line hover:border-line-control'
                      }`}
                    >
                      <div
                        className="h-36 w-full overflow-hidden border-b border-line bg-wash"
                        style={!swatchId && item.hexPreview ? { backgroundColor: item.hexPreview } : undefined}
                      >
                        {swatchId ? (
                          <img
                            src={resolveSwatchAssetUrl(swatchId)}
                            alt={`${item.name} swatch`}
                            className="size-full object-cover"
                          />
                        ) : (
                          <div className="flex size-full items-end justify-end p-3">
                            <span className="rounded-chip bg-raised/90 px-2 py-0.5 font-mono text-micro text-text">
                              {item.hexPreview ?? 'No hex'}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-1.5">
                              <span className="rounded-chip border border-line bg-surface px-1.5 py-0.5 font-mono text-micro font-medium text-text">
                                {item.code}
                              </span>
                              <span className="font-mono text-micro text-muted">v{item.version}</span>
                              {item.isArchived && (
                                <span className="rounded-chip bg-wash px-1.5 py-0.5 text-micro text-muted">
                                  Archived
                                </span>
                              )}
                            </div>
                            {isSelected && <span className="size-2 rounded-full bg-accent" title="Selected" />}
                          </div>
                          <h2 className="m-0 mt-1 text-compact font-semibold text-text">{item.name}</h2>
                          <p className="m-0 text-meta text-muted">
                            {item.pantoneOrColorRef || 'No Pantone / colour standard'}
                          </p>
                        </div>
                        <div className="border-t border-line pt-2.5 text-meta text-muted">
                          Used in {item.whereUsedCount} {item.whereUsedCount === 1 ? 'style' : 'styles'} (
                          {item.linkedDraftCount} draft)
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-card border border-line bg-raised">
                <table className="w-full border-collapse text-left text-meta">
                  <thead className="border-b border-line bg-surface text-micro font-semibold text-muted">
                    <tr>
                      <th className="px-3 py-2.5">Swatch</th>
                      <th className="px-3 py-2.5">Code</th>
                      <th className="px-3 py-2.5">Name</th>
                      <th className="px-3 py-2.5">Reference</th>
                      <th className="px-3 py-2.5">Where used</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredColorways.map((item) => {
                      const swatchId = getPrimarySwatchAssetId(item.spec.supportingAssetIds);
                      const isSelected = item.id === selectedId;
                      return (
                        <tr
                          key={item.id}
                          onClick={() => setSelectedId(item.id)}
                          className={`cursor-pointer ${isSelected ? 'bg-accent/10' : 'hover:bg-surface'}`}
                        >
                          <td className="px-3 py-2">
                            {swatchId ? (
                              <img
                                src={resolveSwatchAssetUrl(swatchId)}
                                alt={item.name}
                                className="size-9 rounded-chip border border-line object-cover"
                              />
                            ) : (
                              <span
                                className="block size-9 rounded-chip border border-line bg-wash"
                                style={item.hexPreview ? { backgroundColor: item.hexPreview } : undefined}
                              />
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono text-micro font-semibold text-text">
                            {item.code} <span className="text-muted">v{item.version}</span>
                          </td>
                          <td className="px-3 py-2 font-medium text-text">{item.name}</td>
                          <td className="px-3 py-2 text-muted">{item.pantoneOrColorRef || '—'}</td>
                          <td className="px-3 py-2 text-muted">
                            {item.whereUsedCount} ({item.linkedDraftCount} draft)
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredMaterials.length === 0 ? (
            <div className="rounded-card border border-line bg-raised p-8 text-center">
              {category === 'trim' ? (
                <Scissors aria-hidden className="mx-auto size-8 text-muted" />
              ) : (
                <SwatchBook aria-hidden className="mx-auto size-8 text-muted" />
              )}
              <p className="mt-2 font-semibold text-body text-text">
                No {category === 'trim' ? 'trims' : 'fabrics'} match your filters
              </p>
              <p className="mt-1 text-label text-muted">
                Add a library {category} manually or import a mill CSV / XLSX spreadsheet to populate your catalog.
              </p>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredMaterials.map((item) => {
                const isSelected = item.id === selectedId;
                const swatchId = getPrimarySwatchAssetId(item.spec.supportingAssetIds);
                const metaLine = [
                  item.spec.compositionSummary.value,
                  item.spec.weightSpec.value !== null ? `${item.spec.weightSpec.value} ${item.spec.weightUnit}` : null,
                  item.spec.supplierRef,
                ]
                  .filter(Boolean)
                  .join(' · ');
                const sourcingLine = formatSourcingLine(item.spec);

                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`hub-card-${item.materialCode}`}
                    onClick={() => setSelectedId(item.id)}
                    className={`flex cursor-pointer flex-col overflow-hidden rounded-card bg-raised text-left transition-colors duration-(--ui) ease-ui ${
                      isSelected ? 'border-2 border-accent' : 'border border-line hover:border-line-control'
                    }`}
                  >
                    <div className="h-36 w-full overflow-hidden border-b border-line bg-wash">
                      {swatchId ? (
                        <img
                          src={resolveSwatchAssetUrl(swatchId)}
                          alt={`${item.materialName} swatch`}
                          className="size-full object-cover"
                        />
                      ) : (
                        <div className="flex size-full flex-col items-center justify-center gap-1 text-muted">
                          {item.materialClass === 'trim' ? (
                            <Scissors aria-hidden className="size-6 opacity-60" />
                          ) : (
                            <SwatchBook aria-hidden className="size-6 opacity-60" />
                          )}
                          <span className="font-mono text-micro">No swatch photo</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="rounded-chip border border-line bg-surface px-1.5 py-0.5 font-mono text-micro font-medium text-text">
                              {item.materialCode}
                            </span>
                            <span className="font-mono text-micro text-muted">v{item.version}</span>
                            {item.isArchived && (
                              <span className="rounded-chip bg-wash px-1.5 py-0.5 text-micro text-muted">Archived</span>
                            )}
                          </div>
                          {isSelected && <span className="size-2 rounded-full bg-accent" title="Selected" />}
                        </div>
                        <h2 className="m-0 mt-1 text-compact font-semibold text-text">{item.materialName}</h2>
                        {metaLine && <p className="m-0 text-meta text-muted">{metaLine}</p>}
                        {sourcingLine && <p className="m-0 font-mono text-micro text-muted">{sourcingLine}</p>}
                      </div>

                      <div className="border-t border-line pt-2.5 text-meta text-muted">
                        Used in {item.whereUsedCount} {item.whereUsedCount === 1 ? 'style' : 'styles'} (
                        {item.linkedDraftCount} draft)
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div
              className="overflow-x-auto rounded-card border border-line bg-raised"
              data-testid="hub-materials-table"
            >
              <table className="w-full border-collapse text-left text-meta">
                <thead className="border-b border-line bg-surface text-micro font-semibold text-muted">
                  <tr>
                    <th className="px-3 py-2.5">Swatch</th>
                    <th className="px-3 py-2.5">Code</th>
                    <th className="px-3 py-2.5">Name</th>
                    <th className="px-3 py-2.5">Composition</th>
                    <th className="px-3 py-2.5">Weight</th>
                    <th className="px-3 py-2.5">Supplier</th>
                    <th className="px-3 py-2.5">Unit cost</th>
                    <th className="px-3 py-2.5">MOQ</th>
                    <th className="px-3 py-2.5">Lead</th>
                    <th className="px-3 py-2.5">Used</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredMaterials.map((item) => {
                    const swatchId = getPrimarySwatchAssetId(item.spec.supportingAssetIds);
                    const isSelected = item.id === selectedId;
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setSelectedId(item.id)}
                        className={`cursor-pointer ${isSelected ? 'bg-accent/10' : 'hover:bg-surface'}`}
                      >
                        <td className="px-3 py-2">
                          {swatchId ? (
                            <img
                              src={resolveSwatchAssetUrl(swatchId)}
                              alt={item.materialName}
                              className="size-9 rounded-chip border border-line object-cover"
                            />
                          ) : (
                            <span className="flex size-9 items-center justify-center rounded-chip border border-line bg-wash text-muted">
                              <SwatchBook aria-hidden className="size-4" />
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-micro font-semibold text-text">
                          {item.materialCode} <span className="text-muted">v{item.version}</span>
                        </td>
                        <td className="px-3 py-2 font-medium text-text">{item.materialName}</td>
                        <td className="px-3 py-2 text-muted">{item.spec.compositionSummary.value || '—'}</td>
                        <td className="px-3 py-2 font-mono text-micro text-muted">
                          {item.spec.weightSpec.value !== null
                            ? `${item.spec.weightSpec.value} ${item.spec.weightUnit}`
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-muted">{item.spec.supplierRef || '—'}</td>
                        <td className="px-3 py-2 font-mono text-micro text-text">
                          {formatCurrencyCost(item.spec.defaultUnitCost, item.spec.currency) ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-micro text-muted">{item.spec.moq || '—'}</td>
                        <td className="px-3 py-2 font-mono text-micro text-muted">
                          {item.spec.leadTimeDays !== undefined ? `${item.spec.leadTimeDays}d` : '—'}
                        </td>
                        <td className="px-3 py-2 text-muted">{item.whereUsedCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Inspector Panel (30%) */}
        <aside
          className="flex w-full flex-col gap-4 rounded-card border border-line bg-raised p-4 lg:w-[30%]"
          data-testid="hub-inspector-panel"
        >
          {!selectedMaterial && !selectedColorway ? (
            <p className="m-0 py-6 text-center text-label text-muted">
              Select a material or colorway card to inspect specifications, swatch imagery, and where-used styles.
            </p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-line pb-3">
                <div className="min-w-0">
                  <span className="font-mono text-micro font-medium tracking-wider text-muted uppercase">
                    {selectedColorway ? 'SELECTED COLORWAY' : 'SELECTED MATERIAL'}
                  </span>
                  <h2 className="m-0 mt-0.5 text-compact font-bold text-text [overflow-wrap:anywhere]">
                    {selectedMaterial
                      ? `${selectedMaterial.materialCode} · ${selectedMaterial.materialName}`
                      : `${selectedColorway?.code} · ${selectedColorway?.name}`}
                  </h2>
                </div>
                {!isReadOnly && (
                  <Button
                    size="small"
                    variant="quiet"
                    aria-label={
                      (selectedMaterial?.isArchived ?? selectedColorway?.isArchived) ? 'Restore item' : 'Archive item'
                    }
                    onPress={() => void handleArchiveToggle()}
                  >
                    {(selectedMaterial?.isArchived ?? selectedColorway?.isArchived) ? (
                      <ArchiveRestore aria-hidden className="size-4" />
                    ) : (
                      <Archive aria-hidden className="size-4" />
                    )}
                  </Button>
                )}
              </div>

              {/* Larger Swatch Preview with Quick Replace */}
              {(() => {
                const swatchId = getPrimarySwatchAssetId(
                  selectedMaterial
                    ? selectedMaterial.spec.supportingAssetIds
                    : selectedColorway?.spec.supportingAssetIds,
                );
                return (
                  <div
                    className="relative h-44 overflow-hidden rounded-button border border-line bg-wash"
                    style={
                      !swatchId && selectedColorway?.hexPreview
                        ? { backgroundColor: selectedColorway.hexPreview }
                        : undefined
                    }
                  >
                    {swatchId ? (
                      <img
                        src={resolveSwatchAssetUrl(swatchId)}
                        alt="Selected swatch"
                        className="size-full object-cover"
                        data-testid="inspector-swatch-image"
                      />
                    ) : (
                      <div className="flex size-full flex-col items-center justify-center gap-1 text-muted">
                        <ImagePlus aria-hidden className="size-6 opacity-60" />
                        <span className="font-mono text-micro">No swatch attached</span>
                      </div>
                    )}
                    {!isReadOnly && (
                      <>
                        <input
                          ref={quickSwatchInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          data-testid="inspector-replace-swatch-input"
                          onChange={(e) => {
                            void handleQuickReplaceSwatch(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          disabled={replacingSwatch}
                          data-testid="btn-inspector-replace-swatch"
                          onClick={() => quickSwatchInputRef.current?.click()}
                          className="absolute right-2.5 bottom-2.5 min-h-9 cursor-pointer rounded-button border border-line-control bg-raised/95 px-3 text-meta font-semibold text-text shadow-xs hover:bg-surface disabled:opacity-60"
                        >
                          {replacingSwatch ? 'Uploading…' : swatchId ? 'Replace swatch' : 'Upload swatch'}
                        </button>
                      </>
                    )}
                  </div>
                );
              })()}

              {/* Structured Specifications */}
              <div className="flex flex-col gap-2">
                <h3 className="m-0 font-mono text-micro font-medium tracking-wider text-muted uppercase">
                  SPECIFICATIONS
                </h3>
                {selectedMaterial ? (
                  <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-2 rounded-button border border-line bg-surface p-3 text-meta">
                    <dt className="text-muted">Composition</dt>
                    <dd className="m-0 text-right font-medium text-text">
                      {selectedMaterial.spec.compositionSummary.value || '—'}
                    </dd>
                    <dt className="text-muted">Weight</dt>
                    <dd className="m-0 text-right font-mono text-micro font-medium text-text">
                      {selectedMaterial.spec.weightSpec.value !== null
                        ? `${selectedMaterial.spec.weightSpec.value} ${selectedMaterial.spec.weightUnit}`
                        : '—'}
                    </dd>
                    <dt className="text-muted">Supplier</dt>
                    <dd className="m-0 text-right font-medium text-text">{selectedMaterial.spec.supplierRef || '—'}</dd>
                    <dt className="text-muted">Unit cost</dt>
                    <dd className="m-0 text-right font-mono text-micro font-medium text-text">
                      {formatCurrencyCost(selectedMaterial.spec.defaultUnitCost, selectedMaterial.spec.currency) ?? '—'}
                    </dd>
                    <dt className="text-muted">MOQ</dt>
                    <dd className="m-0 text-right font-mono text-micro font-medium text-text">
                      {selectedMaterial.spec.moq || '—'}
                    </dd>
                    <dt className="text-muted">Lead time</dt>
                    <dd className="m-0 text-right font-mono text-micro font-medium text-text">
                      {selectedMaterial.spec.leadTimeDays !== undefined
                        ? `${selectedMaterial.spec.leadTimeDays} days`
                        : '—'}
                    </dd>
                  </dl>
                ) : (
                  <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-2 rounded-button border border-line bg-surface p-3 text-meta">
                    <dt className="text-muted">Colour ref</dt>
                    <dd className="m-0 text-right font-medium text-text">
                      {selectedColorway?.pantoneOrColorRef || '—'}
                    </dd>
                    <dt className="text-muted">Hex preview</dt>
                    <dd className="m-0 text-right font-mono text-micro font-medium text-text">
                      {selectedColorway?.hexPreview || '—'}
                    </dd>
                    <dt className="text-muted">Version</dt>
                    <dd className="m-0 text-right font-mono text-micro font-medium text-text">
                      v{selectedColorway?.version}
                    </dd>
                  </dl>
                )}
              </div>

              {/* Where Used */}
              <div className="flex flex-col gap-2">
                <h3 className="m-0 font-mono text-micro font-medium tracking-wider text-muted uppercase">
                  WHERE USED ({eligibleDraftEntries.length} {eligibleDraftEntries.length === 1 ? 'DRAFT' : 'DRAFTS'})
                </h3>
                {loadingWhereUsed ? (
                  <p className="m-0 text-meta text-muted">Checking linked styles…</p>
                ) : whereUsed.length === 0 ? (
                  <p className="m-0 rounded-button border border-line bg-surface px-3 py-2.5 text-meta text-muted">
                    Not linked to any tech packs yet.
                  </p>
                ) : (
                  <ul className="m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-button border border-line p-0">
                    {whereUsed.map((entry) => (
                      <li key={`${entry.projectId}_${entry.projectItemId}`} className="bg-raised">
                        <button
                          type="button"
                          onClick={() => onOpenProject?.(entry.projectId)}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors duration-(--ui) ease-ui hover:bg-surface"
                        >
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate text-meta font-semibold text-text">
                              {entry.styleCode} {entry.styleName}
                            </span>
                            <span className="font-mono text-micro text-muted">
                              {entry.syncMode === 'detached'
                                ? 'Detached'
                                : entry.isDraftEligible
                                  ? `Draft · v${entry.linkedVersion}`
                                  : `${entry.lifecycleState} (protected)`}
                            </span>
                          </div>
                          <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Bottom Inspector Actions */}
              {!isReadOnly && (
                <div className="flex items-center gap-2 border-t border-line pt-3">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    data-testid="btn-inspector-edit-sync"
                    onPress={openEditModal}
                  >
                    <Pencil aria-hidden className="size-4" />
                    Edit &amp; sync
                  </Button>
                  <Button
                    variant="primary"
                    className="flex-1"
                    isDisabled={propagating || eligibleDraftEntries.length === 0}
                    data-testid="btn-inspector-propagate"
                    onPress={() => void handlePropagate()}
                  >
                    <RefreshCw aria-hidden className="size-4" />
                    {propagating ? 'Syncing…' : 'Propagate to drafts'}
                  </Button>
                </div>
              )}
            </>
          )}
        </aside>
      </div>

      {/* Create / Edit Modal */}
      <Dialog
        title={
          editingMaterial
            ? `Edit ${editingMaterial.materialCode} (v${editingMaterial.version})`
            : editingColorway
              ? `Edit ${editingColorway.code} (v${editingColorway.version})`
              : `New library ${category}`
        }
        isOpen={editorOpen}
        isDismissable={!saving}
        onOpenChange={setEditorOpen}
      >
        {(close) => (
          <div className="flex max-h-[78vh] flex-col gap-4 overflow-y-auto" data-testid="hub-editor-dialog">
            {category === 'colorway' ? (
              <>
                <SwatchUploader
                  assetIds={colorwayDraft.supportingAssetIds}
                  onChange={(supportingAssetIds) => setColorwayDraft((d) => ({ ...d, supportingAssetIds }))}
                  label="Colorway swatch photo"
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    label="Colour code"
                    value={colorwayDraft.code}
                    onChange={(code) => setColorwayDraft((d) => ({ ...d, code }))}
                  />
                  <TextField
                    label="Colour name"
                    value={colorwayDraft.name}
                    placeholder="e.g. Obsidian Black"
                    onChange={(name) => setColorwayDraft((d) => ({ ...d, name }))}
                  />
                  <TextField
                    label="Pantone / colour standard"
                    value={colorwayDraft.pantoneRef}
                    placeholder="e.g. 19-4006 TCX"
                    onChange={(pantoneRef) => setColorwayDraft((d) => ({ ...d, pantoneRef }))}
                  />
                  <TextField
                    label="Hex preview"
                    value={colorwayDraft.hexPreview}
                    placeholder="#1D1F1A"
                    onChange={(hexPreview) => setColorwayDraft((d) => ({ ...d, hexPreview }))}
                  />
                  <div className="sm:col-span-2">
                    <TextField
                      label="Notes"
                      value={colorwayDraft.notes}
                      onChange={(notes) => setColorwayDraft((d) => ({ ...d, notes }))}
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
                <SwatchUploader
                  assetIds={materialDraft.supportingAssetIds}
                  onChange={(supportingAssetIds) => setMaterialDraft((d) => ({ ...d, supportingAssetIds }))}
                  label={category === 'trim' ? 'Trim swatch photo' : 'Fabric swatch photo'}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    label={category === 'trim' ? 'Trim code' : 'Material code'}
                    value={materialDraft.materialCode}
                    onChange={(materialCode) => setMaterialDraft((d) => ({ ...d, materialCode }))}
                  />
                  <TextField
                    label={category === 'trim' ? 'Trim name' : 'Fabric name'}
                    value={materialDraft.materialName}
                    placeholder={
                      category === 'trim' ? 'e.g. YKK #5 AquaGuard Zipper' : 'e.g. Heavyweight Organic Terry'
                    }
                    onChange={(materialName) => setMaterialDraft((d) => ({ ...d, materialName }))}
                  />
                  <div className="flex flex-col gap-1">
                    <label htmlFor="hub-editor-subtype" className="text-label font-semibold text-text">
                      {category === 'trim' ? 'Trim subtype' : 'Garment layer'}
                    </label>
                    <select
                      id="hub-editor-subtype"
                      value={category === 'trim' ? materialDraft.trimSubtype : materialDraft.garmentLayer}
                      onChange={(e) => {
                        if (category === 'trim') {
                          setMaterialDraft((d) => ({ ...d, trimSubtype: e.target.value as TrimSubtype }));
                        } else {
                          setMaterialDraft((d) => ({ ...d, garmentLayer: e.target.value as GarmentLayer }));
                        }
                      }}
                      className="min-h-11 rounded-button border border-line-control bg-raised px-3 text-label text-text"
                    >
                      {category === 'trim'
                        ? (Object.entries(TRIM_SUBTYPE_LABELS) as Array<[TrimSubtype, string]>).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))
                        : (Object.entries(GARMENT_LAYER_LABELS) as Array<[GarmentLayer, string]>).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))}
                    </select>
                  </div>
                  <TextField
                    label="Composition"
                    value={materialDraft.composition}
                    placeholder="e.g. 100% Organic Cotton"
                    onChange={(composition) => setMaterialDraft((d) => ({ ...d, composition }))}
                  />
                  {category === 'fabric' && (
                    <TextField
                      label="Weight (GSM)"
                      value={materialDraft.weightGsm}
                      inputMode="decimal"
                      placeholder="e.g. 320"
                      onChange={(weightGsm) => setMaterialDraft((d) => ({ ...d, weightGsm }))}
                    />
                  )}
                  <TextField
                    label="Supplier / mill"
                    value={materialDraft.supplierRef}
                    placeholder="e.g. Kuroki Mill"
                    onChange={(supplierRef) => setMaterialDraft((d) => ({ ...d, supplierRef }))}
                  />
                  <TextField
                    label="Supplier code"
                    value={materialDraft.supplierMaterialCode}
                    placeholder="e.g. KM-FT-320"
                    onChange={(supplierMaterialCode) => setMaterialDraft((d) => ({ ...d, supplierMaterialCode }))}
                  />
                  <TextField
                    label="Default unit cost"
                    value={materialDraft.defaultUnitCost}
                    inputMode="decimal"
                    placeholder="e.g. 6.40"
                    onChange={(defaultUnitCost) => setMaterialDraft((d) => ({ ...d, defaultUnitCost }))}
                  />
                  <TextField
                    label="Currency"
                    value={materialDraft.currency}
                    placeholder="USD"
                    onChange={(currency) => setMaterialDraft((d) => ({ ...d, currency }))}
                  />
                  <TextField
                    label="MOQ"
                    value={materialDraft.moq}
                    placeholder="e.g. 300m"
                    onChange={(moq) => setMaterialDraft((d) => ({ ...d, moq }))}
                  />
                  <TextField
                    label="Lead time (days)"
                    value={materialDraft.leadTimeDays}
                    inputMode="numeric"
                    placeholder="e.g. 18"
                    onChange={(leadTimeDays) => setMaterialDraft((d) => ({ ...d, leadTimeDays }))}
                  />
                  <TextField
                    label="Finish / treatment"
                    value={materialDraft.finishTreatment}
                    onChange={(finishTreatment) => setMaterialDraft((d) => ({ ...d, finishTreatment }))}
                  />
                  <TextField
                    label="Shrinkage note"
                    value={materialDraft.shrinkageNote}
                    placeholder="e.g. ±3% warp/weft"
                    onChange={(shrinkageNote) => setMaterialDraft((d) => ({ ...d, shrinkageNote }))}
                  />
                  <div className="sm:col-span-2">
                    <TextField
                      label="Notes"
                      value={materialDraft.notes}
                      onChange={(notes) => setMaterialDraft((d) => ({ ...d, notes }))}
                    />
                  </div>
                </div>
              </>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
              <Button variant="quiet" isDisabled={saving} onPress={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isDisabled={saving}
                data-testid="btn-hub-save-editor"
                onPress={() => void handleSaveEditor()}
              >
                {saving ? 'Saving…' : editingMaterial || editingColorway ? 'Save new version' : 'Save to library'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Bulk Spreadsheet Import Modal */}
      <MaterialLibraryImportDialog
        isOpen={importOpen}
        onOpenChange={setImportOpen}
        onImported={(res) => {
          setStatusMessage(
            `Imported ${res.createdCount} created, ${res.updatedCount} updated${
              res.skippedCount > 0 ? `, ${res.skippedCount} skipped` : ''
            }.`,
          );
          void loadCatalog();
        }}
      />
    </section>
  );
}
