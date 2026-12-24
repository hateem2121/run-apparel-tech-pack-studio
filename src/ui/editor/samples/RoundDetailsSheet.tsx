import { Camera, MapPin, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { formatRoundSizes } from '../../../domain/sampleEngine';
import {
  SAMPLE_DECISION_LABELS,
  SAMPLE_STAGE_LABELS,
  type SampleDecision,
  SampleDecisionSchema,
  type SampleRound,
  SIGN_OFF_AREA_LABELS,
  SIGN_OFF_AREAS,
} from '../../../domain/sampleSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { SAMPLES_STEP } from '../../copy/terms';
import { PhotoMarkupDialog } from './PhotoMarkupDialog';
import { setPhotoAnnotations } from './sampleChanges';

export type RoundDetailsSheetProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  round: SampleRound | null;
  project: TechPackProject;
  isReadOnly: boolean;
  uploading: string | null;
  onUpdate(change: (round: SampleRound) => SampleRound): void;
  onUploadPhotos(files: FileList | null): void;
  onRemove(): void;
};

const DATE_FIELDS = [
  ['requestedOn', 'Requested on'],
  ['dueOn', 'Due on'],
  ['receivedOn', 'Received on'],
  ['reviewedOn', 'Reviewed on'],
] as const;

const SIGN_OFF_OPTIONS = [
  ['pending', 'Not checked'],
  ['ok', 'OK'],
  ['not_ok', 'Not OK'],
  ['not_applicable', 'Not applicable'],
] as const;

export function RoundDetailsSheet({
  isOpen,
  onOpenChange,
  round,
  project,
  isReadOnly,
  uploading,
  onUpdate,
  onUploadPhotos,
  onRemove,
}: RoundDetailsSheetProps) {
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [markupAssetId, setMarkupAssetId] = useState<string | null>(null);
  const activeRound = useLastNonNull(round);

  const safeUpdate = (change: (current: SampleRound) => SampleRound) => {
    if (!isOpen || !round) return;
    onUpdate(change);
  };
  const safeUploadPhotos = (files: FileList | null) => {
    if (!isOpen || !round) return;
    onUploadPhotos(files);
  };
  const safeRemove = () => {
    if (!isOpen || !round) return;
    onRemove();
  };

  const decided = activeRound ? activeRound.decision !== 'pending' : false;
  const showSignOff = activeRound
    ? activeRound.stage === 'pre_production' || activeRound.stage === 'top_of_production'
    : false;
  const markupIdx = activeRound && markupAssetId ? activeRound.photoAssetIds.indexOf(markupAssetId) : -1;

  return (
    <Sheet
      isOpen={isOpen && Boolean(round)}
      onOpenChange={onOpenChange}
      title={
        activeRound
          ? `Round ${activeRound.roundNumber}: ${activeRound.label || SAMPLE_STAGE_LABELS[activeRound.stage]} (${formatRoundSizes(activeRound)})`
          : ''
      }
    >
      {activeRound && (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {DATE_FIELDS.map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">{label}</span>
                <input
                  type="date"
                  disabled={isReadOnly}
                  value={activeRound[key] ?? ''}
                  onChange={(e) => safeUpdate((cur) => ({ ...cur, [key]: e.target.value || undefined }))}
                  className="min-h-11 rounded-button border border-line-control bg-raised px-3 text-body text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:opacity-50"
                />
              </label>
            ))}
          </div>
          <TextField
            label="Factory or sample room"
            value={activeRound.factoryName}
            isReadOnly={isReadOnly}
            onChange={(factoryName) => safeUpdate((cur) => ({ ...cur, factoryName: factoryName.slice(0, 120) }))}
          />

          <Select
            label="Colour option"
            value={activeRound.colorwayId ?? '__none'}
            isDisabled={isReadOnly}
            onChange={(key) => {
              if (key === null) return;
              safeUpdate((cur) => ({ ...cur, colorwayId: key === '__none' ? undefined : String(key) }));
            }}
          >
            <SelectItem id="__none">Not stated</SelectItem>
            {project.colorways.map((entry) => (
              <SelectItem key={entry.id} id={entry.id}>
                {`${entry.code} ${entry.name}`}
              </SelectItem>
            ))}
          </Select>

          <TextField
            label="Fit model or form"
            value={activeRound.fitModel}
            isReadOnly={isReadOnly}
            onChange={(fitModel) => safeUpdate((cur) => ({ ...cur, fitModel: fitModel.slice(0, 120) }))}
          />

          <TextField
            label="Fabric used (if different from spec)"
            value={activeRound.fabricUsed}
            isReadOnly={isReadOnly}
            onChange={(fabricUsed) => safeUpdate((cur) => ({ ...cur, fabricUsed: fabricUsed.slice(0, 200) }))}
          />

          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-body font-bold">Sample photos ({activeRound.photoAssetIds.length})</h4>
              {!isReadOnly && (
                <>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      safeUploadPhotos(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <Button isDisabled={uploading !== null} onPress={() => photoInputRef.current?.click()}>
                    <Camera className="size-4" aria-hidden />
                    {uploading === activeRound.id ? 'Uploading…' : 'Add photos'}
                  </Button>
                </>
              )}
            </div>
            {activeRound.photoAssetIds.length === 0 ? (
              <p className="text-label text-muted">No sample photos uploaded yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {activeRound.photoAssetIds.map((assetId, idx) => {
                  const count = activeRound.photoAnnotations?.[assetId]?.length ?? 0;
                  return (
                    <li key={assetId} className="flex flex-col items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setMarkupAssetId(assetId)}
                        aria-label={`Markup Round ${activeRound.roundNumber} photo ${idx + 1}${count > 0 ? ` (${count} callouts)` : ''}`}
                        className="group relative block cursor-pointer overflow-hidden rounded-button bg-raised outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                      >
                        <img
                          src={`/api/v1/assets/${encodeURIComponent(assetId)}/download`}
                          alt={`Round ${activeRound.roundNumber}, sample view ${idx + 1}`}
                          loading="lazy"
                          className="size-20 object-cover transition-opacity group-hover:opacity-85"
                        />
                        {count > 0 && (
                          <span
                            data-testid={`round-photo-badge-${assetId}`}
                            className="absolute right-1 top-1 inline-flex items-center gap-0.5 rounded-full bg-markup-pin px-1.5 py-0.5 font-mono text-micro font-bold text-on-markup shadow"
                          >
                            <MapPin className="size-3" aria-hidden />
                            {count}
                          </span>
                        )}
                      </button>
                      {!isReadOnly && (
                        <Button
                          variant="link"
                          size="small"
                          aria-label={`Remove Round ${activeRound.roundNumber} photo ${idx + 1}`}
                          onPress={() =>
                            safeUpdate((cur) => ({
                              ...cur,
                              photoAssetIds: cur.photoAssetIds.filter((id) => id !== assetId),
                              photoAnnotations: setPhotoAnnotations(cur.photoAnnotations, assetId, []),
                            }))
                          }
                          className="text-danger"
                        >
                          Remove
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {markupAssetId && (
            <PhotoMarkupDialog
              isOpen={markupAssetId !== null}
              onOpenChange={(open) => {
                if (!open) setMarkupAssetId(null);
              }}
              assetId={markupAssetId}
              title={`Round ${activeRound.roundNumber} photo ${markupIdx >= 0 ? markupIdx + 1 : ''} markup`}
              annotations={activeRound.photoAnnotations?.[markupAssetId] ?? []}
              isReadOnly={isReadOnly}
              onSave={(next) =>
                safeUpdate((cur) => ({
                  ...cur,
                  photoAnnotations: setPhotoAnnotations(cur.photoAnnotations, markupAssetId, next),
                }))
              }
            />
          )}

          {showSignOff && (
            <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
              <h4 className="text-body font-bold">Sign-off against the pack</h4>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {SIGN_OFF_AREAS.map((area) => (
                  <Select
                    key={area}
                    label={SIGN_OFF_AREA_LABELS[area]}
                    value={activeRound.signOff?.[area] ?? 'pending'}
                    isDisabled={isReadOnly}
                    onChange={(key) => {
                      if (key === null) return;
                      safeUpdate((cur) => ({
                        ...cur,
                        signOff: {
                          ...(cur.signOff ?? {}),
                          [area]: String(key) as 'pending' | 'ok' | 'not_ok' | 'not_applicable',
                        },
                      }));
                    }}
                  >
                    {SIGN_OFF_OPTIONS.map(([val, text]) => (
                      <SelectItem key={val} id={val}>
                        {text}
                      </SelectItem>
                    ))}
                  </Select>
                ))}
              </div>
              {activeRound.signOffHistory.length > 0 && (
                <ol
                  className="flex flex-col gap-1 text-meta text-muted"
                  aria-label={`Sign-off history for round ${activeRound.roundNumber}`}
                >
                  {(() => {
                    const seen = new Map<string, number>();
                    return activeRound.signOffHistory.map((ev) => {
                      const base = `${ev.at}-${ev.area}-${ev.state}`;
                      const n = seen.get(base) ?? 0;
                      seen.set(base, n + 1);
                      return (
                        <li key={n === 0 ? base : `${base}-${n}`}>
                          {SIGN_OFF_AREA_LABELS[ev.area as keyof typeof SIGN_OFF_AREA_LABELS] ?? ev.area}:{' '}
                          {ev.state.replace('_', ' ')}, {ev.byName}, {ev.at.slice(0, 10)}
                        </li>
                      );
                    });
                  })()}
                </ol>
              )}
            </div>
          )}

          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <h4 className="text-body font-bold">Round decision</h4>
            <Select
              label="Round decision"
              value={activeRound.decision}
              isDisabled={isReadOnly}
              onChange={(key) => {
                if (key === null) return;
                safeUpdate((cur) => ({ ...cur, decision: SampleDecisionSchema.parse(String(key)) as SampleDecision }));
              }}
            >
              {SampleDecisionSchema.options.map((option) => (
                <SelectItem
                  key={option}
                  id={option}
                  isDisabled={option === 'pending' && activeRound.decisionHistory.length > 0}
                >
                  {SAMPLE_DECISION_LABELS[option]}
                </SelectItem>
              ))}
            </Select>
            <TextField
              label="Decision note"
              multiline
              value={activeRound.decisionNote}
              isReadOnly={isReadOnly}
              onChange={(decisionNote) => safeUpdate((cur) => ({ ...cur, decisionNote: decisionNote.slice(0, 600) }))}
            />
            {activeRound.decisionHistory.length > 0 && (
              <ol
                className="flex flex-col gap-1 text-meta text-muted"
                aria-label={`Decision history for round ${activeRound.roundNumber}`}
              >
                {(() => {
                  const seen = new Map<string, number>();
                  return activeRound.decisionHistory.map((ev) => {
                    const base = `${ev.at}-${ev.decision}-${ev.byName}`;
                    const n = seen.get(base) ?? 0;
                    seen.set(base, n + 1);
                    return (
                      <li key={n === 0 ? base : `${base}-${n}`}>
                        {SAMPLE_DECISION_LABELS[ev.decision]}: {ev.byName}, {ev.at.slice(0, 10)}
                        {ev.note ? ` (${ev.note})` : ''}
                      </li>
                    );
                  });
                })()}
              </ol>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {!isReadOnly && !decided ? (
              <Button
                variant="quiet"
                className="text-danger"
                onPress={() => {
                  safeRemove();
                  onOpenChange(false);
                }}
              >
                <Trash2 className="size-4" aria-hidden />
                Remove this round
              </Button>
            ) : (
              <span />
            )}
            <Button variant="primary" onPress={() => onOpenChange(false)}>
              {SAMPLES_STEP.done}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
