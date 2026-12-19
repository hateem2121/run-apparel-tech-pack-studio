import { useEffect, useMemo, useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { useMediaQuery } from '../../../components/useMediaQuery';
import { computeCosting, fillCostLinesFromBom, roundMoney } from '../../../domain/costingEngine';
import {
  CostingSheetSchema,
  FactoryQuoteSchema,
  type CostingSheet,
  type CostLine,
  type FactoryQuote,
} from '../../../domain/costingSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { TextField } from '../../components/TextField';
import { COSTING_PAGE } from '../../copy/terms';
import {
  csvCell,
  describeCostingTotals,
  formatMoney,
  parseNonNegativeNumber,
} from './costingHelpers';

export type CostingPageProps = {
  project: TechPackProject;
  onDirtyChange?: (dirty: boolean) => void;
};

const OTHER_COSTS = [
  ['labourCmt', 'Cut, make and trim'],
  ['washingFinishing', 'Washing and finishing'],
  ['embellishment', 'Print and embroidery'],
  ['packaging', 'Packaging'],
  ['testing', 'Testing'],
  ['otherDirect', 'Other direct costs'],
] as const;

const INCOTERMS = ['FOB', 'CIF', 'DDP', 'EXW', 'other'] as const;

const inputStyle =
  'min-h-11 w-full min-w-[72px] rounded-button border border-line-control bg-raised px-3 font-mono text-body text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus';

/**
 * Staff-only Costing page (Plan 3, Task 11).
 * Stored separately from the pack and never sent to customers or PDFs.
 * Stacks into clean cards on phones/tablets so the page never scrolls sideways at 320px,
 * and shows totals in both plain words and numbers.
 */
export function CostingPage({ project, onDirtyChange }: CostingPageProps) {
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [sheet, setSheet] = useState<CostingSheet | null>(null);
  const [stateVersion, setStateVersion] = useState(0);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setMessage(null);
    techPackApiClient
      .getProjectCosting(project.id)
      .then(({ costing }) => {
        if (cancelled) return;
        setSheet(costing.sheet);
        setStateVersion(costing.stateVersion);
        setDirty(false);
        setDrafts({});
        setMessage(null);
      })
      .catch(error => {
        if (!cancelled) {
          setMessage({
            tone: 'error',
            text: error instanceof Error ? error.message : 'The costing could not be loaded.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, retryCount]);

  const result = useMemo(() => (sheet ? computeCosting(sheet) : null), [sheet]);

  const update = (patch: Partial<CostingSheet>) => {
    if (!sheet) return;
    setSheet({ ...sheet, ...patch });
    setDirty(true);
    setMessage(null);
  };

  const setLine = (id: string, patch: Partial<CostLine>) => {
    if (!sheet) return;
    update({
      materialLines: sheet.materialLines.map(line => (line.id === id ? { ...line, ...patch } : line)),
    });
  };

  const setQuote = (id: string, patch: Partial<FactoryQuote>) => {
    if (!sheet) return;
    update({
      quotes: sheet.quotes.map(quote => (quote.id === id ? { ...quote, ...patch } : quote)),
    });
  };

  const numValue = (key: string, saved: number | null) =>
    key in drafts ? drafts[key] : saved === null ? '' : String(saved);

  const onNumChange = (key: string, raw: string, apply: (value: number | null) => void) => {
    setDrafts(prev => ({ ...prev, [key]: raw }));
    apply(parseNonNegativeNumber(raw));
  };

  const onNumBlur = (key: string) => {
    setDrafts(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const save = async () => {
    if (!sheet) return;
    setSaving(true);
    try {
      const { costing } = await techPackApiClient.saveProjectCosting(
        project.id,
        CostingSheetSchema.parse(sheet),
        stateVersion,
      );
      setSheet(costing.sheet);
      setStateVersion(costing.stateVersion);
      setDirty(false);
      setDrafts({});
      setMessage({ tone: 'ok', text: 'Costing saved.' });
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The costing could not be saved.',
      });
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (sheet && dirty && !saving) void save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheet, dirty, saving]);

  const downloadCsv = () => {
    if (!sheet || !result) return;
    const rows: Array<Array<string | number | null>> = [
      ['Style', project.style.styleCode, project.style.styleName],
      ['Cost currency', sheet.costCurrency, ''],
      [
        'Line',
        'Consumption',
        'Unit',
        'Waste %',
        `Unit price (${sheet.costCurrency})`,
        `Line cost (${sheet.costCurrency})`,
      ],
      ...sheet.materialLines.map((line, index) => [
        line.description,
        line.consumption,
        line.unit,
        line.wastePct,
        line.unitPrice,
        result.lines[index].cost === null ? null : roundMoney(result.lines[index].cost!),
      ]),
      [],
      ['Materials', roundMoney(result.materials)],
      ['Direct cost', roundMoney(result.direct)],
      ['Overhead', roundMoney(result.overhead)],
      ['Cost per garment', roundMoney(result.cost)],
      [`Price (${sheet.costCurrency})`, roundMoney(result.price)],
      [`Price (${sheet.quoteCurrency})`, result.quotePrice === null ? null : roundMoney(result.quotePrice)],
      ['Exchange rate', sheet.exchangeRate, sheet.exchangeRateDate ?? ''],
    ];
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\n');
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${project.style.styleCode}-costing.csv`);
  };

  return (
    <div className="flex flex-col gap-8" data-testid="costing-panel">
      {/* Header action bar */}
      <section className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-prose text-[15px] text-muted">{COSTING_PAGE.help}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="quiet" isDisabled={!sheet} onPress={downloadCsv}>
              <Download className="size-4" aria-hidden />
              {COSTING_PAGE.downloadCsv}
            </Button>
            <Button isDisabled={!sheet || !dirty || saving} onPress={() => void save()}>
              {saving ? COSTING_PAGE.saving : dirty ? COSTING_PAGE.saveCosting : COSTING_PAGE.saved}
            </Button>
          </div>
        </div>

        {!sheet && message?.tone === 'error' ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-3 text-[15px] text-danger"
          >
            <p className="m-0">{message.text}</p>
            <Button
              size="small"
              onPress={() => {
                setMessage(null);
                setRetryCount(count => count + 1);
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div role="status" aria-live="polite">
            {message && (
              <p
                className={`rounded-card bg-wash p-3 text-[15px] ${
                  message.tone === 'ok' ? 'text-text' : 'text-danger'
                }`}
              >
                {message.text}
              </p>
            )}
          </div>
        )}
      </section>

      {!sheet || !result ? (
        !message && <p className="text-[15px] text-muted">Loading the costing…</p>
      ) : (
        <>
          {/* Totals in words and numbers */}
          <section
            aria-labelledby="costing-totals-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <h3 id="costing-totals-title" className="text-body font-bold text-text">
              {COSTING_PAGE.totalsTitle}
            </h3>
            <p data-testid="costing-totals-words" className="text-body text-text">
              {describeCostingTotals(sheet, result)}
            </p>
            <dl
              aria-label="Costing result"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
            >
              {[
                ['Materials', formatMoney(result.materials, sheet.costCurrency)],
                ['Direct cost', formatMoney(result.direct, sheet.costCurrency)],
                ['Overhead', formatMoney(result.overhead, sheet.costCurrency)],
                ['Cost per garment', formatMoney(result.cost, sheet.costCurrency)],
                [`Price (${sheet.costCurrency})`, formatMoney(result.price, sheet.costCurrency)],
                [`Price (${sheet.quoteCurrency})`, formatMoney(result.quotePrice, sheet.quoteCurrency)],
              ].map(([label, val]) => (
                <div key={label} className="rounded-card bg-raised p-3">
                  <dt className="text-[13px] text-muted">{label}</dt>
                  <dd className="mt-1 font-mono text-body font-bold text-text">{val}</dd>
                </div>
              ))}
            </dl>
            {result.missing.length > 0 && (
              <p className="rounded-card bg-wash p-3 text-[15px] text-text">
                Still needed for a full cost: {result.missing.join('; ')}.
              </p>
            )}
          </section>

          {/* Currencies and order size */}
          <section
            aria-labelledby="costing-currencies-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <h3 id="costing-currencies-title" className="text-body font-bold text-text">
              {COSTING_PAGE.currenciesTitle}
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <TextField
                label="Cost currency"
                value={sheet.costCurrency}
                onChange={value => {
                  const code = value.toUpperCase().replace(/[^A-Z]/g, '');
                  if (code.length <= 3) update({ costCurrency: code });
                }}
              />
              <TextField
                label="Quote currency"
                value={sheet.quoteCurrency}
                onChange={value => {
                  const code = value.toUpperCase().replace(/[^A-Z]/g, '');
                  if (code.length <= 3) update({ quoteCurrency: code });
                }}
              />
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">
                  {sheet.costCurrency} per 1 {sheet.quoteCurrency}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  className={inputStyle}
                  value={numValue('exchangeRate', sheet.exchangeRate)}
                  onChange={e =>
                    onNumChange('exchangeRate', e.target.value, val =>
                      update({ exchangeRate: val && val > 0 ? val : null }),
                    )
                  }
                  onBlur={() => onNumBlur('exchangeRate')}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Rate date</span>
                <input
                  type="date"
                  className={inputStyle}
                  value={sheet.exchangeRateDate ?? ''}
                  onChange={e => update({ exchangeRateDate: e.target.value || undefined })}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Order quantity</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className={inputStyle}
                  value={numValue('orderQuantity', sheet.orderQuantity)}
                  onChange={e =>
                    onNumChange('orderQuantity', e.target.value, val =>
                      update({ orderQuantity: val === null ? null : Math.round(val) }),
                    )
                  }
                  onBlur={() => onNumBlur('orderQuantity')}
                />
              </label>
            </div>
          </section>

          {/* Materials and trims */}
          <section
            aria-labelledby="costing-materials-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 id="costing-materials-title" className="text-body font-bold text-text">
                {COSTING_PAGE.materialsTitle} ({sheet.materialLines.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <Button variant="quiet" onPress={() => update(fillCostLinesFromBom(sheet, project))}>
                  {COSTING_PAGE.fillFromParts}
                </Button>
                <Button
                  onPress={() =>
                    update({
                      materialLines: [
                        ...sheet.materialLines,
                        {
                          id: `cost_${crypto.randomUUID().slice(0, 12)}`,
                          description: '',
                          consumption: null,
                          unit: 'm',
                          wastePct: 0,
                          unitPrice: null,
                          supplierQuoteRef: '',
                        },
                      ],
                    })
                  }
                >
                  <Plus className="size-4" aria-hidden />
                  {COSTING_PAGE.addLine}
                </Button>
              </div>
            </div>

            {sheet.materialLines.length === 0 ? (
              <p className="text-[15px] text-muted">{COSTING_PAGE.noLines}</p>
            ) : desktop ? (
              <div className="max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[760px] border-collapse text-left">
                  <thead>
                    <tr className="bg-wash text-[15px] font-semibold text-text">
                      <th scope="col" className="px-3 py-3">Line</th>
                      <th scope="col" className="w-28 px-3 py-3">Amount</th>
                      <th scope="col" className="w-24 px-3 py-3">Unit</th>
                      <th scope="col" className="w-24 px-3 py-3">Waste %</th>
                      <th scope="col" className="w-32 px-3 py-3">Price ({sheet.costCurrency})</th>
                      <th scope="col" className="px-3 py-3">Line cost</th>
                      <th scope="col" className="px-3 py-3"><span className="sr-only">Remove</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.materialLines.map((line, index) => {
                      const lineResult = result.lines[index];
                      return (
                        <tr key={line.id} className="border-t border-line">
                          <td className="p-2">
                            <input
                              type="text"
                              aria-label={`Line ${index + 1} description`}
                              className={inputStyle}
                              maxLength={140}
                              value={line.description}
                              onChange={e => setLine(line.id, { description: e.target.value })}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Line ${index + 1} consumption`}
                              className={inputStyle}
                              value={numValue(`${line.id}-cons`, line.consumption)}
                              onChange={e =>
                                onNumChange(`${line.id}-cons`, e.target.value, consumption =>
                                  setLine(line.id, { consumption }),
                                )
                              }
                              onBlur={() => onNumBlur(`${line.id}-cons`)}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              aria-label={`Line ${index + 1} unit`}
                              className={inputStyle}
                              maxLength={16}
                              value={line.unit}
                              onChange={e => setLine(line.id, { unit: e.target.value })}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Line ${index + 1} waste percent`}
                              className={inputStyle}
                              value={numValue(`${line.id}-waste`, line.wastePct)}
                              onChange={e =>
                                onNumChange(`${line.id}-waste`, e.target.value, val =>
                                  setLine(line.id, { wastePct: Math.min(100, val ?? 0) }),
                                )
                              }
                              onBlur={() => onNumBlur(`${line.id}-waste`)}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Line ${index + 1} unit price`}
                              className={inputStyle}
                              value={numValue(`${line.id}-price`, line.unitPrice)}
                              onChange={e =>
                                onNumChange(`${line.id}-price`, e.target.value, unitPrice =>
                                  setLine(line.id, { unitPrice }),
                                )
                              }
                              onBlur={() => onNumBlur(`${line.id}-price`)}
                            />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[15px] text-text">
                            {lineResult.cost === null
                              ? `Needs ${lineResult.missing.join(' and ')}`
                              : formatMoney(lineResult.cost, sheet.costCurrency)}
                          </td>
                          <td className="p-2">
                            <Button
                              variant="quiet"
                              aria-label={`Remove line ${index + 1}`}
                              onPress={() =>
                                update({
                                  materialLines: sheet.materialLines.filter(entry => entry.id !== line.id),
                                })
                              }
                            >
                              <Trash2 className="size-4 text-danger" aria-hidden />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {sheet.materialLines.map((line, index) => {
                  const lineResult = result.lines[index];
                  return (
                    <li key={line.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[15px] font-bold text-text">
                          Line {index + 1}:{' '}
                          {lineResult.cost === null
                            ? `Needs ${lineResult.missing.join(' and ')}`
                            : formatMoney(lineResult.cost, sheet.costCurrency)}
                        </span>
                        <Button
                          variant="quiet"
                          aria-label={`Remove line ${index + 1}`}
                          onPress={() =>
                            update({
                              materialLines: sheet.materialLines.filter(entry => entry.id !== line.id),
                            })
                          }
                        >
                          <Trash2 className="size-4 text-danger" aria-hidden />
                        </Button>
                      </div>
                      <TextField
                        label={`Line ${index + 1} description`}
                        value={line.description}
                        onChange={description => setLine(line.id, { description: description.slice(0, 140) })}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[15px] font-semibold text-text">Amount</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Line ${index + 1} consumption`}
                            className={inputStyle}
                            value={numValue(`${line.id}-cons`, line.consumption)}
                            onChange={e =>
                              onNumChange(`${line.id}-cons`, e.target.value, consumption =>
                                setLine(line.id, { consumption }),
                              )
                            }
                            onBlur={() => onNumBlur(`${line.id}-cons`)}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[15px] font-semibold text-text">Unit</span>
                          <input
                            type="text"
                            aria-label={`Line ${index + 1} unit`}
                            className={inputStyle}
                            maxLength={16}
                            value={line.unit}
                            onChange={e => setLine(line.id, { unit: e.target.value })}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[15px] font-semibold text-text">Waste %</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Line ${index + 1} waste percent`}
                            className={inputStyle}
                            value={numValue(`${line.id}-waste`, line.wastePct)}
                            onChange={e =>
                              onNumChange(`${line.id}-waste`, e.target.value, val =>
                                setLine(line.id, { wastePct: Math.min(100, val ?? 0) }),
                              )
                            }
                            onBlur={() => onNumBlur(`${line.id}-waste`)}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[15px] font-semibold text-text">
                            Price ({sheet.costCurrency})
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Line ${index + 1} unit price`}
                            className={inputStyle}
                            value={numValue(`${line.id}-price`, line.unitPrice)}
                            onChange={e =>
                              onNumChange(`${line.id}-price`, e.target.value, unitPrice =>
                                setLine(line.id, { unitPrice }),
                              )
                            }
                            onBlur={() => onNumBlur(`${line.id}-price`)}
                          />
                        </label>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Other costs per garment */}
          <section
            aria-labelledby="costing-other-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <h3 id="costing-other-title" className="text-body font-bold text-text">
              {COSTING_PAGE.otherCostsTitle} ({sheet.costCurrency})
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {OTHER_COSTS.map(([key, label]) => (
                <label key={key} className="flex flex-col gap-2">
                  <span className="text-body font-semibold text-text">{label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={label}
                    className={inputStyle}
                    value={numValue(key, sheet[key])}
                    onChange={e =>
                      onNumChange(key, e.target.value, val =>
                        update({ [key]: val } as Partial<CostingSheet>),
                      )
                    }
                    onBlur={() => onNumBlur(key)}
                  />
                </label>
              ))}
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Overhead %</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Overhead percent"
                  className={inputStyle}
                  value={numValue('overheadPct', sheet.overheadPct)}
                  onChange={e =>
                    onNumChange('overheadPct', e.target.value, val =>
                      update({ overheadPct: Math.min(500, val ?? 0) }),
                    )
                  }
                  onBlur={() => onNumBlur('overheadPct')}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Margin on price %</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Margin percent"
                  className={inputStyle}
                  value={numValue('marginPct', sheet.marginPct)}
                  onChange={e =>
                    onNumChange('marginPct', e.target.value, val =>
                      update({ marginPct: Math.min(95, val ?? 0) }),
                    )
                  }
                  onBlur={() => onNumBlur('marginPct')}
                />
              </label>
            </div>
          </section>

          {/* Factory quotes */}
          <section
            aria-labelledby="costing-quotes-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 id="costing-quotes-title" className="text-body font-bold text-text">
                {COSTING_PAGE.quotesTitle} ({sheet.quotes.length})
              </h3>
              <Button
                onPress={() =>
                  update({
                    quotes: [
                      ...sheet.quotes,
                      FactoryQuoteSchema.parse({ id: `quote_${crypto.randomUUID().slice(0, 12)}` }),
                    ],
                  })
                }
              >
                <Plus className="size-4" aria-hidden />
                {COSTING_PAGE.addQuote}
              </Button>
            </div>

            {sheet.quotes.length === 0 ? (
              <p className="text-[15px] text-muted">{COSTING_PAGE.noQuotes}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {sheet.quotes.map((quote, index) => {
                  const comparison = result.quotes[index];
                  return (
                    <li key={quote.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[15px] text-text">
                          Quote {index + 1}
                          {comparison?.differencePct !== null && comparison?.differencePct !== undefined
                            ? ` · ${comparison.differencePct > 0 ? '+' : ''}${comparison.differencePct.toFixed(1)}% vs target`
                            : ''}
                        </span>
                        <Button
                          variant="quiet"
                          aria-label={`Remove quote ${index + 1}`}
                          onPress={() =>
                            update({ quotes: sheet.quotes.filter(entry => entry.id !== quote.id) })
                          }
                        >
                          <Trash2 className="size-4 text-danger" aria-hidden />
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <TextField
                          label={`Quote ${index + 1} from`}
                          value={quote.party}
                          onChange={party => setQuote(quote.id, { party: party.slice(0, 140) })}
                        />
                        <label className="flex flex-col gap-2">
                          <span className="text-body font-semibold text-text">
                            Price ({sheet.quoteCurrency})
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Quote ${index + 1} price`}
                            className={inputStyle}
                            value={numValue(`${quote.id}-price`, quote.price)}
                            onChange={e =>
                              onNumChange(`${quote.id}-price`, e.target.value, price =>
                                setQuote(quote.id, { price }),
                              )
                            }
                            onBlur={() => onNumBlur(`${quote.id}-price`)}
                          />
                        </label>
                        <SelectWithCustom
                          label={`Quote ${index + 1} terms`}
                          options={INCOTERMS.map(term => ({ id: term, label: term }))}
                          customOptionId="other"
                          selectedKey={quote.incoterm}
                          customValue={quote.customIncotermLabel ?? ''}
                          customFieldLabel="Delivery terms"
                          customPlaceholder="e.g. DAP Karachi Port"
                          onSelectChange={key =>
                            setQuote(quote.id, { incoterm: key as FactoryQuote['incoterm'] })
                          }
                          onCustomChange={customIncotermLabel =>
                            setQuote(quote.id, { customIncotermLabel })
                          }
                        />
                        <label className="flex flex-col gap-2">
                          <span className="text-body font-semibold text-text">MOQ</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Quote ${index + 1} MOQ`}
                            className={inputStyle}
                            value={numValue(`${quote.id}-moq`, quote.moq)}
                            onChange={e =>
                              onNumChange(`${quote.id}-moq`, e.target.value, val =>
                                setQuote(quote.id, { moq: val === null ? null : Math.round(val) }),
                              )
                            }
                            onBlur={() => onNumBlur(`${quote.id}-moq`)}
                          />
                        </label>
                        <label className="flex flex-col gap-2">
                          <span className="text-body font-semibold text-text">Lead time (days)</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Quote ${index + 1} lead time`}
                            className={inputStyle}
                            value={numValue(`${quote.id}-lead`, quote.leadTimeDays)}
                            onChange={e =>
                              onNumChange(`${quote.id}-lead`, e.target.value, val =>
                                setQuote(quote.id, {
                                  leadTimeDays: val === null ? null : Math.round(val),
                                }),
                              )
                            }
                            onBlur={() => onNumBlur(`${quote.id}-lead`)}
                          />
                        </label>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Notes */}
          <section
            aria-labelledby="costing-notes-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <h3 id="costing-notes-title" className="text-body font-bold text-text">
              {COSTING_PAGE.notesTitle}
            </h3>
            <TextField
              label="Costing notes"
              multiline
              value={sheet.notes}
              onChange={notes => update({ notes: notes.slice(0, 1000) })}
            />
          </section>
        </>
      )}
    </div>
  );
}
