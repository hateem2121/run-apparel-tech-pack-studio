import { BookMarked, Info, Link2, Paperclip, Trash2, Unlink } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveInksForColorway } from '../../../domain/artworkFormatting';
import { approvedLabDip, evaluateLabDipOption, sortedLabDips } from '../../../domain/colourApprovalEngine';
import { extractLibraryColorwaySpec } from '../../../domain/materialLibrarySync';
import {
  COLOR_STANDARD_SYSTEM_LABELS,
  type ColorStandardSystem,
  findPantoneSwatchByRef,
  hexToRgbLabel,
  loadPantoneCatalog,
  type PantoneSwatch,
  PHYSICAL_LAB_DIP_DISCLAIMER,
} from '../../../domain/pantoneCatalog';
import { type ColourTolerance, LabDipDecisionSchema, LightSourceSchema } from '../../../domain/sampleSchemas';
import type { ColorwayVariant, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { blobToBase64 } from '../../../services/browserUpload';
import { Button } from '../../components/Button';
import { DecimalField } from '../../components/DecimalField';
import { FileUploadButton } from '../../components/FileUploadButton';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { normalizeOptionalIsoDate, parseMeasureInput } from '../../components/measureInput';
import { PantoneSwatchCombobox } from '../../components/PantoneSwatchCombobox';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { MATERIALS_STEP } from '../../copy/terms';
import { DECORATION_METHOD_NAMES } from '../sewing/sewingChanges';
import {
  addLabDip,
  applyColourSwatchSelection,
  COLOUR_STATUS_NAMES,
  deleteColour,
  LAB_DIP_DECISION_NAMES,
  removeLabDip,
  setColourReference,
  updateColour,
  updateColourTolerance,
  updateLabDip,
  updateLabDipOption,
} from './materialChanges';

export type ColourSheetProps = {
  project: TechPackProject;
  colour: ColorwayVariant | null;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onClose(): void;
};

const now = () => new Date().toISOString();
const DEFAULT_PICKER_VALUE = [String.fromCharCode(35), '1d1f1a'].join('');

export function ColourSheet({ project, colour, isReadOnly, actorId, onChange, onClose }: ColourSheetProps) {
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [refDraft, setRefDraft] = useState<string | null>(null);
  const [librarySaving, setLibrarySaving] = useState(false);
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);
  const [pantoneCatalog, setPantoneCatalog] = useState<readonly PantoneSwatch[]>([]);

  useEffect(() => {
    let cancelled = false;
    void loadPantoneCatalog().then((items) => {
      if (!cancelled) setPantoneCatalog(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const colourId = colour?.id ?? null;
  const lastColourIdRef = useRef<string | null>(colourId);
  useEffect(() => {
    if (lastColourIdRef.current === colourId) return;
    lastColourIdRef.current = colourId;
    setLibraryNotice(null);
  }, [colourId]);

  const applicableArtworks = useMemo(() => {
    if (!colour) return [];
    return project.decorationSpecs.filter((dec) => {
      const ids = dec.applicableColorwayIds ?? [];
      return ids.length === 0 || ids.includes(colour.id);
    });
  }, [colour, project.decorationSpecs]);

  if (!colour) return null;

  const approved = approvedLabDip(colour);
  const tolerance = colour.colourTolerance;
  const rounds = sortedLabDips(colour).toReversed();
  const rgbReadout = hexToRgbLabel(colour.hexPreview);

  const attachFile = async (roundId: string, existingIds: string[], file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isSpectral = lower.endsWith('.cxf') || lower.endsWith('.qtx');
    const mimeType =
      file.type && file.type !== 'application/xml' && file.type !== 'text/xml' ? file.type : 'text/plain';
    setUploadStatus(`Uploading ${file.name}…`);
    try {
      const { asset } = await techPackApiClient.uploadProjectAsset(project.id, {
        fileName: file.name,
        mimeType: isSpectral ? 'text/plain' : mimeType,
        contentBase64OrUtf8: await blobToBase64(file),
        encoding: 'base64',
        assetCategory: 'color_swatch',
        isSubmissionShared: true,
      });
      onChange(updateLabDip(project, colour.id, roundId, { spectralAssetIds: [...existingIds, asset.id] }, now()));
      setUploadStatus(`Attached ${asset.fileName}. Save the pack to keep it.`);
    } catch (err) {
      setUploadStatus(err instanceof Error ? err.message : 'The file could not be attached.');
    }
  };

  return (
    <Sheet
      title={`${colour.code} · ${colour.name || 'Colour'}`}
      width="wide"
      isOpen
      onOpenChange={(open) => {
        if (!open) {
          setRefDraft(null);
          setUploadStatus(null);
          onClose();
        }
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3"
            data-testid="colour-library-banner"
          >
            <div className="flex items-center gap-2 text-compact">
              {colour.libraryItemId && colour.syncMode !== 'detached' ? (
                <>
                  <Link2 aria-hidden className="size-4 text-accent" />
                  <span>
                    <strong>Linked to brand library</strong> (v{colour.libraryVersion ?? 1})
                  </span>
                </>
              ) : colour.syncMode === 'detached' ? (
                <>
                  <Unlink aria-hidden className="size-4 text-muted" />
                  <span className="text-muted">
                    <strong>Local copy</strong> — detached from brand library updates
                  </span>
                </>
              ) : (
                <>
                  <BookMarked aria-hidden className="size-4 text-muted" />
                  <span className="text-muted">Project-local colour</span>
                </>
              )}
            </div>
            {!isReadOnly && (
              <div className="flex flex-wrap items-center gap-2">
                {colour.libraryItemId && colour.syncMode !== 'detached' ? (
                  <Button
                    size="small"
                    variant="quiet"
                    data-testid="btn-detach-library-colour"
                    onPress={() => {
                      onChange(updateColour(project, colour.id, (c) => ({ ...c, syncMode: 'detached' }), now()));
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
                    data-testid="btn-save-library-colour"
                    onPress={async () => {
                      setLibrarySaving(true);
                      setLibraryNotice(null);
                      try {
                        const { colorway: saved } = await techPackApiClient.createLibraryColorway(
                          extractLibraryColorwaySpec(colour),
                        );
                        onChange(
                          updateColour(
                            project,
                            colour.id,
                            (c) => ({
                              ...c,
                              libraryItemId: saved.id,
                              libraryVersion: saved.version,
                              syncMode: 'linked',
                            }),
                            now(),
                          ),
                        );
                        setLibraryNotice(`Saved to brand library (v${saved.version}) and linked.`);
                      } catch (err) {
                        setLibraryNotice(
                          err instanceof Error ? err.message : 'Could not save colour to brand library.',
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
              label="Colour code"
              value={colour.code}
              isReadOnly={isReadOnly}
              onChange={(code) => onChange(updateColour(project, colour.id, (c) => ({ ...c, code }), now()))}
            />
            <TextField
              label="Colour name"
              value={colour.name}
              isReadOnly={isReadOnly}
              onChange={(name) => onChange(updateColour(project, colour.id, (c) => ({ ...c, name }), now()))}
            />
            <PantoneSwatchCombobox
              label="Pantone or lab-dip reference"
              placeholder="e.g. 19-4006 TCX"
              value={refDraft ?? colour.pantoneOrColorRef.value ?? ''}
              selectedSystem={colour.colorStandardSystem}
              isReadOnly={isReadOnly}
              inputTestId="colour-pantone-combobox"
              onChange={(value) => {
                setRefDraft(value);
                onChange(setColourReference(project, colour.id, value, actorId, now()));
              }}
              onSelectSwatch={(swatch) => {
                setRefDraft(null);
                onChange(
                  applyColourSwatchSelection(
                    project,
                    colour.id,
                    {
                      reference: swatch.code,
                      colorStandardSystem: swatch.system,
                      hexPreview: swatch.hex,
                    },
                    actorId,
                    now(),
                  ),
                );
              }}
              onBlur={() => setRefDraft(null)}
            />
            <Select
              label="Colour standard system"
              value={colour.colorStandardSystem ?? 'auto'}
              isDisabled={isReadOnly}
              onChange={(value) => {
                const chosen = String(value ?? 'auto');
                onChange(
                  updateColour(
                    project,
                    colour.id,
                    (c) => ({
                      ...c,
                      colorStandardSystem: chosen === 'auto' ? undefined : (chosen as ColorStandardSystem),
                    }),
                    now(),
                  ),
                );
              }}
            >
              <SelectItem id="auto">Auto-detect / custom</SelectItem>
              {Object.entries(COLOR_STANDARD_SYSTEM_LABELS).map(([id, label]) => (
                <SelectItem key={id} id={id}>
                  {label}
                </SelectItem>
              ))}
            </Select>
            <Select
              label="Status"
              value={colour.status}
              isDisabled={isReadOnly}
              onChange={(value) => {
                if (!value) return;
                onChange(
                  updateColour(
                    project,
                    colour.id,
                    (c) => ({ ...c, status: String(value) as ColorwayVariant['status'] }),
                    now(),
                  ),
                );
              }}
            >
              {Object.entries(COLOUR_STATUS_NAMES).map(([id, label]) => (
                <SelectItem key={id} id={id}>
                  {label}
                </SelectItem>
              ))}
            </Select>
          </div>

          <div className="flex flex-col gap-3 rounded-card bg-surface p-4" data-testid="screen-preview-swatch-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-label font-semibold text-text">Screen preview swatch</span>
              {rgbReadout && <span className="font-mono text-micro text-muted">{rgbReadout}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div
                aria-hidden
                className="h-12 min-w-32 flex-1 rounded-button border border-line bg-wash"
                style={colour.hexPreview ? { backgroundColor: colour.hexPreview } : undefined}
              />
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-compact font-semibold">
                <input
                  type="color"
                  disabled={isReadOnly}
                  aria-label={`Screen colour for ${colour.code}`}
                  value={colour.hexPreview ?? DEFAULT_PICKER_VALUE}
                  onChange={(event) => {
                    const hexPreview = event.currentTarget.value.toUpperCase();
                    onChange(updateColour(project, colour.id, (c) => ({ ...c, hexPreview }), now()));
                  }}
                  className="h-11 w-11 cursor-pointer rounded-button border border-line-control bg-raised p-1 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
                />
                <span className="sr-only">Screen preview colour</span>
              </label>
              {colour.hexPreview && !isReadOnly && (
                <Button
                  size="small"
                  variant="quiet"
                  onPress={() => onChange(updateColour(project, colour.id, (c) => ({ ...c, hexPreview: null }), now()))}
                >
                  Clear preview
                </Button>
              )}
            </div>
            <p className="flex items-start gap-2 text-compact text-muted">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>{PHYSICAL_LAB_DIP_DISCLAIMER}</span>
            </p>
          </div>

          {applicableArtworks.length > 0 && (
            <section
              aria-labelledby="colour-artwork-ink-title"
              className="flex flex-col gap-3 rounded-card bg-surface p-4"
              data-testid="colour-artwork-ink-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="colour-artwork-ink-title" className="text-label font-semibold text-text">
                  Artwork ink mapping for {colour.code}
                </h3>
                <span className="font-mono text-micro text-muted">
                  {applicableArtworks.length} {applicableArtworks.length === 1 ? 'placement' : 'placements'}
                </span>
              </div>
              <ul className="flex flex-col gap-2">
                {applicableArtworks.map((dec) => {
                  const resolved = resolveInksForColorway(dec, colour.id);
                  return (
                    <li
                      key={dec.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-button bg-raised px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-compact font-semibold text-text">
                          {dec.code} {dec.name}
                        </p>
                        <p className="text-micro text-muted">
                          {DECORATION_METHOD_NAMES[dec.method]}
                          {resolved.note ? ` · ${resolved.note}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {resolved.inkColors.length === 0 ? (
                          <span className="text-micro text-muted">No ink set</span>
                        ) : (
                          resolved.inkColors.map((ink) => {
                            const swatch = findPantoneSwatchByRef(pantoneCatalog, ink);
                            return (
                              <span
                                key={ink}
                                className="inline-flex items-center gap-1.5 rounded-chip bg-surface px-2 py-1 font-mono text-micro text-text"
                              >
                                <span
                                  aria-hidden
                                  className="size-3.5 shrink-0 rounded-chip border border-line bg-wash"
                                  style={swatch ? { backgroundColor: swatch.hex } : undefined}
                                />
                                <span>{ink}</span>
                              </span>
                            );
                          })
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <MediaAttachmentStrip
            projectId={project.id}
            assetIds={colour.supportingAssetIds ?? []}
            category="color_swatch"
            label="Physical colour swatch photo (optional)"
            helpText="Upload a photo of a Pantone chip, fabric swatch, or colour reference garment."
            isReadOnly={isReadOnly}
            onChange={(supportingAssetIds) =>
              onChange(updateColour(project, colour.id, (c) => ({ ...c, supportingAssetIds }), now()))
            }
          />

          <TechnicalDetailsDisclosure
            title={`Lab dips & colour tolerances (${rounds.length} ${rounds.length === 1 ? 'round' : 'rounds'} · optional)`}
            hint="Spectrophotometer ΔE limits and dye-house lab dip approvals are normally managed during sampling."
          >
            <section
              aria-labelledby="colour-tolerance-title"
              className="flex flex-col gap-4 rounded-card bg-surface p-4"
            >
              <h3 id="colour-tolerance-title" className="text-body font-bold">
                Allowed colour difference (tolerance)
              </h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label="Formula"
                  value={tolerance?.formula ?? 'none'}
                  isDisabled={isReadOnly}
                  onChange={(value) => {
                    const chosen = String(value ?? 'none');
                    if (chosen === 'none') {
                      onChange(updateColourTolerance(project, colour.id, null, now()));
                    } else {
                      onChange(
                        updateColourTolerance(
                          project,
                          colour.id,
                          { formula: chosen as ColourTolerance['formula'] },
                          now(),
                        ),
                      );
                    }
                  }}
                >
                  <SelectItem id="none">No tolerance set</SelectItem>
                  <SelectItem id="cmc_2_1">CMC (2:1)</SelectItem>
                  <SelectItem id="cie_de2000">CIEDE2000</SelectItem>
                  <SelectItem id="cie_lab">CIELAB ΔE</SelectItem>
                </Select>
                {tolerance && (
                  <>
                    <SelectWithCustom
                      label="Primary light"
                      options={LightSourceSchema.options.map((light) => ({ id: light, label: light }))}
                      customOptionId="other"
                      selectedKey={tolerance.primaryLight}
                      customValue={tolerance.customPrimaryLightLabel ?? ''}
                      customFieldLabel="Describe primary light source"
                      customPlaceholder="e.g. U30 LED Retail"
                      isDisabled={isReadOnly}
                      onSelectChange={(v) =>
                        onChange(
                          updateColourTolerance(
                            project,
                            colour.id,
                            { primaryLight: LightSourceSchema.parse(v) },
                            now(),
                          ),
                        )
                      }
                      onCustomChange={(customPrimaryLightLabel) =>
                        onChange(updateColourTolerance(project, colour.id, { customPrimaryLightLabel }, now()))
                      }
                    />
                    <DecimalField
                      label="Max ΔE (primary)"
                      value={tolerance.primaryMax}
                      allowZero={false}
                      isReadOnly={isReadOnly}
                      onCommit={(val) => {
                        if (val !== null && val > 0) {
                          onChange(updateColourTolerance(project, colour.id, { primaryMax: val }, now()));
                        }
                      }}
                    />
                    <SelectWithCustom
                      label="Secondary light"
                      options={[
                        { id: 'none', label: 'None' },
                        ...LightSourceSchema.options.map((light) => ({ id: light, label: light })),
                      ]}
                      customOptionId="other"
                      selectedKey={tolerance.secondaryLight ?? 'none'}
                      customValue={tolerance.customSecondaryLightLabel ?? ''}
                      customFieldLabel="Describe secondary light source"
                      customPlaceholder="e.g. CWF Store"
                      isDisabled={isReadOnly}
                      onSelectChange={(chosen) =>
                        onChange(
                          updateColourTolerance(
                            project,
                            colour.id,
                            {
                              secondaryLight: chosen === 'none' ? undefined : LightSourceSchema.parse(chosen),
                            },
                            now(),
                          ),
                        )
                      }
                      onCustomChange={(customSecondaryLightLabel) =>
                        onChange(updateColourTolerance(project, colour.id, { customSecondaryLightLabel }, now()))
                      }
                    />
                    {tolerance.secondaryLight && (
                      <DecimalField
                        label="Max ΔE (secondary)"
                        value={tolerance.secondaryMax ?? null}
                        allowZero={false}
                        isReadOnly={isReadOnly}
                        onCommit={(val) =>
                          onChange(
                            updateColourTolerance(
                              project,
                              colour.id,
                              { secondaryMax: val && val > 0 ? val : undefined },
                              now(),
                            ),
                          )
                        }
                      />
                    )}
                  </>
                )}
              </div>
            </section>

            <section aria-labelledby="colour-labdips-title" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h3 id="colour-labdips-title" className="text-body font-bold">
                    Lab dips ({rounds.length})
                  </h3>
                  <p className="text-label text-muted">{MATERIALS_STEP.labDipsHelp}</p>
                </div>
                <StatusChip tone={approved ? 'done' : 'todo'}>
                  {approved
                    ? `Approved · round ${approved.roundNumber}, option ${approved.approvedOptionCode ?? '?'}`
                    : 'Not approved yet'}
                </StatusChip>
              </div>

              <StatusMessage
                message={uploadStatus}
                tone="info"
                className="rounded-card bg-surface px-4 py-2 text-label"
              />

              {!isReadOnly && (
                <div>
                  <Button size="small" onPress={() => onChange(addLabDip(project, colour.id, actorId, now()))}>
                    {MATERIALS_STEP.newLabDip}
                  </Button>
                </div>
              )}

              {rounds.map((round) => {
                const decided = round.decisionHistory.length > 0;
                return (
                  <article key={round.id} className="flex flex-col gap-4 rounded-card bg-surface p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-body font-bold">Round {round.roundNumber}</h4>
                      <div className="flex items-center gap-2">
                        <StatusChip
                          tone={
                            round.decision === 'approved' ? 'done' : round.decision === 'rejected' ? 'error' : 'todo'
                          }
                        >
                          {LAB_DIP_DECISION_NAMES[round.decision]}
                        </StatusChip>
                        {!isReadOnly && !decided && (
                          <Button
                            size="small"
                            variant="quiet"
                            className="text-danger"
                            onPress={() => onChange(removeLabDip(project, colour.id, round.id, now()))}
                          >
                            <Trash2 aria-hidden className="size-4" />
                            Delete round
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <TextField
                        label="Mill or dye house"
                        value={round.millName}
                        maxLength={140}
                        isReadOnly={isReadOnly}
                        onChange={(millName) =>
                          onChange(updateLabDip(project, colour.id, round.id, { millName }, now()))
                        }
                      />
                      <TextField
                        label="Submitted on"
                        type="date"
                        value={round.submittedOn ?? ''}
                        isReadOnly={isReadOnly}
                        onChange={(submittedOn) =>
                          onChange(
                            updateLabDip(
                              project,
                              colour.id,
                              round.id,
                              { submittedOn: normalizeOptionalIsoDate(submittedOn) },
                              now(),
                            ),
                          )
                        }
                      />
                      <Select
                        label="Fabric"
                        value={round.materialId ?? 'none'}
                        isDisabled={isReadOnly}
                        onChange={(value) => {
                          const chosen = String(value ?? 'none');
                          onChange(
                            updateLabDip(
                              project,
                              colour.id,
                              round.id,
                              { materialId: chosen === 'none' ? undefined : chosen },
                              now(),
                            ),
                          );
                        }}
                      >
                        <SelectItem id="none">Not stated</SelectItem>
                        {(project.materials ?? []).map((m) => (
                          <SelectItem key={m.id} id={m.id}>
                            {`${m.materialCode} · ${m.materialName}`}
                          </SelectItem>
                        ))}
                      </Select>
                      <div className="flex flex-wrap items-end gap-3">
                        {round.spectralAssetIds.map((assetId, idx) => (
                          <a
                            key={assetId}
                            href={`/api/v1/assets/${encodeURIComponent(assetId)}/download`}
                            className="inline-flex min-h-11 items-center gap-1.5 text-label underline"
                          >
                            <Paperclip aria-hidden className="size-4" />
                            File {idx + 1}
                          </a>
                        ))}
                        {!isReadOnly && (
                          <FileUploadButton
                            size="small"
                            accept=".cxf,.qtx,image/*,application/pdf"
                            onFilesSelected={([file]) => {
                              void attachFile(round.id, round.spectralAssetIds, file);
                            }}
                          >
                            <Paperclip aria-hidden className="size-4" />
                            Attach file
                          </FileUploadButton>
                        )}
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-label">
                        <thead>
                          <tr className="border-b border-line text-muted">
                            <th scope="col" className="px-2 py-2 font-semibold">
                              Option
                            </th>
                            <th scope="col" className="px-2 py-2 font-semibold">
                              ΔE {tolerance?.primaryLight ?? 'primary'}
                            </th>
                            <th scope="col" className="px-2 py-2 font-semibold">
                              ΔE {tolerance?.secondaryLight ?? 'secondary'}
                            </th>
                            <th scope="col" className="px-2 py-2 font-semibold">
                              Result
                            </th>
                            <th scope="col" className="px-2 py-2 font-semibold">
                              Note
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {round.options.map((option) => {
                            const within = evaluateLabDipOption(option, tolerance).withinTolerance;
                            return (
                              <tr key={option.code} className="border-b border-line">
                                <th scope="row" className="px-2 py-2 font-mono font-semibold">
                                  {option.code}
                                </th>
                                <td className="px-2 py-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isReadOnly}
                                    aria-label={`ΔE primary, round ${round.roundNumber}, option ${option.code}`}
                                    defaultValue={option.deltaEPrimary ?? ''}
                                    key={`p-${round.id}-${option.code}-${option.deltaEPrimary}`}
                                    onBlur={(event) => {
                                      const parsed = parseMeasureInput(event.target.value, false);
                                      if (!('error' in parsed)) {
                                        onChange(
                                          updateLabDipOption(
                                            project,
                                            colour.id,
                                            round.id,
                                            option.code,
                                            { deltaEPrimary: parsed.value },
                                            now(),
                                          ),
                                        );
                                      }
                                    }}
                                    className="min-h-11 w-20 rounded-button border border-line-control bg-raised px-2 font-mono text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                                  />
                                </td>
                                <td className="px-2 py-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isReadOnly}
                                    aria-label={`ΔE secondary, round ${round.roundNumber}, option ${option.code}`}
                                    defaultValue={option.deltaESecondary ?? ''}
                                    key={`s-${round.id}-${option.code}-${option.deltaESecondary}`}
                                    onBlur={(event) => {
                                      const parsed = parseMeasureInput(event.target.value, false);
                                      if (!('error' in parsed)) {
                                        onChange(
                                          updateLabDipOption(
                                            project,
                                            colour.id,
                                            round.id,
                                            option.code,
                                            { deltaESecondary: parsed.value },
                                            now(),
                                          ),
                                        );
                                      }
                                    }}
                                    className="min-h-11 w-20 rounded-button border border-line-control bg-raised px-2 font-mono text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                                  />
                                </td>
                                <td
                                  className={`px-2 py-2 ${
                                    within === false
                                      ? 'font-semibold text-danger'
                                      : within
                                        ? 'text-accent'
                                        : 'text-muted'
                                  }`}
                                >
                                  {within === null ? 'Not judged' : within ? 'Within tolerance' : 'Outside tolerance'}
                                </td>
                                <td className="px-2 py-2">
                                  <input
                                    type="text"
                                    maxLength={200}
                                    disabled={isReadOnly}
                                    aria-label={`Note, round ${round.roundNumber}, option ${option.code}`}
                                    value={option.note}
                                    onChange={(event) =>
                                      onChange(
                                        updateLabDipOption(
                                          project,
                                          colour.id,
                                          round.id,
                                          option.code,
                                          { note: event.target.value },
                                          now(),
                                        ),
                                      )
                                    }
                                    className="min-h-11 w-full min-w-32 rounded-button border border-line-control bg-raised px-2 text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Select
                        label="Decision"
                        value={round.decision}
                        isDisabled={isReadOnly}
                        onChange={(value) => {
                          if (!value) return;
                          const decision = LabDipDecisionSchema.parse(String(value));
                          if (decision === 'pending' && decided) return;
                          onChange(updateLabDip(project, colour.id, round.id, { decision }, now()));
                        }}
                      >
                        {LabDipDecisionSchema.options.map((opt) => (
                          <SelectItem key={opt} id={opt} isDisabled={opt === 'pending' && decided}>
                            {LAB_DIP_DECISION_NAMES[opt]}
                          </SelectItem>
                        ))}
                      </Select>
                      <Select
                        label="Approved option"
                        value={round.approvedOptionCode ?? 'none'}
                        isDisabled={isReadOnly || round.decision !== 'approved'}
                        onChange={(value) => {
                          const chosen = String(value ?? 'none');
                          onChange(
                            updateLabDip(
                              project,
                              colour.id,
                              round.id,
                              { approvedOptionCode: chosen === 'none' ? undefined : chosen },
                              now(),
                            ),
                          );
                        }}
                      >
                        <SelectItem id="none">Choose an option</SelectItem>
                        {round.options.map((opt) => (
                          <SelectItem key={opt.code} id={opt.code}>
                            {opt.code}
                          </SelectItem>
                        ))}
                      </Select>
                    </div>
                    <TextField
                      label="Decision note"
                      value={round.decisionNote}
                      maxLength={400}
                      isReadOnly={isReadOnly}
                      onChange={(decisionNote) =>
                        onChange(updateLabDip(project, colour.id, round.id, { decisionNote }, now()))
                      }
                    />
                    {round.decisionHistory.length > 0 && (
                      <ol
                        aria-label={`Decision history for lab-dip round ${round.roundNumber}`}
                        className="flex flex-col gap-1 text-meta text-muted"
                      >
                        {(() => {
                          const seen = new Map<string, number>();
                          return round.decisionHistory.map((ev) => {
                            const base = `${ev.at}-${ev.decision}-${ev.byName}`;
                            const n = seen.get(base) ?? 0;
                            seen.set(base, n + 1);
                            return (
                              <li key={n === 0 ? base : `${base}-${n}`}>
                                {LAB_DIP_DECISION_NAMES[ev.decision]}: {ev.byName}, {ev.at.slice(0, 10)}
                                {ev.note ? ` (${ev.note})` : ''}
                              </li>
                            );
                          });
                        })()}
                      </ol>
                    )}
                  </article>
                );
              })}
            </section>
          </TechnicalDetailsDisclosure>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {!isReadOnly ? (
              <Button
                variant="quiet"
                className="text-danger"
                data-testid="btn-delete-colour"
                onPress={() => {
                  onChange(deleteColour(project, colour.id, now()));
                  close();
                }}
              >
                <Trash2 aria-hidden className="size-4" />
                Delete {colour.code}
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
