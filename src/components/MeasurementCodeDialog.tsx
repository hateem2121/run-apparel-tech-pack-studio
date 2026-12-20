import { useId, useState } from 'react';
import { Heading } from 'react-aria-components';
import { planMeasurementCodeChange } from '../domain/measurementCodes';
import { MEASUREMENT_CODE_LIMIT, type PointOfMeasure } from '../domain/schemas';
import { Dialog } from '../ui/components/Dialog';

function MeasurementList({ rows }: { rows: PointOfMeasure[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {rows.map((row) => (
        <li key={row.id} className="[overflow-wrap:anywhere]">
          {row.pomCode} · {row.name}
        </li>
      ))}
    </ul>
  );
}

export function MeasurementCodeDialog({
  rows,
  source,
  onApply,
  onClose,
}: {
  rows: PointOfMeasure[];
  source: PointOfMeasure;
  onApply: (code: string, formulas: ReadonlyMap<string, string>) => void;
  onClose: () => void;
}) {
  const inputId = useId();
  const errorId = useId();
  const [value, setValue] = useState(source.pomCode);
  const plan = planMeasurementCodeChange(rows, source, value);
  const changed = plan.code !== source.pomCode;
  const canApply = changed && !plan.error;

  return (
    <Dialog
      title="Change measurement code"
      isOpen
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dialogClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0 outline-hidden"
      header={
        <header className="border-b border-hair px-4 py-3 sm:px-5">
          <Heading slot="title" className="text-lg font-semibold text-text">
            Change measurement code
          </Heading>
          <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
            {source.pomCode} · {source.name}
          </p>
        </header>
      }
    >
      {(close) => (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (canApply) onApply(plan.code, plan.changedFormulas);
          }}
        >
          <div className="min-h-0 space-y-3 overflow-y-auto px-4 py-4 text-sm text-text sm:px-5">
            <label htmlFor={inputId} className="block font-medium text-text">
              New measurement code
            </label>
            <input
              id={inputId}
              autoFocus
              value={value}
              maxLength={MEASUREMENT_CODE_LIMIT}
              onChange={(event) => setValue(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={Boolean(plan.error) || undefined}
              aria-describedby={plan.error ? errorId : undefined}
              className="min-h-11 w-full rounded-button border border-line-control bg-surface px-3 text-base text-text"
            />
            {plan.error && (
              <p id={errorId} role="alert" className="text-danger">
                {plan.error}
              </p>
            )}
            {!plan.error && plan.updatedRows.length > 0 && (
              <div className="space-y-2">
                <p>The formulas for these measurements will use the new code. Their size values stay the same.</p>
                <MeasurementList rows={plan.updatedRows} />
              </div>
            )}
            {!plan.error && plan.sharedCode.length > 0 && (
              <div className="space-y-2">
                <p>
                  These measurements also use the old code. Formulas with that code stay as written. Review them after
                  changing the code.
                </p>
                <MeasurementList rows={plan.sharedCode} />
              </div>
            )}
            {!plan.error && plan.newUsers.length > 0 && (
              <div className="space-y-2">
                <p>
                  These formulas already use the new code. They will point to this measurement after you apply the
                  change.
                </p>
                <MeasurementList rows={plan.newUsers} />
              </div>
            )}
          </div>
          <footer className="flex flex-wrap justify-end gap-2 border-t border-hair px-4 py-3 sm:px-5">
            <button type="button" className="studio-secondary text-sm" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="studio-primary text-sm disabled:opacity-50" disabled={!canApply}>
              Apply code change
            </button>
          </footer>
        </form>
      )}
    </Dialog>
  );
}
