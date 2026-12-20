import { useId } from 'react';
import { Heading } from 'react-aria-components';
import type { MeasurementRemovalPlan } from '../domain/measurementRemoval';
import { Button } from '../ui/components/Button';
import { Dialog } from '../ui/components/Dialog';

export function MeasurementRemovalDialog({
  plan,
  onClose,
  onEditFormula,
  onRemove,
}: {
  plan: MeasurementRemovalPlan;
  onClose: () => void;
  onEditFormula: (id: string) => void;
  onRemove: () => void;
}) {
  const descriptionId = useId();
  const { measurement, formulaUsers, references } = plan;
  const hasFormulas = formulaUsers.length > 0;
  const hasQualityChecks = references.some((reference) => reference.kind === 'Quality check');
  const seenReferenceKeys = new Map<string, number>();
  const keyedReferences = references.map((reference) => {
    const baseKey = `${reference.kind}:${reference.label}:${reference.location ?? ''}`;
    const count = (seenReferenceKeys.get(baseKey) ?? 0) + 1;
    seenReferenceKeys.set(baseKey, count);
    return { key: count === 1 ? baseKey : `${baseKey}#${count}`, reference };
  });

  return (
    <Dialog
      title="Remove measurement"
      isOpen
      isDismissable
      aria-describedby={descriptionId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dialogClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0 outline-hidden"
      header={
        <header className="shrink-0 border-b border-hair px-4 py-3 sm:px-5">
          <Heading slot="title" className="text-lg font-semibold text-text">
            Remove measurement
          </Heading>
          <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
            {measurement.pomCode} · {measurement.name}
          </p>
        </header>
      }
    >
      {(close) => (
        <>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            <p id={descriptionId} className="text-sm text-text">
              {hasFormulas
                ? 'Change these size formulas before removing this measurement. They still use its value.'
                : 'This removes the measurement and all its size values from this draft.'}
            </p>
            {hasFormulas && (
              <ul className="divide-y divide-hair rounded-card border border-hair bg-surface">
                {formulaUsers.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                      {row.pomCode} · {row.name}
                    </span>
                    <Button
                      variant="secondary"
                      size="small"
                      aria-label={`Edit formula for ${row.pomCode}`}
                      onPress={() => onEditFormula(row.id)}
                    >
                      Edit formula
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {references.length > 0 && (
              <div className="space-y-2 text-sm text-text">
                <p>
                  Removing this measurement clears these links. The drawing notes, shapes and other items stay in the
                  pack.
                </p>
                {hasQualityChecks && <p>The listed quality checks will need another review.</p>}
                <ul className="divide-y divide-hair rounded-card border border-hair bg-surface">
                  {keyedReferences.map(({ key, reference: { kind, label, location } }) => (
                    <li key={key} className="px-3 py-2 [overflow-wrap:anywhere]">
                      <span className="font-medium">{kind}</span> · {label}
                      {location && <span className="block text-muted">{location}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-hair px-4 py-3 sm:px-5">
            <Button variant="secondary" autoFocus data-cancel-removal onPress={close}>
              Cancel
            </Button>
            {!hasFormulas && (
              <Button variant="danger" onPress={onRemove}>
                Remove from draft
              </Button>
            )}
          </footer>
        </>
      )}
    </Dialog>
  );
}
