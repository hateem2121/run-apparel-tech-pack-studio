import { useEffect, useState } from 'react';
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Button } from '../components/Button';
import { CheckboxRow } from '../components/CheckboxRow';
import { Dialog } from '../components/Dialog';
import { Select, SelectItem } from '../components/Select';
import { TextField } from '../components/TextField';

export function MoveToFolderDialog({
  isOpen,
  onOpenChange,
  targetLabel,
  folders,
  initialFolder,
  busy,
  onConfirm,
}: {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  targetLabel: string;
  folders: string[];
  initialFolder?: string;
  busy: boolean;
  onConfirm(folderName: string): Promise<void>;
}) {
  const [selectedFolder, setSelectedFolder] = useState(initialFolder || folders[0] || 'General Development');
  const [customFolder, setCustomFolder] = useState('');

  useEffect(() => {
    if (isOpen) {
      setSelectedFolder(initialFolder || folders[0] || 'General Development');
      setCustomFolder('');
    }
  }, [isOpen, initialFolder, folders]);

  const resolvedFolder = customFolder.trim() || selectedFolder;

  return (
    <Dialog
      title={`Move ${targetLabel} to folder`}
      isOpen={isOpen}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      data-testid="move-folder-dialog"
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
    >
      {(close) => (
        <>
          <Select
            label="Existing folder"
            value={selectedFolder}
            onChange={(key) => {
              if (key) setSelectedFolder(String(key));
            }}
          >
            {folders.map((folder) => (
              <SelectItem key={folder} id={folder}>
                {folder}
              </SelectItem>
            ))}
          </Select>
          <TextField
            label="Or create a new folder"
            value={customFolder}
            onChange={setCustomFolder}
            placeholder="e.g. SS27 Capsule"
            inputTestId="input-move-new-folder"
          />
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <Button isDisabled={busy} onPress={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              isDisabled={busy || !resolvedFolder}
              data-testid="btn-confirm-move-folder"
              onPress={() => void onConfirm(resolvedFolder)}
            >
              {busy ? 'Moving…' : 'Move to folder'}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function BulkStageDialog({
  isOpen,
  onOpenChange,
  count,
  busy,
  onConfirm,
}: {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  count: number;
  busy: boolean;
  onConfirm(stage: 'draft' | 'in_progress'): Promise<void>;
}) {
  const [stage, setStage] = useState<'draft' | 'in_progress'>('in_progress');

  return (
    <Dialog
      title={`Set stage for ${count} ${count === 1 ? 'style' : 'styles'}`}
      isOpen={isOpen}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      data-testid="bulk-stage-dialog"
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
    >
      {(close) => (
        <>
          <p className="text-label text-muted">
            Move selected styles between Draft and In progress. Styles already sent to RUN APPAREL or archived are kept
            unchanged.
          </p>
          <ToggleButtonGroup
            aria-label="Choose stage"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[stage]}
            onSelectionChange={(keys) => {
              const chosen = [...keys][0];
              setStage(chosen === 'draft' ? 'draft' : 'in_progress');
            }}
            className="grid grid-cols-2 gap-3"
          >
            <ToggleButton
              id="draft"
              data-testid="stage-option-draft"
              className="flex min-h-11 cursor-pointer flex-col items-start gap-0.5 rounded-card border border-line-control bg-surface p-3 text-left outline-hidden data-selected:border-text data-selected:bg-wash data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
            >
              <span className="text-label font-semibold text-text">Draft</span>
              <span className="text-meta text-muted">Early planning and setup</span>
            </ToggleButton>
            <ToggleButton
              id="in_progress"
              data-testid="stage-option-in-progress"
              className="flex min-h-11 cursor-pointer flex-col items-start gap-0.5 rounded-card border border-line-control bg-surface p-3 text-left outline-hidden data-selected:border-text data-selected:bg-wash data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
            >
              <span className="text-label font-semibold text-text">In progress</span>
              <span className="text-meta text-muted">Active spec work</span>
            </ToggleButton>
          </ToggleButtonGroup>
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <Button isDisabled={busy} onPress={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              isDisabled={busy}
              data-testid="btn-confirm-bulk-stage"
              onPress={() => void onConfirm(stage)}
            >
              {busy ? 'Updating…' : 'Update stage'}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function BulkSeasonTagsDialog({
  isOpen,
  onOpenChange,
  count,
  busy,
  onConfirm,
}: {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  count: number;
  busy: boolean;
  onConfirm(patch: { seasonOrCollection?: string; addTags?: string[]; removeTags?: string[] }): Promise<void>;
}) {
  const [updateSeason, setUpdateSeason] = useState(false);
  const [season, setSeason] = useState('');
  const [addTagsRaw, setAddTagsRaw] = useState('');
  const [removeTagsRaw, setRemoveTagsRaw] = useState('');

  useEffect(() => {
    if (isOpen) {
      setUpdateSeason(false);
      setSeason('');
      setAddTagsRaw('');
      setRemoveTagsRaw('');
    }
  }, [isOpen]);

  const parseTags = (raw: string) =>
    raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

  const addTags = parseTags(addTagsRaw);
  const removeTags = parseTags(removeTagsRaw);
  const hasChanges = updateSeason || addTags.length > 0 || removeTags.length > 0;

  return (
    <Dialog
      title={`Edit season and tags for ${count} ${count === 1 ? 'style' : 'styles'}`}
      isOpen={isOpen}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      data-testid="bulk-season-tags-dialog"
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
    >
      {(close) => (
        <>
          <CheckboxRow
            label="Update season or collection"
            isSelected={updateSeason}
            onChange={setUpdateSeason}
            inputTestId="checkbox-bulk-update-season"
          />
          {updateSeason && (
            <TextField
              label="Season or collection"
              value={season}
              onChange={setSeason}
              placeholder="e.g. AW26"
              inputTestId="input-bulk-season"
            />
          )}
          <TextField
            label="Add tags (comma-separated)"
            value={addTagsRaw}
            onChange={setAddTagsRaw}
            placeholder="e.g. Core fleece, Carryover"
            inputTestId="input-bulk-add-tags"
          />
          <TextField
            label="Remove tags (comma-separated)"
            value={removeTagsRaw}
            onChange={setRemoveTagsRaw}
            placeholder="e.g. Draft sample"
            inputTestId="input-bulk-remove-tags"
          />
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <Button isDisabled={busy} onPress={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              isDisabled={busy || !hasChanges}
              data-testid="btn-confirm-bulk-season-tags"
              onPress={() =>
                void onConfirm({
                  ...(updateSeason ? { seasonOrCollection: season.trim() } : {}),
                  ...(addTags.length > 0 ? { addTags } : {}),
                  ...(removeTags.length > 0 ? { removeTags } : {}),
                })
              }
            >
              {busy ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function BulkArchiveDialog({
  isOpen,
  onOpenChange,
  count,
  mode,
  busy,
  onConfirm,
}: {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  count: number;
  mode: 'archive' | 'restore';
  busy: boolean;
  onConfirm(): Promise<void>;
}) {
  const isRestore = mode === 'restore';
  return (
    <Dialog
      title={
        isRestore
          ? `Restore ${count} ${count === 1 ? 'style' : 'styles'}?`
          : `Archive ${count} ${count === 1 ? 'style' : 'styles'}?`
      }
      isOpen={isOpen}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      data-testid="bulk-archive-dialog"
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
    >
      {(close) => (
        <>
          <p className="text-label text-muted">
            {isRestore
              ? 'Selected styles return to your active list in their previous stage.'
              : 'Selected styles leave your active list. Nothing is deleted. To bring them back, open Filter and sort and pick Archived.'}
          </p>
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <Button isDisabled={busy} onPress={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              isDisabled={busy}
              data-testid="btn-confirm-bulk-archive"
              onPress={() => void onConfirm()}
            >
              {busy ? (isRestore ? 'Restoring…' : 'Archiving…') : isRestore ? 'Restore' : 'Archive'}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
