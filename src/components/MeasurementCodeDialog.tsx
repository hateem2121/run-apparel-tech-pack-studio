import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { planMeasurementCodeChange } from '../domain/measurementCodes';
import { MEASUREMENT_CODE_LIMIT, type PointOfMeasure } from '../domain/schemas';
import { useModalFocus } from './useModalFocus';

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
  const title = useId();
  const inputId = useId();
  const errorId = useId();
  const ref = useModalFocus(true, onClose, 'input');
  const [value, setValue] = useState(source.pomCode);
  const plan = planMeasurementCodeChange(rows, source, value);
  const changed = plan.code !== source.pomCode;
  const canApply = changed && !plan.error;

  return createPortal(
    <div
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title}
      className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-3"
    >
      <form
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-lg flex-col rounded-panel border border-line bg-raised text-text shadow-xl"
        onSubmit={(event) => {
          event.preventDefault();
          if (canApply) onApply(plan.code, plan.changedFormulas);
        }}
      >
        <header className="border-b border-hair px-4 py-3 sm:px-5">
          <h2 id={title} className="text-lg font-semibold text-text">
            Change measurement code
          </h2>
          <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
            {source.pomCode} · {source.name}
          </p>
        </header>
        <div className="min-h-0 space-y-3 overflow-y-auto px-4 py-4 text-sm text-text sm:px-5">
          <label htmlFor={inputId} className="block font-medium text-text">
            New measurement code
          </label>
          <input
            id={inputId}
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
                These formulas already use the new code. They will point to this measurement after you apply the change.
              </p>
              <MeasurementList rows={plan.newUsers} />
            </div>
          )}
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-hair px-4 py-3 sm:px-5">
          <button type="button" className="studio-secondary text-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="studio-primary text-sm disabled:opacity-50" disabled={!canApply}>
            Apply code change
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}
