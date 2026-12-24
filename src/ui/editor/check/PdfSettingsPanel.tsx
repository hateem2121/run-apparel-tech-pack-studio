import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import type { PdfDocumentLayoutModel } from '../../../domain/pdfPublishingEngine';
import type {
  BuiltInPdfPresetDefinition,
  PdfBrandingMode,
  PdfDocumentConfiguration,
  PdfDrawingViewFilter,
  PdfEastAsianLocale,
  PdfExportAuditRecord,
  PdfExportSourceType,
  PdfPageOrientation,
  PdfPageOrientationMode,
  PdfPaperSize,
  PdfSectionId,
  PdfTableDensity,
  SavedPdfLayoutPresetRecord,
} from '../../../domain/pdfPublishingSchemas';
import type {
  ProjectAssetRecord,
  ProjectRevisionSummary,
  SubmissionSnapshotSummary,
  TechPackProject,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxGroup, CheckboxRow } from '../../components/CheckboxRow';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { Tab, TabList, TabPanel, Tabs } from '../../components/Tabs';
import { TextField } from '../../components/TextField';
import { PDF_STUDIO } from '../../copy/terms';
import { formatRevisionLabel } from './compareHelpers';
import {
  getAvailableChangelogBaselines,
  movePdfSection,
  PDF_BRANDING_LABELS,
  PDF_DENSITY_LABELS,
  PDF_DRAWING_VIEW_LABELS,
  PDF_EAST_ASIAN_LABELS,
  PDF_HEADER_FOOTER_FIELDS,
  PDF_ORIENTATION_MODE_LABELS,
  PDF_PAPER_LABELS,
  PDF_SECTION_GROUPS,
  PDF_SOURCE_LABELS,
  setPdfSectionOrientation,
  toggleDrawingView,
  togglePdfSection,
  togglePdfSectionEmpty,
} from './pdfHelpers';

export interface PdfSettingsPanelProps {
  project: TechPackProject;
  revisions: ProjectRevisionSummary[];
  submissions: SubmissionSnapshotSummary[];
  isRunApparelPack: boolean;
  isExternalStaffSnapshotReader: boolean;
  config: PdfDocumentConfiguration;
  sourceType: PdfExportSourceType;
  sourceReferenceId: string | undefined;
  builtInPresets: BuiltInPdfPresetDefinition[];
  savedPresets: SavedPdfLayoutPresetRecord[];
  selectedPresetKey: string;
  projectLogoAssets: ProjectAssetRecord[];
  exportHistory: PdfExportAuditRecord[];
  evaluatedSectionMap: Map<string, PdfDocumentLayoutModel['sectionEvaluations'][number]>;
  onChangeConfig(next: PdfDocumentConfiguration, regenerate?: boolean): void;
  onChangeSource(nextType: PdfExportSourceType, nextRefId?: string): void;
  onApplyPreset(presetKey: string): void;
  onSaveNewPreset(name: string, description: string): Promise<void>;
  onDeleteCustomPreset(presetId: string): Promise<void>;
}

const DRAWING_VIEWS: PdfDrawingViewFilter[] = ['front', 'back', 'side', 'detail', 'interior'];

export function PdfSettingsPanel({
  project,
  revisions,
  submissions,
  isRunApparelPack,
  isExternalStaffSnapshotReader,
  config,
  sourceType,
  sourceReferenceId,
  builtInPresets,
  savedPresets,
  selectedPresetKey,
  projectLogoAssets,
  exportHistory,
  evaluatedSectionMap,
  onChangeConfig,
  onChangeSource,
  onApplyPreset,
  onSaveNewPreset,
  onDeleteCustomPreset,
}: PdfSettingsPanelProps) {
  const savePresetId = useId();
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);

  const isCustomSavedPreset = savedPresets.some((p) => p.id === selectedPresetKey);
  const orderedSections = config.sections.toSorted((a, b) => a.order - b.order);
  const sectionById = new Map(orderedSections.map((item, idx) => [item.sectionId, { item, idx }]));

  const { allOptionsCount, baselineOptions, defaultBaseline } = useMemo(
    () =>
      getAvailableChangelogBaselines({
        sourceType,
        sourceReferenceId,
        revisions,
        submissions,
        isExternalStaffSnapshotReader,
      }),
    [isExternalStaffSnapshotReader, revisions, sourceReferenceId, sourceType, submissions],
  );

  useEffect(() => {
    if (!config.includeAutomatedChangelog) return;
    if (baselineOptions.length === 0) {
      onChangeConfig(
        {
          ...config,
          includeAutomatedChangelog: false,
          changelogBaselineRef: undefined,
        },
        true,
      );
      return;
    }
    if (
      config.changelogBaselineRef &&
      !baselineOptions.some((opt) => opt.ref === config.changelogBaselineRef) &&
      defaultBaseline
    ) {
      onChangeConfig(
        {
          ...config,
          changelogBaselineRef: defaultBaseline,
        },
        true,
      );
    }
  }, [baselineOptions, config, defaultBaseline, onChangeConfig]);

  const submitPreset = async () => {
    if (!presetName.trim() || savingPreset) return;
    setSavingPreset(true);
    try {
      await onSaveNewPreset(presetName.trim(), presetDesc.trim());
      setPresetName('');
      setPresetDesc('');
      setShowSavePreset(false);
    } finally {
      setSavingPreset(false);
    }
  };

  return (
    <Tabs compact defaultSelectedKey="page">
      <TabList compact aria-label={PDF_STUDIO.printSettings}>
        <Tab compact id="page">
          {PDF_STUDIO.pageTab}
        </Tab>
        <Tab compact id="sections">
          {PDF_STUDIO.sectionsTab}
        </Tab>
        <Tab compact id="brand">
          {PDF_STUDIO.brandTab}
        </Tab>
        <Tab compact id="history">
          {PDF_STUDIO.historyTab}
        </Tab>
      </TabList>

      {/* TAB 1: PAGE, PRESETS & SOURCE */}
      <TabPanel id="page">
        <div className="flex flex-col gap-4 pt-1">
          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <Select
              label="Print layout"
              value={selectedPresetKey}
              onChange={(key) => key && onApplyPreset(String(key))}
            >
              {builtInPresets.map((preset) => (
                <SelectItem key={preset.presetId} id={preset.presetId}>
                  {preset.name}
                </SelectItem>
              ))}
              {savedPresets.map((preset) => (
                <SelectItem key={preset.id} id={preset.id}>
                  {`Saved: ${preset.name}`}
                </SelectItem>
              ))}
            </Select>

            <div className="flex flex-wrap gap-2">
              <Button
                size="small"
                variant="quiet"
                isExpanded={showSavePreset}
                aria-controls={savePresetId}
                onPress={() => setShowSavePreset((open) => !open)}
              >
                {showSavePreset ? 'Cancel' : PDF_STUDIO.savePreset}
              </Button>
              {isCustomSavedPreset && (
                <Button
                  size="small"
                  variant="quiet"
                  className="text-danger"
                  onPress={() => void onDeleteCustomPreset(selectedPresetKey)}
                >
                  <Trash2 aria-hidden className="size-4" />
                  {PDF_STUDIO.deletePreset}
                </Button>
              )}
            </div>

            {showSavePreset && (
              <div id={savePresetId} className="flex flex-col gap-3 rounded-card bg-wash p-4">
                <TextField
                  label={PDF_STUDIO.presetName}
                  value={presetName}
                  onChange={setPresetName}
                  placeholder="Sample room A4"
                />
                <TextField
                  label={PDF_STUDIO.presetNote}
                  value={presetDesc}
                  onChange={setPresetDesc}
                  placeholder="Optional note"
                />
                <Button
                  size="small"
                  isDisabled={!presetName.trim() || savingPreset}
                  onPress={() => void submitPreset()}
                >
                  {savingPreset ? PDF_STUDIO.saving : PDF_STUDIO.savePreset}
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <Select
              label={PDF_STUDIO.packCopyLabel}
              value={sourceType}
              onChange={(key) => {
                if (!key) return;
                const nextType = String(key) as PdfExportSourceType;
                const nextRef =
                  nextType === 'revision_snapshot'
                    ? revisions[0]?.id
                    : nextType === 'submitted_snapshot'
                      ? submissions[0]?.id
                      : undefined;
                onChangeSource(nextType, nextRef);
              }}
            >
              {!isExternalStaffSnapshotReader && (
                <SelectItem id="live_draft">{PDF_SOURCE_LABELS.live_draft.label}</SelectItem>
              )}
              <SelectItem id="revision_snapshot" isDisabled={revisions.length === 0}>
                {`${PDF_SOURCE_LABELS.revision_snapshot.label} (${revisions.length})`}
              </SelectItem>
              <SelectItem id="submitted_snapshot" isDisabled={submissions.length === 0}>
                {`${PDF_SOURCE_LABELS.submitted_snapshot.label} (${submissions.length})`}
              </SelectItem>
            </Select>
            <p className="text-meta text-muted">{PDF_STUDIO.packCopyHelp}</p>

            {sourceType === 'revision_snapshot' && revisions.length > 0 && (
              <Select
                label="Choose saved version"
                value={sourceReferenceId || revisions[0]?.id || null}
                onChange={(key) => key && onChangeSource('revision_snapshot', String(key))}
              >
                {revisions.map((rev) => (
                  <SelectItem key={rev.id} id={rev.id}>
                    {formatRevisionLabel(rev.revisionLabel, rev.revisionNumber)}
                  </SelectItem>
                ))}
              </Select>
            )}

            {sourceType === 'submitted_snapshot' && submissions.length > 0 && (
              <Select
                label="Choose submitted round"
                value={sourceReferenceId || submissions[0]?.id || null}
                onChange={(key) => key && onChangeSource('submitted_snapshot', String(key))}
              >
                {submissions.map((sub, idx) => (
                  <SelectItem key={sub.id} id={sub.id}>
                    {`Round #${submissions.length - idx} · Rev ${sub.submittedRevision}`}
                  </SelectItem>
                ))}
              </Select>
            )}
          </div>

          <div className="flex flex-col gap-3 rounded-card bg-surface p-4" data-testid="pdf-automated-changelog-card">
            <div className="flex flex-col gap-0.5">
              <h3 className="text-label font-bold text-text">{PDF_STUDIO.changelogHeading}</h3>
              <p className="text-label text-muted">{PDF_STUDIO.changelogHelp}</p>
            </div>
            {(() => {
              if (baselineOptions.length === 0) {
                return (
                  <p className="text-label text-muted">
                    {allOptionsCount > 0 ? PDF_STUDIO.changelogNoAlternateBaselines : PDF_STUDIO.changelogNoBaselines}
                  </p>
                );
              }

              const selectedBaseline =
                config.changelogBaselineRef && baselineOptions.some((o) => o.ref === config.changelogBaselineRef)
                  ? config.changelogBaselineRef
                  : defaultBaseline;

              return (
                <>
                  <CheckboxRow
                    label={PDF_STUDIO.changelogToggle}
                    isSelected={Boolean(config.includeAutomatedChangelog)}
                    onChange={(checked) => {
                      const nextSections = checked
                        ? config.sections.map((sec) =>
                            sec.sectionId === 'revisions' ? { ...sec, included: true } : sec,
                          )
                        : config.sections;
                      onChangeConfig(
                        {
                          ...config,
                          includeAutomatedChangelog: checked,
                          changelogBaselineRef: checked ? selectedBaseline : config.changelogBaselineRef,
                          sections: nextSections,
                        },
                        true,
                      );
                    }}
                  />
                  {config.includeAutomatedChangelog && (
                    <Select
                      label={PDF_STUDIO.changelogCompareAgainst}
                      value={selectedBaseline ?? null}
                      onChange={(key) =>
                        key &&
                        onChangeConfig(
                          {
                            ...config,
                            includeAutomatedChangelog: true,
                            changelogBaselineRef: String(key),
                          },
                          true,
                        )
                      }
                    >
                      {baselineOptions.map((opt) => (
                        <SelectItem key={opt.ref} id={opt.ref}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </Select>
                  )}
                </>
              );
            })()}
          </div>

          <div className="flex flex-col gap-4 rounded-card bg-surface p-4">
            <Select
              label="Paper size"
              value={config.paperSize}
              onChange={(key) => key && onChangeConfig({ ...config, paperSize: String(key) as PdfPaperSize }, true)}
            >
              {(['A4', 'LETTER'] as const).map((size) => (
                <SelectItem key={size} id={size}>
                  {PDF_PAPER_LABELS[size]}
                </SelectItem>
              ))}
            </Select>

            <Select
              label="Page layout"
              value={config.orientationMode}
              onChange={(key) =>
                key && onChangeConfig({ ...config, orientationMode: String(key) as PdfPageOrientationMode }, true)
              }
            >
              {(['mixed_auto_landscape_matrices', 'portrait', 'landscape'] as const).map((mode) => (
                <SelectItem key={mode} id={mode}>
                  {PDF_ORIENTATION_MODE_LABELS[mode]}
                </SelectItem>
              ))}
            </Select>

            <Select
              label="Table spacing"
              value={config.tableDensity}
              onChange={(key) =>
                key && onChangeConfig({ ...config, tableDensity: String(key) as PdfTableDensity }, true)
              }
            >
              {(['compact', 'standard', 'comfortable'] as const).map((density) => (
                <SelectItem key={density} id={density}>
                  {PDF_DENSITY_LABELS[density]}
                </SelectItem>
              ))}
            </Select>

            <Select
              label="East Asian text"
              value={config.eastAsianLocale}
              onChange={(key) =>
                key && onChangeConfig({ ...config, eastAsianLocale: String(key) as PdfEastAsianLocale }, true)
              }
            >
              {(['auto', 'ja', 'ko', 'zh-Hans'] as const).map((locale) => (
                <SelectItem key={locale} id={locale}>
                  {PDF_EAST_ASIAN_LABELS[locale]}
                </SelectItem>
              ))}
            </Select>

            <CheckboxGroup legend="Drawing views to print">
              {DRAWING_VIEWS.map((view) => (
                <CheckboxRow
                  key={view}
                  label={PDF_DRAWING_VIEW_LABELS[view]}
                  isSelected={config.includedDrawingViews.includes(view)}
                  onChange={() => onChangeConfig(toggleDrawingView(config, view), true)}
                />
              ))}
            </CheckboxGroup>
          </div>
        </div>
      </TabPanel>

      {/* TAB 2: SECTIONS GROUPED BY THE SEVEN SHARED STEPS */}
      <TabPanel id="sections">
        <div className="flex flex-col gap-4 pt-1">
          {PDF_SECTION_GROUPS.map((group) => (
            <div key={group.name} className="flex flex-col gap-2 rounded-card bg-surface p-4">
              <h3 className="text-label font-bold text-text">{group.name}</h3>
              <div className="flex flex-col gap-2">
                {group.items.map(({ value: sectionId, label }) => {
                  const found = sectionById.get(sectionId);
                  if (!found) return null;
                  const { item, idx } = found;
                  const evalInfo = evaluatedSectionMap.get(sectionId);
                  const chipTone = !item.included ? 'todo' : evalInfo?.isEmptySection ? 'warning' : 'done';
                  const chipLabel = !item.included
                    ? 'Off'
                    : evalInfo?.includedInOutput === false
                      ? 'Empty'
                      : 'Included';

                  return (
                    <div key={sectionId} className="flex flex-col gap-2 rounded-card bg-raised p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <CheckboxRow
                            label={label}
                            isSelected={item.included}
                            onChange={() => onChangeConfig(togglePdfSection(config, sectionId))}
                          />
                        </div>
                        <StatusChip tone={chipTone}>{chipLabel}</StatusChip>
                      </div>

                      {item.included && (
                        <div className="flex flex-wrap items-end justify-between gap-2 px-3 pb-1">
                          <div className="min-w-36 flex-1">
                            <Select
                              label={`Layout for ${label}`}
                              value={item.pageOrientationOverride ?? 'auto'}
                              onChange={(key) =>
                                key &&
                                onChangeConfig(
                                  setPdfSectionOrientation(
                                    config,
                                    sectionId as PdfSectionId,
                                    String(key) as 'auto' | PdfPageOrientation,
                                  ),
                                )
                              }
                            >
                              <SelectItem id="auto">Auto layout</SelectItem>
                              <SelectItem id="portrait">Upright</SelectItem>
                              <SelectItem id="landscape">Wide</SelectItem>
                            </Select>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              size="small"
                              variant="quiet"
                              aria-label={`Move ${label} up`}
                              isDisabled={idx === 0}
                              onPress={() => onChangeConfig(movePdfSection(config, idx, -1))}
                            >
                              <ArrowUp aria-hidden className="size-4" />
                            </Button>
                            <Button
                              size="small"
                              variant="quiet"
                              aria-label={`Move ${label} down`}
                              isDisabled={idx === orderedSections.length - 1}
                              onPress={() => onChangeConfig(movePdfSection(config, idx, 1))}
                            >
                              <ArrowDown aria-hidden className="size-4" />
                            </Button>
                          </div>
                        </div>
                      )}

                      {item.included && (
                        <div className="px-1">
                          <CheckboxRow
                            label="Print even if empty"
                            isSelected={item.forceIncludeIfEmpty}
                            onChange={() => onChangeConfig(togglePdfSectionEmpty(config, sectionId))}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </TabPanel>

      {/* TAB 3: BRAND, COVER & RUNNING HEADERS */}
      <TabPanel id="brand">
        <div className="flex flex-col gap-4 pt-1">
          <div className="flex flex-col gap-4 rounded-card bg-surface p-4">
            <Select
              label="Header brand"
              value={config.brandingMode}
              onChange={(key) =>
                key && onChangeConfig({ ...config, brandingMode: String(key) as PdfBrandingMode }, true)
              }
            >
              {(['run_apparel', 'customer_brand', 'neutral_factory'] as const).map((mode) => (
                <SelectItem key={mode} id={mode}>
                  {PDF_BRANDING_LABELS[mode]}
                </SelectItem>
              ))}
            </Select>

            {config.brandingMode === 'customer_brand' && (
              <>
                <TextField
                  label="Brand name on cover"
                  value={config.customBrandName}
                  onChange={(value) => onChangeConfig({ ...config, customBrandName: value })}
                  placeholder={project.style.customerReference || 'Brand name'}
                />
                <Select
                  label="Brand logo file"
                  value={config.customerLogoAssetId ?? ''}
                  onChange={(key) =>
                    onChangeConfig({ ...config, customerLogoAssetId: key ? String(key) : undefined }, true)
                  }
                >
                  <SelectItem id="">No logo (text only)</SelectItem>
                  {projectLogoAssets.map((asset) => (
                    <SelectItem key={asset.id} id={asset.id}>
                      {`${asset.fileName} (${Math.round(asset.sizeBytes / 1024)} KB)`}
                    </SelectItem>
                  ))}
                </Select>
              </>
            )}

            <TextField
              label="Privacy line at bottom"
              value={config.confidentialityLabel}
              onChange={(value) => onChangeConfig({ ...config, confidentialityLabel: value })}
            />
            <TextField
              label="Custom bottom note (optional)"
              value={config.headerFooterConfig.customFooterNote}
              onChange={(value) =>
                onChangeConfig({
                  ...config,
                  headerFooterConfig: { ...config.headerFooterConfig, customFooterNote: value },
                })
              }
            />
            <TextField
              label="Cover note (optional)"
              multiline
              value={config.optionalDocumentNotes}
              onChange={(value) => onChangeConfig({ ...config, optionalDocumentNotes: value })}
            />
          </div>

          <div className="flex flex-col gap-1 rounded-card bg-surface p-4">
            <CheckboxRow
              label="Table of contents on cover"
              isSelected={config.includeTableOfContents}
              onChange={(checked) => onChangeConfig({ ...config, includeTableOfContents: checked }, true)}
            />
            <CheckboxRow
              label="Watermark when not factory approved"
              isSelected={config.includeDraftWatermark}
              onChange={(checked) => onChangeConfig({ ...config, includeDraftWatermark: checked }, true)}
            />
            <CheckboxRow
              label="Show checked / imported badges"
              isSelected={config.includeProvenanceIndicators}
              onChange={(checked) => onChangeConfig({ ...config, includeProvenanceIndicators: checked }, true)}
            />
            <CheckboxRow
              label="Show missing-items list on cover"
              isSelected={config.includeMissingDataWarningSummary}
              onChange={(checked) => onChangeConfig({ ...config, includeMissingDataWarningSummary: checked }, true)}
            />
            <CheckboxRow
              label="Show supplier, factory and holder names"
              description={
                isRunApparelPack
                  ? 'Off by default on RUN APPAREL packs. Tick when sending to a factory.'
                  : 'On by default for customer packs.'
              }
              isSelected={config.showSupplierNames ?? !isRunApparelPack}
              onChange={(checked) => onChangeConfig({ ...config, showSupplierNames: checked }, true)}
            />
          </div>

          <div className="rounded-card bg-surface p-4">
            <CheckboxGroup legend="Top and bottom bars" legendClassName="mb-1 px-3">
              {PDF_HEADER_FOOTER_FIELDS.map((field) => (
                <CheckboxRow
                  key={field.key}
                  label={field.label}
                  isSelected={config.headerFooterConfig[field.key]}
                  onChange={(checked) =>
                    onChangeConfig(
                      {
                        ...config,
                        headerFooterConfig: {
                          ...config.headerFooterConfig,
                          [field.key]: checked,
                        },
                      },
                      true,
                    )
                  }
                />
              ))}
            </CheckboxGroup>
          </div>
        </div>
      </TabPanel>

      {/* TAB 4: EXPORT HISTORY */}
      <TabPanel id="history">
        <div className="flex flex-col gap-3 pt-1">
          {exportHistory.length === 0 ? (
            <p className="rounded-card bg-surface p-4 text-label text-muted">{PDF_STUDIO.noHistory}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {exportHistory.slice(0, 20).map((item) => (
                <li key={item.id} className="flex flex-col gap-1 rounded-card bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-label font-semibold text-text">
                      Rev #{item.projectRevision} · {item.pageCount} pages
                    </span>
                    <StatusChip tone="done">{item.documentStatusLabel}</StatusChip>
                  </div>
                  <p className="text-label text-muted">
                    {item.actorDisplayName} · {new Date(item.exportedAt).toLocaleString()}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </TabPanel>
    </Tabs>
  );
}
