import { ArrowUpRight, Download, FileDiff, FileText, History, MoreHorizontal, RefreshCw, Send } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ProjectAssetRecord, ProjectRevisionSummary, TechPackProject } from '../../../domain/schemas';
import type { FieldChangeEntry, SubmissionComparisonReport } from '../../../domain/submissionComparisonEngine';
import type { EnrichedSubmissionSummary, FeedbackSection } from '../../../domain/submissionWorkflowSchemas';
import type { ValidationFinding, ValidationReadinessReport } from '../../../domain/validationEngine';
import { canSubmitPack } from '../../../services/actorCapabilities';
import { ApiRequestError, techPackApiClient } from '../../../services/apiClient';
import { downloadBase64File, downloadBlob } from '../../../services/browserDownload';
import type { ActorIdentity } from '../../../services/contracts';
import { Button } from '../../components/Button';
import { DeferredMenu } from '../../components/DeferredMenu';
import { Dialog } from '../../components/Dialog';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { CHECK_SEND, COMPARE_VIEW } from '../../copy/terms';
import { CompareVersionsPanel } from './CompareVersionsPanel';
import {
  type CustomerReplyDraft,
  factoryApprovalLabel,
  groupFindingsByStep,
  readinessSummary,
  severityLabel,
  severityTone,
  submissionStateShortLabel,
  submissionStatusTone,
} from './checkHelpers';
import {
  CHANGE_KIND_LABELS,
  COMPARISON_SECTION_LABELS,
  changeKindTone,
  formatCompareFieldLabel,
  formatCompareValue,
} from './compareHelpers';
import { FactorySharingPanel } from './FactorySharingPanel';
import { SendForReviewDialog } from './SendForReviewDialog';
import { SubmissionDetailSheet } from './SubmissionDetailSheet';

export interface CheckAndSendPageProps {
  project: TechPackProject;
  revisions: ProjectRevisionSummary[];
  activeActor: ActorIdentity;
  validationReport: ValidationReadinessReport;
  isReadOnly: boolean;
  autosaveStatus: 'saved' | 'unsaved_changes' | 'saving' | 'error';
  onSaveProject(saveRevisionSnapshot: boolean, revisionNotes?: string): Promise<boolean>;
  onRestoreRevision(revisionId: string): Promise<void>;
  onJumpToFinding(finding: ValidationFinding): void;
  onJumpToWorkingDraftSection(section: FeedbackSection, entityId?: string | null): void;
  onOpenPdfPublisher(): void;
  initialSelectedSubmissionId?: string | null;
  reviewOpenRequest?: number;
  responseDrafts: Record<string, CustomerReplyDraft>;
  setResponseDrafts: React.Dispatch<React.SetStateAction<Record<string, CustomerReplyDraft>>>;
  onSubmissionCommitted?: () => Promise<void> | void;
  onFactorySharingUpdated?: (organizationIds: string[]) => void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

const INITIAL_PRIORITY_FINDINGS = 3;
const INITIAL_REVISIONS = 5;
const INITIAL_RESTORE_SECTION_ITEMS = 5;

type StructuredExportFormat = 'xlsx' | 'csv' | 'pom-csv' | 'zip';

const STRUCTURED_EXPORT_LABELS: Record<StructuredExportFormat, string> = {
  xlsx: 'Excel spec workbook (.xlsx)',
  csv: 'Materials & trims CSV (.csv)',
  'pom-csv': 'Measurements (POM) CSV (.csv)',
  zip: 'Artwork & attached files (.zip)',
};

/**
 * Calm, plain-English Check and send screen on Paper & Ink building blocks (Plan 4, Task 5).
 * Replaces the legacy inline check markup and CustomerSubmissionStudio.
 */
export function CheckAndSendPage({
  project,
  revisions,
  activeActor,
  validationReport,
  isReadOnly,
  autosaveStatus,
  onSaveProject,
  onRestoreRevision,
  onJumpToFinding,
  onJumpToWorkingDraftSection,
  onOpenPdfPublisher,
  initialSelectedSubmissionId,
  reviewOpenRequest,
  responseDrafts,
  setResponseDrafts,
  onSubmissionCommitted,
  onFactorySharingUpdated,
  onStatusMessage,
}: CheckAndSendPageProps) {
  const [submissions, setSubmissions] = useState<EnrichedSubmissionSummary[]>([]);
  const [projectAssets, setProjectAssets] = useState<ProjectAssetRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [inspectedSubmissionId, setInspectedSubmissionId] = useState<string | null>(
    initialSelectedSubmissionId || null,
  );
  const [showComparison, setShowComparison] = useState(false);
  const [comparisonPair, setComparisonPair] = useState<{ baseRef: string; targetRef: string } | null>(null);
  const compareWrapRef = useRef<HTMLSpanElement>(null);

  const baseId = useId();
  const findingsListId = `${baseId}-priority-findings`;
  const revisionsListId = `${baseId}-saved-versions`;
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [showAllRevisions, setShowAllRevisions] = useState(false);
  const [revisionNotesInput, setRevisionNotesInput] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<ProjectRevisionSummary | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restorePreviewState, setRestorePreviewState] = useState<{
    requestKey: string;
    report: SubmissionComparisonReport | null;
    error: string | null;
  } | null>(null);
  const [restorePreviewAttempt, setRestorePreviewAttempt] = useState(0);
  const [expandedRestoreSections, setExpandedRestoreSections] = useState<Record<string, boolean>>({});

  const [withdrawTarget, setWithdrawTarget] = useState<EnrichedSubmissionSummary | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const [downloadingFormat, setDownloadingFormat] = useState<StructuredExportFormat | null>(null);
  const downloadingRef = useRef(false);
  const [pendingExportFormat, setPendingExportFormat] = useState<StructuredExportFormat | null>(null);
  const [savingBeforeExport, setSavingBeforeExport] = useState(false);
  const [exportSaveError, setExportSaveError] = useState<string | null>(null);

  const canCustomerSubmit = !isReadOnly && canSubmitPack(activeActor, project);
  const draftSaved = autosaveStatus === 'saved';
  const isSavingDraft = autosaveStatus === 'saving';

  const executeStructuredExportDownload = useCallback(
    async (format: StructuredExportFormat) => {
      if (downloadingRef.current) return;
      downloadingRef.current = true;
      setDownloadingFormat(format);
      try {
        const result =
          format === 'xlsx'
            ? await techPackApiClient.downloadProjectExcel(project.id)
            : format === 'csv'
              ? await techPackApiClient.downloadProjectBomCsv(project.id)
              : format === 'pom-csv'
                ? await techPackApiClient.downloadProjectPomCsv(project.id)
                : await techPackApiClient.downloadProjectAssetsZip(project.id);
        downloadBlob(result.blob, result.fileName);
        onStatusMessage?.('success', `Downloaded ${result.fileName}.`);
      } catch (err) {
        onStatusMessage?.(
          'error',
          err instanceof Error ? err.message : 'We could not prepare that download. Try again.',
        );
      } finally {
        downloadingRef.current = false;
        setDownloadingFormat(null);
      }
    },
    [onStatusMessage, project.id],
  );

  useEffect(() => {
    if (!pendingExportFormat || !draftSaved || savingBeforeExport || downloadingFormat) return;
    const targetFormat = pendingExportFormat;
    setPendingExportFormat(null);
    setExportSaveError(null);
    void executeStructuredExportDownload(targetFormat);
  }, [downloadingFormat, draftSaved, executeStructuredExportDownload, pendingExportFormat, savingBeforeExport]);

  const handleDownloadStructuredExport = async (format: StructuredExportFormat) => {
    if (downloadingFormat || savingBeforeExport) return;
    if (!draftSaved && !isReadOnly) {
      setPendingExportFormat(format);
      setExportSaveError(null);
      return;
    }
    await executeStructuredExportDownload(format);
  };

  const handleSaveAndDownloadExport = async () => {
    if (!pendingExportFormat || savingBeforeExport || downloadingFormat) return;
    const targetFormat = pendingExportFormat;
    setSavingBeforeExport(true);
    setExportSaveError(null);
    try {
      const saved = await onSaveProject(false);
      if (!saved) {
        setExportSaveError(CHECK_SEND.saveBeforeExportFailed);
        onStatusMessage?.('error', CHECK_SEND.saveBeforeExportFailed);
        return;
      }
      setPendingExportFormat(null);
      await executeStructuredExportDownload(targetFormat);
    } catch (err) {
      const message = err instanceof Error ? err.message : CHECK_SEND.saveBeforeExportFailed;
      setExportSaveError(message);
      onStatusMessage?.('error', message);
    } finally {
      setSavingBeforeExport(false);
    }
  };

  const handleDownloadLastSavedExport = async () => {
    if (!pendingExportFormat || savingBeforeExport || downloadingFormat) return;
    const targetFormat = pendingExportFormat;
    setPendingExportFormat(null);
    setExportSaveError(null);
    await executeStructuredExportDownload(targetFormat);
  };

  const loadHistoryAndAssets = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [subsRes, assetsRes] = await Promise.all([
        techPackApiClient.listEnrichedProjectSubmissions(project.id),
        techPackApiClient.listProjectAssets(project.id),
      ]);
      setSubmissions(subsRes.submissions);
      setProjectAssets(assetsRes.assets);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'We could not load the submission list. Try again.');
    } finally {
      setIsLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    void loadHistoryAndAssets();
  }, [loadHistoryAndAssets]);

  const lastReviewOpenRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    lastReviewOpenRef.current = reviewOpenRequest;
    if (initialSelectedSubmissionId) {
      setInspectedSubmissionId(initialSelectedSubmissionId);
    }
  }, [initialSelectedSubmissionId, reviewOpenRequest]);

  const readiness = useMemo(() => readinessSummary(validationReport), [validationReport]);

  const { priorityFindings, infoFindings } = useMemo(() => {
    const priority: ValidationFinding[] = [];
    const info: ValidationFinding[] = [];
    for (const group of groupFindingsByStep(validationReport.findings)) {
      for (const item of group.items) {
        if (item.severity === 'info') info.push(item);
        else priority.push(item);
      }
    }
    return { priorityFindings: priority, infoFindings: info };
  }, [validationReport.findings]);

  const visiblePriorityFindings = showAllFindings
    ? priorityFindings
    : priorityFindings.slice(0, INITIAL_PRIORITY_FINDINGS);
  const groupedVisibleFindings = useMemo(() => groupFindingsByStep(visiblePriorityFindings), [visiblePriorityFindings]);

  const visibleRevisions = showAllRevisions ? revisions : revisions.slice(0, INITIAL_REVISIONS);
  const openFeedbackTotal = submissions.reduce((sum, s) => sum + s.openFeedbackCount, 0);
  const comparableStatesCount = 1 + revisions.length + submissions.length;
  const canCompareVersions = comparableStatesCount >= 2;

  const restorePreviewRequestKey = restoreTarget ? `${restoreTarget.id}:${restorePreviewAttempt}` : '';

  useEffect(() => {
    if (!restoreTarget || !restorePreviewRequestKey) return;
    let active = true;
    const targetRevId = restoreTarget.id;
    setExpandedRestoreSections({});
    techPackApiClient.compareProjectVersions(project.id, 'draft', `revision:${targetRevId}`).then(
      ({ comparison }) => {
        if (active) setRestorePreviewState({ requestKey: restorePreviewRequestKey, report: comparison, error: null });
      },
      (err) => {
        if (active) {
          setRestorePreviewState({
            requestKey: restorePreviewRequestKey,
            report: null,
            error: err instanceof Error ? err.message : CHECK_SEND.restorePreviewFailed,
          });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [project.id, restorePreviewRequestKey, restoreTarget]);

  const currentRestorePreview =
    restorePreviewRequestKey && restorePreviewState?.requestKey === restorePreviewRequestKey
      ? restorePreviewState
      : null;
  const isLoadingRestorePreview = Boolean(restoreTarget && !currentRestorePreview);
  const restorePreviewReport = currentRestorePreview?.report ?? null;

  const groupedRestoreChanges = useMemo(() => {
    if (!restorePreviewReport) return [] as Array<{ section: FieldChangeEntry['section']; items: FieldChangeEntry[] }>;
    const map = new Map<FieldChangeEntry['section'], FieldChangeEntry[]>();
    for (const ch of restorePreviewReport.changes) {
      const list = map.get(ch.section) ?? [];
      list.push(ch);
      map.set(ch.section, list);
    }
    return [...map.entries()].map(([section, items]) => ({ section, items }));
  }, [restorePreviewReport]);

  const openComparisonWithPair = (nextBaseRef: string, nextTargetRef: string) => {
    setComparisonPair({ baseRef: nextBaseRef, targetRef: nextTargetRef });
    setShowComparison(true);
    requestAnimationFrame(() => {
      document
        .getElementById('customer-submission-comparison')
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleSaveSnapshot = async () => {
    if (savingSnapshot) return;
    setSavingSnapshot(true);
    try {
      const note = revisionNotesInput.trim() || 'Saved version snapshot';
      await onSaveProject(true, note);
      setRevisionNotesInput('');
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget || isRestoring) return;
    setIsRestoring(true);
    try {
      await onRestoreRevision(restoreTarget.id);
      setRestoreTarget(null);
    } finally {
      setIsRestoring(false);
    }
  };

  const handleDownloadSubmittedPdf = async (submissionId: string) => {
    try {
      const res = await techPackApiClient.fetchSubmittedPdfJson(submissionId);
      downloadBase64File(res.pdfBase64, 'application/pdf', res.fileName);
      onStatusMessage?.('success', `Downloaded submitted PDF (${res.fileName}).`);
    } catch (err) {
      onStatusMessage?.('error', err instanceof Error ? err.message : 'We could not download the submitted PDF.');
    }
  };

  const handleDownloadReadingCopy = async (submissionId: string) => {
    try {
      const { html, fileName } = await techPackApiClient.fetchSubmittedReadingCopy(submissionId);
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), fileName);
      onStatusMessage?.('success', 'Downloaded the submitted reading copy.');
    } catch (err) {
      onStatusMessage?.(
        'error',
        err instanceof ApiRequestError ? err.message : 'We could not download the reading copy. Try again.',
      );
    }
  };

  const handleDownloadReviewSummaryPdf = async (submissionId: string) => {
    try {
      const res = await techPackApiClient.fetchReviewSummaryPdfJson(submissionId);
      downloadBase64File(res.pdfBase64, 'application/pdf', res.fileName);
      onStatusMessage?.('success', `Downloaded review summary PDF (${res.fileName}).`);
    } catch (err) {
      onStatusMessage?.('error', err instanceof Error ? err.message : 'We could not create the review summary PDF.');
    }
  };

  const handleConfirmWithdraw = async () => {
    if (!withdrawTarget || isWithdrawing) return;
    if (withdrawReason.trim().length < 3) {
      setWithdrawError('Add a short reason for withdrawing this round.');
      return;
    }
    setIsWithdrawing(true);
    setWithdrawError(null);
    try {
      await techPackApiClient.withdrawSubmission(withdrawTarget.id, {
        reason: withdrawReason.trim(),
        expectedStateVersion: withdrawTarget.stateVersion,
      });
      const seq = withdrawTarget.submissionSequence;
      setWithdrawTarget(null);
      setWithdrawReason('');
      await loadHistoryAndAssets();
      onStatusMessage?.('success', `Submission #${seq} was withdrawn. Its locked copy stays in your history.`);
    } catch (err) {
      setWithdrawError(
        err instanceof ApiRequestError ? err.message : 'We could not withdraw this round. Refresh to check its status.',
      );
    } finally {
      setIsWithdrawing(false);
    }
  };

  return (
    <div data-testid="customer-submission-studio" className="flex min-w-0 flex-col gap-6">
      {/* 1. Readiness & Primary Handoff Actions */}
      <section aria-label="Pack readiness" className="flex flex-col gap-5 rounded-panel bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex max-w-prose flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip tone={readiness.tone}>{readiness.label}</StatusChip>
              <span className="font-mono text-meta text-muted tabular-nums">
                {project.revisionLabel} (Rev #{project.revisionNumber})
              </span>
            </div>
            <p className="text-label text-muted">{readiness.help}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            {canCustomerSubmit && (
              <Button
                data-testid="btn-open-submission-wizard"
                isDisabled={isLoading}
                onPress={() => setSendDialogOpen(true)}
              >
                <Send aria-hidden className="size-4" />
                {submissions.length > 0 ? CHECK_SEND.sendNewRound : CHECK_SEND.sendAction}
              </Button>
            )}
            <Button onPress={onOpenPdfPublisher}>
              <FileText aria-hidden className="size-4" />
              {CHECK_SEND.factoryPdfAction}
            </Button>
            <DeferredMenu
              label="Download spreadsheets and files"
              trigger={
                <Button
                  variant="quiet"
                  data-testid="btn-download-other-formats"
                  isDisabled={downloadingFormat !== null}
                >
                  <Download aria-hidden className="size-4" />
                  {downloadingFormat ? 'Preparing…' : 'Excel, CSV & files'}
                </Button>
              }
              onAction={(key) => {
                if (key === 'xlsx' || key === 'csv' || key === 'pom-csv' || key === 'zip') {
                  void handleDownloadStructuredExport(key);
                }
              }}
              items={[
                {
                  id: 'xlsx',
                  textValue: 'Excel spec workbook (.xlsx)',
                  content: 'Excel spec workbook (.xlsx)',
                },
                {
                  id: 'csv',
                  textValue: 'Materials & trims CSV (.csv)',
                  content: 'Materials & trims CSV (.csv)',
                },
                {
                  id: 'pom-csv',
                  textValue: 'Measurements (POM) CSV (.csv)',
                  content: 'Measurements (POM) CSV (.csv)',
                },
                {
                  id: 'zip',
                  textValue: `Artwork & attached files (.zip)${projectAssets.length ? ` · ${projectAssets.length}` : ''}`,
                  content: `Artwork & attached files (.zip)${projectAssets.length ? ` · ${projectAssets.length}` : ''}`,
                },
              ]}
            />
            {canCompareVersions && (
              <span ref={compareWrapRef}>
                <Button
                  data-testid="btn-toggle-customer-comparison"
                  aria-expanded={showComparison}
                  aria-controls={showComparison ? 'customer-submission-comparison' : undefined}
                  onPress={() =>
                    setShowComparison((open) => {
                      const next = !open;
                      if (next) {
                        requestAnimationFrame(() => {
                          document
                            .getElementById('customer-submission-comparison')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        });
                      }
                      return next;
                    })
                  }
                >
                  <FileDiff aria-hidden className="size-4" />
                  {showComparison ? CHECK_SEND.hideCompareAction : CHECK_SEND.compareAction}
                </Button>
              </span>
            )}
          </div>
        </div>

        {pendingExportFormat && !draftSaved && !isReadOnly && (
          <div data-testid="check-send-unsaved-export-prompt" className="flex flex-col gap-3 rounded-card bg-wash p-4">
            <div className="flex flex-col gap-1">
              <h3 className="text-label font-semibold text-text">
                {`${CHECK_SEND.unsavedExportTitle}: ${STRUCTURED_EXPORT_LABELS[pendingExportFormat]}`}
              </h3>
              <p className="text-label text-muted">{CHECK_SEND.unsavedExportHelp}</p>
            </div>
            {exportSaveError && (
              <p role="alert" data-testid="check-send-export-save-error" className="text-label text-danger">
                {exportSaveError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="small"
                data-testid="btn-export-save-and-download"
                isDisabled={savingBeforeExport || isSavingDraft || downloadingFormat !== null}
                onPress={() => void handleSaveAndDownloadExport()}
              >
                {savingBeforeExport || isSavingDraft ? CHECK_SEND.savingAndDownloading : CHECK_SEND.saveAndDownload}
              </Button>
              <Button
                size="small"
                variant="quiet"
                data-testid="btn-export-download-last-saved"
                isDisabled={savingBeforeExport || downloadingFormat !== null}
                onPress={() => void handleDownloadLastSavedExport()}
              >
                {CHECK_SEND.downloadLastSaved}
              </Button>
              <Button
                size="small"
                variant="quiet"
                isDisabled={savingBeforeExport || downloadingFormat !== null}
                onPress={() => {
                  setPendingExportFormat(null);
                  setExportSaveError(null);
                }}
              >
                {CHECK_SEND.cancel}
              </Button>
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1 rounded-card bg-wash p-4">
            <span className="text-meta text-muted">Working draft (private)</span>
            <span className="text-label font-semibold text-text">
              {project.revisionLabel} · {draftSaved ? 'Saved' : 'Unsaved edits'}
            </span>
          </div>
          <div className="flex flex-col gap-1 rounded-card bg-wash p-4">
            <span className="text-meta text-muted">Latest sent copy (locked)</span>
            <span className="text-label font-semibold text-text">
              {submissions[0]
                ? `Submission #${submissions[0].submissionSequence} · ${submissionStateShortLabel(submissions[0].submissionState)}`
                : 'Not sent yet'}
              {openFeedbackTotal > 0
                ? ` · ${openFeedbackTotal} open ${openFeedbackTotal === 1 ? 'note' : 'notes'}`
                : ''}
            </span>
          </div>
        </div>
      </section>

      {/* 1b. Factory Workspace Sharing (Staff & Admin only) */}
      {(activeActor.role === 'staff' || activeActor.role === 'admin') && (
        <FactorySharingPanel
          project={project}
          hasSubmittedSnapshot={submissions.length > 0}
          onSharedUpdated={onFactorySharingUpdated}
          onStatusMessage={onStatusMessage}
        />
      )}

      {/* 2. What Is Still Missing */}
      <section
        aria-label={CHECK_SEND.missingHeading}
        className="flex flex-col gap-4 rounded-panel bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-subhead font-bold text-text">{CHECK_SEND.missingHeading}</h3>
          <span className="font-mono text-meta text-muted tabular-nums">
            {validationReport.counts.errors} missing · {validationReport.counts.warnings} to check
          </span>
        </div>

        {priorityFindings.length === 0 ? (
          <p className="text-label text-muted">{CHECK_SEND.nothingMissing}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <div id={findingsListId} className="flex flex-col gap-4">
              {groupedVisibleFindings.map((group) => (
                <div key={group.stepKey} className="flex flex-col gap-2">
                  <h4 className="text-label font-semibold text-muted">{group.stepName}</h4>
                  <ul className="flex flex-col gap-2">
                    {group.items.map((finding) => (
                      <li key={finding.id}>
                        <button
                          type="button"
                          data-testid="check-finding-button"
                          onClick={() => onJumpToFinding(finding)}
                          className="flex min-h-11 w-full cursor-pointer items-start justify-between gap-3 rounded-card bg-wash p-4 text-left outline-hidden transition-colors duration-(--ui) ease-ui hover:bg-raised focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                        >
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <StatusChip tone={severityTone(finding.severity)}>
                                {severityLabel(finding.severity)}
                              </StatusChip>
                              <span className="text-label font-semibold text-text">{finding.title}</span>
                            </div>
                            <span className="text-label text-muted">{finding.remediationHint}</span>
                          </div>
                          <ArrowUpRight aria-hidden className="mt-1 size-5 shrink-0 text-muted" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            {priorityFindings.length > INITIAL_PRIORITY_FINDINGS && (
              <div>
                <Button
                  size="small"
                  variant="quiet"
                  isExpanded={showAllFindings}
                  aria-controls={findingsListId}
                  onPress={() => setShowAllFindings((open) => !open)}
                >
                  {showAllFindings ? 'Show fewer items' : `Show all ${priorityFindings.length} items`}
                </Button>
              </div>
            )}
          </div>
        )}

        {infoFindings.length > 0 && (
          <details className="rounded-card bg-wash px-4 py-1">
            <summary className="flex min-h-11 cursor-pointer items-center text-label font-semibold text-text">
              Optional notes ({infoFindings.length})
            </summary>
            <ul className="flex flex-col gap-2 pb-3">
              {infoFindings.map((finding) => (
                <li key={finding.id}>
                  <button
                    type="button"
                    data-testid="check-finding-button"
                    onClick={() => onJumpToFinding(finding)}
                    className="flex min-h-11 w-full cursor-pointer items-start justify-between gap-3 rounded-card bg-surface p-3 text-left outline-hidden hover:bg-raised focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-label font-semibold text-text">{finding.title}</span>
                      <span className="text-label text-muted">{finding.remediationHint}</span>
                    </div>
                    <ArrowUpRight aria-hidden className="mt-1 size-4 shrink-0 text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* 3. Sent for Review (Submission History + Compare) */}
      <section
        aria-label={CHECK_SEND.historyHeading}
        className="flex flex-col gap-4 rounded-panel bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            <h3 className="text-subhead font-bold text-text">
              {CHECK_SEND.historyHeading} ({submissions.length})
            </h3>
            <p className="text-label text-muted">{CHECK_SEND.historyHelp}</p>
          </div>
          <Button size="small" variant="quiet" isDisabled={isLoading} onPress={() => void loadHistoryAndAssets()}>
            <RefreshCw aria-hidden className="size-4" />
            {isLoading ? CHECK_SEND.refreshing : CHECK_SEND.refresh}
          </Button>
        </div>

        {showComparison && canCompareVersions && (
          <CompareVersionsPanel
            projectId={project.id}
            workingDraft={{ revisionNumber: project.revisionNumber, revisionLabel: project.revisionLabel }}
            revisions={revisions}
            submissions={submissions}
            initialBaseRef={comparisonPair?.baseRef}
            initialTargetRef={comparisonPair?.targetRef}
            panelId="customer-submission-comparison"
            onClose={() => {
              setShowComparison(false);
              compareWrapRef.current?.querySelector('button')?.focus();
            }}
          />
        )}

        {loadError && (
          <p role="alert" className="rounded-card bg-wash p-4 text-label text-danger">
            {loadError}
          </p>
        )}

        {submissions.length === 0 ? (
          <p className="rounded-card bg-wash p-4 text-label text-muted">{CHECK_SEND.emptyHistory}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {submissions.map((sub) => {
              const canWithdraw =
                canCustomerSubmit &&
                (sub.submissionState === 'submitted_awaiting_review' || sub.submissionState === 'revision_requested');
              const nextRound = sub.supersededBySubmissionId
                ? submissions.find((s) => s.id === sub.supersededBySubmissionId)?.submissionSequence
                : undefined;

              const moreItems = [
                ...(sub.submittedPdfAvailable
                  ? [{ id: 'pdf', textValue: CHECK_SEND.submittedPdf, content: CHECK_SEND.submittedPdf }]
                  : []),
                { id: 'reading', textValue: CHECK_SEND.readingCopy, content: CHECK_SEND.readingCopy },
                { id: 'summary', textValue: CHECK_SEND.reviewSummaryPdf, content: CHECK_SEND.reviewSummaryPdf },
                ...(canWithdraw
                  ? [{ id: 'withdraw', textValue: CHECK_SEND.withdrawAction, content: CHECK_SEND.withdrawAction }]
                  : []),
              ];

              return (
                <li
                  key={sub.id}
                  data-testid={`customer-submission-row-${sub.submissionSequence}`}
                  className="flex flex-col gap-3 rounded-card bg-wash p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-body font-bold text-text">Submission #{sub.submissionSequence}</h4>
                      <span className="font-mono text-meta text-muted tabular-nums">Rev {sub.submittedRevision}</span>
                      <StatusChip tone={submissionStatusTone(sub.submissionState)}>
                        {nextRound
                          ? `${submissionStateShortLabel(sub.submissionState)} by #${nextRound}`
                          : submissionStateShortLabel(sub.submissionState)}
                      </StatusChip>
                    </div>
                    <p className="text-label text-muted">
                      {sub.submittedByName} ·{' '}
                      <time dateTime={sub.submittedAt}>{new Date(sub.submittedAt).toLocaleString()}</time>
                    </p>
                    <p className="text-label text-muted">
                      {factoryApprovalLabel(sub.factoryApprovalStatus)} ·{' '}
                      {sub.submissionState === 'revision_requested' && sub.totalFeedbackCount === 0
                        ? 'Changes requested — open to read notes'
                        : `${sub.openFeedbackCount} open of ${sub.totalFeedbackCount} feedback ${sub.totalFeedbackCount === 1 ? 'note' : 'notes'}`}{' '}
                      · {sub.frozenAssetsCount} {sub.frozenAssetsCount === 1 ? 'file' : 'files'}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      size="small"
                      data-testid={`btn-inspect-submission-${sub.submissionSequence}`}
                      onPress={() => setInspectedSubmissionId(sub.id)}
                    >
                      {CHECK_SEND.viewFeedback}
                    </Button>
                    <DeferredMenu
                      label={`More for submission #${sub.submissionSequence}`}
                      trigger={
                        <Button
                          size="small"
                          variant="quiet"
                          aria-label={`More for submission #${sub.submissionSequence}`}
                        >
                          <MoreHorizontal aria-hidden className="size-4" />
                          More
                        </Button>
                      }
                      items={moreItems}
                      onAction={(key) => {
                        const action = String(key);
                        if (action === 'pdf') void handleDownloadSubmittedPdf(sub.id);
                        else if (action === 'reading') void handleDownloadReadingCopy(sub.id);
                        else if (action === 'summary') void handleDownloadReviewSummaryPdf(sub.id);
                        else if (action === 'withdraw') {
                          setWithdrawReason('');
                          setWithdrawError(null);
                          setWithdrawTarget(sub);
                        }
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 4. Saved Versions (Revision Snapshots) */}
      <section
        aria-label={CHECK_SEND.versionsHeading}
        className="flex flex-col gap-4 rounded-panel bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-col gap-1">
          <h3 className="flex items-center gap-2 text-subhead font-bold text-text">
            <History aria-hidden className="size-5 text-accent" />
            {CHECK_SEND.versionsHeading} ({revisions.length})
          </h3>
          <p className="text-label text-muted">{CHECK_SEND.versionsHelp}</p>
        </div>

        {!isReadOnly && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <TextField
                label="Revision snapshot notes"
                value={revisionNotesInput}
                onChange={setRevisionNotesInput}
                placeholder="e.g. Proto 1 fit adjustments"
              />
            </div>
            <Button isDisabled={savingSnapshot} onPress={() => void handleSaveSnapshot()}>
              {savingSnapshot ? 'Saving…' : CHECK_SEND.saveSnapshot}
            </Button>
          </div>
        )}

        {revisions.length > 0 && (
          <ul id={revisionsListId} className="flex flex-col gap-2">
            {visibleRevisions.map((rev) => (
              <li key={rev.id} className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-mono text-label font-semibold text-text tabular-nums">
                    {rev.revisionLabel} (Rev #{rev.revisionNumber})
                  </span>
                  <span className="text-label text-muted">{rev.revisionNotes}</span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    size="small"
                    variant="quiet"
                    data-testid={`btn-compare-revision-${rev.revisionNumber}`}
                    onPress={() => openComparisonWithPair(`revision:${rev.id}`, 'draft')}
                  >
                    <FileDiff aria-hidden className="size-4" />
                    {CHECK_SEND.compareVersionAction}
                  </Button>
                  {!isReadOnly && (
                    <Button
                      size="small"
                      data-testid={`btn-restore-revision-${rev.revisionNumber}`}
                      onPress={() => setRestoreTarget(rev)}
                    >
                      Restore
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {revisions.length > INITIAL_REVISIONS && (
          <div>
            <Button
              size="small"
              variant="quiet"
              isExpanded={showAllRevisions}
              aria-controls={revisionsListId}
              onPress={() => setShowAllRevisions((open) => !open)}
            >
              {showAllRevisions ? 'Show fewer versions' : `Show all ${revisions.length} versions`}
            </Button>
          </div>
        )}
      </section>

      {/* Restore Saved Version Confirmation Dialog */}
      <Dialog
        title={CHECK_SEND.restoreTitle}
        isOpen={Boolean(restoreTarget)}
        onOpenChange={(open) => {
          if (!open && !isRestoring) setRestoreTarget(null);
        }}
        isDismissable={!isRestoring}
      >
        {(close) => (
          <div className="flex flex-col gap-4">
            <p className="text-label text-muted">{CHECK_SEND.restoreBody}</p>
            {restoreTarget && (
              <div className="flex flex-col gap-0.5 rounded-card bg-wash p-4">
                <span className="font-mono text-label font-semibold text-text tabular-nums">
                  {restoreTarget.revisionLabel} (Rev #{restoreTarget.revisionNumber})
                </span>
                <span className="text-label text-muted">{restoreTarget.revisionNotes}</span>
              </div>
            )}

            {/* Rollback Diff Preview */}
            <div data-testid="restore-diff-preview" className="flex flex-col gap-3 rounded-card bg-wash p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-label font-semibold text-text">{CHECK_SEND.restorePreviewHeading}</h4>
                {restorePreviewReport && (
                  <span className="font-mono text-meta text-muted tabular-nums">
                    {restorePreviewReport.summaryCounts.totalChanges}{' '}
                    {restorePreviewReport.summaryCounts.totalChanges === 1 ? 'change' : 'changes'} ·{' '}
                    {restorePreviewReport.summaryCounts.added} added, {restorePreviewReport.summaryCounts.modified}{' '}
                    changed, {restorePreviewReport.summaryCounts.removed} removed
                  </span>
                )}
              </div>

              {isLoadingRestorePreview && (
                <p className="text-label text-muted" role="status">
                  {CHECK_SEND.restorePreviewLoading}
                </p>
              )}

              {currentRestorePreview?.error && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-label text-danger">{CHECK_SEND.restorePreviewFailed}</p>
                  <Button size="small" variant="quiet" onPress={() => setRestorePreviewAttempt((n) => n + 1)}>
                    {COMPARE_VIEW.tryAgain}
                  </Button>
                </div>
              )}

              {restorePreviewReport?.isIdenticalTechnicalContent && (
                <p className="text-label text-muted">{CHECK_SEND.restorePreviewNoChanges}</p>
              )}

              {restorePreviewReport?.changes.some((c) => Boolean(c.unitMismatchWarning)) && (
                <p
                  data-testid="restore-unit-mismatch-warning"
                  className="rounded-card bg-surface p-3 text-label text-text"
                >
                  {COMPARE_VIEW.unitMismatch}
                </p>
              )}

              {groupedRestoreChanges.length > 0 && (
                <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
                  {groupedRestoreChanges.map(({ section, items }) => {
                    const showAllInSection = Boolean(expandedRestoreSections[section]);
                    const visibleItems = showAllInSection ? items : items.slice(0, INITIAL_RESTORE_SECTION_ITEMS);
                    const seenKeys = new Map<string, number>();
                    return (
                      <details key={section} className="rounded-card bg-surface px-3 py-1">
                        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-label font-semibold text-text">
                          <span>{COMPARISON_SECTION_LABELS[section]}</span>
                          <span className="font-mono text-meta text-muted tabular-nums">
                            {items.length} {items.length === 1 ? 'change' : 'changes'}
                          </span>
                        </summary>
                        <ul className="flex flex-col gap-2 pb-3">
                          {visibleItems.map((entry) => {
                            const baseEntryKey = `${entry.entityId}-${entry.fieldPath}`;
                            const seenCount = seenKeys.get(baseEntryKey) ?? 0;
                            seenKeys.set(baseEntryKey, seenCount + 1);
                            const uniqueKey = seenCount === 0 ? baseEntryKey : `${baseEntryKey}-${seenCount}`;
                            return (
                              <li
                                key={uniqueKey}
                                className="flex flex-col gap-1 rounded-card bg-wash p-3 [overflow-wrap:anywhere]"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <StatusChip tone={changeKindTone(entry.changeKind)}>
                                    {CHANGE_KIND_LABELS[entry.changeKind]}
                                  </StatusChip>
                                  {entry.unitMismatchWarning && (
                                    <StatusChip tone="warning">{COMPARE_VIEW.unitChanged}</StatusChip>
                                  )}
                                  <span className="text-label font-semibold text-text">
                                    {entry.entityCode ? `${entry.entityCode} · ` : ''}
                                    {entry.entityLabel}
                                  </span>
                                </div>
                                <span className="text-meta text-muted">{formatCompareFieldLabel(entry.fieldPath)}</span>
                                <div className="font-mono text-meta text-text tabular-nums">
                                  <span className="text-muted line-through">
                                    {formatCompareValue(entry.fieldPath, entry.previousValue, entry.previousUnit)}
                                  </span>
                                  {' → '}
                                  <span className="font-semibold">
                                    {entry.changeKind === 'removed'
                                      ? 'Removed'
                                      : formatCompareValue(entry.fieldPath, entry.currentValue, entry.currentUnit)}
                                  </span>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                        {items.length > INITIAL_RESTORE_SECTION_ITEMS && (
                          <div className="pb-2">
                            <Button
                              size="small"
                              variant="quiet"
                              onPress={() =>
                                setExpandedRestoreSections((prev) => ({ ...prev, [section]: !prev[section] }))
                              }
                            >
                              {showAllInSection ? 'Show fewer' : `Show all ${items.length} in section`}
                            </Button>
                          </div>
                        )}
                      </details>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" isDisabled={isRestoring} onPress={close}>
                {CHECK_SEND.cancel}
              </Button>
              <Button
                variant="primary"
                data-testid="btn-confirm-restore-version"
                isDisabled={isRestoring || isLoadingRestorePreview}
                onPress={() => void handleConfirmRestore()}
              >
                {isRestoring ? 'Restoring…' : CHECK_SEND.restoreAction}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Withdraw Submission Confirmation Dialog */}
      <Dialog
        title={
          withdrawTarget ? `Take round #${withdrawTarget.submissionSequence} out of review?` : CHECK_SEND.withdrawAction
        }
        isOpen={Boolean(withdrawTarget)}
        onOpenChange={(open) => {
          if (!open && !isWithdrawing) {
            setWithdrawTarget(null);
            setWithdrawError(null);
          }
        }}
        isDismissable={!isWithdrawing}
      >
        {(close) => (
          <div className="flex flex-col gap-4">
            <p className="text-label text-muted">{CHECK_SEND.withdrawHelp}</p>
            <TextField
              label={CHECK_SEND.withdrawReasonLabel}
              multiline
              value={withdrawReason}
              onChange={setWithdrawReason}
              errorMessage={withdrawError}
              isDisabled={isWithdrawing}
              placeholder="Share a short note so staff know why this round was withdrawn."
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" isDisabled={isWithdrawing} onPress={close}>
                {CHECK_SEND.cancel}
              </Button>
              <Button variant="primary" isDisabled={isWithdrawing} onPress={() => void handleConfirmWithdraw()}>
                {isWithdrawing ? CHECK_SEND.withdrawing : CHECK_SEND.withdrawConfirm}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* 5-Step Send for Review Dialog / Sheet */}
      <SendForReviewDialog
        isOpen={sendDialogOpen}
        onClose={() => setSendDialogOpen(false)}
        project={project}
        submissions={submissions}
        projectAssets={projectAssets}
        validationReport={validationReport}
        draftSaved={draftSaved}
        isSavingDraft={isSavingDraft}
        onSaveWorkingDraft={() => onSaveProject(false)}
        onOpenPdfPublisher={onOpenPdfPublisher}
        onCommitted={async (_receipt, updatedSubmissions) => {
          setSubmissions(updatedSubmissions);
          await onSubmissionCommitted?.();
        }}
        onInspectSubmission={(id) => setInspectedSubmissionId(id)}
        onStatusMessage={onStatusMessage}
      />

      {/* Read-Only Submission & Feedback Sheet */}
      <SubmissionDetailSheet
        submissionId={inspectedSubmissionId}
        project={project}
        canCustomerSubmit={canCustomerSubmit}
        responseDrafts={responseDrafts}
        setResponseDrafts={setResponseDrafts}
        onClose={() => setInspectedSubmissionId(null)}
        onJumpToWorkingDraftSection={onJumpToWorkingDraftSection}
        onFeedbackReplied={() => void loadHistoryAndAssets()}
        onStatusMessage={onStatusMessage}
      />
    </div>
  );
}
