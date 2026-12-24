import { useEffect, useMemo, useState } from 'react';
import { mapCareInstructionsToSymbols, type WorkspaceCareSymbolPack } from '../../../domain/careSymbols';
import {
  BODY_DIMENSION_LABELS,
  BODY_DIMENSIONS,
  type CareInstructions,
  CareInstructionsSchema,
  type ComplianceProfile,
  type EconomicOperator,
  EconomicOperatorSchema,
  SizeLabelSchema,
  TARGET_MARKET_LABELS,
} from '../../../domain/complianceSchemas';
import { EU_MEMBER_STATE_NAMES } from '../../../domain/fibreNames';
import { greenClaimFindings } from '../../../domain/greenClaimsEngine';
import {
  buildLabelSheets,
  COUNTRY_NAMES,
  careToFtcWords,
  type LabelLine,
  originCode,
} from '../../../domain/labelSheetEngine';
import { sizeLabelLines } from '../../../domain/productSafetyEngine';
import type { LabelPackagingSpec, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { CareSymbolStrip } from '../../components/CareSymbolStrip';
import { CheckboxRow } from '../../components/CheckboxRow';
import { DecimalCellInput } from '../../components/DecimalField';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { normalizeOptionalIsoDate, parseMeasureInput } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { SEWING_STEP } from '../../copy/terms';
import { VALIDATION_HIGHLIGHT_RING } from '../focusTarget';
import { LicensedCarePackSheet } from './LicensedCarePackSheet';
import {
  addLabelSpec,
  LABEL_TYPE_NAMES,
  readComplianceProfile,
  removeLabelSpec,
  setLabelDimensions,
  updateComplianceProfile,
  updateLabelSpec,
  updateSizeLabel,
} from './sewingChanges';

export type LabelsCareTabProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  highlightedEntityId?: string | null;
  onClearHighlight?: () => void;
};

const now = () => new Date().toISOString();

const COUNTRY_OPTIONS = Object.entries(COUNTRY_NAMES).toSorted((a, b) => a[1].localeCompare(b[1]));

function LabelSpecSheet({
  project,
  label,
  index,
  isReadOnly,
  actorId,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  label: LabelPackagingSpec | null;
  index: number;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const active = useLastNonNull(label ? { label, index } : null);
  const activeLabel = active?.label ?? null;
  const activeIndex = active?.index ?? 0;
  const commitChange = (next: TechPackProject) => {
    if (!label) return;
    onChange(next);
  };
  return (
    <Sheet
      title={activeLabel ? `Label ${activeIndex + 1} · ${LABEL_TYPE_NAMES[activeLabel.type]}` : ''}
      width="wide"
      isOpen={Boolean(label)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activeLabel && (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectWithCustom
                label="Label type"
                options={Object.entries(LABEL_TYPE_NAMES).map(([id, name]) => ({ id, label: name }))}
                customOptionId="custom_label"
                selectedKey={activeLabel.type}
                customValue={activeLabel.customLabelTypeLabel ?? ''}
                customFieldLabel="What kind of label?"
                customPlaceholder="e.g. Tyvek tear-away care label"
                isDisabled={isReadOnly}
                onSelectChange={(val) =>
                  commitChange(
                    updateLabelSpec(
                      project,
                      activeLabel.id,
                      (l) => ({ ...l, type: val as LabelPackagingSpec['type'] }),
                      now(),
                    ),
                  )
                }
                onCustomChange={(customLabelTypeLabel) =>
                  commitChange(updateLabelSpec(project, activeLabel.id, (l) => ({ ...l, customLabelTypeLabel }), now()))
                }
              />
              <TextField
                label="Label size"
                placeholder="e.g. 50 × 25 mm"
                value={activeLabel.dimensionsSpec.value ?? ''}
                isReadOnly={isReadOnly}
                onChange={(val) => commitChange(setLabelDimensions(project, activeLabel.id, val, actorId, now()))}
              />
            </div>

            <TextField
              label="Where it goes"
              placeholder="e.g. Inside back neck, left side seam"
              value={activeLabel.placement}
              maxLength={160}
              isReadOnly={isReadOnly}
              onChange={(placement) =>
                commitChange(updateLabelSpec(project, activeLabel.id, (l) => ({ ...l, placement }), now()))
              }
            />

            <TextField
              label="Attachment method (optional)"
              placeholder="e.g. Folded end-sewn, heat-pressed transfer, looped with string"
              value={activeLabel.attachmentMethod ?? ''}
              maxLength={160}
              isReadOnly={isReadOnly}
              onChange={(attachmentMethod) =>
                commitChange(updateLabelSpec(project, activeLabel.id, (l) => ({ ...l, attachmentMethod }), now()))
              }
            />

            <TextField
              label="Care, fibre or ISO 3758 text"
              multiline
              placeholder="e.g. Wash at 30 degrees, do not bleach"
              value={activeLabel.careOrContentText}
              maxLength={500}
              isReadOnly={isReadOnly}
              onChange={(careOrContentText) =>
                commitChange(updateLabelSpec(project, activeLabel.id, (l) => ({ ...l, careOrContentText }), now()))
              }
            />

            <MediaAttachmentStrip
              projectId={project.id}
              assetIds={Array.from(
                new Set([
                  ...(activeLabel.artworkAssetId ? [activeLabel.artworkAssetId] : []),
                  ...(activeLabel.supportingAssetIds ?? []),
                ]),
              )}
              category="artwork_graphic"
              label="Label / hangtag artwork file (optional)"
              helpText="Upload woven label graphic, hangtag PDF/AI, or heat-transfer artwork."
              isReadOnly={isReadOnly}
              onChange={(ids) =>
                commitChange(
                  updateLabelSpec(
                    project,
                    activeLabel.id,
                    (l) => ({ ...l, artworkAssetId: ids[0], supportingAssetIds: ids }),
                    now(),
                  ),
                )
              }
            />

            <TextField
              label="Notes"
              multiline
              value={activeLabel.notes}
              maxLength={400}
              isReadOnly={isReadOnly}
              onChange={(notes) =>
                commitChange(updateLabelSpec(project, activeLabel.id, (l) => ({ ...l, notes }), now()))
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isReadOnly ? (
                <Button
                  variant="quiet"
                  onPress={() => {
                    commitChange(removeLabelSpec(project, activeLabel.id, now()));
                    close();
                  }}
                >
                  {SEWING_STEP.remove(`label ${activeIndex + 1}`)}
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

function CareSheet({
  project,
  isOpen,
  isReadOnly,
  careSymbolPack,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  isOpen: boolean;
  isReadOnly: boolean;
  careSymbolPack: WorkspaceCareSymbolPack | null;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const profile = readComplianceProfile(project);
  const care = profile.careInstructions ?? CareInstructionsSchema.parse({});
  const liveStrip = mapCareInstructionsToSymbols(care, careSymbolPack);
  const patchCare = (patch: Partial<CareInstructions>) => {
    if (!isOpen) return;
    onChange(
      updateComplianceProfile(
        project,
        (p) => ({ ...p, careInstructions: { ...(p.careInstructions ?? CareInstructionsSchema.parse({})), ...patch } }),
        now(),
      ),
    );
  };

  return (
    <Sheet
      title="Care instructions"
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <div className="sticky top-0 z-10 -mx-1 flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-micro text-muted">{liveStrip.sourceBadge}</span>
              <span className="text-micro text-muted">Updates live as you pick options below</span>
            </div>
            <CareSymbolStrip strip={liveStrip} variant="full" className="justify-between" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Washing"
              value={care.wash}
              isDisabled={isReadOnly}
              onChange={(v) => v && patchCare({ wash: String(v) as CareInstructions['wash'] })}
            >
              <SelectItem id="machine">Machine wash</SelectItem>
              <SelectItem id="hand">Hand wash</SelectItem>
              <SelectItem id="do_not_wash">Do not wash</SelectItem>
            </Select>
            <Select
              label="Water temperature"
              value={care.waterTemperature}
              isDisabled={isReadOnly}
              onChange={(v) => v && patchCare({ waterTemperature: String(v) as CareInstructions['waterTemperature'] })}
            >
              <SelectItem id="cold">Cold (up to 30 °C)</SelectItem>
              <SelectItem id="warm">Warm (31–44 °C)</SelectItem>
              <SelectItem id="hot">Hot (45–63 °C)</SelectItem>
              <SelectItem id="any">Any temperature</SelectItem>
            </Select>
            <Select
              label="Wash cycle"
              value={care.cycle}
              isDisabled={isReadOnly}
              onChange={(v) => v && patchCare({ cycle: String(v) as CareInstructions['cycle'] })}
            >
              <SelectItem id="normal">Normal</SelectItem>
              <SelectItem id="permanent_press">Permanent press</SelectItem>
              <SelectItem id="delicate">Delicate</SelectItem>
            </Select>
            <Select
              label="Bleach"
              value={care.bleach}
              isDisabled={isReadOnly}
              onChange={(v) => v && patchCare({ bleach: String(v) as CareInstructions['bleach'] })}
            >
              <SelectItem id="non_chlorine">Only non-chlorine</SelectItem>
              <SelectItem id="none">Do not bleach</SelectItem>
              <SelectItem id="any">Any bleach</SelectItem>
            </Select>
            <Select
              label="Drying"
              value={care.drying}
              isDisabled={isReadOnly}
              onChange={(v) => v && patchCare({ drying: String(v) as CareInstructions['drying'] })}
            >
              <SelectItem id="tumble_low">Tumble dry low</SelectItem>
              <SelectItem id="tumble_medium">Tumble dry medium</SelectItem>
              <SelectItem id="tumble_any">Tumble dry</SelectItem>
              <SelectItem id="tumble_no_heat">Tumble dry no heat</SelectItem>
              <SelectItem id="line_dry">Line dry</SelectItem>
              <SelectItem id="line_dry_shade">Line dry in shade</SelectItem>
              <SelectItem id="drip_dry">Drip dry</SelectItem>
              <SelectItem id="dry_flat">Dry flat</SelectItem>
            </Select>
            <Select
              label="Ironing"
              value={care.ironing}
              isDisabled={isReadOnly}
              onChange={(v) => v && patchCare({ ironing: String(v) as CareInstructions['ironing'] })}
            >
              <SelectItem id="cool">Cool iron</SelectItem>
              <SelectItem id="warm">Warm iron</SelectItem>
              <SelectItem id="any">Iron (any setting)</SelectItem>
              <SelectItem id="do_not_iron">Do not iron</SelectItem>
              <SelectItem id="not_needed">Not needed</SelectItem>
            </Select>
            <Select
              label="Dry cleaning"
              value={care.dryCleaning}
              isDisabled={isReadOnly}
              onChange={(v) => v && patchCare({ dryCleaning: String(v) as CareInstructions['dryCleaning'] })}
            >
              <SelectItem id="not_stated">Not stated</SelectItem>
              <SelectItem id="any_solvent">Dryclean</SelectItem>
              <SelectItem id="petroleum_only">Petroleum solvent only</SelectItem>
              <SelectItem id="do_not">Do not dryclean</SelectItem>
            </Select>
            <TextField
              label="ISO 3758 symbols, as drawn"
              placeholder="e.g. wash 30, no bleach, tumble low"
              value={care.iso3758SymbolNote}
              maxLength={160}
              isReadOnly={isReadOnly}
              onChange={(iso3758SymbolNote) => patchCare({ iso3758SymbolNote })}
            />
          </div>

          <TextField
            label="Extra care lines (one per line, up to 6)"
            multiline
            value={care.extraInstructions.join('\n')}
            isReadOnly={isReadOnly}
            onChange={(text) =>
              patchCare({
                extraInstructions: text
                  .split('\n')
                  .map((line) => line.slice(0, 80))
                  .slice(0, 6),
              })
            }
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

function OperatorGroup({
  title,
  hint,
  value,
  isReadOnly,
  onChange,
}: {
  title: string;
  hint?: string;
  value: EconomicOperator | undefined;
  isReadOnly: boolean;
  onChange(next: EconomicOperator): void;
}) {
  const operator = value ?? EconomicOperatorSchema.parse({});
  const set = (patch: Partial<EconomicOperator>) => onChange({ ...operator, ...patch });
  return (
    <section className="flex flex-col gap-4 rounded-card bg-surface p-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-body font-bold">{title}</h3>
        {hint && <p className="text-label text-muted">{hint}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Name"
          value={operator.name}
          maxLength={140}
          isReadOnly={isReadOnly}
          onChange={(name) => set({ name })}
        />
        <TextField
          label="Registered trade name or mark"
          value={operator.tradeName}
          maxLength={140}
          isReadOnly={isReadOnly}
          onChange={(tradeName) => set({ tradeName })}
        />
        <Select
          label="Country"
          value={operator.countryCode || 'none'}
          isDisabled={isReadOnly}
          onChange={(v) => set({ countryCode: v && v !== 'none' ? String(v) : '' })}
        >
          <SelectItem id="none">Not stated</SelectItem>
          {COUNTRY_OPTIONS.map(([code, name]) => (
            <SelectItem key={code} id={code}>
              {`${name} (${code})`}
            </SelectItem>
          ))}
        </Select>
        <TextField
          label="Email"
          inputMode="email"
          value={operator.email}
          maxLength={140}
          isReadOnly={isReadOnly}
          onChange={(email) => set({ email })}
        />
        <TextField
          label="Website"
          inputMode="url"
          value={operator.website}
          maxLength={200}
          isReadOnly={isReadOnly}
          onChange={(website) => set({ website })}
        />
      </div>
      <TextField
        label="Postal address"
        multiline
        value={operator.postalAddress}
        maxLength={400}
        isReadOnly={isReadOnly}
        onChange={(postalAddress) => set({ postalAddress })}
      />
    </section>
  );
}

function LabelDetailsSheet({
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
  const markets = new Set(profile.targetMarkets);
  const origin = originCode(project, profile);
  const patchProfile = (patch: Partial<ComplianceProfile>) => {
    if (!isOpen) return;
    onChange(updateComplianceProfile(project, (p) => ({ ...p, ...patch }), now()));
  };

  return (
    <Sheet
      title="Details printed on labels"
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <Select
            label="Country of origin on label"
            value={profile.countryOfOriginCode || 'none'}
            isDisabled={isReadOnly}
            description={
              !profile.countryOfOriginCode && origin ? `Using ${origin} from Step 1 (Style and sizes).` : undefined
            }
            onChange={(v) => patchProfile({ countryOfOriginCode: v && v !== 'none' ? String(v) : '' })}
          >
            <SelectItem id="none">Use Step 1 country</SelectItem>
            {COUNTRY_OPTIONS.map(([code, name]) => (
              <SelectItem key={code} id={code}>
                {`${name} (${code})`}
              </SelectItem>
            ))}
          </Select>

          {(markets.has('EU') || markets.has('UK')) && (
            <OperatorGroup
              title="Manufacturer"
              hint="EU rules ask for name, trade mark, postal address and an email or website."
              value={profile.manufacturer}
              isReadOnly={isReadOnly}
              onChange={(manufacturer) => patchProfile({ manufacturer })}
            />
          )}

          {markets.has('EU') && (
            <>
              <OperatorGroup
                title="EU responsible person"
                hint="Needed when the manufacturer is outside the EU."
                value={profile.euResponsiblePerson}
                isReadOnly={isReadOnly}
                onChange={(euResponsiblePerson) => patchProfile({ euResponsiblePerson })}
              />
              <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
                <h3 className="text-body font-bold">EU countries sold in (sets label languages)</h3>
                <div className="grid gap-1 sm:grid-cols-2">
                  {Object.entries(EU_MEMBER_STATE_NAMES).map(([code, name]) => (
                    <CheckboxRow
                      key={code}
                      label={name}
                      isSelected={profile.euMemberStates.includes(code)}
                      isDisabled={isReadOnly}
                      onChange={(checked) =>
                        patchProfile({
                          euMemberStates: checked
                            ? [...profile.euMemberStates, code].toSorted()
                            : profile.euMemberStates.filter((entry) => entry !== code),
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            </>
          )}

          {markets.has('UK') && (
            <OperatorGroup
              title="UK importer or responsible person"
              value={profile.ukResponsiblePerson}
              isReadOnly={isReadOnly}
              onChange={(ukResponsiblePerson) => patchProfile({ ukResponsiblePerson })}
            />
          )}

          {markets.has('US') && (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="US RN number"
                placeholder="123456"
                value={profile.usRnNumber}
                maxLength={12}
                isReadOnly={isReadOnly}
                onChange={(usRnNumber) => patchProfile({ usRnNumber })}
              />
              <TextField
                label="Or company name on the label"
                value={profile.usCompanyName}
                maxLength={140}
                isReadOnly={isReadOnly}
                onChange={(usCompanyName) => patchProfile({ usCompanyName })}
              />
            </div>
          )}

          {markets.has('CA') && (
            <>
              <TextField
                label="Canada CA number"
                placeholder="CA 12345"
                description="Without a CA number, enter the dealer's name and full postal address below."
                value={profile.canadaCaNumber}
                maxLength={12}
                isReadOnly={isReadOnly}
                onChange={(canadaCaNumber) => patchProfile({ canadaCaNumber })}
              />
              {!profile.canadaCaNumber.trim() && (
                <OperatorGroup
                  title="Canadian dealer"
                  value={profile.canadaDealer}
                  isReadOnly={isReadOnly}
                  onChange={(canadaDealer) => patchProfile({ canadaDealer })}
                />
              )}
            </>
          )}

          {markets.has('SA') && (
            <>
              <OperatorGroup
                title="Saudi supplier (outer packaging)"
                value={profile.saudiSupplier}
                isReadOnly={isReadOnly}
                onChange={(saudiSupplier) => patchProfile({ saudiSupplier })}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Commercial registration (CR)"
                  value={profile.saudiCommercialRegistration}
                  maxLength={20}
                  isReadOnly={isReadOnly}
                  onChange={(saudiCommercialRegistration) => patchProfile({ saudiCommercialRegistration })}
                />
                <TextField
                  label="Treatment or finish on label"
                  value={profile.treatmentDescription}
                  maxLength={140}
                  isReadOnly={isReadOnly}
                  onChange={(treatmentDescription) => patchProfile({ treatmentDescription })}
                />
              </div>
              <OperatorGroup
                title="Saudi importer (2026 draft rule)"
                value={profile.saudiImporter}
                isReadOnly={isReadOnly}
                onChange={(saudiImporter) => patchProfile({ saudiImporter })}
              />
            </>
          )}

          {markets.has('AE') && (
            <OperatorGroup
              title="UAE importer"
              value={profile.uaeImporter}
              isReadOnly={isReadOnly}
              onChange={(uaeImporter) => patchProfile({ uaeImporter })}
            />
          )}

          {(markets.has('SA') || markets.has('AE')) && (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Arabic text checked by"
                value={profile.arabicReviewedBy}
                maxLength={120}
                isReadOnly={isReadOnly}
                onChange={(arabicReviewedBy) => patchProfile({ arabicReviewedBy })}
              />
              <TextField
                label="Checked on"
                type="date"
                value={profile.arabicReviewedOn ?? ''}
                isReadOnly={isReadOnly}
                onChange={(arabicReviewedOn) =>
                  patchProfile({ arabicReviewedOn: normalizeOptionalIsoDate(arabicReviewedOn) ?? '' })
                }
              />
            </div>
          )}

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

function SizeLabelsSheet({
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
  const label = profile.sizeLabel ?? SizeLabelSchema.parse({});
  const sizes = project.sizeSystem.sizes
    .filter((s) => s.applicable !== false)
    .toSorted((a, b) => a.sortOrder - b.sortOrder);
  const lines = sizeLabelLines(project, profile);

  const setBound = (sizeCode: string, dimension: string, key: 'min' | 'max', raw: string) => {
    if (!isOpen) return;
    const parsed = parseMeasureInput(raw, false);
    if ('error' in parsed) return;
    const val = parsed.value && parsed.value > 0 ? parsed.value : null;
    onChange(
      updateSizeLabel(
        project,
        (current) => {
          const prev = current.valuesBySize[sizeCode]?.[dimension] ?? { min: null, max: null };
          return {
            ...current,
            valuesBySize: {
              ...current.valuesBySize,
              [sizeCode]: {
                ...(current.valuesBySize[sizeCode] ?? {}),
                [dimension]: { ...prev, [key]: val },
              },
            },
          };
        },
        now(),
      ),
    );
  };

  return (
    <Sheet
      title="Body size labels (ISO 8559-2)"
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-2 rounded-card bg-surface p-4">
            <h3 className="text-body font-bold">Body measurements shown on the size label (up to 3)</h3>
            <div className="grid gap-1 sm:grid-cols-2">
              {BODY_DIMENSIONS.map((dimension) => (
                <CheckboxRow
                  key={dimension}
                  label={BODY_DIMENSION_LABELS[dimension]}
                  isSelected={label.dimensions.includes(dimension)}
                  isDisabled={isReadOnly || (!label.dimensions.includes(dimension) && label.dimensions.length >= 3)}
                  onChange={(checked) => {
                    if (!isOpen) return;
                    onChange(
                      updateSizeLabel(
                        project,
                        (current) => ({
                          ...current,
                          dimensions: checked
                            ? [...current.dimensions, dimension]
                            : current.dimensions.filter((d) => d !== dimension),
                        }),
                        now(),
                      ),
                    );
                  }}
                />
              ))}
            </div>
          </section>

          {label.dimensions.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-label">
                <thead>
                  <tr className="border-b border-line text-muted">
                    <th scope="col" className="px-2 py-2 font-semibold">
                      Size
                    </th>
                    {label.dimensions.map((dim) => (
                      <th key={dim} scope="col" className="px-2 py-2 font-semibold">
                        {BODY_DIMENSION_LABELS[dim]} (cm — body-size label standard)
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sizes.map((size) => (
                    <tr key={size.id} className="border-b border-line">
                      <th scope="row" className="px-2 py-2 font-mono font-semibold">
                        {size.code}
                      </th>
                      {label.dimensions.map((dim) => {
                        const range = label.valuesBySize[size.code]?.[dim];
                        return (
                          <td key={dim} className="px-2 py-2">
                            <div className="flex items-center gap-2">
                              <DecimalCellInput
                                disabled={isReadOnly}
                                ariaLabel={`${BODY_DIMENSION_LABELS[dim]} from, size ${size.code}`}
                                placeholder="From"
                                value={range?.min ?? null}
                                onCommit={(v) => setBound(size.code, dim, 'min', v === null ? '' : String(v))}
                                className="min-h-11 w-20 rounded-button border border-line-control bg-raised px-2 font-mono text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                              />
                              <DecimalCellInput
                                disabled={isReadOnly}
                                ariaLabel={`${BODY_DIMENSION_LABELS[dim]} to, size ${size.code}`}
                                placeholder="To"
                                value={range?.max ?? null}
                                onCommit={(v) => setBound(size.code, dim, 'max', v === null ? '' : String(v))}
                                className="min-h-11 w-20 rounded-button border border-line-control bg-raised px-2 font-mono text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                              />
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="mt-4 flex flex-col gap-1 text-label" aria-label="Size label lines">
                {lines.map((line) => (
                  <li key={line.sizeCode} className={line.complete ? 'text-text' : 'text-danger'}>
                    {line.text}
                  </li>
                ))}
              </ul>
            </div>
          )}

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

const LINE_STATUS_LABEL: Record<LabelLine['status'], string | null> = {
  ok: null,
  missing: 'Missing',
  draft: 'Check',
};

export function LabelsCareTab({
  project,
  isReadOnly,
  actorId,
  onChange,
  highlightedEntityId,
  onClearHighlight,
}: LabelsCareTabProps) {
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [careOpen, setCareOpen] = useState(false);
  const [licensedPackOpen, setLicensedPackOpen] = useState(false);
  const [careSymbolPack, setCareSymbolPack] = useState<WorkspaceCareSymbolPack | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sizeLabelsOpen, setSizeLabelsOpen] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    techPackApiClient
      .getCareSymbolPack()
      .then((res) => {
        if (active) setCareSymbolPack(res.pack);
      })
      .catch(() => {
        // Gracefully fall back to neutral ASTM symbols when offline or unauthenticated
      });
    return () => {
      active = false;
    };
  }, []);

  const profile = readComplianceProfile(project);
  const sheets = useMemo(() => buildLabelSheets(project, careSymbolPack), [project, careSymbolPack]);
  const claims = useMemo(() => greenClaimFindings(project), [project]);
  const careWords = profile.careInstructions ? careToFtcWords(profile.careInstructions) : [];
  const careStrip = useMemo(
    () => (profile.careInstructions ? mapCareInstructionsToSymbols(profile.careInstructions, careSymbolPack) : null),
    [profile.careInstructions, careSymbolPack],
  );
  const editingLabelIndex = project.labelPackagingSpecs.findIndex((l) => l.id === editingLabelId);
  const editingLabel = editingLabelIndex >= 0 ? project.labelPackagingSpecs[editingLabelIndex] : null;
  const chosenSizeDims = profile.sizeLabel?.dimensions ?? [];

  return (
    <div className="flex flex-col gap-6">
      <StatusMessage message={status} tone="info" visuallyHidden />

      {/* 1. Garment labels */}
      <section aria-labelledby="sewing-labels-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="sewing-labels-title" className="text-body font-bold">
              {SEWING_STEP.labelsTitle} ({project.labelPackagingSpecs.length})
            </h3>
            <p className="text-label text-muted">{SEWING_STEP.labelsHelp}</p>
          </div>
          {!isReadOnly && (
            <Button
              size="small"
              onPress={() => {
                const { project: next, created } = addLabelSpec(project, actorId, now());
                onChange(next);
                setEditingLabelId(created.id);
                setStatus('Added a label.');
              }}
            >
              {SEWING_STEP.addLabel}
            </Button>
          )}
        </div>

        {project.labelPackagingSpecs.length === 0 ? (
          <p className="text-label text-muted">{SEWING_STEP.noLabels}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {project.labelPackagingSpecs.map((lbl, idx) => (
              <li
                key={lbl.id}
                data-entity-id={lbl.id}
                tabIndex={-1}
                data-validation-highlight={highlightedEntityId === lbl.id ? 'true' : undefined}
                onBlur={(e) => {
                  if (highlightedEntityId === lbl.id && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    onClearHighlight?.();
                  }
                }}
                className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  highlightedEntityId === lbl.id ? VALIDATION_HIGHLIGHT_RING : ''
                }`}
              >
                <div className="flex flex-col gap-1">
                  <p className="font-semibold text-body [overflow-wrap:anywhere]">{LABEL_TYPE_NAMES[lbl.type]}</p>
                  <p className="text-label text-muted [overflow-wrap:anywhere]">
                    {lbl.placement || 'Placement not set'}
                    {lbl.dimensionsSpec.value ? ` · ${lbl.dimensionsSpec.value}` : ''}
                  </p>
                  {lbl.careOrContentText && (
                    <p className="text-label text-text [overflow-wrap:anywhere]">{lbl.careOrContentText}</p>
                  )}
                </div>
                <div className="flex justify-end">
                  <Button size="small" onPress={() => setEditingLabelId(lbl.id)}>
                    {SEWING_STEP.edit(`label ${idx + 1}`)}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 2. Care instructions */}
      <section aria-labelledby="sewing-care-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="sewing-care-title" className="text-body font-bold">
              {SEWING_STEP.careTitle}
            </h3>
            <p className="text-label text-muted">{SEWING_STEP.careHelp}</p>
          </div>
          {!isReadOnly && (
            <div className="flex flex-wrap items-center gap-2">
              {profile.careInstructions && (
                <Button
                  size="small"
                  variant="quiet"
                  className="text-danger"
                  onPress={() =>
                    onChange(updateComplianceProfile(project, (p) => ({ ...p, careInstructions: undefined }), now()))
                  }
                >
                  Clear care
                </Button>
              )}
              <Button
                size="small"
                onPress={() => {
                  if (!profile.careInstructions) {
                    onChange(
                      updateComplianceProfile(
                        project,
                        (p) => ({ ...p, careInstructions: CareInstructionsSchema.parse({}) }),
                        now(),
                      ),
                    );
                  }
                  setCareOpen(true);
                }}
              >
                {profile.careInstructions ? SEWING_STEP.editCare : SEWING_STEP.addCare}
              </Button>
            </div>
          )}
        </div>
        {profile.careInstructions && careStrip ? (
          <div className="rounded-card border border-line bg-raised p-4 text-label">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
              <CareSymbolStrip strip={careStrip} variant="full" />
              <div className="flex flex-col items-end gap-2">
                <span
                  data-testid="care-symbol-source-badge"
                  className="inline-flex items-center rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-micro text-muted"
                >
                  {careStrip.sourceBadge}
                </span>
                <Button size="small" onPress={() => setLicensedPackOpen(true)}>
                  {careSymbolPack ? 'Manage ISO 3758 pack' : 'Use licensed ISO 3758 pack'}
                </Button>
              </div>
            </div>
            <div className="flex flex-col gap-1.5 pt-4">
              <p className="text-text">{careWords.join('. ') || 'Care instructions saved.'}</p>
              {profile.careInstructions.iso3758SymbolNote && (
                <p className="text-muted">ISO 3758 symbols: {profile.careInstructions.iso3758SymbolNote}</p>
              )}
              <p className="text-micro text-muted">{careStrip.legalNotice}</p>
            </div>
          </div>
        ) : (
          <p className="text-label text-muted">
            No structured care instructions yet. Needed for the US, Saudi Arabia and the UAE.
          </p>
        )}
      </section>

      {/* 3. Market label sheets (keep legal wording & languages!) */}
      <section aria-labelledby="sewing-sheets-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="sewing-sheets-title" className="text-body font-bold">
              {SEWING_STEP.labelSheetsTitle}
            </h3>
            <p className="text-label text-muted">{SEWING_STEP.labelSheetsHelp}</p>
          </div>
          {profile.targetMarkets.length > 0 && (
            <Button size="small" onPress={() => setDetailsOpen(true)}>
              {SEWING_STEP.editLabelDetails}
            </Button>
          )}
        </div>

        {profile.targetMarkets.length === 0 ? (
          <p className="text-label text-muted">{SEWING_STEP.noMarketsForLabels}</p>
        ) : (
          <>
            <div className="flex flex-col gap-4">
              {sheets.map((sheet) => (
                <article
                  key={sheet.market}
                  aria-label={sheet.title}
                  className="flex flex-col gap-3 rounded-card bg-raised p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-body font-bold">{sheet.title}</h4>
                    <StatusChip tone={sheet.missing.length > 0 ? 'warning' : 'done'}>
                      {sheet.missing.length > 0 ? `${sheet.missing.length} missing` : 'Complete'}
                    </StatusChip>
                  </div>
                  {sheet.sections.map((section) => (
                    <div key={section.heading} className="flex flex-col gap-1">
                      <h5 className="text-label font-semibold text-muted">{section.heading}</h5>
                      {section.careSymbolStrip && (
                        <CareSymbolStrip strip={section.careSymbolStrip} variant="compact" className="my-2" />
                      )}
                      <ul className="flex flex-col gap-1 text-label">
                        {(() => {
                          const seen = new Map<string, number>();
                          return section.lines.map((line) => {
                            const tag = LINE_STATUS_LABEL[line.status];
                            const base = `${section.heading}-${line.label ?? ''}-${line.text}-${line.status}`;
                            const n = seen.get(base) ?? 0;
                            seen.set(base, n + 1);
                            return (
                              <li key={n === 0 ? base : `${base}-${n}`} className="flex flex-wrap items-baseline gap-2">
                                {line.label && <span className="text-muted">{line.label}:</span>}
                                <span
                                  lang={line.lang}
                                  dir={line.dir}
                                  className={line.status === 'missing' ? 'text-danger' : 'text-text'}
                                >
                                  {line.text}
                                </span>
                                {tag && (
                                  <StatusChip tone={line.status === 'missing' ? 'error' : 'warning'}>{tag}</StatusChip>
                                )}
                              </li>
                            );
                          });
                        })()}
                      </ul>
                    </div>
                  ))}
                  {sheet.missing.length > 0 && (
                    <div className="rounded-card bg-surface p-3 text-label">
                      <p className="font-semibold text-danger">Still needed</p>
                      <ul className="mt-1 list-disc pl-5 text-danger">
                        {sheet.missing.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {sheet.notes.length > 0 && (
                    <ul className="list-disc pl-5 text-label text-muted">
                      {sheet.notes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>

            <div className="rounded-card bg-raised p-4 text-label">
              <h4 className="font-bold text-body">Claims check ({claims.length})</h4>
              {claims.length === 0 ? (
                <p className="mt-1 text-accent">No banned or unsupported environmental claims found.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {claims.map((claim) => (
                    <li key={claim.id} className={claim.severity === 'warning' ? 'text-danger' : 'text-muted'}>
                      <span className="font-semibold">{claim.title}.</span> {claim.detail}{' '}
                      <span>{claim.remediationHint}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-muted">
                Markets: {profile.targetMarkets.map((m) => TARGET_MARKET_LABELS[m]).join(', ')}.
              </p>
            </div>
          </>
        )}
      </section>

      {/* 4. Body size labels (ISO 8559-2) */}
      <section
        aria-labelledby="sewing-sizelabels-title"
        className="flex flex-col gap-3 rounded-card bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="sewing-sizelabels-title" className="text-body font-bold">
              {SEWING_STEP.sizeLabelsTitle}
            </h3>
            <p className="text-label text-muted">
              {chosenSizeDims.length > 0
                ? `Showing ${chosenSizeDims.map((d) => BODY_DIMENSION_LABELS[d]).join(', ')} on size labels.`
                : 'Optional body measurement ranges printed on size labels (ISO 8559-2).'}
            </p>
          </div>
          <Button size="small" onPress={() => setSizeLabelsOpen(true)}>
            {SEWING_STEP.editSizeLabels}
          </Button>
        </div>
      </section>

      <LabelSpecSheet
        project={project}
        label={editingLabel}
        index={editingLabelIndex}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onClose={() => setEditingLabelId(null)}
      />

      <CareSheet
        project={project}
        isOpen={careOpen}
        isReadOnly={isReadOnly}
        careSymbolPack={careSymbolPack}
        onChange={onChange}
        onClose={() => setCareOpen(false)}
      />

      <LicensedCarePackSheet
        isOpen={licensedPackOpen}
        pack={careSymbolPack}
        canManage={!isReadOnly}
        onPackChange={setCareSymbolPack}
        onClose={() => setLicensedPackOpen(false)}
      />

      <LabelDetailsSheet
        project={project}
        isOpen={detailsOpen}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setDetailsOpen(false)}
      />

      <SizeLabelsSheet
        project={project}
        isOpen={sizeLabelsOpen}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setSizeLabelsOpen(false)}
      />
    </div>
  );
}
