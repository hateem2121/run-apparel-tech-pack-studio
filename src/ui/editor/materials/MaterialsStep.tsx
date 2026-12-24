import { BookMarked, Layers, Link2, Palette, Plus, Scissors, Trash2, Unlink } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { inferMaterialClass } from '../../../domain/bomSyncEngine';
import { approvedLabDip } from '../../../domain/colourApprovalEngine';
import { validateMaterialFiberComposition } from '../../../domain/manufacturingEngine';
import {
  type BomConsumptionUnit,
  GARMENT_LAYER_LABELS,
  type GarmentLayer,
  type TechPackProject,
  TRIM_SUBTYPE_LABELS,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { Tab, TabList, TabPanel, Tabs } from '../../components/Tabs';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { MATERIALS_STEP } from '../../copy/terms';
import { getPrimarySwatchAssetId, resolveSwatchAssetUrl } from '../../materials/SwatchUploader';
import {
  type ConsumeFocusTarget,
  focusElementSafely,
  type PendingFocusTarget,
  resolveMaterialsFocusPlan,
  VALIDATION_HIGHLIGHT_MS,
  VALIDATION_HIGHLIGHT_RING,
} from '../focusTarget';
import { ColorwayMatrixSection } from './ColorwayMatrixSection';
import { ColourSheet } from './ColourSheet';
import { type LibraryPickerKind, MaterialLibraryDrawer } from './MaterialLibraryDrawer';
import { MaterialSheet } from './MaterialSheet';
import { MaterialsExpertTables } from './MaterialsExpertTables';
import {
  addColour,
  addMaterial,
  addPart,
  addTrim,
  applyPartUnit,
  COLOUR_STATUS_NAMES,
  deleteColour,
  deleteMaterial,
  MATERIAL_TYPE_NAMES,
  removePart,
  setPartSizeAmounts,
} from './materialChanges';
import { OrderQuantitiesSection } from './OrderQuantitiesSection';
import { ConfirmRemovePartDialog, ConfirmUnitDialog, PartSheet, PartSizeAmountsDialog } from './PartSheet';
import { TrimSheet } from './TrimSheet';

export type MaterialsStepProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onReloadProject?: () => void;
  focusTarget?: PendingFocusTarget | null;
  onConsumeFocusTarget?: ConsumeFocusTarget;
};

type Step3Tab = 'fabrics' | 'trims' | 'colours';

const QUICK_LAYER_PRESETS: ReadonlyArray<{ layer: GarmentLayer; label: string; defaultName: string }> = [
  { layer: 'outer_shell', label: '+ Outer shell', defaultName: 'Outer Shell Fabric' },
  { layer: 'lining', label: '+ Inner lining', defaultName: 'Inner Lining Fabric' },
  { layer: 'insulation_fill', label: '+ Insulation / fill', defaultName: 'Insulation / Padding Fill' },
  { layer: 'rib_trim', label: '+ Collar / cuff rib', defaultName: 'Ribbing Fabric' },
  { layer: 'pocket_bag', label: '+ Pocket bag', defaultName: 'Pocket Bag Fabric' },
];

const now = () => new Date().toISOString();

/**
 * Unified Step 3: Fabrics & Layers · Trims & Hardware · Colours & Orders.
 * Eliminates the confusing Materials vs Parts (BOM) duplication by treating Fabrics & Trims
 * as the single source of truth that automatically synchronizes Factory BOM entries behind the scenes.
 */
export function MaterialsStep({
  project,
  isReadOnly,
  actorId,
  onChange,
  onReloadProject,
  focusTarget,
  onConsumeFocusTarget,
}: MaterialsStepProps) {
  const allMaterials = project.materials ?? [];
  const parts = project.bomEntries;
  const colours = project.colorways;

  const fabrics = useMemo(() => allMaterials.filter((m) => inferMaterialClass(m) === 'fabric'), [allMaterials]);
  const trims = useMemo(() => allMaterials.filter((m) => inferMaterialClass(m) === 'trim'), [allMaterials]);

  const [activeTab, setActiveTab] = useState<Step3Tab>('fabrics');
  const [highlightedEntityId, setHighlightedEntityId] = useState<string | null>(null);
  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [editingTrimId, setEditingTrimId] = useState<string | null>(null);
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  const [editingColourId, setEditingColourId] = useState<string | null>(null);
  const [sizeAmountsPartId, setSizeAmountsPartId] = useState<string | null>(null);
  const [pendingUnit, setPendingUnit] = useState<{ partId: string; unit: BomConsumptionUnit } | null>(null);
  const [pendingRemovePartId, setPendingRemovePartId] = useState<string | null>(null);
  const [libraryDrawerKind, setLibraryDrawerKind] = useState<LibraryPickerKind | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const lastConsumedNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!highlightedEntityId) return;
    const timer = window.setTimeout(() => setHighlightedEntityId(null), VALIDATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedEntityId]);

  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.section !== 'materials' && focusTarget.section !== 'bom' && focusTarget.section !== 'colorways') {
      return;
    }
    if (lastConsumedNonceRef.current === focusTarget.nonce) return;

    const plan = resolveMaterialsFocusPlan(focusTarget, project);
    if (!plan.found) {
      lastConsumedNonceRef.current = focusTarget.nonce;
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    if (activeTab !== plan.tab) {
      setActiveTab(plan.tab);
      return;
    }

    lastConsumedNonceRef.current = focusTarget.nonce;

    if (plan.openSheet === 'part' && plan.sheetEntityId) {
      setEditingPartId(plan.sheetEntityId);
    }

    if (plan.highlightEntityId) {
      const entityId = plan.highlightEntityId;
      setHighlightedEntityId(entityId);
      requestAnimationFrame(() => {
        const el = containerRef.current?.querySelector<HTMLElement>(`[data-entity-id="${CSS.escape(entityId)}"]`);
        if (el) {
          focusElementSafely(el, { isReadOnly: true, fallbackEl: el });
        }
      });
    } else if (plan.scrollToSectionId) {
      const sectionId = plan.scrollToSectionId;
      requestAnimationFrame(() => {
        const el = document.getElementById(sectionId);
        focusElementSafely(el, { isReadOnly: true, fallbackEl: el });
      });
    }

    onConsumeFocusTarget?.(focusTarget.nonce, false);
  }, [activeTab, focusTarget, onConsumeFocusTarget, project]);

  const editingMaterial = fabrics.find((m) => m.id === editingMaterialId) ?? null;
  const editingTrim = trims.find((m) => m.id === editingTrimId) ?? null;
  const editingPart = parts.find((p) => p.id === editingPartId) ?? null;
  const editingColour = colours.find((c) => c.id === editingColourId) ?? null;
  const sizeAmountsPart = parts.find((p) => p.id === sizeAmountsPartId) ?? null;
  const unitPart = pendingUnit ? (parts.find((p) => p.id === pendingUnit.partId) ?? null) : null;
  const removePartTarget = parts.find((p) => p.id === pendingRemovePartId) ?? null;

  const handleAddFabric = (layer?: GarmentLayer, defaultName?: string) => {
    const { project: next, created } = addMaterial(project, actorId, now(), {
      garmentLayer: layer,
      materialName: defaultName,
    });
    onChange(next);
    setActiveTab('fabrics');
    setEditingMaterialId(created.id);
    setAnnouncement(`Added ${created.materialCode}.`);
  };

  const handleAddTrim = () => {
    const { project: next, created } = addTrim(project, actorId, now());
    onChange(next);
    setActiveTab('trims');
    setEditingTrimId(created.id);
    setAnnouncement(`Added ${created.materialCode}.`);
  };

  const handleAddPart = () => {
    const { project: next, created } = addPart(project, actorId, now());
    onChange(next);
    setEditingPartId(created.id);
    setAnnouncement(`Added ${created.partCode}.`);
  };

  const handleAddColour = () => {
    const { project: next, created } = addColour(project, actorId, now());
    onChange(next);
    setActiveTab('colours');
    setEditingColourId(created.id);
    setAnnouncement(`Added ${created.code}.`);
  };

  return (
    <div ref={containerRef} className="flex flex-col gap-6" data-testid="materials-step">
      <StatusMessage message={announcement} tone="info" visuallyHidden />

      {/* 3 clean unified tabs */}
      <Tabs selectedKey={activeTab} onSelectionChange={(key) => setActiveTab(String(key) as Step3Tab)}>
        <TabList aria-label="Materials sections">
          <Tab id="fabrics" data-testid="step3-tab-fabrics" className="gap-2">
            <Layers aria-hidden className="size-4" />
            Fabrics &amp; Layers ({fabrics.length})
          </Tab>
          <Tab id="trims" data-testid="step3-tab-trims" className="gap-2">
            <Scissors aria-hidden className="size-4" />
            Trims &amp; Hardware ({trims.length})
          </Tab>
          <Tab id="colours" data-testid="step3-tab-colours" className="gap-2">
            <Palette aria-hidden className="size-4" />
            Colours &amp; Orders ({colours.length})
          </Tab>
        </TabList>

        {/* TAB 1: Fabrics & Layers */}
        <TabPanel id="fabrics">
          <section
            aria-labelledby="fabrics-layers-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <h3 id="fabrics-layers-title" className="text-body font-bold">
                  Fabrics &amp; Garment Layers ({fabrics.length})
                </h3>
                <p className="text-label text-muted">
                  Add your outer shell, inner lining, insulation, ribbing, or pocket fabric. Each fabric automatically
                  updates the factory BOM.
                </p>
              </div>
              {!isReadOnly && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="small"
                    variant="quiet"
                    onPress={() => setLibraryDrawerKind('fabric')}
                    data-testid="btn-pick-library-fabric"
                  >
                    <BookMarked aria-hidden className="size-4" />
                    Pick from library
                  </Button>
                  <Button size="small" onPress={() => handleAddFabric()} data-testid="btn-add-fabric">
                    <Plus aria-hidden className="size-4" />
                    Add fabric
                  </Button>
                </div>
              )}
            </div>

            {!isReadOnly && (
              <TechnicalDetailsDisclosure title="Quick add layer">
                <div className="flex flex-wrap items-center gap-2">
                  {QUICK_LAYER_PRESETS.map((preset) => (
                    <button
                      key={preset.layer}
                      type="button"
                      onClick={() => handleAddFabric(preset.layer, preset.defaultName)}
                      className="min-h-11 cursor-pointer rounded-chip border border-line-control bg-raised px-3 text-label font-medium text-text hover:bg-wash"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </TechnicalDetailsDisclosure>
            )}

            {fabrics.length === 0 ? (
              <p className="text-label text-muted">
                No fabrics added yet. Pick a layer button above to add your main shell or lining fabric.
              </p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {fabrics.map((mat) => {
                  const check = validateMaterialFiberComposition(mat);
                  const fibreLine =
                    mat.compositionFibers.length > 0
                      ? mat.compositionFibers.map((f) => `${f.percentage}% ${f.fiberName}`).join(', ')
                      : mat.compositionSummary.value || 'Fibre mix not entered';
                  const weightLine =
                    mat.weightSpec.value !== null
                      ? `${mat.weightSpec.value} ${mat.weightUnit === 'oz_yd2' ? 'oz/yd²' : mat.weightUnit}`
                      : 'Weight not set';
                  const layerLabel = mat.garmentLayer
                    ? mat.garmentLayer === 'other_layer' && mat.customLayerLabel
                      ? mat.customLayerLabel
                      : GARMENT_LAYER_LABELS[mat.garmentLayer]
                    : MATERIAL_TYPE_NAMES[mat.materialType];
                  const swatchId = getPrimarySwatchAssetId(mat.supportingAssetIds);

                  return (
                    <li
                      key={mat.id}
                      data-entity-id={mat.id}
                      tabIndex={-1}
                      data-validation-highlight={highlightedEntityId === mat.id ? 'true' : undefined}
                      onBlur={(e) => {
                        if (
                          highlightedEntityId === mat.id &&
                          !e.currentTarget.contains(e.relatedTarget as Node | null)
                        ) {
                          setHighlightedEntityId(null);
                        }
                      }}
                      className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                        highlightedEntityId === mat.id ? VALIDATION_HIGHLIGHT_RING : ''
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        {swatchId && (
                          <img
                            src={resolveSwatchAssetUrl(swatchId)}
                            alt={`${mat.materialName} swatch`}
                            className="size-16 shrink-0 rounded-button border border-line object-cover"
                            data-testid={`editor-fabric-swatch-${mat.materialCode}`}
                          />
                        )}
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-chip bg-wash px-2 py-0.5 text-micro font-semibold text-muted">
                              {layerLabel}
                            </span>
                            <span className="font-mono text-meta text-muted">{mat.materialCode}</span>
                            {mat.libraryItemId && mat.syncMode !== 'detached' && (
                              <span
                                className="inline-flex items-center gap-1 rounded-chip bg-accent/15 px-2 py-0.5 font-mono text-micro font-semibold text-accent"
                                data-testid="badge-library-linked"
                              >
                                <Link2 aria-hidden className="size-3.5" />
                                Linked · v{mat.libraryVersion ?? 1}
                              </span>
                            )}
                            {mat.syncMode === 'detached' && (
                              <span
                                className="inline-flex items-center gap-1 rounded-chip bg-wash px-2 py-0.5 text-micro font-semibold text-muted"
                                data-testid="badge-library-detached"
                              >
                                <Unlink aria-hidden className="size-3.5" />
                                Local copy
                              </span>
                            )}
                          </div>
                          <p className="font-semibold text-body [overflow-wrap:anywhere]">{mat.materialName}</p>
                          <p className="text-label text-muted [overflow-wrap:anywhere]">
                            {MATERIAL_TYPE_NAMES[mat.materialType]} · {weightLine}
                          </p>
                          <p className="text-label text-muted [overflow-wrap:anywhere]">{fibreLine}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusChip
                          tone={
                            check.status === 'valid_complete_100'
                              ? 'done'
                              : check.status === 'empty_draft'
                                ? 'todo'
                                : 'warning'
                          }
                        >
                          {check.status === 'valid_complete_100'
                            ? 'Fibre mix ready'
                            : check.status === 'empty_draft'
                              ? 'No fibre mix'
                              : `${check.totalPercentage}% total`}
                        </StatusChip>
                        <div className="flex items-center gap-1.5">
                          {!isReadOnly && (
                            <Button
                              size="small"
                              variant="quiet"
                              className="text-danger"
                              aria-label={`Delete ${mat.materialCode}`}
                              onPress={() => {
                                const res = deleteMaterial(project, mat.id, now(), { cascade: true });
                                if ('project' in res) {
                                  onChange(res.project);
                                  setAnnouncement(`Removed ${mat.materialCode}.`);
                                }
                              }}
                            >
                              <Trash2 aria-hidden className="size-4" />
                              Delete
                            </Button>
                          )}
                          <Button size="small" onPress={() => setEditingMaterialId(mat.id)}>
                            {MATERIALS_STEP.edit(mat.materialCode)}
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </TabPanel>

        {/* TAB 2: Trims & Hardware */}
        <TabPanel id="trims">
          <section
            aria-labelledby="trims-hardware-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <h3 id="trims-hardware-title" className="text-body font-bold">
                  Trims &amp; Hardware ({trims.length})
                </h3>
                <p className="text-label text-muted">
                  Zippers, buttons, snaps, drawcords, cord locks, elastic, eyelets, and sewing thread.
                </p>
              </div>
              {!isReadOnly && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="small"
                    variant="quiet"
                    onPress={() => setLibraryDrawerKind('trim')}
                    data-testid="btn-pick-library-trim"
                  >
                    <BookMarked aria-hidden className="size-4" />
                    Pick from library
                  </Button>
                  <Button size="small" onPress={handleAddTrim} data-testid="btn-add-trim">
                    <Plus aria-hidden className="size-4" />
                    Add trim / hardware
                  </Button>
                </div>
              )}
            </div>

            {trims.length === 0 ? (
              <p className="text-label text-muted">
                No trims or hardware added yet. Click “Add trim / hardware” to specify zippers, buttons, cords, or
                buckles.
              </p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {trims.map((trim) => {
                  const sub = trim.trimSpecs?.subtype ?? 'hardware_other';
                  const kindLabel =
                    sub === 'hardware_other' && trim.trimSpecs?.customSubtypeLabel
                      ? trim.trimSpecs.customSubtypeLabel
                      : TRIM_SUBTYPE_LABELS[sub];
                  const specBits = [
                    trim.trimSpecs?.sizeOrGauge,
                    trim.trimSpecs?.lengthSpec,
                    trim.trimSpecs?.finishNote || trim.finishTreatment,
                  ].filter(Boolean);

                  return (
                    <li
                      key={trim.id}
                      data-entity-id={trim.id}
                      tabIndex={-1}
                      data-validation-highlight={highlightedEntityId === trim.id ? 'true' : undefined}
                      onBlur={(e) => {
                        if (
                          highlightedEntityId === trim.id &&
                          !e.currentTarget.contains(e.relatedTarget as Node | null)
                        ) {
                          setHighlightedEntityId(null);
                        }
                      }}
                      className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                        highlightedEntityId === trim.id ? VALIDATION_HIGHLIGHT_RING : ''
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        {getPrimarySwatchAssetId(trim.supportingAssetIds) && (
                          <img
                            src={resolveSwatchAssetUrl(getPrimarySwatchAssetId(trim.supportingAssetIds) ?? '')}
                            alt={`${trim.materialName} swatch`}
                            className="size-16 shrink-0 rounded-button border border-line object-cover"
                            data-testid={`editor-trim-swatch-${trim.materialCode}`}
                          />
                        )}
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-chip bg-wash px-2 py-0.5 text-micro font-semibold text-muted">
                              {kindLabel}
                            </span>
                            <span className="font-mono text-meta text-muted">{trim.materialCode}</span>
                            {trim.libraryItemId && trim.syncMode !== 'detached' && (
                              <span
                                className="inline-flex items-center gap-1 rounded-chip bg-accent/15 px-2 py-0.5 font-mono text-micro font-semibold text-accent"
                                data-testid="badge-library-linked"
                              >
                                <Link2 aria-hidden className="size-3.5" />
                                Linked · v{trim.libraryVersion ?? 1}
                              </span>
                            )}
                            {trim.syncMode === 'detached' && (
                              <span
                                className="inline-flex items-center gap-1 rounded-chip bg-wash px-2 py-0.5 text-micro font-semibold text-muted"
                                data-testid="badge-library-detached"
                              >
                                <Unlink aria-hidden className="size-3.5" />
                                Local copy
                              </span>
                            )}
                          </div>
                          <p className="font-semibold text-body [overflow-wrap:anywhere]">{trim.materialName}</p>
                          <p className="text-label text-muted [overflow-wrap:anywhere]">
                            {trim.placementUsage || 'Placement not set'}
                          </p>
                          {specBits.length > 0 && (
                            <p className="text-compact text-muted [overflow-wrap:anywhere]">{specBits.join(' · ')}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {!isReadOnly && (
                          <Button
                            size="small"
                            variant="quiet"
                            className="text-danger"
                            aria-label={`Delete ${trim.materialCode}`}
                            onPress={() => {
                              const res = deleteMaterial(project, trim.id, now(), { cascade: true });
                              if ('project' in res) {
                                onChange(res.project);
                                setAnnouncement(`Removed ${trim.materialCode}.`);
                              }
                            }}
                          >
                            <Trash2 aria-hidden className="size-4" />
                            Delete
                          </Button>
                        )}
                        <Button size="small" onPress={() => setEditingTrimId(trim.id)}>
                          {MATERIALS_STEP.edit(trim.materialCode)}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </TabPanel>

        {/* TAB 3: Colours, Shade Matrix & Order Quantities */}
        <TabPanel id="colours">
          <div className="flex flex-col gap-6">
            <section
              aria-labelledby="materials-colours-title"
              className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h3 id="materials-colours-title" className="text-body font-bold">
                    {MATERIALS_STEP.coloursTitle} ({colours.length})
                  </h3>
                  <p className="text-label text-muted">{MATERIALS_STEP.coloursHelp}</p>
                </div>
                {!isReadOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="small"
                      variant="quiet"
                      onPress={() => setLibraryDrawerKind('colorway')}
                      data-testid="btn-pick-library-colour"
                    >
                      <BookMarked aria-hidden className="size-4" />
                      Pick from library
                    </Button>
                    <Button size="small" onPress={handleAddColour} data-testid="btn-add-colour">
                      <Plus aria-hidden className="size-4" />
                      {MATERIALS_STEP.addColour}
                    </Button>
                  </div>
                )}
              </div>

              {colours.length === 0 ? (
                <p className="text-label text-muted">{MATERIALS_STEP.noColours}</p>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {colours.map((colour) => {
                    const approved = approvedLabDip(colour);
                    const dipCount = colour.labDips?.length ?? 0;
                    const dipLabel = approved
                      ? `Lab dip approved · round ${approved.roundNumber}`
                      : dipCount > 0
                        ? `${dipCount} lab-dip ${dipCount === 1 ? 'round' : 'rounds'}`
                        : 'No lab dips yet';
                    return (
                      <li
                        key={colour.id}
                        data-entity-id={colour.id}
                        tabIndex={-1}
                        data-validation-highlight={highlightedEntityId === colour.id ? 'true' : undefined}
                        onBlur={(e) => {
                          if (
                            highlightedEntityId === colour.id &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setHighlightedEntityId(null);
                          }
                        }}
                        className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                          highlightedEntityId === colour.id ? VALIDATION_HIGHLIGHT_RING : ''
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {getPrimarySwatchAssetId(colour.supportingAssetIds) ? (
                            <img
                              src={resolveSwatchAssetUrl(getPrimarySwatchAssetId(colour.supportingAssetIds) ?? '')}
                              alt={`${colour.name} swatch`}
                              className="mt-1 size-10 shrink-0 rounded-chip border border-line object-cover"
                            />
                          ) : (
                            <span
                              aria-hidden
                              className="mt-1 size-8 shrink-0 rounded-chip border border-line bg-wash"
                              style={colour.hexPreview ? { backgroundColor: colour.hexPreview } : undefined}
                            />
                          )}
                          <div className="min-w-0 flex-1 flex flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold text-body [overflow-wrap:anywhere]">
                                <span className="font-mono">{colour.code}</span> · {colour.name}
                              </p>
                              {colour.libraryItemId && colour.syncMode !== 'detached' && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-chip bg-accent/15 px-2 py-0.5 font-mono text-micro font-semibold text-accent"
                                  data-testid="badge-library-linked"
                                >
                                  <Link2 aria-hidden className="size-3.5" />
                                  Linked · v{colour.libraryVersion ?? 1}
                                </span>
                              )}
                              {colour.syncMode === 'detached' && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-chip bg-wash px-2 py-0.5 text-micro font-semibold text-muted"
                                  data-testid="badge-library-detached"
                                >
                                  <Unlink aria-hidden className="size-3.5" />
                                  Local copy
                                </span>
                              )}
                            </div>
                            <p className="text-label text-muted [overflow-wrap:anywhere]">
                              {colour.pantoneOrColorRef.value
                                ? `Reference: ${colour.pantoneOrColorRef.value}`
                                : 'No colour reference yet'}
                              {' · '}
                              {COLOUR_STATUS_NAMES[colour.status]}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusChip tone={approved ? 'done' : 'todo'}>{dipLabel}</StatusChip>
                          <div className="flex items-center gap-1.5">
                            {!isReadOnly && (
                              <Button
                                size="small"
                                variant="quiet"
                                className="text-danger"
                                aria-label={`Delete ${colour.code}`}
                                onPress={() => {
                                  onChange(deleteColour(project, colour.id, now()));
                                  setAnnouncement(`Removed ${colour.code}.`);
                                }}
                              >
                                <Trash2 aria-hidden className="size-4" />
                                Delete
                              </Button>
                            )}
                            <Button size="small" onPress={() => setEditingColourId(colour.id)}>
                              {MATERIALS_STEP.edit(colour.code)}
                            </Button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <ColorwayMatrixSection project={project} isReadOnly={isReadOnly} actorId={actorId} onChange={onChange} />

            <OrderQuantitiesSection project={project} isReadOnly={isReadOnly} onChange={onChange} />
          </div>
        </TabPanel>
      </Tabs>

      {/* Factory BOM Summary & Spreadsheet Paste tucked cleanly in Technical Details */}
      <TechnicalDetailsDisclosure
        title={`Factory BOM summary & spreadsheet paste (${parts.length} parts · optional — RUN APPAREL can fill this)`}
        hint="Auto-synced from your Fabrics & Trims above. Open this only if you want to enter factory marker yields, waste %, or paste from Excel."
      >
        <MaterialsExpertTables
          project={project}
          isReadOnly={isReadOnly}
          actorId={actorId}
          onChange={onChange}
          onAddMaterial={() => handleAddFabric()}
          onEditMaterial={(mat) => {
            if (inferMaterialClass(mat) === 'trim') setEditingTrimId(mat.id);
            else setEditingMaterialId(mat.id);
          }}
          onAddPart={handleAddPart}
          onEditPart={(part) => setEditingPartId(part.id)}
          onOpenSizeAmounts={(part) => setSizeAmountsPartId(part.id)}
          onRequestUnitChange={(part, unit) => setPendingUnit({ partId: part.id, unit })}
          onRequestRemovePart={(part) => setPendingRemovePartId(part.id)}
        />
      </TechnicalDetailsDisclosure>

      <MaterialSheet
        project={project}
        material={editingMaterial}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onClose={() => setEditingMaterialId(null)}
      />

      <TrimSheet
        project={project}
        trim={editingTrim}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onClose={() => setEditingTrimId(null)}
      />

      <PartSheet
        project={project}
        part={editingPart}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onRequestUnitChange={(part, unit) => setPendingUnit({ partId: part.id, unit })}
        onRequestRemove={(part) => setPendingRemovePartId(part.id)}
        onOpenSizeAmounts={(part) => setSizeAmountsPartId(part.id)}
        onClose={() => setEditingPartId(null)}
      />

      <ColourSheet
        project={project}
        colour={editingColour}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onClose={() => setEditingColourId(null)}
      />

      <PartSizeAmountsDialog
        part={sizeAmountsPart}
        sizes={project.sizeSystem.sizes}
        isReadOnly={isReadOnly}
        onApply={(amounts) => {
          if (!sizeAmountsPart) return;
          onChange(setPartSizeAmounts(project, sizeAmountsPart.id, amounts, now()));
        }}
        onClose={() => setSizeAmountsPartId(null)}
      />

      <ConfirmUnitDialog
        part={unitPart}
        nextUnit={pendingUnit?.unit ?? null}
        onConfirm={() => {
          if (!unitPart || !pendingUnit) return;
          onChange(applyPartUnit(project, unitPart.id, pendingUnit.unit, actorId, now()));
        }}
        onClose={() => setPendingUnit(null)}
      />

      <ConfirmRemovePartDialog
        project={project}
        part={removePartTarget}
        onConfirm={() => {
          if (!removePartTarget) return;
          const id = removePartTarget.id;
          onChange(removePart(project, id, now()));
          if (editingPartId === id) setEditingPartId(null);
        }}
        onClose={() => setPendingRemovePartId(null)}
      />

      <MaterialLibraryDrawer
        isOpen={libraryDrawerKind !== null}
        kind={libraryDrawerKind ?? 'fabric'}
        project={project}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onReloadProject={onReloadProject}
        onAnnouncement={setAnnouncement}
        onClose={() => setLibraryDrawerKind(null)}
      />
    </div>
  );
}
