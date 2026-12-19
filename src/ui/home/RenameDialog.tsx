import { type FormEvent, useState } from 'react';
import { Form } from 'react-aria-components';
import type { ProjectListEntry } from '../../services/contracts';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { TextField } from '../components/TextField';
import { NEW_PACK } from '../copy/terms';

export type RenameDialogProps = {
  project: ProjectListEntry | null;
  onClose(): void;
  onRename(projectId: string, newStyleCode: string, newStyleName: string): Promise<void>;
};

/** Rename a pack (Plan 2, Task 9), replacing RenameProjectModal. Both a name and a code are needed, as before. */
export function RenameDialog({ project, onClose, onRename }: RenameDialogProps) {
  return (
    <Dialog
      title={project ? `Rename ${project.style.styleName}` : 'Rename'}
      isOpen={project !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      isDismissable
    >
      {(close) => project && <RenameForm project={project} onCancel={close} onRename={onRename} />}
    </Dialog>
  );
}

function RenameForm({
  project,
  onCancel,
  onRename,
}: {
  project: ProjectListEntry;
  onCancel(): void;
  onRename: RenameDialogProps['onRename'];
}) {
  const [name, setName] = useState(project.style.styleName);
  const [code, setCode] = useState(project.style.styleCode);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const complete = name.trim() !== '' && code.trim() !== '';

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!complete) return;
    setSaving(true);
    setError(null);
    try {
      await onRename(project.id, code.trim(), name.trim());
      onCancel();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The new name was not saved. Please try again.');
      setSaving(false);
    }
  };

  return (
    <Form onSubmit={save} className="flex flex-col gap-5">
      {error && (
        <p role="alert" className="rounded-card bg-wash px-4 py-3">
          {error}
        </p>
      )}
      <TextField label={NEW_PACK.productName} value={name} onChange={setName} />
      <TextField
        label={NEW_PACK.styleCode}
        description="Changing it changes the code on new sheets and labels."
        value={code}
        onChange={setCode}
      />
      {!complete && (
        <p className="text-[15px] text-muted" aria-live="polite">
          Type a product name and a style code.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        <Button onPress={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" isDisabled={!complete || saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Form>
  );
}
