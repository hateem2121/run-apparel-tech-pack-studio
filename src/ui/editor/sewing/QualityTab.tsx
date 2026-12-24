import { useState } from 'react';
import {
  CHILD_SIZE_SCALE,
  type ChildSafety,
  ChildSafetySchema,
  type ComplianceProfile,
  type Drawstring,
} from '../../../domain/complianceSchemas';
import { OFFICIAL_STANDARDS_REFERENCES } from '../../../domain/manufacturingEngine';
import { WAIST_DRAWSTRING_LIMIT_MM } from '../../../domain/productSafetyEngine';
import {
  createUserTraceableString,
  type QualityRequirementCategory,
  type QualityReviewDecision,
  type QualityTestRequirement,
  type TechPackProject,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { DecimalField } from '../../components/DecimalField';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { normalizeOptionalIsoDate } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { SEWING_STEP } from '../../copy/terms';
import { VALIDATION_HIGHLIGHT_RING } from '../focusTarget';
import {
  addDrawstring,
  addQualityCheck,
  QUALITY_CATEGORY_NAMES,
  QUALITY_DECISION_NAMES,
  readComplianceProfile,
  removeQualityCheck,
  updateChildSafety,
  updateComplianceProfile,
  updateQualityCheck,
} from './sewingChanges';

export type QualityTabProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onCreateSample?: (project: TechPackProject) => Promise<void>;
  highlightedEntityId?: string | null;
  onClearHighlight?: () => void;
};

const now = () => new Date().toISOString();

function QualitySheet({
  project,
  qa,
  isReadOnly,
  actorId,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  qa: QualityTestRequirement | null;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const activeQa = useLastNonNull(qa);
  const commitChange = (next: TechPackProject) => {
    if (!qa) return;
    onChange(next);
  };
  return (
    <Sheet
      title={activeQa ? `${activeQa.code} · ${QUALITY_CATEGORY_NAMES[activeQa.category]}` : ''}
      width="wide"
      isOpen={Boolean(qa)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activeQa && (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Check type"
                value={activeQa.category}
                isDisabled={isReadOnly}
                onChange={(v) =>
                  v &&
                  commitChange(
                    updateQualityCheck(
                      project,
                      activeQa.id,
                      (q) => ({ ...q, category: String(v) as QualityRequirementCategory }),
                      now(),
                    ),
                  )
                }
              >
                {Object.entries(QUALITY_CATEGORY_NAMES).map(([id, name]) => (
                  <SelectItem key={id} id={id}>
                    {name}
                  </SelectItem>
                ))}
              </Select>
              <Select
                label="Review decision"
                value={activeQa.reviewDecision}
                isDisabled={isReadOnly}
                onChange={(v) =>
                  v &&
                  commitChange(
                    updateQualityCheck(
                      project,
                      activeQa.id,
                      (q) => ({ ...q, reviewDecision: String(v) as QualityReviewDecision }),
                      now(),
                    ),
                  )
                }
              >
                {Object.entries(QUALITY_DECISION_NAMES).map(([id, name]) => (
                  <SelectItem key={id} id={id}>
                    {name}
                  </SelectItem>
                ))}
              </Select>
            </div>

            <TextField
              label="Required specification"
              value={activeQa.requiredSpecification}
              maxLength={300}
              isReadOnly={isReadOnly}
              onChange={(requiredSpecification) =>
                commitChange(updateQualityCheck(project, activeQa.id, (q) => ({ ...q, requiredSpecification }), now()))
              }
            />

            <TextField
              label="Planned lab or factory test (optional)"
              placeholder="e.g. 3rd-party SGS wash shrinkage & colourfastness test"
              value={activeQa.plannedTest ?? ''}
              maxLength={240}
              isReadOnly={isReadOnly}
              onChange={(plannedTest) =>
                commitChange(updateQualityCheck(project, activeQa.id, (q) => ({ ...q, plannedTest }), now()))
              }
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Test method standard"
                placeholder="e.g. ISO 13935-2:2026"
                value={activeQa.testMethodStandard}
                maxLength={160}
                isReadOnly={isReadOnly}
                onChange={(testMethodStandard) =>
                  commitChange(updateQualityCheck(project, activeQa.id, (q) => ({ ...q, testMethodStandard }), now()))
                }
              />
              <TextField
                label="Pass rule (acceptance criteria)"
                value={activeQa.acceptanceCriteria.value ?? ''}
                isReadOnly={isReadOnly}
                onChange={(val) =>
                  commitChange(
                    updateQualityCheck(
                      project,
                      activeQa.id,
                      (q) => ({ ...q, acceptanceCriteria: createUserTraceableString(val, actorId, now()) }),
                      now(),
                    ),
                  )
                }
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Actual result (measured or lab)"
                placeholder="Pending sample or lab test"
                value={activeQa.actualResult.value ?? ''}
                isReadOnly={isReadOnly}
                onChange={(val) =>
                  commitChange(
                    updateQualityCheck(
                      project,
                      activeQa.id,
                      (q) => ({ ...q, actualResult: createUserTraceableString(val, actorId, now()) }),
                      now(),
                    ),
                  )
                }
              />
              <TextField
                label="Evidence or report reference"
                placeholder="Lab report number or inspection ref"
                value={activeQa.supportingEvidenceNote}
                maxLength={300}
                isReadOnly={isReadOnly}
                onChange={(supportingEvidenceNote) =>
                  commitChange(
                    updateQualityCheck(project, activeQa.id, (q) => ({ ...q, supportingEvidenceNote }), now()),
                  )
                }
              />
            </div>

            <MediaAttachmentStrip
              projectId={project.id}
              assetIds={activeQa.supportingEvidenceAssetIds ?? []}
              category="specification_doc"
              label="Test report or QC inspection photos (optional)"
              helpText="Upload lab test PDFs or close-up inspection photos."
              isReadOnly={isReadOnly}
              onChange={(supportingEvidenceAssetIds) =>
                commitChange(
                  updateQualityCheck(project, activeQa.id, (q) => ({ ...q, supportingEvidenceAssetIds }), now()),
                )
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isReadOnly ? (
                <Button
                  variant="quiet"
                  onPress={() => {
                    commitChange(removeQualityCheck(project, activeQa.id, now()));
                    close();
                  }}
                >
                  {SEWING_STEP.remove(activeQa.code)}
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

function ChildrensWearSheet({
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
  const child = profile.childSafety ?? ChildSafetySchema.parse({});
  const patchChild = (patch: Partial<ChildSafety>) => {
    if (!isOpen) return;
    onChange(updateChildSafety(project, patch, now()));
  };
  const patchDrawstring = (id: string, patch: Partial<Drawstring>) =>
    patchChild({
      drawstrings: child.drawstrings.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    });

  return (
    <Sheet
      title="Children’s wear safety"
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Youngest size (US equivalent)"
              value={child.youngestSize ?? 'none'}
              isDisabled={isReadOnly}
              onChange={(v) =>
                patchChild({
                  youngestSize: v && v !== 'none' ? (String(v) as ChildSafety['youngestSize']) : undefined,
                })
              }
            >
              <SelectItem id="none">Not stated</SelectItem>
              {CHILD_SIZE_SCALE.map((s) => (
                <SelectItem key={s} id={s}>
                  {s}
                </SelectItem>
              ))}
            </Select>
            <Select
              label="Oldest size (US equivalent)"
              value={child.oldestSize ?? 'none'}
              isDisabled={isReadOnly}
              onChange={(v) =>
                patchChild({
                  oldestSize: v && v !== 'none' ? (String(v) as ChildSafety['oldestSize']) : undefined,
                })
              }
            >
              <SelectItem id="none">Not stated</SelectItem>
              {CHILD_SIZE_SCALE.map((s) => (
                <SelectItem key={s} id={s}>
                  {s}
                </SelectItem>
              ))}
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <CheckboxRow
              label="Upper outerwear (jacket, hoodie, sweatshirt, vest)"
              isSelected={child.isUpperOuterwear}
              isDisabled={isReadOnly}
              onChange={(isUpperOuterwear) => patchChild({ isUpperOuterwear })}
            />
            <CheckboxRow
              label="Sleepwear"
              isSelected={child.isSleepwear}
              isDisabled={isReadOnly}
              onChange={(isSleepwear) => patchChild({ isSleepwear })}
            />
            {child.isSleepwear && (
              <CheckboxRow
                label="Meets the tight-fitting sleepwear definition"
                isSelected={child.isTightFitting}
                isDisabled={isReadOnly}
                onChange={(isTightFitting) => patchChild({ isTightFitting })}
              />
            )}
          </div>

          <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-body font-bold">Drawstrings ({child.drawstrings.length})</h3>
              {!isReadOnly && (
                <Button
                  size="small"
                  onPress={() => {
                    if (!isOpen) return;
                    onChange(addDrawstring(project, now()));
                  }}
                >
                  Add drawstring
                </Button>
              )}
            </div>
            <p className="text-label text-muted">
              No hood or neck drawstrings up to size 12 in US/Canada. Waist or hem strings max{' '}
              {WAIST_DRAWSTRING_LIMIT_MM} mm (~3 in) outside the channel.
            </p>
            {child.drawstrings.map((entry, idx) => (
              <div key={entry.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectWithCustom
                    label={`Drawstring ${idx + 1} place`}
                    options={[
                      { id: 'hood_neck', label: 'Hood or neck' },
                      { id: 'waist', label: 'Waist' },
                      { id: 'bottom_hem', label: 'Bottom hem' },
                      { id: 'other', label: 'Not listed — type your own…' },
                    ]}
                    customOptionId="other"
                    selectedKey={entry.location}
                    customValue={entry.customLocationLabel ?? ''}
                    customFieldLabel="Where is this drawstring?"
                    customPlaceholder="e.g. Sleeve cuff"
                    isDisabled={isReadOnly}
                    onSelectChange={(v) => patchDrawstring(entry.id, { location: v as Drawstring['location'] })}
                    onCustomChange={(customLocationLabel) => patchDrawstring(entry.id, { customLocationLabel })}
                  />
                  <DecimalField
                    label="Outside channel (mm)"
                    value={entry.lengthOutsideChannelMm}
                    isReadOnly={isReadOnly}
                    onCommit={(lengthOutsideChannelMm) => patchDrawstring(entry.id, { lengthOutsideChannelMm })}
                  />
                </div>
                <div className="flex flex-wrap gap-4">
                  <CheckboxRow
                    label="Toggle or knot on an end"
                    isSelected={entry.hasToggleOrKnot}
                    isDisabled={isReadOnly}
                    onChange={(hasToggleOrKnot) => patchDrawstring(entry.id, { hasToggleOrKnot })}
                  />
                  <CheckboxRow
                    label="One continuous string"
                    isSelected={entry.isContinuous}
                    isDisabled={isReadOnly}
                    onChange={(isContinuous) => patchDrawstring(entry.id, { isContinuous })}
                  />
                  <CheckboxRow
                    label="Bar-tacked"
                    isSelected={entry.bartacked}
                    isDisabled={isReadOnly}
                    onChange={(bartacked) => patchDrawstring(entry.id, { bartacked })}
                  />
                </div>
                {!isReadOnly && (
                  <div className="flex justify-end">
                    <Button
                      size="small"
                      variant="quiet"
                      onPress={() =>
                        patchChild({ drawstrings: child.drawstrings.filter((item) => item.id !== entry.id) })
                      }
                    >
                      Remove drawstring {idx + 1}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </section>

          <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <h3 className="text-body font-bold">Children’s Product Certificate (US)</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Certificate reference"
                value={child.cpcReference}
                maxLength={80}
                isReadOnly={isReadOnly}
                onChange={(cpcReference) => patchChild({ cpcReference })}
              />
              <TextField
                label="Issued on"
                type="date"
                value={child.cpcIssuedOn ?? ''}
                isReadOnly={isReadOnly}
                onChange={(cpcIssuedOn) => patchChild({ cpcIssuedOn: normalizeOptionalIsoDate(cpcIssuedOn) })}
              />
            </div>
            <TextField
              label="Accepted laboratory"
              value={child.cpcLaboratory}
              maxLength={140}
              isReadOnly={isReadOnly}
              onChange={(cpcLaboratory) => patchChild({ cpcLaboratory })}
            />
          </section>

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

export function QualityTab({
  project,
  isReadOnly,
  actorId,
  onChange,
  highlightedEntityId,
  onClearHighlight,
}: QualityTabProps) {
  const [editingQaId, setEditingQaId] = useState<string | null>(null);
  const [childOpen, setChildOpen] = useState(false);
  const [status, setStatus] = useState('');

  const list = project.qualityRequirements ?? [];
  const editingQa = list.find((q) => q.id === editingQaId) ?? null;
  const profile = readComplianceProfile(project);
  const child = profile.childSafety ?? ChildSafetySchema.parse({});

  return (
    <div className="flex flex-col gap-6">
      <StatusMessage message={status} tone="info" visuallyHidden />

      {/* 1. Quality & lab tests */}
      <section aria-labelledby="sewing-qa-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="sewing-qa-title" className="text-body font-bold">
              {SEWING_STEP.qualityTitle} ({list.length})
            </h3>
            <p className="text-label text-muted">{SEWING_STEP.qualityHelp}</p>
          </div>
          {!isReadOnly && (
            <Button
              size="small"
              onPress={() => {
                const { project: next, created } = addQualityCheck(project, actorId, now());
                onChange(next);
                setEditingQaId(created.id);
                setStatus(`Added ${created.code}.`);
              }}
            >
              {SEWING_STEP.addQuality}
            </Button>
          )}
        </div>

        {list.length === 0 ? (
          <p className="text-label text-muted">{SEWING_STEP.noQuality}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {list.map((qa) => (
              <li
                key={qa.id}
                data-entity-id={qa.id}
                tabIndex={-1}
                data-validation-highlight={highlightedEntityId === qa.id ? 'true' : undefined}
                onBlur={(e) => {
                  if (highlightedEntityId === qa.id && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    onClearHighlight?.();
                  }
                }}
                className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  highlightedEntityId === qa.id ? VALIDATION_HIGHLIGHT_RING : ''
                }`}
              >
                <div className="flex flex-col gap-1">
                  <p className="font-semibold text-body [overflow-wrap:anywhere]">
                    <span className="font-mono">{qa.code}</span> · {QUALITY_CATEGORY_NAMES[qa.category]}
                  </p>
                  <p className="text-label text-muted [overflow-wrap:anywhere]">
                    {qa.requiredSpecification || 'Specification not written yet'}
                  </p>
                  {qa.testMethodStandard && <p className="font-mono text-label text-muted">{qa.testMethodStandard}</p>}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusChip
                    tone={
                      qa.reviewDecision === 'accepted_verified'
                        ? 'done'
                        : qa.reviewDecision === 'rejected'
                          ? 'error'
                          : 'todo'
                    }
                  >
                    {QUALITY_DECISION_NAMES[qa.reviewDecision]}
                  </StatusChip>
                  <Button size="small" onPress={() => setEditingQaId(qa.id)}>
                    {SEWING_STEP.edit(qa.code)}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 2. Product safety & children's wear */}
      <section aria-labelledby="sewing-safety-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <h3 id="sewing-safety-title" className="text-body font-bold">
          {SEWING_STEP.safetyTitle}
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="US fabric flammability class (16 CFR 1610)"
            value={profile.flammabilityClass}
            isDisabled={isReadOnly}
            onChange={(v) =>
              v &&
              onChange(
                updateComplianceProfile(
                  project,
                  (p) => ({ ...p, flammabilityClass: String(v) as ComplianceProfile['flammabilityClass'] }),
                  now(),
                ),
              )
            }
          >
            <SelectItem id="not_tested">Not tested</SelectItem>
            <SelectItem id="class_1">Class 1, normal</SelectItem>
            <SelectItem id="class_2">Class 2, intermediate</SelectItem>
            <SelectItem id="class_3">Class 3, rapid and intense (not allowed)</SelectItem>
          </Select>

          <div className="flex flex-col justify-end gap-2">
            <CheckboxRow
              label="This is a children’s product"
              isSelected={child.isChildrensProduct}
              isDisabled={isReadOnly}
              onChange={(isChildrensProduct) => onChange(updateChildSafety(project, { isChildrensProduct }, now()))}
            />
            {child.isChildrensProduct && (
              <div>
                <Button size="small" onPress={() => setChildOpen(true)}>
                  {SEWING_STEP.editChildrensWear}
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 3. Standards reference (collapsed by default) */}
      <details className="rounded-card bg-surface p-5 sm:p-6">
        <summary className="min-h-11 cursor-pointer text-body font-bold outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus">
          {SEWING_STEP.standardsTitle} ({Object.keys(OFFICIAL_STANDARDS_REFERENCES).length})
        </summary>
        <div className="mt-4 flex flex-col gap-4">
          <ul className="grid gap-2 text-label sm:grid-cols-2">
            {Object.values(OFFICIAL_STANDARDS_REFERENCES).map((std) => (
              <li key={std.code} className="rounded-card bg-raised p-3">
                <span className="font-mono font-semibold text-text">{std.code}</span>
                <span className="text-muted"> · {std.titleSummary.split('—')[0].trim()}</span>
              </li>
            ))}
          </ul>
        </div>
      </details>

      <QualitySheet
        project={project}
        qa={editingQa}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onClose={() => setEditingQaId(null)}
      />

      <ChildrensWearSheet
        project={project}
        isOpen={childOpen}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setChildOpen(false)}
      />
    </div>
  );
}
