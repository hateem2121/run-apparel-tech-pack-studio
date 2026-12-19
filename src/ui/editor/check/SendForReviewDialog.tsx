import { CheckCircle2, Download, Eye, FileText, Lock, Paperclip } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Key } from 'react-aria-components';
import { useMediaQuery } from '../../../components/useMediaQuery';
import type { ProjectAssetRecord, TechPackProject } from '../../../domain/schemas';
import type {
  EnrichedSubmissionSummary,
  SubmissionFrozenAsset,
} from '../../../domain/submissionWorkflowSchemas';
import type { ValidationReadinessReport } from '../../../domain/validationEngine';
import { ApiRequestError, techPackApiClient } from '../../../services/apiClient';
import { downloadBase64File } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { CheckboxGroup, CheckboxRow } from '../../components/CheckboxRow';
import { Dialog } from '../../components/Dialog';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StepFlow, type FlowStep } from '../../components/StepFlow';
import { TextField } from '../../components/TextField';
import { CHECK_SEND } from '../../copy/terms';
import {
  factoryApprovalLabel,
  findingStepName,
  REQUESTED_REVIEW_AREAS,
  severityLabel,
  severityTone,
  submissionStateShortLabel,
  translateRemediationHint,
} from './checkHelpers';
import { SubmittedReadingCopyAction } from './SubmittedReadingCopyAction';

interface CommittedReceiptState {
  submission: EnrichedSubmissionSummary;
  frozenAssets: SubmissionFrozenAsset[];
  supersededSubmissionIds: string[];
  notificationWarning: string | null;
}

export interface SendForReviewDialogProps {
  isOpen: boolean;
  onClose(): void;
  project: TechPackProject;
  submissions: EnrichedSubmissionSummary[];
  projectAssets: ProjectAssetRecord[];
  validationReport: ValidationReadinessReport;
  draftSaved: boolean;
  isSavingDraft: boolean;
  onSaveWorkingDraft(): Promise<boolean>;
  onOpenPdfPublisher?: () => void;
  onCommitted(
    receipt: CommittedReceiptState,
    updatedSubmissions: EnrichedSubmissionSummary[],
  ): Promise<void> | void;
  onInspectSubmission(submissionId: string): void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

/**
 * Five-step Send for review flow on Paper & Ink StepFlow inside a Sheet on phones
 * and a wide Dialog on larger screens (Plan 4, Task 5).
 */
export function SendForReviewDialog(props: SendForReviewDialogProps) {
  const { isOpen, onClose } = props;
  const phone = useMediaQuery('(max-width: 639px)');
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };

  if (!isOpen) return null;

  const body = (close: () => void) => <SendForReviewSteps {...props} onDone={close} />;

  return phone ? (
    <Sheet title={CHECK_SEND.sendAction} width="wide" isOpen={isOpen} onOpenChange={onOpenChange}>
      {body}
    </Sheet>
  ) : (
    <Dialog
      title={CHECK_SEND.sendAction}
      size="wide"
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
    >
      {body}
    </Dialog>
  );
}

function SendForReviewSteps({
  project,
  submissions,
  projectAssets,
  validationReport,
  draftSaved,
  isSavingDraft,
  onSaveWorkingDraft,
  onOpenPdfPublisher,
  onCommitted,
  onInspectSubmission,
  onStatusMessage,
  onDone,
}: SendForReviewDialogProps & { onDone(): void }) {
  const nextSeq = (submissions[0]?.submissionSequence ?? 0) + 1;
  const sharedAssets = useMemo(
    () => projectAssets.filter(asset => asset.isSubmissionShared),
    [projectAssets],
  );
  const privateAssets = useMemo(
    () => projectAssets.filter(asset => !asset.isSubmissionShared),
    [projectAssets],
  );

  const [stepKey, setStepKey] = useState<Key>('check');
  const [subTitle, setSubTitle] = useState(
    () => `${project.style.styleCode} — Submission #${nextSeq} (Rev ${project.revisionNumber})`,
  );
  const [customerNotes, setCustomerNotes] = useState('');
  const [devQuestions, setDevQuestions] = useState('');
  const [selectedReviewAreas, setSelectedReviewAreas] = useState<string[]>([]);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>(() =>
    sharedAssets.map(asset => asset.id),
  );
  const attachmentPicksChanged = useRef(false);
  const [previousSubmissionId, setPreviousSubmissionId] = useState<string>(
    () => submissions[0]?.id ?? '',
  );
  const [confirmedByUser, setConfirmedByUser] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [committedReceipt, setCommittedReceipt] = useState<CommittedReceiptState | null>(null);
  const committedRef = useRef(false);
  const [idempotencyKey] = useState(
    () => `subwiz_${project.id}_rev${project.revisionNumber}_${Date.now()}`,
  );

  useEffect(() => {
    if (!draftSaved) setConfirmedByUser(false);
  }, [draftSaved]);

  useEffect(() => {
    const sharedIds = sharedAssets.map(asset => asset.id);
    setSelectedAssetIds(current =>
      attachmentPicksChanged.current
        ? current.filter(id => sharedIds.includes(id))
        : sharedIds,
    );
  }, [sharedAssets]);

  const metrics = useMemo(() => {
    const unverifiedPomCount = project.pointsOfMeasure.filter(
      p => p.baseSizeValue.verificationStatus === 'unverified',
    ).length;
    const unverifiedBomCount = project.bomEntries.filter(
      b => b.consumptionPerUnit.verificationStatus === 'unverified',
    ).length;
    const baseSizeCode =
      project.sizeSystem.sizes.find(s => s.isBaseSize)?.code ??
      project.sizeSystem.sizes[0]?.code ??
      'M';
    return { unverifiedPomCount, unverifiedBomCount, baseSizeCode };
  }, [project]);

  const commitSubmission = async (): Promise<boolean> => {
    if (isSubmitting) return false;
    if (!draftSaved) {
      setSubmitError('Save the pack first so your latest edits are included.');
      return false;
    }
    if (!confirmedByUser) {
      setSubmitError('Tick the confirmation box before sending.');
      return false;
    }
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const res = await techPackApiClient.createReliableSubmission(project.id, {
        title: subTitle.trim(),
        customerNotes: customerNotes.trim(),
        developmentQuestions: devQuestions.trim(),
        requestedReviewAreas: selectedReviewAreas,
        expectedRevision: project.revisionNumber,
        expectedUpdatedAt: project.updatedAt,
        previousSubmissionId: previousSubmissionId || null,
        selectedAssetIds,
        includeSubmissionPdf: true,
        confirmedByUser: true,
        idempotencyKey,
      });

      const receipt: CommittedReceiptState = {
        submission: res.submission,
        frozenAssets: res.frozenAssets,
        supersededSubmissionIds: res.supersededSubmissionIds,
        notificationWarning: res.notificationWarning,
      };
      committedRef.current = true;
      setCommittedReceipt(receipt);
      setStepKey('receipt');
      onStatusMessage?.(
        'success',
        `Sent Submission #${res.submission.submissionSequence} (Rev ${res.submission.submittedRevision}) to RUN APPAREL.`,
      );
      try {
        await onCommitted(receipt, res.submissions);
      } catch {
        onStatusMessage?.(
          'error',
          'Your submission was received. Refresh the pack to see its latest status.',
        );
      }
      return true;
    } catch (err) {
      const msg =
        err instanceof ApiRequestError
          ? err.message
          : 'We could not confirm that your pack was sent. Try again.';
      setSubmitError(msg);
      onStatusMessage?.('error', msg);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const downloadSubmittedPdf = async (submissionId: string) => {
    try {
      const res = await techPackApiClient.fetchSubmittedPdfJson(submissionId);
      downloadBase64File(res.pdfBase64, 'application/pdf', res.fileName);
      onStatusMessage?.('success', `Downloaded submitted PDF (${res.fileName}).`);
    } catch (err) {
      onStatusMessage?.(
        'error',
        err instanceof Error ? err.message : 'We could not download the submitted PDF.',
      );
    }
  };

  const locked = committedReceipt !== null;

  const steps: FlowStep[] = [
    {
      id: 'check',
      title: CHECK_SEND.stepCheck,
      nextTestId: 'btn-wizard-next-2',
      isDisabled: locked,
      content: (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1 rounded-card bg-surface p-4">
              <span className="text-[13px] text-muted">Pack and style</span>
              <span className="text-body font-bold text-text">{project.style.styleName}</span>
              <span className="font-mono text-[13px] text-muted">
                {project.style.styleCode} · {project.revisionLabel} (Rev #{project.revisionNumber})
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-card bg-surface p-4">
              <span className="text-[13px] text-muted">What is in this draft</span>
              <span className="font-mono text-[15px] text-text tabular-nums">
                {project.pointsOfMeasure.length}{' '}
                {project.pointsOfMeasure.length === 1 ? 'measurement' : 'measurements'} ·{' '}
                {project.bomEntries.length} {project.bomEntries.length === 1 ? 'part' : 'parts'} ·{' '}
                {project.constructionSpecs.length}{' '}
                {project.constructionSpecs.length === 1 ? 'sewing step' : 'sewing steps'} ·{' '}
                {project.drawings.length} {project.drawings.length === 1 ? 'drawing' : 'drawings'}
              </span>
              <span className="text-[13px] text-muted">
                Unit: {project.baseMeasurementUnit} · Starting size: {metrics.baseSizeCode}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-card bg-wash p-4">
            <StatusChip tone={validationReport.counts.errors === 0 ? 'done' : 'warning'}>
              {validationReport.counts.errors === 0
                ? CHECK_SEND.readyLabel
                : `${validationReport.counts.errors} missing`}
            </StatusChip>
            <span className="text-[15px] text-text">
              {validationReport.counts.warnings}{' '}
              {validationReport.counts.warnings === 1 ? 'check' : 'checks'} to review ·{' '}
              {metrics.unverifiedPomCount} unchecked{' '}
              {metrics.unverifiedPomCount === 1 ? 'measurement' : 'measurements'} ·{' '}
              {metrics.unverifiedBomCount} unchecked{' '}
              {metrics.unverifiedBomCount === 1 ? 'part' : 'parts'}
            </span>
          </div>

          {validationReport.findings.length > 0 && (
            <div className="flex flex-col gap-2 rounded-card bg-surface p-4">
              <p className="text-[15px] font-semibold text-text">
                Notes found in this draft ({validationReport.findings.length})
              </p>
              <p className="text-[15px] text-muted">
                Draft notes do not block sending for review. Staff will see them alongside your copy.
              </p>
              <ul className="flex flex-col gap-2 pt-1">
                {validationReport.findings.slice(0, 10).map(finding => (
                  <li key={finding.id} className="flex flex-col gap-1 rounded-card bg-wash p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusChip tone={severityTone(finding.severity)}>
                        {severityLabel(finding.severity)}
                      </StatusChip>
                      <span className="text-[13px] text-muted">{findingStepName(finding)}</span>
                    </div>
                    <span className="text-[15px] font-semibold text-text">{finding.title}</span>
                    <span className="text-[15px] text-muted">
                      {translateRemediationHint(finding.remediationHint)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'files',
      title: CHECK_SEND.stepFiles,
      nextTestId: 'btn-wizard-next-3',
      isDisabled: locked,
      content: (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4">
            <p className="max-w-prose text-[15px] text-text">
              Staff get a locked copy of revision {project.revisionNumber}, its factory PDF, and any
              shared files you tick below.
            </p>
            {onOpenPdfPublisher && (
              <Button
                size="small"
                onPress={() => {
                  onDone();
                  onOpenPdfPublisher();
                }}
              >
                <FileText aria-hidden className="size-4" />
                Preview factory PDF
              </Button>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-card bg-surface p-4">
            <h4 className="flex items-center gap-2 text-[15px] font-semibold text-text">
              <Paperclip aria-hidden className="size-4 text-accent" />
              Shared files to include ({sharedAssets.length})
            </h4>
            {sharedAssets.length === 0 ? (
              <p className="text-[15px] text-muted">
                No shared files are attached to this pack. Your full spec and PDF will still be sent.
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {sharedAssets.map(asset => (
                  <CheckboxRow
                    key={asset.id}
                    label={asset.fileName}
                    description={`${asset.assetCategory} · ${(asset.sizeBytes / 1024).toFixed(1)} KB`}
                    isSelected={selectedAssetIds.includes(asset.id)}
                    onChange={checked => {
                      attachmentPicksChanged.current = true;
                      setSelectedAssetIds(prev =>
                        checked
                          ? prev.includes(asset.id)
                            ? prev
                            : [...prev, asset.id]
                          : prev.filter(id => id !== asset.id),
                      );
                    }}
                  />
                ))}
              </div>
            )}
          </div>

          {privateAssets.length > 0 && (
            <div className="flex flex-col gap-2 rounded-card bg-wash p-4">
              <h4 className="flex items-center gap-2 text-[15px] font-semibold text-muted">
                <Lock aria-hidden className="size-4" />
                Private files kept off this copy ({privateAssets.length})
              </h4>
              <p className="text-[15px] text-muted">
                Private files are never shared with RUN APPAREL staff.
              </p>
              <ul className="flex flex-col gap-1 text-[15px] text-muted">
                {privateAssets.map(asset => (
                  <li key={asset.id} className="truncate">
                    {asset.fileName}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'notes',
      title: CHECK_SEND.stepNotes,
      nextTestId: 'btn-wizard-next-4',
      isDisabled: locked,
      content: (
        <div className="flex flex-col gap-5">
          <TextField
            label="Submission title"
            value={subTitle}
            onChange={setSubTitle}
            inputTestId="input-submission-title"
          />
          <TextField
            label="Notes for staff"
            multiline
            value={customerNotes}
            onChange={setCustomerNotes}
            inputTestId="input-submission-notes"
            placeholder="Share fit targets, fabric choices, or what changed since the last round."
          />
          <TextField
            label="Questions for staff (optional)"
            multiline
            value={devQuestions}
            onChange={setDevQuestions}
            inputTestId="input-submission-questions"
            placeholder="For example: Can you suggest an alternate brushed fleece mill?"
          />

          <div className="rounded-card bg-surface p-4">
            <CheckboxGroup
              legend="Which steps should staff check first? (optional)"
              legendClassName="mb-2"
              className="grid gap-1 sm:grid-cols-2"
            >
              {REQUESTED_REVIEW_AREAS.map(area => (
                <CheckboxRow
                  key={area}
                  label={area}
                  isSelected={selectedReviewAreas.includes(area)}
                  onChange={checked =>
                    setSelectedReviewAreas(prev =>
                      checked ? [...prev, area] : prev.filter(item => item !== area),
                    )
                  }
                />
              ))}
            </CheckboxGroup>
          </div>

          {submissions.length > 0 && (
            <Select
              label="Link to an earlier round"
              value={previousSubmissionId || '__none__'}
              onChange={key => {
                const value = String(key ?? '__none__');
                setPreviousSubmissionId(value === '__none__' ? '' : value);
              }}
            >
              <SelectItem id="__none__">No link to an earlier round</SelectItem>
              {submissions.map(sub => (
                <SelectItem key={sub.id} id={sub.id}>
                  {`Submission #${sub.submissionSequence} · Rev ${sub.submittedRevision} (${submissionStateShortLabel(sub.submissionState)})`}
                </SelectItem>
              ))}
            </Select>
          )}
        </div>
      ),
    },
    {
      id: 'confirm',
      title: CHECK_SEND.stepConfirm,
      nextLabel: isSubmitting ? CHECK_SEND.sending : CHECK_SEND.sendAction,
      nextTestId: 'btn-commit-submission',
      isComplete: draftSaved && confirmedByUser,
      whyNotComplete: !draftSaved
        ? 'Save the pack above to go on.'
        : 'Tick the confirmation box above to send.',
      isDisabled: locked,
      content: (
        <div className="flex flex-col gap-4">
          {!draftSaved && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4">
              <p className="text-[15px] font-semibold text-text">
                Save the pack first so your latest edits are included.
              </p>
              <Button
                size="small"
                isDisabled={isSavingDraft}
                onPress={() => void onSaveWorkingDraft()}
              >
                {isSavingDraft ? 'Saving pack…' : 'Save pack'}
              </Button>
            </div>
          )}

          <div className="flex flex-col gap-2 rounded-card bg-surface p-4">
            <h4 className="text-body font-bold text-text">Check what you are sharing</h4>
            <p className="text-[15px] text-muted">{CHECK_SEND.confirmHelp}</p>
            {selectedAssetIds.length > 0 ? (
              <ul
                aria-label="Files to share"
                className="list-disc space-y-1 pl-5 text-[15px] text-text"
              >
                {sharedAssets
                  .filter(asset => selectedAssetIds.includes(asset.id))
                  .map(asset => (
                    <li key={asset.id} className="break-words">
                      {asset.fileName}
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="text-[15px] text-muted">No extra files selected.</p>
            )}
            {submissions.length > 0 && (
              <p className="text-[15px] text-muted">
                {previousSubmissionId
                  ? `Linked to Submission #${submissions.find(s => s.id === previousSubmissionId)?.submissionSequence ?? 'selected'}.`
                  : 'Not linked to an earlier round.'}
              </p>
            )}
          </div>

          <div className="rounded-card bg-wash p-2">
            <CheckboxRow
              label={`I want to send revision ${project.revisionNumber} of ${project.style.styleCode} and the chosen files to RUN APPAREL for review.`}
              isSelected={confirmedByUser}
              isDisabled={!draftSaved || isSubmitting}
              inputTestId="checkbox-confirm-submission"
              onChange={setConfirmedByUser}
            />
          </div>

          {submitError && (
            <p role="alert" className="rounded-card bg-wash p-4 text-[15px] text-danger">
              {submitError}
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'receipt',
      title: CHECK_SEND.stepReceipt,
      hideBack: true,
      isComplete: committedReceipt !== null,
      content: committedReceipt ? (
        <div className="flex flex-col gap-4" data-testid="submission-receipt-panel">
          <div className="flex flex-col gap-3 rounded-card bg-surface p-5">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 aria-hidden className="size-5 text-done" />
              <StatusChip tone="done">Sent for review</StatusChip>
              <span className="font-mono text-[15px] font-semibold text-text tabular-nums">
                Submission #{committedReceipt.submission.submissionSequence} · Rev{' '}
                {committedReceipt.submission.submittedRevision}
              </span>
            </div>
            <p className="text-[15px] text-text">
              Your locked copy was saved on{' '}
              <time dateTime={committedReceipt.submission.submittedAt}>
                {new Date(committedReceipt.submission.submittedAt).toLocaleString()}
              </time>{' '}
              with {committedReceipt.frozenAssets.length}{' '}
              {committedReceipt.frozenAssets.length === 1 ? 'file' : 'files'}.
            </p>
            <p className="text-[15px] text-muted">
              {factoryApprovalLabel(committedReceipt.submission.factoryApprovalStatus)}. Physical
              sample sign-off is a separate step.
            </p>
            {committedReceipt.notificationWarning && (
              <p className="text-[15px] text-warning">{committedReceipt.notificationWarning}</p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {committedReceipt.submission.submittedPdfAvailable && (
              <Button
                size="small"
                onPress={() => void downloadSubmittedPdf(committedReceipt.submission.id)}
              >
                <Download aria-hidden className="size-4" />
                Download submitted PDF
              </Button>
            )}
            <SubmittedReadingCopyAction
              submissionId={committedReceipt.submission.id}
              onStatusMessage={onStatusMessage}
            />
            <Button
              size="small"
              onPress={() => {
                onDone();
                onInspectSubmission(committedReceipt.submission.id);
              }}
            >
              <Eye aria-hidden className="size-4" />
              {CHECK_SEND.viewFeedback}
            </Button>
          </div>

          <details className="rounded-card bg-wash px-4 py-1">
            <summary className="flex min-h-11 cursor-pointer items-center text-[15px] font-semibold text-text">
              Verification details
            </summary>
            <div className="flex flex-col gap-1 pb-3 font-mono text-[13px] text-muted">
              <span>ID: {committedReceipt.submission.id}</span>
              <span>
                Snapshot hash: {committedReceipt.submission.snapshotSha256Hex.slice(0, 20)}…
              </span>
              {committedReceipt.submission.submittedPdfSha256Hex && (
                <span>
                  PDF hash: {committedReceipt.submission.submittedPdfSha256Hex.slice(0, 20)}…
                </span>
              )}
              {committedReceipt.supersededSubmissionIds.length > 0 && (
                <span>
                  Replaced earlier active round(s):{' '}
                  {committedReceipt.supersededSubmissionIds.join(', ')}
                </span>
              )}
            </div>
          </details>
        </div>
      ) : (
        <p className="text-[15px] text-muted">Complete the earlier steps to receive a receipt.</p>
      ),
    },
  ];

  return (
    <div data-testid="submission-wizard-panel">
      <StepFlow
        label={CHECK_SEND.sendAction}
        steps={steps}
        selectedKey={stepKey}
        onSelectionChange={next => {
          const nextId = String(next);
          if (committedRef.current && nextId !== 'receipt') return;
          if (nextId === 'receipt' && !committedRef.current) return;
          setStepKey(next);
        }}
        onBeforeNext={async fromStepId => {
          if (fromStepId === 'confirm') {
            return await commitSubmission();
          }
          return true;
        }}
        isAdvancing={isSubmitting}
        finishLabel={CHECK_SEND.done}
        onFinish={onDone}
        extraAction={
          !locked ? (
            <Button variant="quiet" isDisabled={isSubmitting} onPress={onDone}>
              {CHECK_SEND.cancel}
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}
