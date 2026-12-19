import { useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { ImportHistoryJobRecord, SavedMappingProfile } from '../../../domain/importSchemas';
import type { ProjectRevisionSummary, TechPackProject } from '../../../domain/schemas';
import type { ValidationReadinessReport } from '../../../domain/validationEngine';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { IMPORT_FLOW } from '../../copy/terms';
import { TARGET_DOMAIN_LABELS } from './importHelpers';

export type PastImportsSheetProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  project: TechPackProject;
  revisions: ProjectRevisionSummary[];
  isReadOnly: boolean;
  onProjectUpdated(
    project: TechPackProject,
    revisions?: ProjectRevisionSummary[],
    validation?: ValidationReadinessReport,
  ): void;
};

/**
 * Past imports drawer (Plan 3, Task 10), opened from More -> Past imports.
 * Lists every committed import for this pack and lets the user undo one by
 * restoring the version saved right before it.
 */
export function PastImportsSheet({
  isOpen,
  onOpenChange,
  project,
  revisions,
  isReadOnly,
  onProjectUpdated,
}: PastImportsSheetProps) {
  const [history, setHistory] = useState<ImportHistoryJobRecord[]>([]);
  const [profiles, setProfiles] = useState<SavedMappingProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState<{ job: ImportHistoryJobRecord; revision: ProjectRevisionSummary } | null>(null);
  const [confirmDeleteProfile, setConfirmDeleteProfile] = useState<SavedMappingProfile | null>(null);
  const [deletingProfileId, setDeletingProfileId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setMessage(null);
    Promise.all([
      techPackApiClient.listImportHistory(project.id),
      techPackApiClient.listSavedMappingProfiles(),
    ])
      .then(([histRes, profRes]) => {
        if (cancelled) return;
        setHistory(histRes.history);
        setProfiles(profRes.profiles);
      })
      .catch(() => {
        if (!cancelled) setMessage({ tone: 'error', text: 'Could not load past imports. Try again.' });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, project.id]);

  const handleRestore = async () => {
    if (!confirmUndo) return;
    setRestoring(true);
    setMessage(null);
    try {
      const res = await techPackApiClient.restoreRevision(project.id, confirmUndo.revision.id);
      onProjectUpdated(res.project, res.revisions, res.validationReport);
      setMessage({
        tone: 'ok',
        text: `Undid import "${confirmUndo.job.fileName}" by restoring version ${confirmUndo.revision.revisionNumber}.`,
      });
      setConfirmUndo(null);
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not undo that import.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const handleDeleteProfile = async () => {
    if (!confirmDeleteProfile || deletingProfileId || isReadOnly) return;
    const target = confirmDeleteProfile;
    setDeletingProfileId(target.id);
    setMessage(null);
    try {
      await techPackApiClient.deleteMappingProfile(target.id);
      setProfiles(prev => prev.filter(p => p.id !== target.id));
      setMessage({ tone: 'ok', text: `Removed saved column match "${target.name}".` });
      setConfirmDeleteProfile(null);
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : `Could not remove "${target.name}". Try again.`,
      });
      setConfirmDeleteProfile(null);
    } finally {
      setDeletingProfileId(null);
    }
  };

  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={IMPORT_FLOW.pastImports} width="wide">
      <div className="flex flex-col gap-6" data-testid="import-history-stage">
        <p className="text-[15px] text-muted">{IMPORT_FLOW.pastImportsHelp}</p>

        <StatusMessage
          message={message?.text ?? null}
          tone={message?.tone === 'error' ? 'error' : 'success'}
          className={`rounded-card bg-wash p-3 text-[15px] ${
            message?.tone === 'ok' ? 'text-text' : 'text-danger'
          }`}
        />

        {loading ? (
          <p className="text-[15px] text-muted">Loading past imports…</p>
        ) : history.length === 0 ? (
          <p className="rounded-card bg-surface p-4 text-[15px] text-muted">{IMPORT_FLOW.noPastImports}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {history.map(job => {
              const priorRev = revisions.find(r => r.revisionNumber === job.basedOnRevision);
              return (
                <li
                  key={job.id}
                  data-testid={`import-history-job-${job.id}`}
                  className="flex flex-col gap-3 rounded-card bg-surface p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusChip tone="done">{`v${job.basedOnRevision} → v${job.createdRevisionNumber}`}</StatusChip>
                      <span className="text-body font-bold text-text [overflow-wrap:anywhere]">{job.fileName}</span>
                    </div>
                    <span className="font-mono text-[13px] text-muted">
                      {new Date(job.createdAt).toLocaleDateString()}
                    </span>
                  </div>

                  <p className="text-[15px] text-muted">
                    {job.sheetNames && job.sheetNames.length > 1
                      ? `${job.sheetNames.length} sheets (${job.sheetNames.join(', ')})`
                      : TARGET_DOMAIN_LABELS[job.targetDomain]}{' '}
                    · Added or updated{' '}
                    <strong className="text-text">{job.acceptedRecordsCount}</strong>{' '}
                    {job.acceptedRecordsCount === 1 ? 'row' : 'rows'}
                    {job.rejectedRecordsCount > 0 ? ` · ${job.rejectedRecordsCount} held back` : ''}
                  </p>

                  {job.appliedChangesSummary.length > 0 && (
                    <p className="rounded-button bg-raised p-3 font-mono text-[13px] text-muted [overflow-wrap:anywhere]">
                      {job.appliedChangesSummary.join(' · ')}
                    </p>
                  )}

                  {!isReadOnly && priorRev && (
                    <div className="flex justify-end">
                      <Button
                        variant="quiet"
                        onPress={() => setConfirmUndo({ job, revision: priorRev })}
                      >
                        <RotateCcw className="size-4" aria-hidden />
                        {IMPORT_FLOW.undoImport}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {profiles.length > 0 && (
          <section aria-labelledby="saved-profiles-title" className="flex flex-col gap-3">
            <h4 id="saved-profiles-title" className="text-body font-bold text-text">
              Saved column matches ({profiles.length})
            </h4>
            <ul className="flex flex-col gap-2">
              {profiles.map(prof => (
                <li
                  key={prof.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-surface p-3"
                >
                  <div>
                    <p className="text-[15px] font-semibold text-text">{prof.name}</p>
                    <p className="text-[13px] text-muted">
                      {TARGET_DOMAIN_LABELS[prof.targetDomain]} · {prof.config.columnRules.length} columns
                    </p>
                  </div>
                  {!isReadOnly && (
                    <Button
                      variant="quiet"
                      className="text-danger"
                      aria-label={`Remove ${prof.name}`}
                      isDisabled={deletingProfileId === prof.id}
                      onPress={() => setConfirmDeleteProfile(prof)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                      {deletingProfileId === prof.id ? 'Removing…' : 'Remove'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="flex justify-end pt-2">
          <Button variant="primary" onPress={() => onOpenChange(false)}>
            {IMPORT_FLOW.done}
          </Button>
        </div>
      </div>

      <Dialog
        isOpen={confirmUndo !== null}
        onOpenChange={open => {
          if (!open) setConfirmUndo(null);
        }}
        title="Undo this import?"
      >
        {confirmUndo && (
          <div className="flex flex-col gap-4">
            <p className="text-[15px] text-muted">
              This will restore version {confirmUndo.revision.revisionNumber} from right before{' '}
              <strong className="text-text">{confirmUndo.job.fileName}</strong> was brought in.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="quiet" isDisabled={restoring} onPress={() => setConfirmUndo(null)}>
                {IMPORT_FLOW.cancel}
              </Button>
              <Button variant="primary" isDisabled={restoring} onPress={() => void handleRestore()}>
                {restoring ? 'Restoring…' : 'Restore version'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        isOpen={confirmDeleteProfile !== null}
        title="Remove saved column match?"
        itemName={confirmDeleteProfile?.name ?? ''}
        warningText="This permanently deletes this saved column mapping profile. This cannot be undone."
        confirmLabel="Remove permanently"
        pendingLabel="Removing…"
        cancelLabel="Keep profile"
        isPending={deletingProfileId !== null}
        onConfirm={() => void handleDeleteProfile()}
        onCancel={() => {
          if (!deletingProfileId) setConfirmDeleteProfile(null);
        }}
      />
    </Sheet>
  );
}
