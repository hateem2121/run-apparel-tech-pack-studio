import { useState } from 'react';
import {
  CONSTRUCTION_OPERATION_CODE_LIMIT,
  CONSTRUCTION_TEXT_LIMITS,
  type ConstructionSpec,
  type TechPackProject,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusMessage } from '../../components/StatusMessage';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { SEWING_STEP } from '../../copy/terms';
import { VALIDATION_HIGHLIGHT_RING } from '../focusTarget';
import {
  addSewingStep,
  extractStitchCode,
  formatStitchLabel,
  removeSewingStep,
  STITCH_PRESETS,
  setSewingMeasure,
  updateSewingStep,
} from './sewingChanges';

export type SewingTabProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  highlightedEntityId?: string | null;
  onClearHighlight?: () => void;
};

const now = () => new Date().toISOString();

function SewingSheet({
  project,
  spec,
  isReadOnly,
  actorId,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  spec: ConstructionSpec | null;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const [measureDraft, setMeasureDraft] = useState<{
    field: 'stitchesPerInchOrCm' | 'seamAllowance';
    text: string;
  } | null>(null);

  if (!spec) return null;

  const detectedCode = extractStitchCode(spec.stitchTypeIsoCode);
  const presetKey = detectedCode && STITCH_PRESETS.some((p) => p.code === detectedCode) ? detectedCode : 'custom';

  return (
    <Sheet
      title={`${spec.operationCode} · ${spec.areaOrSeam || 'Sewing step'}`}
      width="wide"
      isOpen
      onOpenChange={(open) => {
        if (!open) {
          setMeasureDraft(null);
          onClose();
        }
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Step code"
              value={spec.operationCode}
              maxLength={CONSTRUCTION_OPERATION_CODE_LIMIT}
              isReadOnly={isReadOnly}
              onChange={(operationCode) => onChange(updateSewingStep(project, spec.id, { operationCode }, now()))}
            />
            <TextField
              label="Where on the garment"
              value={spec.areaOrSeam}
              maxLength={CONSTRUCTION_TEXT_LIMITS.areaOrSeam}
              isReadOnly={isReadOnly}
              onChange={(areaOrSeam) => onChange(updateSewingStep(project, spec.id, { areaOrSeam }, now()))}
            />
            <Select
              label="Stitch type"
              value={presetKey}
              isDisabled={isReadOnly}
              onChange={(value) => {
                const chosen = String(value ?? 'custom');
                if (chosen === 'custom') {
                  onChange(
                    updateSewingStep(
                      project,
                      spec.id,
                      {
                        stitchTypeIsoCode: STITCH_PRESETS.some((p) => p.code === detectedCode)
                          ? ''
                          : spec.stitchTypeIsoCode,
                      },
                      now(),
                    ),
                  );
                  return;
                }
                onChange(updateSewingStep(project, spec.id, { stitchTypeIsoCode: chosen }, now()));
              }}
            >
              {STITCH_PRESETS.map((preset) => (
                <SelectItem key={preset.code} id={preset.code}>
                  {preset.label}
                </SelectItem>
              ))}
              <SelectItem id="custom">Not listed — type your own…</SelectItem>
            </Select>
            {presetKey === 'custom' && (
              <TextField
                label="Describe your stitch type"
                placeholder="e.g. 514 + Heat-Sealed Seam Tape"
                value={spec.stitchTypeIsoCode}
                maxLength={CONSTRUCTION_TEXT_LIMITS.stitchTypeIsoCode}
                isReadOnly={isReadOnly}
                onChange={(stitchTypeIsoCode) =>
                  onChange(updateSewingStep(project, spec.id, { stitchTypeIsoCode }, now()))
                }
              />
            )}
          </div>

          <TextField
            label="Sewing instructions"
            multiline
            value={spec.description ?? ''}
            maxLength={CONSTRUCTION_TEXT_LIMITS.description}
            isReadOnly={isReadOnly}
            onChange={(description) => onChange(updateSewingStep(project, spec.id, { description }, now()))}
          />
          <TextField
            label="What to check"
            multiline
            value={spec.qualityCheckpoints ?? ''}
            maxLength={CONSTRUCTION_TEXT_LIMITS.qualityCheckpoints}
            isReadOnly={isReadOnly}
            onChange={(qualityCheckpoints) =>
              onChange(updateSewingStep(project, spec.id, { qualityCheckpoints }, now()))
            }
          />

          <MediaAttachmentStrip
            projectId={project.id}
            assetIds={spec.supportingAssetIds ?? []}
            category="reference_image"
            label="Seam / stitch reference photo (optional)"
            helpText="Upload a close-up photo of the desired stitch finish, seam taping, or pocket construction."
            isReadOnly={isReadOnly}
            onChange={(supportingAssetIds) =>
              onChange(updateSewingStep(project, spec.id, { supportingAssetIds }, now()))
            }
          />

          <TechnicalDetailsDisclosure
            title="Technical sewing specs (optional — RUN APPAREL can fill these for you)"
            hint="ISO stitch/seam codes, stitch density, seam allowance, and factory reinforcement details."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Step group"
                placeholder="e.g. Assembly, Hemming"
                value={spec.operationCategory ?? ''}
                maxLength={CONSTRUCTION_TEXT_LIMITS.operationCategory}
                isReadOnly={isReadOnly}
                onChange={(operationCategory) =>
                  onChange(updateSewingStep(project, spec.id, { operationCategory }, now()))
                }
              />
              <TextField
                label="Seam class (ISO 4916)"
                placeholder="e.g. SSa-1"
                value={spec.seamType}
                maxLength={CONSTRUCTION_TEXT_LIMITS.seamType}
                isReadOnly={isReadOnly}
                onChange={(seamType) => onChange(updateSewingStep(project, spec.id, { seamType }, now()))}
              />
              <TextField
                label="ISO stitch code"
                placeholder="e.g. 514"
                value={spec.stitchTypeIsoCode}
                maxLength={CONSTRUCTION_TEXT_LIMITS.stitchTypeIsoCode}
                isReadOnly={isReadOnly}
                description={`Shown as: ${formatStitchLabel(spec.stitchTypeIsoCode)}`}
                onChange={(stitchTypeIsoCode) =>
                  onChange(updateSewingStep(project, spec.id, { stitchTypeIsoCode }, now()))
                }
              />
              <TextField
                label="Stitches per cm or inch"
                placeholder="e.g. 4–5 per cm"
                value={
                  measureDraft?.field === 'stitchesPerInchOrCm'
                    ? measureDraft.text
                    : (spec.stitchesPerInchOrCm.value ?? '')
                }
                isReadOnly={isReadOnly}
                onChange={(text) => {
                  setMeasureDraft({ field: 'stitchesPerInchOrCm', text });
                  onChange(setSewingMeasure(project, spec.id, 'stitchesPerInchOrCm', text, actorId, now()));
                }}
                onBlur={() => setMeasureDraft(null)}
              />
              <TextField
                label="Seam allowance"
                placeholder="e.g. 1.0 cm"
                value={measureDraft?.field === 'seamAllowance' ? measureDraft.text : (spec.seamAllowance.value ?? '')}
                isReadOnly={isReadOnly}
                onChange={(text) => {
                  setMeasureDraft({ field: 'seamAllowance', text });
                  onChange(setSewingMeasure(project, spec.id, 'seamAllowance', text, actorId, now()));
                }}
                onBlur={() => setMeasureDraft(null)}
              />
              <TextField
                label="Edge finish"
                placeholder="e.g. Overlock clean finish"
                value={spec.edgeFinish ?? ''}
                maxLength={140}
                isReadOnly={isReadOnly}
                onChange={(edgeFinish) => onChange(updateSewingStep(project, spec.id, { edgeFinish }, now()))}
              />
              <TextField
                label="Reinforcement detail"
                placeholder="e.g. Bar-tack at pocket corners"
                value={spec.reinforcementDetail ?? ''}
                maxLength={240}
                isReadOnly={isReadOnly}
                onChange={(reinforcementDetail) =>
                  onChange(updateSewingStep(project, spec.id, { reinforcementDetail }, now()))
                }
              />
              <TextField
                label="Thread specification"
                placeholder="e.g. 40/2 poly core-spun DTM"
                value={spec.threadSpec ?? ''}
                maxLength={160}
                isReadOnly={isReadOnly}
                onChange={(threadSpec) => onChange(updateSewingStep(project, spec.id, { threadSpec }, now()))}
              />
            </div>
            <TextField
              label="Workmanship note"
              multiline
              value={spec.workmanshipNote ?? ''}
              maxLength={500}
              isReadOnly={isReadOnly}
              onChange={(workmanshipNote) => onChange(updateSewingStep(project, spec.id, { workmanshipNote }, now()))}
            />
          </TechnicalDetailsDisclosure>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {!isReadOnly ? (
              <Button
                variant="quiet"
                onPress={() => {
                  onChange(removeSewingStep(project, spec.id, now()));
                  close();
                }}
              >
                {SEWING_STEP.remove(spec.operationCode)}
              </Button>
            ) : (
              <span />
            )}
            <Button variant="primary" onPress={close}>
              {SEWING_STEP.done}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

export function SewingTab({
  project,
  isReadOnly,
  actorId,
  onChange,
  highlightedEntityId,
  onClearHighlight,
}: SewingTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const editing = project.constructionSpecs.find((s) => s.id === editingId) ?? null;

  return (
    <section aria-labelledby="sewing-ops-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
      <StatusMessage message={status} tone="info" visuallyHidden />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="sewing-ops-title" className="text-body font-bold">
            {SEWING_STEP.sewingTitle} ({project.constructionSpecs.length})
          </h3>
          <p className="text-label text-muted">{SEWING_STEP.sewingHelp}</p>
        </div>
        {!isReadOnly && (
          <Button
            size="small"
            onPress={() => {
              const { project: next, created } = addSewingStep(project, actorId, now());
              onChange(next);
              setEditingId(created.id);
              setStatus(`Added ${created.operationCode}.`);
            }}
          >
            {SEWING_STEP.addSewing}
          </Button>
        )}
      </div>

      {project.constructionSpecs.length === 0 ? (
        <p className="text-label text-muted">{SEWING_STEP.noSewing}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {project.constructionSpecs.map((spec) => {
            const stitch = formatStitchLabel(spec.stitchTypeIsoCode);
            const density = spec.stitchesPerInchOrCm.value || 'Density not set';
            const allowance = spec.seamAllowance.value || 'Allowance not set';
            return (
              <li
                key={spec.id}
                data-entity-id={spec.id}
                tabIndex={-1}
                data-validation-highlight={highlightedEntityId === spec.id ? 'true' : undefined}
                onBlur={(e) => {
                  if (highlightedEntityId === spec.id && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    onClearHighlight?.();
                  }
                }}
                className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  highlightedEntityId === spec.id ? VALIDATION_HIGHLIGHT_RING : ''
                }`}
              >
                <div className="flex flex-col gap-1">
                  <p className="font-semibold text-body [overflow-wrap:anywhere]">
                    <span className="font-mono">{spec.operationCode}</span> · {spec.areaOrSeam}
                  </p>
                  <p className="text-label text-text [overflow-wrap:anywhere]">{stitch}</p>
                  <p className="text-label text-muted [overflow-wrap:anywhere]">
                    {density} · {allowance}
                  </p>
                </div>
                <div className="flex justify-end">
                  <Button size="small" onPress={() => setEditingId(spec.id)}>
                    {SEWING_STEP.edit(spec.operationCode)}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <SewingSheet
        project={project}
        spec={editing}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onClose={() => setEditingId(null)}
      />
    </section>
  );
}
