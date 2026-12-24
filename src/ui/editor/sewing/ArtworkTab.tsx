import { Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatApplicableColorwaysSummary, resolveApplicableColorways } from '../../../domain/artworkFormatting';
import type { LibraryColorwayRecord } from '../../../domain/materialLibrarySchemas';
import { findPantoneSwatchByRef, loadPantoneCatalog, type PantoneSwatch } from '../../../domain/pantoneCatalog';
import type {
  DecorationColorwayInkMapping,
  DecorationMethod,
  DecorationSpec,
  TechPackProject,
} from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { type LibrarySwatchOption, PantoneSwatchCombobox } from '../../components/PantoneSwatchCombobox';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { SEWING_STEP } from '../../copy/terms';
import { VALIDATION_HIGHLIGHT_RING } from '../focusTarget';
import {
  addArtwork,
  DECORATION_METHOD_NAMES,
  removeArtwork,
  setArtworkDimensions,
  updateArtwork,
} from './sewingChanges';

export type ArtworkTabProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  highlightedEntityId?: string | null;
  onClearHighlight?: () => void;
};

const now = () => new Date().toISOString();

function resolveInkSwatchHex(
  inkLabel: string,
  pantoneCatalog: readonly PantoneSwatch[],
  project: TechPackProject,
  libraryColorways: readonly LibraryColorwayRecord[],
): string | null {
  const pantone = findPantoneSwatchByRef(pantoneCatalog, inkLabel);
  if (pantone) return pantone.hex;
  const lower = inkLabel.trim().toLowerCase();
  if (!lower) return null;
  for (const cw of project.colorways) {
    const ref = (cw.pantoneOrColorRef.value ?? '').trim().toLowerCase();
    if ((ref && lower.includes(ref)) || lower.includes(cw.name.trim().toLowerCase())) {
      if (cw.hexPreview) return cw.hexPreview;
    }
  }
  for (const lib of libraryColorways) {
    const ref = lib.pantoneOrColorRef.trim().toLowerCase();
    if ((ref && lower.includes(ref)) || lower.includes(lib.name.trim().toLowerCase())) {
      if (lib.hexPreview) return lib.hexPreview;
    }
  }
  return null;
}

function InkChipList({
  inks,
  isReadOnly,
  pantoneCatalog,
  project,
  libraryColorways,
  onRemove,
  emptyLabel,
}: {
  inks: readonly string[];
  isReadOnly: boolean;
  pantoneCatalog: readonly PantoneSwatch[];
  project: TechPackProject;
  libraryColorways: readonly LibraryColorwayRecord[];
  onRemove(ink: string): void;
  emptyLabel: string;
}) {
  if (inks.length === 0) {
    return <p className="text-compact text-muted">{emptyLabel}</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {inks.map((ink) => {
        const hex = resolveInkSwatchHex(ink, pantoneCatalog, project, libraryColorways);
        return (
          <span
            key={ink}
            className="inline-flex min-h-11 items-center gap-2 rounded-button border border-line bg-raised px-3 py-1.5 font-mono text-compact text-text"
            data-testid="artwork-ink-chip"
          >
            <span
              aria-hidden
              className="size-4 shrink-0 rounded-chip border border-line bg-wash"
              style={hex ? { backgroundColor: hex } : undefined}
            />
            <span>{ink}</span>
            {!isReadOnly && (
              <button
                type="button"
                aria-label={`Remove ink ${ink}`}
                onClick={() => onRemove(ink)}
                className="flex size-8 cursor-pointer items-center justify-center rounded-chip text-muted hover:bg-wash hover:text-text"
              >
                <X aria-hidden className="size-4" />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

function ArtworkSheet({
  project,
  artwork,
  isReadOnly,
  actorId,
  pantoneCatalog,
  libraryColorways,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  artwork: DecorationSpec | null;
  isReadOnly: boolean;
  actorId: string;
  pantoneCatalog: readonly PantoneSwatch[];
  libraryColorways: readonly LibraryColorwayRecord[];
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const [inkDraft, setInkDraft] = useState('');
  const [overrideDrafts, setOverrideDrafts] = useState<Record<string, string>>({});
  const activeArtwork = useLastNonNull(artwork);

  const librarySwatchOptions = useMemo<LibrarySwatchOption[]>(() => {
    const fromProject: LibrarySwatchOption[] = project.colorways.map((cw) => ({
      id: `prj:${cw.id}`,
      code: cw.code,
      name: cw.name,
      reference: cw.pantoneOrColorRef.value ?? '',
      hex: cw.hexPreview,
      system: cw.colorStandardSystem,
    }));
    const fromLibrary: LibrarySwatchOption[] = libraryColorways
      .filter((item) => !item.isArchived)
      .map((item) => ({
        id: `lib:${item.id}`,
        code: item.code,
        name: item.name,
        reference: item.pantoneOrColorRef,
        hex: item.hexPreview,
        system: item.spec.colorStandardSystem,
      }));
    return [...fromProject, ...fromLibrary];
  }, [libraryColorways, project.colorways]);

  const commitChange = (next: TechPackProject) => {
    if (!artwork) return;
    onChange(next);
  };

  const artworkColors = activeArtwork?.artworkColors ?? [];
  const applicableColorwayIds = activeArtwork?.applicableColorwayIds ?? [];
  const applicableSizeCodes = activeArtwork?.applicableSizeCodes ?? [];
  const colorwayInkMappings = activeArtwork?.colorwayInkMappings ?? [];
  const targetColorways = activeArtwork ? resolveApplicableColorways(activeArtwork, project.colorways) : [];

  const addDefaultInk = (raw: string) => {
    if (!artwork) return;
    const trimmed = raw.trim().slice(0, 80);
    if (!trimmed) return;
    if (artworkColors.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      setInkDraft('');
      return;
    }
    commitChange(
      updateArtwork(project, artwork.id, (d) => ({ ...d, artworkColors: [...artworkColors, trimmed] }), now()),
    );
    setInkDraft('');
  };

  const removeDefaultInk = (ink: string) => {
    if (!artwork) return;
    commitChange(
      updateArtwork(
        project,
        artwork.id,
        (d) => ({ ...d, artworkColors: (d.artworkColors ?? []).filter((c) => c !== ink) }),
        now(),
      ),
    );
  };

  const toggleApplicableColorway = (colorwayId: string) => {
    if (!artwork) return;
    const exists = applicableColorwayIds.includes(colorwayId);
    const nextIds = exists
      ? applicableColorwayIds.filter((id) => id !== colorwayId)
      : [...applicableColorwayIds, colorwayId];
    commitChange(
      updateArtwork(
        project,
        artwork.id,
        (d) => ({ ...d, applicableColorwayIds: nextIds.length > 0 ? nextIds : undefined }),
        now(),
      ),
    );
  };

  const toggleApplicableSize = (sizeCode: string) => {
    if (!artwork) return;
    const exists = applicableSizeCodes.includes(sizeCode);
    const nextCodes = exists
      ? applicableSizeCodes.filter((code) => code !== sizeCode)
      : [...applicableSizeCodes, sizeCode];
    commitChange(
      updateArtwork(
        project,
        artwork.id,
        (d) => ({ ...d, applicableSizeCodes: nextCodes.length > 0 ? nextCodes : undefined }),
        now(),
      ),
    );
  };

  const upsertColorwayInkOverride = (
    colorwayId: string,
    updater: (existing: DecorationColorwayInkMapping) => DecorationColorwayInkMapping,
  ) => {
    if (!artwork) return;
    const existing = colorwayInkMappings.find((m) => m.colorwayId === colorwayId) ?? {
      colorwayId,
      inkColors: [],
      note: '',
    };
    const updated = updater(existing);
    const isEmpty = updated.inkColors.length === 0 && !updated.note.trim();
    const withoutCurrent = colorwayInkMappings.filter((m) => m.colorwayId !== colorwayId);
    const nextMappings = isEmpty ? withoutCurrent : [...withoutCurrent, updated];
    commitChange(
      updateArtwork(
        project,
        artwork.id,
        (d) => ({ ...d, colorwayInkMappings: nextMappings.length > 0 ? nextMappings : undefined }),
        now(),
      ),
    );
  };
  return (
    <Sheet
      title={activeArtwork ? `${activeArtwork.code} · ${activeArtwork.name || 'Artwork'}` : ''}
      width="wide"
      isOpen={Boolean(artwork)}
      onOpenChange={(open) => {
        if (!open) {
          setInkDraft('');
          setOverrideDrafts({});
          onClose();
        }
      }}
    >
      {(close) =>
        activeArtwork && (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Artwork code"
                value={activeArtwork.code}
                maxLength={32}
                isReadOnly={isReadOnly}
                onChange={(code) =>
                  commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, code }), now()))
                }
              />
              <TextField
                label="Artwork name"
                value={activeArtwork.name}
                maxLength={120}
                isReadOnly={isReadOnly}
                onChange={(name) =>
                  commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, name }), now()))
                }
              />
              <SelectWithCustom
                label="How it is made"
                options={Object.entries(DECORATION_METHOD_NAMES).map(([id, label]) => ({ id, label }))}
                customOptionId="other"
                selectedKey={activeArtwork.method}
                customValue={activeArtwork.customMethodLabel ?? ''}
                customFieldLabel="Describe your artwork technique"
                customPlaceholder="e.g. 3D Chenille Patch"
                isDisabled={isReadOnly}
                onSelectChange={(val) =>
                  commitChange(
                    updateArtwork(project, activeArtwork.id, (d) => ({ ...d, method: val as DecorationMethod }), now()),
                  )
                }
                onCustomChange={(customMethodLabel) =>
                  commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, customMethodLabel }), now()))
                }
              />
              <TextField
                label="Size (width × height)"
                placeholder="e.g. 10 × 6 cm"
                value={activeArtwork.dimensionsSpec.value ?? ''}
                isReadOnly={isReadOnly}
                onChange={(val) => commitChange(setArtworkDimensions(project, activeArtwork.id, val, actorId, now()))}
              />
            </div>

            <TextField
              label="Where it sits (placement and landmark)"
              placeholder="e.g. Left chest, 18 cm below shoulder seam"
              value={activeArtwork.placement}
              maxLength={160}
              isReadOnly={isReadOnly}
              onChange={(placement) =>
                commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, placement }), now()))
              }
            />

            <CheckboxRow
              label="Position approved for production (not just a visual preview)"
              isSelected={Boolean(activeArtwork.isPositionManufacturingApproved)}
              isDisabled={isReadOnly}
              onChange={(approved) =>
                commitChange(
                  updateArtwork(
                    project,
                    activeArtwork.id,
                    (d) => ({ ...d, isPositionManufacturingApproved: approved }),
                    now(),
                  ),
                )
              }
            />

            {/* Default Ink / Thread Colours */}
            <section
              aria-labelledby="artwork-inks-heading"
              className="flex flex-col gap-3 rounded-card bg-surface p-4"
              data-testid="artwork-ink-colors-section"
            >
              <div className="flex flex-col gap-1">
                <h4 id="artwork-inks-heading" className="text-body font-bold text-text">
                  Artwork ink &amp; thread colours
                </h4>
                <p className="text-compact text-muted">
                  Pick Pantone TCX/TPX/C swatches, brand library colours, or type custom ink/thread codes.
                </p>
              </div>
              <InkChipList
                inks={artworkColors}
                isReadOnly={isReadOnly}
                pantoneCatalog={pantoneCatalog}
                project={project}
                libraryColorways={libraryColorways}
                onRemove={removeDefaultInk}
                emptyLabel="No default ink colours added yet."
              />
              {!isReadOnly && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-56 flex-1">
                    <PantoneSwatchCombobox
                      label="Add ink or thread colour"
                      hideLabel
                      compact
                      includeNameInValue
                      placeholder="Search Pantone (e.g. 11-0601 TCX) or type ink…"
                      value={inkDraft}
                      librarySwatches={librarySwatchOptions}
                      inputTestId="artwork-ink-combobox"
                      onChange={setInkDraft}
                      onSelectSwatch={(swatch) => addDefaultInk(swatch.label)}
                    />
                  </div>
                  <Button
                    size="small"
                    isDisabled={!inkDraft.trim()}
                    data-testid="btn-add-artwork-ink"
                    onPress={() => addDefaultInk(inkDraft)}
                  >
                    <Plus aria-hidden className="size-4" />
                    Add ink
                  </Button>
                </div>
              )}
            </section>

            {/* Applicable Colourways & Sizes */}
            <section
              aria-labelledby="artwork-applicability-heading"
              className="flex flex-col gap-4 rounded-card bg-surface p-4"
              data-testid="artwork-applicability-section"
            >
              <h4 id="artwork-applicability-heading" className="text-body font-bold text-text">
                Applicable colourways &amp; sizes
              </h4>

              {project.colorways.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-label font-semibold text-text">
                      Colourways (
                      {applicableColorwayIds.length === 0
                        ? 'All colourways'
                        : `${applicableColorwayIds.length} selected`}
                      )
                    </span>
                    {!isReadOnly && applicableColorwayIds.length > 0 && (
                      <Button
                        size="small"
                        variant="quiet"
                        onPress={() =>
                          commitChange(
                            updateArtwork(
                              project,
                              activeArtwork.id,
                              (d) => ({ ...d, applicableColorwayIds: undefined }),
                              now(),
                            ),
                          )
                        }
                      >
                        Apply to all
                      </Button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {project.colorways.map((cw) => {
                      const selected = applicableColorwayIds.includes(cw.id);
                      return (
                        <button
                          key={cw.id}
                          type="button"
                          disabled={isReadOnly}
                          aria-pressed={selected}
                          data-testid={`artwork-cw-toggle-${cw.code}`}
                          onClick={() => toggleApplicableColorway(cw.id)}
                          className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-button border px-3 py-1.5 text-compact transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                            selected
                              ? 'border-accent bg-accent/15 font-semibold text-text'
                              : 'border-line-control bg-raised text-text hover:bg-wash'
                          }`}
                        >
                          <span
                            aria-hidden
                            className="size-3.5 shrink-0 rounded-chip border border-line bg-wash"
                            style={cw.hexPreview ? { backgroundColor: cw.hexPreview } : undefined}
                          />
                          <span className="font-mono text-micro">{cw.code}</span>
                          <span>{cw.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {project.sizeSystem.sizes.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-label font-semibold text-text">
                      Sizes ({applicableSizeCodes.length === 0 ? 'All sizes' : `${applicableSizeCodes.length} selected`}
                      )
                    </span>
                    {!isReadOnly && applicableSizeCodes.length > 0 && (
                      <Button
                        size="small"
                        variant="quiet"
                        onPress={() =>
                          commitChange(
                            updateArtwork(
                              project,
                              activeArtwork.id,
                              (d) => ({ ...d, applicableSizeCodes: undefined }),
                              now(),
                            ),
                          )
                        }
                      >
                        Apply to all
                      </Button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {project.sizeSystem.sizes.map((size) => {
                      const selected = applicableSizeCodes.includes(size.code);
                      return (
                        <button
                          key={size.code}
                          type="button"
                          disabled={isReadOnly}
                          aria-pressed={selected}
                          data-testid={`artwork-size-toggle-${size.code}`}
                          onClick={() => toggleApplicableSize(size.code)}
                          className={`inline-flex min-h-11 min-w-12 cursor-pointer items-center justify-center rounded-button border px-3 py-1.5 font-mono text-compact transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                            selected
                              ? 'border-accent bg-accent/15 font-semibold text-text'
                              : 'border-line-control bg-raised text-text hover:bg-wash'
                          }`}
                        >
                          {size.code}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Per-Colourway Ink Overrides */}
            {targetColorways.length > 0 && (
              <section
                aria-labelledby="artwork-cw-ink-overrides-heading"
                className="flex flex-col gap-3 rounded-card bg-surface p-4"
                data-testid="artwork-colorway-ink-overrides"
              >
                <div className="flex flex-col gap-1">
                  <h4 id="artwork-cw-ink-overrides-heading" className="text-body font-bold text-text">
                    Per-colourway ink overrides (optional)
                  </h4>
                  <p className="text-compact text-muted">
                    Assign distinct print or embroidery inks per garment colourway (e.g. Bright White on Obsidian Black,
                    Caviar on Warm Stone). Unset colourways use the default artwork inks above.
                  </p>
                </div>
                <div className="flex flex-col gap-3">
                  {targetColorways.map((cw) => {
                    const mapping = colorwayInkMappings.find((m) => m.colorwayId === cw.id);
                    const overrideInks = mapping?.inkColors ?? [];
                    const overrideNote = mapping?.note ?? '';
                    const draft = overrideDrafts[cw.id] ?? '';

                    const addOverrideInk = (raw: string) => {
                      const trimmed = raw.trim().slice(0, 80);
                      if (!trimmed) return;
                      if (!overrideInks.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
                        upsertColorwayInkOverride(cw.id, (existing) => ({
                          ...existing,
                          inkColors: [...existing.inkColors, trimmed],
                        }));
                      }
                      setOverrideDrafts((prev) => ({ ...prev, [cw.id]: '' }));
                    };

                    return (
                      <div
                        key={cw.id}
                        className="flex flex-col gap-3 rounded-card bg-raised p-3.5"
                        data-testid={`artwork-cw-override-${cw.code}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              aria-hidden
                              className="size-4 shrink-0 rounded-chip border border-line bg-wash"
                              style={cw.hexPreview ? { backgroundColor: cw.hexPreview } : undefined}
                            />
                            <span className="font-mono text-compact font-semibold text-text">{cw.code}</span>
                            <span className="text-compact text-text">{cw.name}</span>
                          </div>
                          <span className="text-micro text-muted">
                            {overrideInks.length > 0 ? `${overrideInks.length} custom ink(s)` : 'Uses default inks'}
                          </span>
                        </div>

                        <InkChipList
                          inks={overrideInks}
                          isReadOnly={isReadOnly}
                          pantoneCatalog={pantoneCatalog}
                          project={project}
                          libraryColorways={libraryColorways}
                          onRemove={(ink) =>
                            upsertColorwayInkOverride(cw.id, (existing) => ({
                              ...existing,
                              inkColors: existing.inkColors.filter((c) => c !== ink),
                            }))
                          }
                          emptyLabel={
                            artworkColors.length > 0
                              ? `Inherits default: ${artworkColors.join(', ')}`
                              : 'No ink override set.'
                          }
                        />

                        {!isReadOnly && (
                          <div className="flex flex-wrap items-end gap-2">
                            <div className="min-w-52 flex-1">
                              <PantoneSwatchCombobox
                                label={`Ink for ${cw.code}`}
                                hideLabel
                                compact
                                includeNameInValue
                                placeholder={`Pick ink for ${cw.code}…`}
                                value={draft}
                                librarySwatches={librarySwatchOptions}
                                inputTestId={`artwork-cw-ink-input-${cw.code}`}
                                onChange={(val) => setOverrideDrafts((prev) => ({ ...prev, [cw.id]: val }))}
                                onSelectSwatch={(swatch) => addOverrideInk(swatch.label)}
                              />
                            </div>
                            <Button
                              size="small"
                              isDisabled={!draft.trim()}
                              data-testid={`btn-add-cw-ink-${cw.code}`}
                              onPress={() => addOverrideInk(draft)}
                            >
                              <Plus aria-hidden className="size-4" />
                              Add
                            </Button>
                          </div>
                        )}

                        <TextField
                          label={`Ink note for ${cw.code} (optional)`}
                          placeholder="e.g. High-density matte screenprint, 2x underbase"
                          value={overrideNote}
                          maxLength={240}
                          isReadOnly={isReadOnly}
                          onChange={(note) =>
                            upsertColorwayInkOverride(cw.id, (existing) => ({
                              ...existing,
                              note,
                            }))
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <TextField
              label="Colourway & ink note"
              placeholder="e.g. Match matte finish across all colourways; white underbase on dark shells"
              value={activeArtwork.colorwayNote}
              maxLength={240}
              isReadOnly={isReadOnly}
              inputTestId="artwork-colorway-note"
              onChange={(colorwayNote) =>
                commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, colorwayNote }), now()))
              }
            />

            <MediaAttachmentStrip
              projectId={project.id}
              assetIds={Array.from(
                new Set([
                  ...(activeArtwork.artworkAssetId ? [activeArtwork.artworkAssetId] : []),
                  ...(activeArtwork.supportingAssetIds ?? []),
                ]),
              )}
              category="artwork_graphic"
              label="Artwork files & placement mockup"
              helpText="Upload PNG, SVG, PDF, AI, EPS, PSD, or embroidery files (DST / EMB / PES)."
              isReadOnly={isReadOnly}
              onChange={(ids) =>
                commitChange(
                  updateArtwork(
                    project,
                    activeArtwork.id,
                    (d) => ({
                      ...d,
                      artworkAssetId: ids[0],
                      supportingAssetIds: ids,
                    }),
                    now(),
                  ),
                )
              }
            />

            <TextField
              label="Production notes"
              multiline
              value={activeArtwork.productionNotes}
              maxLength={400}
              isReadOnly={isReadOnly}
              onChange={(productionNotes) =>
                commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, productionNotes }), now()))
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isReadOnly ? (
                <Button
                  variant="quiet"
                  onPress={() => {
                    commitChange(removeArtwork(project, activeArtwork.id, now()));
                    close();
                  }}
                >
                  {SEWING_STEP.remove(activeArtwork.code)}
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

export function ArtworkTab({
  project,
  isReadOnly,
  actorId,
  onChange,
  highlightedEntityId,
  onClearHighlight,
}: ArtworkTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [pantoneCatalog, setPantoneCatalog] = useState<readonly PantoneSwatch[]>([]);
  const [libraryColorways, setLibraryColorways] = useState<readonly LibraryColorwayRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    void loadPantoneCatalog().then((items) => {
      if (!cancelled) setPantoneCatalog(items);
    });
    void techPackApiClient
      .listLibraryColorways()
      .then((res) => {
        if (!cancelled) setLibraryColorways(res.colorways);
      })
      .catch(() => {
        // Offline or unauthenticated sessions gracefully fall back to project & Pantone swatches.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const editing = project.decorationSpecs.find((d) => d.id === editingId) ?? null;

  return (
    <section aria-labelledby="sewing-artwork-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
      <StatusMessage message={status} tone="info" visuallyHidden />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="sewing-artwork-title" className="text-body font-bold">
            {SEWING_STEP.artworkTitle} ({project.decorationSpecs.length})
          </h3>
          <p className="text-label text-muted">{SEWING_STEP.artworkHelp}</p>
        </div>
        {!isReadOnly && (
          <Button
            size="small"
            onPress={() => {
              const { project: next, created } = addArtwork(project, actorId, now());
              onChange(next);
              setEditingId(created.id);
              setStatus(`Added ${created.code}.`);
            }}
          >
            {SEWING_STEP.addArtwork}
          </Button>
        )}
      </div>

      {project.decorationSpecs.length === 0 ? (
        <p className="text-label text-muted">{SEWING_STEP.noArtwork}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {project.decorationSpecs.map((dec) => {
            const cwSummary = formatApplicableColorwaysSummary(dec, project.colorways);
            const overrideCount = (dec.colorwayInkMappings ?? []).filter((m) => m.inkColors.length > 0).length;
            return (
              <li
                key={dec.id}
                data-entity-id={dec.id}
                tabIndex={-1}
                data-validation-highlight={highlightedEntityId === dec.id ? 'true' : undefined}
                onBlur={(e) => {
                  if (highlightedEntityId === dec.id && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    onClearHighlight?.();
                  }
                }}
                className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  highlightedEntityId === dec.id ? VALIDATION_HIGHLIGHT_RING : ''
                }`}
              >
                <div className="flex flex-col gap-1.5">
                  <p className="font-semibold text-body [overflow-wrap:anywhere]">
                    <span className="font-mono">{dec.code}</span> · {dec.name}
                  </p>
                  <p className="text-label text-muted [overflow-wrap:anywhere]">
                    {DECORATION_METHOD_NAMES[dec.method]} · {dec.placement || 'Placement not set'}
                  </p>
                  <p className="text-label text-muted [overflow-wrap:anywhere]">
                    {dec.dimensionsSpec.value || 'Size not set'}
                    {cwSummary ? ` · ${cwSummary}` : ''}
                    {dec.applicableSizeCodes?.length ? ` · Sizes: ${dec.applicableSizeCodes.join(', ')}` : ''}
                  </p>
                  {((dec.artworkColors && dec.artworkColors.length > 0) || overrideCount > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {(dec.artworkColors ?? []).slice(0, 4).map((ink) => {
                        const hex = resolveInkSwatchHex(ink, pantoneCatalog, project, libraryColorways);
                        return (
                          <span
                            key={ink}
                            className="inline-flex items-center gap-1.5 rounded-chip bg-surface px-2 py-0.5 font-mono text-micro text-text"
                          >
                            <span
                              aria-hidden
                              className="size-3 shrink-0 rounded-chip border border-line bg-wash"
                              style={hex ? { backgroundColor: hex } : undefined}
                            />
                            <span className="truncate">{ink}</span>
                          </span>
                        );
                      })}
                      {overrideCount > 0 && (
                        <span className="font-mono text-micro text-muted">
                          +{overrideCount} colourway {overrideCount === 1 ? 'override' : 'overrides'}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusChip tone={dec.isPositionManufacturingApproved ? 'done' : 'todo'}>
                    {dec.isPositionManufacturingApproved ? 'Position approved' : 'Preview only'}
                  </StatusChip>
                  <Button size="small" onPress={() => setEditingId(dec.id)}>
                    {SEWING_STEP.edit(dec.code)}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ArtworkSheet
        project={project}
        artwork={editing}
        isReadOnly={isReadOnly}
        actorId={actorId}
        pantoneCatalog={pantoneCatalog}
        libraryColorways={libraryColorways}
        onChange={onChange}
        onClose={() => setEditingId(null)}
      />
    </section>
  );
}
