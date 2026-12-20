import type { DraftConflict } from '../../domain/mergeProjectDraft';
import type { TechPackProject } from '../../domain/schemas';
import type { BufferedDraftEnvelope } from '../../services/draftRecoveryService';
import { Button } from '../components/Button';

function conflictValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Empty';
  if (typeof value !== 'object') return String(value);
  return JSON.stringify(value, null, 2);
}

function conflictLabel(field: string, project: TechPackProject): string {
  const [area, id, ...parts] = field.split('.');
  const row = area === 'pointsOfMeasure' ? project.pointsOfMeasure.find((pom) => pom.id === id) : undefined;
  if (row && parts[0] === 'baseSizeValue') return `${row.name} (${row.pomCode}), starting size measurement`;
  if (row && parts[0] === 'gradedValues' && parts[1]) return `${row.name} (${row.pomCode}), size ${parts[1]}`;
  if (row && parts[0] === 'pomCode') return `${row.name}, measurement code`;
  return field
    .split('.')
    .map((part) => part.replace(/([a-z])([A-Z])/g, '$1 $2'))
    .join(' / ');
}

export type EditorBannersProps = {
  project: TechPackProject;
  draftCopyUnavailable?: boolean;
  onDownloadLocalDraft?: () => void;
  recoverableDraft?: BufferedDraftEnvelope | null;
  onRestoreBufferedDraft?: () => void;
  onDiscardBufferedDraft?: () => void;
  conflictError?: string | null;
  conflicts?: DraftConflict[];
  onResolveConflict(preferDraft: boolean): void;
  onReloadFromServer?: () => void;
  onReopenSavedPack?: () => void;
};

const band = 'mx-3 mt-3 flex flex-col gap-3 rounded-card bg-wash p-4 sm:mx-6';

/**
 * The notices that can sit under the editor's bar (Plan 3, Task 2): a draft
 * copy that could not be kept, unsaved edits found in this browser, and a save
 * conflict with the choices to settle it. Same actions as before; soft bands
 * instead of coloured boxes.
 */
export function EditorBanners(props: EditorBannersProps) {
  const {
    project,
    draftCopyUnavailable,
    onDownloadLocalDraft,
    recoverableDraft,
    onRestoreBufferedDraft,
    onDiscardBufferedDraft,
    conflictError,
    conflicts,
    onResolveConflict,
    onReloadFromServer,
    onReopenSavedPack,
  } = props;
  const hasLinkedRemoval = conflicts?.some((conflict) => conflict.linkedRemoval);
  const hasProtectedCodes = conflicts?.some((conflict) => conflict.formulaCodeProtection);
  const hasOther = conflicts?.some((conflict) => !conflict.linkedRemoval && !conflict.formulaCodeProtection);

  return (
    <>
      {draftCopyUnavailable && (
        <div className={band}>
          <p role="status">
            The browser couldn’t keep a recovery copy. Save your changes or download the draft before leaving.
          </p>
          {onDownloadLocalDraft && (
            <div>
              <Button size="small" onPress={onDownloadLocalDraft}>
                Download unsaved draft
              </Button>
            </div>
          )}
        </div>
      )}

      {recoverableDraft && (
        <div className={band}>
          <p>
            <strong>Unsaved edits found.</strong> This browser kept a copy from{' '}
            {new Date(recoverableDraft.savedAtIso).toLocaleString()}.
          </p>
          <div className="flex flex-wrap gap-2">
            {onRestoreBufferedDraft && (
              <Button size="small" onPress={onRestoreBufferedDraft}>
                Restore unsaved draft
              </Button>
            )}
            {onDiscardBufferedDraft && (
              <Button size="small" variant="quiet" onPress={onDiscardBufferedDraft}>
                Discard unsaved draft
              </Button>
            )}
          </div>
        </div>
      )}

      {conflictError && (
        <section aria-label="Review save conflict" className={band}>
          <p role="status" className="font-semibold">
            {conflictError}
          </p>
          {conflicts?.length ? (
            <>
              <dl className="flex flex-col gap-4">
                {conflicts.map(
                  ({ field, saved, draft, linkedRemoval, measurementCodeConflict, formulaCodeProtection }) => (
                    <div key={field} className="flex flex-col gap-2 rounded-card bg-raised p-4">
                      <dt className="font-semibold">
                        {linkedRemoval?.label ??
                          (formulaCodeProtection
                            ? 'Measurement code needed by a formula'
                            : measurementCodeConflict
                              ? 'Measurement codes in conflict'
                              : conflictLabel(field, project))}
                      </dt>
                      {linkedRemoval ? (
                        <dd className="flex flex-col gap-2 [overflow-wrap:anywhere]">
                          <p>
                            <strong>Saved version</strong> {conflictValue(saved)}
                          </p>
                          <p>
                            <strong>Your draft</strong> {conflictValue(draft)}
                          </p>
                          <p>One or more edits still use this {linkedRemoval.kind}.</p>
                          <ul className="list-disc pl-5">
                            {linkedRemoval.uses.map((use) => (
                              <li key={use}>{use}</li>
                            ))}
                          </ul>
                        </dd>
                      ) : formulaCodeProtection ? (
                        <dd className="flex flex-col gap-2 [overflow-wrap:anywhere]">
                          <p>{formulaCodeProtection.label}</p>
                          <p>
                            <strong>{formulaCodeProtection.requested}</strong>{' '}
                            {formulaCodeProtection.lengthLimit
                              ? 'would make a size formula too long to save.'
                              : 'can’t be used as a measurement code in a formula.'}{' '}
                            The combined draft uses <strong>{formulaCodeProtection.kept}</strong> so the formulas can
                            still use this measurement.
                          </p>
                          <ul className="list-disc pl-5">
                            {formulaCodeProtection.users.map((user) => (
                              <li key={user}>{user}</li>
                            ))}
                          </ul>
                        </dd>
                      ) : (
                        <dd className="flex flex-col gap-2">
                          {measurementCodeConflict && (
                            <p>
                              Different measurements would share the same code. Choose which set of codes to keep. Each
                              measurement and its size values stay in the pack.
                            </p>
                          )}
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <strong>{measurementCodeConflict ? 'Use saved codes' : 'Saved value'}</strong>
                              <p className="max-h-40 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                                {conflictValue(saved)}
                              </p>
                            </div>
                            <div>
                              <strong>{measurementCodeConflict ? 'Use my codes' : 'Your edit'}</strong>
                              <p className="max-h-40 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                                {conflictValue(draft)}
                              </p>
                            </div>
                          </div>
                        </dd>
                      )}
                    </div>
                  ),
                )}
              </dl>
              {hasLinkedRemoval && (
                <p>
                  The combined draft keeps the items still in use. To remove one, choose <strong>Remove</strong> beside
                  it and review what uses it.
                </p>
              )}
              {hasProtectedCodes && (
                <p>To use a different code, choose one these formulas can use or edit the formulas first.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {hasOther ? (
                  <>
                    <Button size="small" onPress={() => onResolveConflict(false)}>
                      Keep saved values in conflicts
                    </Button>
                    <Button size="small" onPress={() => onResolveConflict(true)}>
                      Keep my edits in conflicts
                    </Button>
                  </>
                ) : (
                  <Button size="small" onPress={() => onResolveConflict(false)}>
                    Review combined draft
                  </Button>
                )}
                {(hasLinkedRemoval || hasProtectedCodes) && onDownloadLocalDraft && (
                  <Button size="small" onPress={onDownloadLocalDraft}>
                    Download my draft
                  </Button>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="small" onPress={onReloadFromServer}>
                Compare with latest saved pack
              </Button>
              <Button size="small" onPress={onDownloadLocalDraft}>
                Download my draft
              </Button>
              {recoverableDraft === null && conflictError.startsWith('This older browser draft') && (
                <Button size="small" onPress={onReopenSavedPack}>
                  Open latest saved pack
                </Button>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
