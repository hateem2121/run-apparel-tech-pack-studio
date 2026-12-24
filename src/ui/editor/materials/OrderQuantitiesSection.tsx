import { setOrderQuantityCell, summarizeOrderQuantities } from '../../../domain/orderQuantities';
import type { TechPackProject } from '../../../domain/schemas';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import { TextField } from '../../components/TextField';

export type OrderQuantitiesSectionProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  onChange(next: TechPackProject): void;
};

const now = () => new Date().toISOString();

/**
 * Colourway × Size order quantity (PO size-run) breakdown table.
 * Automatically sums row totals, size totals, and grand total for production planning & quotes.
 */
export function OrderQuantitiesSection({ project, isReadOnly, onChange }: OrderQuantitiesSectionProps) {
  const colours = project.colorways;
  const sizes = project.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const summary = summarizeOrderQuantities(project);
  const raw = project.orderQuantities?.byColorwaySize ?? {};

  return (
    <section
      aria-labelledby="po-quantities-title"
      className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
      data-testid="order-quantities-section"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h3 id="po-quantities-title" className="text-body font-bold">
            Order quantities by colour &amp; size (optional)
          </h3>
          <p className="text-label text-muted">
            Enter how many pieces you plan to order per colour and size. Helps RUN APPAREL quote fabric minimums and
            plan cutting.
          </p>
        </div>
        <span
          className="rounded-chip bg-wash px-3 py-1 font-mono text-compact font-bold text-text tabular-nums"
          data-testid="po-grand-total"
        >
          Total: {summary.grandTotal.toLocaleString()} pcs
        </span>
      </div>

      {colours.length === 0 || sizes.length === 0 ? (
        <p className="text-label text-muted">
          Add at least one colourway above and one size in Step 1 (Style) to enter your order quantity breakdown.
        </p>
      ) : (
        <ScrollableRegion aria-label="Order quantities by colour and size" showScrollHint>
          <table className="w-full border-collapse text-left text-label">
            <thead>
              <tr className="border-b border-line text-muted">
                <th
                  scope="col"
                  data-sticky-col=""
                  className="sticky left-0 z-10 min-w-28 max-w-36 border-r border-line bg-surface py-2 pr-3 font-semibold"
                >
                  Colourway
                </th>
                {sizes.map((size) => (
                  <th key={size.id} scope="col" className="px-2 py-2 text-center font-mono font-semibold">
                    {size.code}
                  </th>
                ))}
                <th scope="col" className="py-2 pl-3 text-right font-semibold">
                  Row total
                </th>
              </tr>
            </thead>
            <tbody>
              {colours.map((colour) => (
                <tr key={colour.id} className="border-b border-line">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 min-w-28 max-w-36 border-r border-line bg-surface py-2 pr-3 font-medium text-text"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className="size-4 shrink-0 rounded-full border border-line"
                        style={colour.hexPreview ? { backgroundColor: colour.hexPreview } : undefined}
                      />
                      <span className="font-mono text-meta text-muted">{colour.code}</span>
                      <span>{colour.name}</span>
                    </div>
                  </th>
                  {sizes.map((size) => {
                    const cellValue = raw[colour.id]?.[size.code];
                    return (
                      <td key={size.id} className="px-1.5 py-2 text-center">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          inputMode="numeric"
                          disabled={isReadOnly}
                          aria-label={`Quantity for ${colour.name} size ${size.code}`}
                          value={cellValue ?? ''}
                          placeholder="0"
                          onChange={(event) => {
                            const text = event.target.value.trim();
                            if (text === '') {
                              onChange(setOrderQuantityCell(project, colour.id, size.code, null, now()));
                              return;
                            }
                            const parsed = Number.parseInt(text, 10);
                            if (Number.isFinite(parsed) && parsed >= 0) {
                              onChange(setOrderQuantityCell(project, colour.id, size.code, parsed, now()));
                            }
                          }}
                          className="h-11 w-20 rounded-button border border-line-control bg-raised px-2 text-center font-mono text-label text-text tabular-nums outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                        />
                      </td>
                    );
                  })}
                  <td className="py-2 pl-3 text-right font-mono font-semibold tabular-nums">
                    {(summary.byColorway[colour.id] ?? 0).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-wash/60 font-semibold">
                <th scope="row" className="sticky left-0 z-10 border-r border-line bg-wash py-2.5 pr-3">
                  Size totals
                </th>
                {sizes.map((size) => (
                  <td key={size.id} className="px-2 py-2.5 text-center font-mono tabular-nums">
                    {(summary.bySize[size.code] ?? 0).toLocaleString()}
                  </td>
                ))}
                <td className="py-2.5 pl-3 text-right font-mono font-bold tabular-nums">
                  {summary.grandTotal.toLocaleString()}
                </td>
              </tr>
            </tfoot>
          </table>
        </ScrollableRegion>
      )}

      <TextField
        label="Order / delivery notes (optional)"
        placeholder="e.g. Target ex-factory date, split delivery, or MOQ flexibility"
        value={project.orderQuantities?.notes ?? ''}
        maxLength={400}
        isReadOnly={isReadOnly}
        onChange={(notes) =>
          onChange({
            ...project,
            orderQuantities: {
              byColorwaySize: project.orderQuantities?.byColorwaySize ?? {},
              targetTotalUnits: project.orderQuantities?.targetTotalUnits,
              notes,
            },
            updatedAt: now(),
          })
        }
      />
    </section>
  );
}
