import type { ProjectListEntry } from '../../services/contracts';
import { StatusChip } from '../components/StatusChip';
import { FavouriteMark, kindName, type PackActions, PackMenu } from './PackCard';
import { packStatus, progressText } from './packStatus';

const changedOn = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The same packs and actions as the cards, in rows, for people who prefer a table. It scrolls inside itself. */
export function PackTable({
  entries,
  canChange,
  actions,
}: {
  entries: ProjectListEntry[];
  canChange(entry: ProjectListEntry): boolean;
  actions: PackActions;
}) {
  return (
    <section
      aria-label="Tech packs as a table"
      className="overflow-x-auto rounded-card bg-surface outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
    >
      <table className="w-full min-w-[56rem] border-collapse text-left">
        <caption className="sr-only">Your tech packs</caption>
        <thead>
          <tr className="text-[15px] text-muted">
            <th scope="col" className="px-4 py-3 font-semibold">
              Name
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Code
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Kind
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Status
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Progress
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Changed
            </th>
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const mayChange = canChange(entry);
            const status = packStatus(entry, mayChange);
            return (
              <tr key={entry.id} className="border-t border-line align-middle">
                <td className="px-4 py-2">
                  <button
                    type="button"
                    onClick={() => actions.onOpen(entry)}
                    data-testid={`open-project-${entry.id}`}
                    className="min-h-11 cursor-pointer rounded-button text-left font-semibold text-text underline decoration-line-control underline-offset-4 outline-hidden hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  >
                    {entry.style.styleName}
                  </button>
                  {entry.organization.isFavorite && (
                    <div>
                      <FavouriteMark />
                    </div>
                  )}
                </td>
                <td className="px-4 py-2 font-mono text-[13px] whitespace-nowrap text-muted">
                  {entry.style.styleCode}
                </td>
                <td className="px-4 py-2 text-[15px] text-muted">{kindName(entry)}</td>
                <td className="px-4 py-2 whitespace-nowrap">
                  <StatusChip tone={status.tone}>{status.label}</StatusChip>
                </td>
                <td className="px-4 py-2 text-[15px] text-muted">{progressText(entry.counts)}</td>
                <td className="px-4 py-2 text-[15px] whitespace-nowrap text-muted">{changedOn(entry.updatedAt)}</td>
                <td className="px-4 py-2 text-right">
                  <PackMenu entry={entry} canChange={mayChange} actions={actions} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
