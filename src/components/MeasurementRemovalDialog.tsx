import { useId } from 'react';
import { Heading } from 'react-aria-components';
import type { MeasurementRemovalPlan } from '../domain/measurementRemoval';
import { Dialog } from '../ui/components/Dialog';

export function MeasurementRemovalDialog({ plan, onClose, onEditFormula, onRemove }: {
  plan: MeasurementRemovalPlan;
  onClose: () => void;
  onEditFormula: (id: string) => void;
  onRemove: () => void;
}) {
  const descriptionId = useId();
  const { measurement, formulaUsers, references } = plan;
  const hasFormulas = formulaUsers.length > 0;
  const hasQualityChecks = references.some(reference => reference.kind === 'Quality check');

  return (
    <Dialog
      title="Remove measurement"
      isOpen
      isDismissable
      aria-describedby={descriptionId}
      onOpenChange={open => { if (!open) onClose(); }}
      dialogClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0 outline-hidden"
      header={
        <header className="border-b border-hair px-4 py-3 sm:px-5">
          <Heading slot="title" className="text-lg font-semibold text-text">Remove measurement</Heading>
          <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{measurement.pomCode} · {measurement.name}</p>
        </header>
      }
    >
      {close => (
        <>
          <div className="min-h-0 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            <p id={descriptionId} className="text-sm text-text">
              {hasFormulas
                ? 'Change these size formulas before removing this measurement. They still use its value.'
                : 'This removes the measurement and all its size values from this draft.'}
            </p>
            {hasFormulas && (
              <ul className="divide-y divide-hair rounded-card border border-hair bg-surface">
                {formulaUsers.map(row => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{row.pomCode} · {row.name}</span>
                    <button type="button" className="studio-secondary text-xs"
                      aria-label={`Edit formula for ${row.pomCode}`} onClick={() => onEditFormula(row.id)}>
                      Edit formula
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {references.length > 0 && (
              <div className="space-y-2 text-sm text-text">
                <p>Removing this measurement clears these links. The drawing notes, shapes and other items stay in the pack.</p>
                {hasQualityChecks && <p>The listed quality checks will need another review.</p>}
                <ul className="divide-y divide-hair rounded-card border border-hair bg-surface">
                  {references.map(({ kind, label, location }, index) => (
                    <li key={index} className="px-3 py-2 [overflow-wrap:anywhere]">
                      <span className="font-medium">{kind}</span> · {label}
                      {location && <span className="block text-muted">{location}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <footer className="flex flex-wrap justify-end gap-2 border-t border-hair px-4 py-3 sm:px-5">
            <button type="button" autoFocus data-cancel-removal className="studio-secondary text-sm" onClick={close}>Cancel</button>
            {!hasFormulas && <button type="button" className="studio-secondary border-danger text-sm font-semibold text-danger"
              onClick={onRemove}>Remove from draft</button>}
          </footer>
        </>
      )}
    </Dialog>
  );
}
