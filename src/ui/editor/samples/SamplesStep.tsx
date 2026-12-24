import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FactoryComment } from '../../../domain/factoryCommentSchemas';
import type { PortalLanguageCode } from '../../../domain/factoryTranslation';
import {
  applySampleRoundChanges,
  BULK_RELEASE_LABELS,
  baseSizeCode,
  bulkReleaseStatus,
  formatRoundSizes,
  roundSizeCodes,
  sortedSampleRounds,
} from '../../../domain/sampleEngine';
import {
  SAMPLE_STAGE_LABELS,
  type SampleRound,
  type SampleStage,
  SampleStageSchema,
} from '../../../domain/sampleSchemas';
import type { TechPackProject, WorkspaceRole } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { blobToBase64 } from '../../../services/browserUpload';
import { Button } from '../../components/Button';
import { Select, SelectItem } from '../../components/Select';
import { SAMPLES_STEP } from '../../copy/terms';
import { FactoryCommentsSection } from './FactoryCommentsSection';
import { RoundDetailsSheet } from './RoundDetailsSheet';
import { SampleProgressionTable } from './SampleProgressionTable';
import { SampleRoundCard } from './SampleRoundCard';
import {
  addFitComment,
  removeFitComment,
  removeSampleRound,
  startSampleRound,
  updateFitComment,
  updateRoundMeasurement,
  updateRoundSizeMeasurement,
  updateSampleRound,
} from './sampleChanges';
import { ThreeDSection } from './ThreeDSection';

export type SamplesStepProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  canPostLiveFactoryComments?: boolean;
  canReplyFactoryComments?: boolean;
  actor: { userId: string; displayName: string; role: WorkspaceRole };
  view?: 'simple' | 'expert';
  portalLanguage?: PortalLanguageCode;
  onPortalLanguageChange?: (lang: PortalLanguageCode) => void;
  onFactoryCommentUpdated?: (comment: FactoryComment) => void;
  onNavigateToPom?: (pomId: string) => void;
  focusCommentId?: string | null;
  commentFocusRequest?: number;
  onChange(next: TechPackProject): void;
};

const MAX_PHOTO_EDGE = 2000;
const now = () => new Date().toISOString();

function todayIso(): string {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/** Shrinks phone photos to a JPEG no larger than 2,000 px on the long edge so they fit the 5 MB cap. */
async function photoToJpegBase64(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot prepare the photo.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('This browser cannot prepare the photo.');
  return blobToBase64(blob);
}

/**
 * Step 7, Samples and fit, factory comments and 3D (Plan 3, Task 9).
 * Each sample round is a card with a step-by-step measurer beside the spec,
 * out-of-range status in plain words, and a preview Dialog before applying agreed changes.
 */
export function SamplesStep({
  project,
  isReadOnly,
  canPostLiveFactoryComments,
  canReplyFactoryComments,
  actor,
  portalLanguage,
  onPortalLanguageChange,
  onFactoryCommentUpdated,
  onNavigateToPom,
  focusCommentId,
  commentFocusRequest,
  onChange,
}: SamplesStepProps) {
  const rounds = useMemo(() => sortedSampleRounds(project), [project]);
  const base = baseSizeCode(project);
  const allSizeCodes = useMemo(() => project.sizeSystem.sizes.map((s) => s.code), [project.sizeSystem.sizes]);
  const [stage, setStage] = useState<SampleStage>(rounds.length === 0 ? 'proto' : 'fit');
  const [sizeCode, setSizeCode] = useState(base ?? project.sizeSystem.sizes[0]?.code ?? '');
  const [selectedSizes, setSelectedSizes] = useState<string[]>(allSizeCodes);
  const [openRoundId, setOpenRoundId] = useState<string | null>(rounds[rounds.length - 1]?.id ?? null);
  const [roundsView, setRoundsView] = useState<'cards' | 'progression'>('cards');
  const [detailsRoundId, setDetailsRoundId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  const isMultiSizeStage = stage === 'size_set';
  const effectiveSelectedSizes = useMemo(
    () => selectedSizes.filter((code) => allSizeCodes.includes(code)),
    [selectedSizes, allSizeCodes],
  );

  const release = useMemo(() => bulkReleaseStatus(project), [project]);
  const showReleaseBanner =
    release.status !== 'no_pp_sample' || (project.compliance?.productionOrders ?? []).length > 0;
  const detailsRound = rounds.find((r) => r.id === detailsRoundId) ?? null;

  const handleStageChange = (nextStage: SampleStage) => {
    setStage(nextStage);
    if (nextStage === 'size_set') {
      setSelectedSizes(allSizeCodes);
    }
  };

  const toggleSizeSelection = (code: string) => {
    setSelectedSizes((prev) => {
      const valid = prev.filter((c) => allSizeCodes.includes(c));
      if (valid.includes(code)) {
        return valid.filter((c) => c !== code);
      }
      return allSizeCodes.filter((c) => c === code || valid.includes(c));
    });
  };

  const handleStartRound = () => {
    try {
      const targetSizes = isMultiSizeStage
        ? effectiveSelectedSizes
        : [sizeCode || base || project.sizeSystem.sizes[0]?.code || ''].filter(Boolean);
      const { project: next, created } = startSampleRound(
        project,
        {
          stage,
          sizeCode: targetSizes[0],
          sizeCodes: targetSizes,
          factoryName: rounds[rounds.length - 1]?.factoryName ?? '',
          requestedOn: todayIso(),
        },
        actor.userId,
        now(),
      );
      onChange(next);
      setOpenRoundId(created.id);
      setRoundsView('cards');
      setMessage({
        tone: 'ok',
        text: `Round ${created.roundNumber} started for ${formatRoundSizes(created)}. Type or paste the measured values below.`,
      });
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The round could not be started.',
      });
    }
  };

  const handleApplyRound = (round: SampleRound) => {
    try {
      const result = applySampleRoundChanges(project, round.id, actor.userId);
      onChange(result.project);
      const appliedText =
        result.applied.length === 0
          ? 'No measurement changes were waiting.'
          : `Updated ${result.applied
              .map((c) => `${c.pomCode} (${c.sizeCode}: ${c.fromValue ?? '—'} → ${c.toValue} ${c.unit})`)
              .join(', ')}.`;
      const skippedText =
        result.skipped.length === 0
          ? ''
          : ` Not applied: ${result.skipped
              .map((s) => `${s.pomCode}${s.sizeCode ? ` (${s.sizeCode})` : ''} (${s.reason})`)
              .join(', ')}.`;
      setMessage({
        tone: result.skipped.length ? 'error' : 'ok',
        text: `${appliedText}${skippedText} Save the pack to keep these changes.`,
      });
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The changes could not be applied.',
      });
    }
  };

  const handleUploadPhotos = async (files: FileList | null, target: { roundId: string; commentId?: string }) => {
    if (!files || files.length === 0) return;
    setUploading(target.commentId ?? target.roundId);
    setMessage(null);
    const uploadedIds: string[] = [];
    try {
      for (const file of Array.from(files)) {
        const contentBase64OrUtf8 = await photoToJpegBase64(file);
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'sample-photo';
        const { asset } = await techPackApiClient.uploadProjectAsset(project.id, {
          fileName: `${baseName}.jpg`,
          mimeType: 'image/jpeg',
          contentBase64OrUtf8,
          encoding: 'base64',
          assetCategory: 'reference_image',
          isSubmissionShared: true,
        });
        uploadedIds.push(asset.id);
      }
      onChange(
        updateSampleRound(
          project,
          target.roundId,
          (round) =>
            target.commentId
              ? {
                  ...round,
                  comments: round.comments.map((c) =>
                    c.id === target.commentId ? { ...c, photoAssetIds: [...c.photoAssetIds, ...uploadedIds] } : c,
                  ),
                }
              : { ...round, photoAssetIds: [...round.photoAssetIds, ...uploadedIds] },
          now(),
        ),
      );
      setMessage({
        tone: 'ok',
        text: `Added ${uploadedIds.length} photo${uploadedIds.length === 1 ? '' : 's'}. Save the pack to keep them.`,
      });
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The photo could not be uploaded.',
      });
    } finally {
      setUploading(null);
    }
  };

  const newestFirst = [...rounds].reverse();
  const nonCancelledCount = useMemo(() => rounds.filter((round) => round.decision !== 'cancelled').length, [rounds]);
  const canShowProgression = nonCancelledCount >= 2;
  const activeRoundsView = canShowProgression ? roundsView : 'cards';

  return (
    <div className="flex flex-col gap-8" data-testid="samples-step">
      {/* Bulk release status banner */}
      {showReleaseBanner && (
        <p
          data-testid="bulk-release-status"
          className={`rounded-card bg-wash p-4 text-label ${
            release.status === 'released' ? 'text-accent' : 'text-text'
          }`}
        >
          <strong>{BULK_RELEASE_LABELS[release.status]}.</strong>
          {release.openItems.length > 0 && ` Open: ${release.openItems.join(', ')}.`}
          {release.topApproved && ' Top-of-production sample approved.'}
        </p>
      )}

      {/* 1. Sample rounds */}
      <section
        aria-labelledby="samples-rounds-title"
        data-testid="sample-rounds-panel"
        className="flex flex-col gap-5 rounded-card bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h3 id="samples-rounds-title" className="text-body font-bold">
              {SAMPLES_STEP.roundsTitle} ({rounds.length})
            </h3>
            <p className="text-label text-muted">{SAMPLES_STEP.roundsHelp}</p>
          </div>
          {canShowProgression && (
            <fieldset
              aria-label="Sample view mode"
              data-testid="sample-rounds-view-toggle"
              className="m-0 inline-flex flex-wrap items-center gap-1 rounded-button border-0 bg-wash p-1"
            >
              <button
                type="button"
                aria-pressed={activeRoundsView === 'cards'}
                data-testid="sample-view-cards"
                onClick={() => setRoundsView('cards')}
                className={`min-h-11 cursor-pointer rounded-button px-3.5 text-compact outline-hidden transition-colors focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  activeRoundsView === 'cards' ? 'bg-raised font-semibold text-text' : 'text-muted hover:text-text'
                }`}
              >
                {SAMPLES_STEP.roundCardsView}
              </button>
              <button
                type="button"
                aria-pressed={activeRoundsView === 'progression'}
                data-testid="sample-view-progression"
                onClick={() => setRoundsView('progression')}
                className={`min-h-11 cursor-pointer rounded-button px-3.5 text-compact outline-hidden transition-colors focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  activeRoundsView === 'progression'
                    ? 'bg-raised font-semibold text-text'
                    : 'text-muted hover:text-text'
                }`}
              >
                {SAMPLES_STEP.roundProgressionView}
              </button>
            </fieldset>
          )}
        </div>

        {!isReadOnly && (
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
            <Select
              label="Sample type"
              value={stage}
              onChange={(key) => {
                if (key !== null) handleStageChange(SampleStageSchema.parse(String(key)));
              }}
            >
              {SampleStageSchema.options.map((option) => (
                <SelectItem key={option} id={option}>
                  {SAMPLE_STAGE_LABELS[option]}
                </SelectItem>
              ))}
            </Select>

            {isMultiSizeStage ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-label font-semibold text-text">
                    Sizes measured ({effectiveSelectedSizes.length})
                  </span>
                  {effectiveSelectedSizes.length < allSizeCodes.length && (
                    <button
                      type="button"
                      onClick={() => setSelectedSizes(allSizeCodes)}
                      className="cursor-pointer text-meta font-semibold text-accent underline"
                    >
                      Select all
                    </button>
                  )}
                </div>
                <fieldset
                  aria-label="Sizes measured"
                  data-testid="size-set-selector"
                  className="m-0 flex min-h-11 min-w-0 flex-wrap items-center gap-1.5 rounded-button border border-line-control bg-raised p-1.5"
                >
                  {project.sizeSystem.sizes.map((size) => {
                    const checked = effectiveSelectedSizes.includes(size.code);
                    return (
                      <button
                        key={size.id}
                        type="button"
                        aria-pressed={checked}
                        data-testid={`size-toggle-${size.code}`}
                        onClick={() => toggleSizeSelection(size.code)}
                        className={`min-h-11 min-w-11 cursor-pointer rounded-button px-2.5 font-mono text-compact font-semibold outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                          checked ? 'bg-accent text-on-accent' : 'bg-wash text-muted hover:text-text'
                        }`}
                      >
                        {size.code}
                      </button>
                    );
                  })}
                </fieldset>
              </div>
            ) : (
              <Select
                label="Size measured"
                value={sizeCode}
                onChange={(key) => {
                  if (key !== null) setSizeCode(String(key));
                }}
              >
                {project.sizeSystem.sizes.map((size) => (
                  <SelectItem key={size.id} id={size.code}>
                    {`${size.code}${size.isBaseSize ? ' (starting size)' : ''}`}
                  </SelectItem>
                ))}
              </Select>
            )}

            <div>
              <Button
                isDisabled={
                  (isMultiSizeStage ? effectiveSelectedSizes.length === 0 : !sizeCode) ||
                  project.pointsOfMeasure.length === 0
                }
                onPress={handleStartRound}
              >
                <Plus className="size-4" aria-hidden />
                {SAMPLES_STEP.startRound}
              </Button>
            </div>
          </div>
        )}

        {project.pointsOfMeasure.length === 0 && (
          <p className="text-label text-danger">{SAMPLES_STEP.needMeasurements}</p>
        )}

        <div role="status" aria-live="polite">
          {message && (
            <p className={`rounded-card bg-wash p-3 text-label ${message.tone === 'ok' ? 'text-text' : 'text-danger'}`}>
              {message.text}
            </p>
          )}
        </div>

        {newestFirst.length === 0 ? (
          <p className="text-label text-muted">{SAMPLES_STEP.noRounds}</p>
        ) : activeRoundsView === 'progression' ? (
          <SampleProgressionTable
            project={project}
            onSelectRound={(roundId) => {
              setRoundsView('cards');
              setOpenRoundId(roundId);
            }}
          />
        ) : (
          <ol className="flex flex-col gap-4" reversed>
            {newestFirst.map((round) => {
              const targetSizes = roundSizeCodes(round);
              const previous = newestFirst.find(
                (entry) =>
                  entry.roundNumber < round.roundNumber &&
                  entry.decision !== 'cancelled' &&
                  roundSizeCodes(entry).some((sz) => targetSizes.includes(sz)),
              );
              return (
                <li key={round.id}>
                  <SampleRoundCard
                    round={round}
                    previous={previous}
                    project={project}
                    isReadOnly={isReadOnly}
                    isOpen={openRoundId === round.id}
                    uploading={uploading}
                    onToggleOpen={() => setOpenRoundId(openRoundId === round.id ? null : round.id)}
                    onOpenDetails={() => setDetailsRoundId(round.id)}
                    onUpdate={(change) => onChange(updateSampleRound(project, round.id, change, now()))}
                    onUpdateMeasurement={(pomId, patch) =>
                      onChange(updateRoundMeasurement(project, round.id, pomId, patch, now()))
                    }
                    onUpdateSizeMeasurement={(pomId, targetSize, patch) =>
                      onChange(updateRoundSizeMeasurement(project, round.id, pomId, targetSize, patch, now()))
                    }
                    onAddComment={(draft) => onChange(addFitComment(project, round.id, draft, now()))}
                    onUpdateComment={(commentId, patch) =>
                      onChange(updateFitComment(project, round.id, commentId, patch, now()))
                    }
                    onRemoveComment={(commentId) => onChange(removeFitComment(project, round.id, commentId, now()))}
                    onUploadPhotos={(files, commentId) => handleUploadPhotos(files, { roundId: round.id, commentId })}
                    onConfirmApply={() => handleApplyRound(round)}
                  />
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {/* 2. Factory comments */}
      <FactoryCommentsSection
        project={project}
        isReadOnly={isReadOnly}
        canPostLiveFactoryComments={canPostLiveFactoryComments}
        canReplyFactoryComments={canReplyFactoryComments}
        actorId={actor.userId}
        actorRole={actor.role}
        portalLanguage={portalLanguage}
        onPortalLanguageChange={onPortalLanguageChange}
        onFactoryCommentUpdated={onFactoryCommentUpdated}
        onNavigateToPom={onNavigateToPom}
        focusCommentId={focusCommentId}
        commentFocusRequest={commentFocusRequest}
        onChange={onChange}
      />

      {/* 3. 3D files */}
      <ThreeDSection project={project} isReadOnly={isReadOnly} actorId={actor.userId} onChange={onChange} />

      {/* Round details drawer */}
      <RoundDetailsSheet
        isOpen={detailsRound !== null}
        onOpenChange={(open) => {
          if (!open) setDetailsRoundId(null);
        }}
        round={detailsRound}
        project={project}
        isReadOnly={isReadOnly}
        uploading={uploading}
        onUpdate={(change) => {
          if (!detailsRound) return;
          onChange(updateSampleRound(project, detailsRound.id, change, now()));
        }}
        onUploadPhotos={(files) => {
          if (!detailsRound) return;
          handleUploadPhotos(files, { roundId: detailsRound.id });
        }}
        onRemove={() => {
          if (!detailsRound) return;
          onChange(removeSampleRound(project, detailsRound.id, now()));
          setMessage({ tone: 'ok', text: `Round ${detailsRound.roundNumber} removed.` });
        }}
      />
    </div>
  );
}
