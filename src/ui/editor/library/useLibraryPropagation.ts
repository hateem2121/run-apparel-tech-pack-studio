import { useCallback, useState } from 'react';
import type { LibraryItemType } from '../../../domain/materialLibrarySchemas';
import { techPackApiClient } from '../../../services/apiClient';

type UseLibraryPropagationOptions<TItemType extends LibraryItemType> = {
  projectId: string;
  onReloadProject?: () => void;
  onAnnouncement: (message: string) => void;
  onStatusMessage: (message: string | null) => void;
  onError: (message: string | null) => void;
  refreshItemDetail: (itemId: string, itemType: TItemType) => Promise<void>;
  reloadList: () => Promise<void>;
  errorFallbackMessage?: string;
};

export function useLibraryPropagation<TItemType extends LibraryItemType>({
  projectId,
  onReloadProject,
  onAnnouncement,
  onStatusMessage,
  onError,
  refreshItemDetail,
  reloadList,
  errorFallbackMessage = 'Could not push library update.',
}: UseLibraryPropagationOptions<TItemType>) {
  const [propagating, setPropagating] = useState(false);

  const propagate = useCallback(
    async (itemId: string, itemType: TItemType) => {
      setPropagating(true);
      onError(null);
      onStatusMessage(null);
      try {
        const { result } = await techPackApiClient.propagateLibraryItem(itemId, { itemType });
        const skippedCount = result.skippedProjects.length;
        const summary = `Pushed v${result.libraryVersion} to ${result.updatedProjectIds.length} draft style(s)${
          skippedCount > 0 ? ` (${skippedCount} skipped — submitted or detached)` : ''
        }.`;
        onStatusMessage(summary);
        onAnnouncement(summary);
        if (result.updatedProjectIds.includes(projectId)) {
          onReloadProject?.();
        }
        await Promise.all([refreshItemDetail(itemId, itemType), reloadList()]);
      } catch (err) {
        onError(err instanceof Error ? err.message : errorFallbackMessage);
      } finally {
        setPropagating(false);
      }
    },
    [
      projectId,
      onReloadProject,
      onAnnouncement,
      onStatusMessage,
      onError,
      refreshItemDetail,
      reloadList,
      errorFallbackMessage,
    ],
  );

  return { propagating, propagate };
}
