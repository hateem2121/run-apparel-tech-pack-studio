import { FolderPlus, Pencil } from 'lucide-react';
import { useState } from 'react';
import type { ManagedFolderSummary } from '../../services/contracts';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { TextField } from '../components/TextField';

export type ManageFoldersDialogProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  folders: ManagedFolderSummary[];
  onCreateFolder(name: string): Promise<void>;
  onRenameFolder(fromName: string, toName: string): Promise<void>;
};

export function ManageFoldersDialog({
  isOpen,
  onOpenChange,
  folders,
  onCreateFolder,
  onRenameFolder,
}: ManageFoldersDialogProps) {
  const [newName, setNewName] = useState('');
  const [renamingFrom, setRenamingFrom] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onCreateFolder(trimmed);
      setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the folder.');
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    if (!renamingFrom || busy) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setError('Type a folder name to save.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRenameFolder(renamingFrom, trimmed);
      setRenamingFrom(null);
      setRenameValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the folder.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Manage folders"
      isOpen={isOpen}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      data-testid="manage-folders-dialog"
      onOpenChange={(open) => {
        if (!busy) {
          setError(null);
          setRenamingFrom(null);
          onOpenChange(open);
        }
      }}
    >
      {(close) => (
        <>
          <p className="text-label text-muted">
            Create folders for seasons or drops, or rename a folder across all its styles.
          </p>

          {error && (
            <p role="alert" className="rounded-card bg-wash px-4 py-3 text-label font-semibold text-danger">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 basis-52">
              <TextField
                label="New folder name"
                value={newName}
                onChange={setNewName}
                placeholder="e.g. AW26 Drop 1"
                inputTestId="input-new-folder-name"
              />
            </div>
            <Button
              variant="primary"
              isDisabled={busy || !newName.trim()}
              data-testid="btn-create-folder"
              onPress={() => void handleCreate()}
            >
              <FolderPlus aria-hidden className="size-4" />
              {busy && !renamingFrom ? 'Creating…' : 'Create folder'}
            </Button>
          </div>

          <ul className="flex flex-col gap-2" aria-label="Workspace folders">
            {folders.map((folder) => {
              const isEditing = renamingFrom === folder.name;
              const styleLabel = folder.projectCount === 1 ? '1 style' : `${folder.projectCount} styles`;
              return (
                <li
                  key={folder.name}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface px-4 py-3"
                >
                  {isEditing ? (
                    <div className="flex w-full flex-wrap items-end gap-2">
                      <div className="min-w-0 flex-1 basis-48">
                        <TextField
                          label={`Rename ${folder.name}`}
                          value={renameValue}
                          onChange={setRenameValue}
                          inputTestId="input-rename-folder"
                        />
                      </div>
                      <Button
                        size="small"
                        isDisabled={busy}
                        onPress={() => {
                          setRenamingFrom(null);
                          setRenameValue('');
                          setError(null);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="small"
                        variant="primary"
                        isDisabled={busy || !renameValue.trim()}
                        data-testid="btn-save-folder-rename"
                        onPress={() => void handleRename()}
                      >
                        {busy ? 'Saving…' : 'Save'}
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-label font-semibold text-text">{folder.name}</span>
                        <span className="text-meta text-muted">
                          {styleLabel}
                          {folder.isDefault ? ' · Default' : ''}
                        </span>
                      </div>
                      {!folder.isDefault && (
                        <Button
                          size="small"
                          isDisabled={busy}
                          data-testid={`btn-rename-folder-${folder.name}`}
                          onPress={() => {
                            setRenamingFrom(folder.name);
                            setRenameValue(folder.name);
                            setError(null);
                          }}
                        >
                          <Pencil aria-hidden className="size-4" />
                          Rename
                        </Button>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="flex justify-end pt-2">
            <Button isDisabled={busy} onPress={close}>
              Done
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
