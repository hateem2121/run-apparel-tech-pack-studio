import { RefreshCw } from 'lucide-react';
import type { LibraryWhereUsedEntry } from '../../../domain/materialLibrarySchemas';
import { Button } from '../../components/Button';
import { StatusChip } from '../../components/StatusChip';
import { LibraryWhereUsedHeading } from './LibraryDrawerShell';

type LibraryWhereUsedPanelProps = {
  whereUsed: LibraryWhereUsedEntry[];
  propagating: boolean;
  onPropagate: () => void;
  itemLabelPrefix: 'Item' | 'Row';
  panelTestId: string;
  propagateButtonTestId: string;
};

export function LibraryWhereUsedPanel({
  whereUsed,
  propagating,
  onPropagate,
  itemLabelPrefix,
  panelTestId,
  propagateButtonTestId,
}: LibraryWhereUsedPanelProps) {
  const eligibleDraftEntries = whereUsed.filter((entry) => entry.isDraftEligible);
  const nonDraftOrDetachedEntries = whereUsed.filter((entry) => !entry.isDraftEligible);

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4" data-testid={panelTestId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <LibraryWhereUsedHeading count={whereUsed.length} />
          <p className="text-meta text-muted">
            {eligibleDraftEntries.length} linked draft style(s) eligible for update
            {nonDraftOrDetachedEntries.length > 0
              ? ` · ${nonDraftOrDetachedEntries.length} skipped (submitted or detached)`
              : ''}
          </p>
        </div>
        {eligibleDraftEntries.length > 0 && (
          <Button
            size="small"
            variant="primary"
            isDisabled={propagating}
            data-testid={propagateButtonTestId}
            onPress={onPropagate}
          >
            <RefreshCw aria-hidden className="size-4" />
            {propagating
              ? 'Updating drafts…'
              : `Push update to ${eligibleDraftEntries.length} draft${eligibleDraftEntries.length === 1 ? '' : 's'}`}
          </Button>
        )}
      </div>

      {whereUsed.length === 0 ? (
        <p className="text-compact text-muted">Not linked to any tech packs yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {whereUsed.map((entry) => (
            <li
              key={`${entry.projectId}_${entry.projectItemId}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-button bg-raised px-3 py-2 text-compact"
            >
              <div className="flex flex-col">
                <span className="font-semibold">
                  <span className="font-mono">{entry.styleCode}</span> · {entry.styleName}
                </span>
                <span className="text-meta text-muted">
                  {itemLabelPrefix} {entry.projectItemCode || entry.projectItemId} · linked v{entry.linkedVersion}
                </span>
              </div>
              <StatusChip tone={entry.isDraftEligible ? 'done' : 'todo'}>
                {entry.syncMode === 'detached'
                  ? 'Detached (skipped)'
                  : entry.isDraftEligible
                    ? `Draft (${entry.lifecycleState})`
                    : `${entry.lifecycleState} (protected)`}
              </StatusChip>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
