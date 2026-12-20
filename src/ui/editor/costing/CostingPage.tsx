import { Download, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMediaQuery } from '../../../components/useMediaQuery';
import { computeCosting, fillCostLinesFromBom } from '../../../domain/costingEngine';
import {
  BrandCostingSheetSchema,
  type CostingAudience,
  type CostingSheet,
  type CostingSheetLike,
  CostingSheetSchema,
  type CostLine,
  type FactoryQuote,
  FactoryQuoteSchema,
  type LandedCostInputs,
  type MoqTier,
  MoqTierSchema,
} from '../../../domain/costingSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { TextField } from '../../components/TextField';
import { COSTING_PAGE } from '../../copy/terms';
import { type AutosaveState, createSerializedAutosaveController } from '../autosaveHelpers';
import {
  buildCostingCsv,
  describeCostingTotals,
  formatMoney,
  parseNonNegativeNumber,
  parseSignedNumber,
} from './costingHelpers';

export type CostingFlushHandle = {
  flush: () => Promise<boolean>;
  getLastError: () => string | null;
};

export type CostingPageProps = {
  project: TechPackProject;
  mode?: CostingAudience;
  isReadOnly?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onSaveStateChange?: (state: AutosaveState) => void;
  onRegisterFlush?: (handle: CostingFlushHandle | null) => void;
};

const COSTING_AUTOSAVE_DELAY_MS = 1200;

const BRAND_OTHER_COSTS = [
  ['washingFinishing', 'Washing and finishing'],
  ['embellishment', 'Print and embroidery'],
  ['packaging', 'Packaging'],
  ['testing', 'Testing'],
  ['otherDirect', 'Other direct costs'],
] as const;

const STAFF_OTHER_COSTS = [['labourCmt', 'Cut, make and trim'], ...BRAND_OTHER_COSTS] as const;

function nextDefaultMoq(tiers: MoqTier[]): number {
  if (tiers.length === 0) return 300;
  const maxQty = Math.max(...tiers.map((t) => t.minQuantity));
  if (maxQty < 500) return 500;
  if (maxQty < 1000) return 1000;
  return maxQty + 500;
}

const INCOTERMS = ['FOB', 'CIF', 'DDP', 'EXW', 'other'] as const;

const inputStyle =
  'min-h-11 w-full min-w-[72px] rounded-button border border-line-control bg-raised px-3 font-mono text-body text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Costing page: full internal factory costing for staff/admin, and brand target-costing
 * (BOM rollup, MOQ quantity breaks, and landed costs) for customers on owned projects.
 * Stacks into clean cards on phones/tablets so the page never scrolls sideways at 320px,
 * and shows totals in both plain words and numbers.
 */
export function CostingPage({
  project,
  mode = 'staff',
  isReadOnly = false,
  onDirtyChange,
  onSaveStateChange,
  onRegisterFlush,
}: CostingPageProps) {
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [sheet, setSheet] = useState<CostingSheetLike | null>(null);
  const [audience, setAudience] = useState<CostingAudience>(mode);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const effectiveMode: CostingAudience = mode === 'brand' || audience === 'brand' ? 'brand' : 'staff';
  const isStaff = effectiveMode === 'staff';
  const staffSheet = isStaff && sheet ? (sheet as CostingSheet) : null;

  const sheetRef = useRef<CostingSheetLike | null>(null);
  const stateVersionRef = useRef(0);
  const dirtyRef = useRef(false);
  const editSeqRef = useRef(0);
  const lastErrorRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const loadRequestIdRef = useRef(0);
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;
  const isStaffRef = useRef(isStaff);
  isStaffRef.current = isStaff;
  const projectIdRef = useRef(project.id);
  projectIdRef.current = project.id;
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const onSaveStateChangeRef = useRef(onSaveStateChange);
  onSaveStateChangeRef.current = onSaveStateChange;
  const autosaveControllerRef = useRef<ReturnType<typeof createSerializedAutosaveController> | null>(null);

  useEffect(() => {
    setAudience(mode);
  }, [mode]);

  useEffect(() => {
    if (isReadOnly) {
      autosaveControllerRef.current?.cancel();
    }
  }, [isReadOnly]);

  const performSave = useCallback(async (): Promise<boolean> => {
    const currentSheet = sheetRef.current;
    if (!currentSheet || isReadOnlyRef.current) return true;
    const saveProjectId = projectIdRef.current;
    const saveEditSeq = editSeqRef.current;
    const saveStateVersion = stateVersionRef.current;
    const saveAsStaff = isStaffRef.current;

    lastErrorRef.current = null;
    onSaveStateChangeRef.current?.('saving');

    try {
      const payload = saveAsStaff
        ? CostingSheetSchema.parse(currentSheet)
        : BrandCostingSheetSchema.parse(currentSheet);
      const { costing } = await techPackApiClient.saveProjectCosting(saveProjectId, payload, saveStateVersion);
      if (projectIdRef.current !== saveProjectId) return true;

      stateVersionRef.current = costing.stateVersion;
      if (mountedRef.current && costing.audience) {
        setAudience(costing.audience);
      }

      if (editSeqRef.current === saveEditSeq) {
        sheetRef.current = costing.sheet;
        dirtyRef.current = false;
        if (mountedRef.current) {
          setSheet(costing.sheet);
          setDrafts({});
          setMessage(null);
        }
        onDirtyChangeRef.current?.(false);
        onSaveStateChangeRef.current?.('saved');
      }
      return true;
    } catch (error) {
      const errorText = error instanceof Error ? error.message : 'The costing could not be saved.';
      lastErrorRef.current = errorText;
      if (mountedRef.current) {
        setMessage({
          tone: 'error',
          text: errorText,
        });
      }
      onDirtyChangeRef.current?.(true);
      onSaveStateChangeRef.current?.('error');
      return false;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const controller = createSerializedAutosaveController({
      delayMs: COSTING_AUTOSAVE_DELAY_MS,
      canSave: () => Boolean(sheetRef.current) && !isReadOnlyRef.current,
      isDirty: () => dirtyRef.current,
      performSave,
    });
    autosaveControllerRef.current = controller;
    onRegisterFlush?.({
      flush: () => controller.flush(),
      getLastError: () => lastErrorRef.current,
    });
    return () => {
      mountedRef.current = false;
      controller.cancel();
      autosaveControllerRef.current = null;
      onRegisterFlush?.(null);
    };
  }, [onRegisterFlush, performSave]);

  const loadCosting = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    autosaveControllerRef.current?.cancel();
    setMessage(null);
    try {
      const { costing } = await techPackApiClient.getProjectCosting(project.id);
      if (loadRequestIdRef.current !== requestId) return;
      sheetRef.current = costing.sheet;
      stateVersionRef.current = costing.stateVersion;
      dirtyRef.current = false;
      lastErrorRef.current = null;
      setSheet(costing.sheet);
      if (costing.audience) setAudience(costing.audience);
      setDrafts({});
      setMessage(null);
      onDirtyChangeRef.current?.(false);
      onSaveStateChangeRef.current?.('saved');
    } catch (error) {
      if (loadRequestIdRef.current !== requestId) return;
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The costing could not be loaded.',
      });
    }
  }, [project.id]);

  useEffect(() => {
    void loadCosting();
    return () => {
      loadRequestIdRef.current += 1;
    };
  }, [loadCosting]);

  const result = useMemo(() => (sheet ? computeCosting(sheet) : null), [sheet]);

  const update = (patch: Partial<CostingSheet>) => {
    if (!sheetRef.current || isReadOnlyRef.current) return;
    const nextSheet = { ...sheetRef.current, ...patch } as CostingSheetLike;
    sheetRef.current = nextSheet;
    editSeqRef.current += 1;
    dirtyRef.current = true;
    lastErrorRef.current = null;
    setSheet(nextSheet);
    setMessage(null);
    onDirtyChangeRef.current?.(true);
    onSaveStateChangeRef.current?.('unsaved_changes');
    autosaveControllerRef.current?.schedule();
  };

  const setLine = (id: string, patch: Partial<CostLine>) => {
    if (!sheetRef.current || isReadOnlyRef.current) return;
    update({
      materialLines: sheetRef.current.materialLines.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    });
  };

  const setLandedCost = (patch: Partial<LandedCostInputs>) => {
    if (!sheetRef.current || isReadOnlyRef.current) return;
    update({
      landedCosts: {
        freightPerUnit: sheetRef.current.landedCosts?.freightPerUnit ?? null,
        dutyPct: sheetRef.current.landedCosts?.dutyPct ?? null,
        insurancePerUnit: sheetRef.current.landedCosts?.insurancePerUnit ?? null,
        ...patch,
      },
    });
  };

  const setMoqTier = (id: string, patch: Partial<MoqTier>) => {
    if (!sheetRef.current || isReadOnlyRef.current) return;
    update({
      moqTiers: (sheetRef.current.moqTiers ?? []).map((tier) => (tier.id === id ? { ...tier, ...patch } : tier)),
    });
  };

  const setQuote = (id: string, patch: Partial<FactoryQuote>) => {
    if (!sheetRef.current || isReadOnlyRef.current) return;
    update({
      quotes: sheetRef.current.quotes.map((quote) => (quote.id === id ? { ...quote, ...patch } : quote)),
    });
  };

  const numValue = (key: string, saved: number | null) =>
    key in drafts ? drafts[key] : saved === null ? '' : String(saved);

  const onNumChange = (key: string, raw: string, apply: (value: number | null) => void) => {
    if (isReadOnlyRef.current) return;
    setDrafts((prev) => ({ ...prev, [key]: raw }));
    apply(parseNonNegativeNumber(raw));
  };

  const onSignedNumChange = (key: string, raw: string, apply: (value: number | null) => void) => {
    if (isReadOnlyRef.current) return;
    setDrafts((prev) => ({ ...prev, [key]: raw }));
    apply(parseSignedNumber(raw));
  };

  const onNumBlur = (key: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const downloadCsv = () => {
    if (!sheet || !result) return;
    const csv = buildCostingCsv(project, sheet, result, effectiveMode);
    downloadBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${project.style.styleCode}-${isStaff ? 'costing' : 'target-costing'}.csv`,
    );
  };

  return (
    <div className="flex flex-col gap-8" data-testid="costing-panel" data-costing-mode={effectiveMode}>
      {/* Header action bar */}
      <section className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-prose text-label text-muted">{isStaff ? COSTING_PAGE.help : COSTING_PAGE.brandHelp}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="quiet" isDisabled={!sheet} onPress={downloadCsv}>
              <Download className="size-4" aria-hidden />
              {COSTING_PAGE.downloadCsv}
            </Button>
          </div>
        </div>

        {!sheet && message?.tone === 'error' ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-3 text-label text-danger"
          >
            <p className="m-0">{message.text}</p>
            <Button
              size="small"
              onPress={() => {
                setMessage(null);
                void loadCosting();
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div role="status" aria-live="polite">
            {message && (
              <p
                className={`rounded-card bg-wash p-3 text-label ${message.tone === 'ok' ? 'text-text' : 'text-danger'}`}
              >
                {message.text}
              </p>
            )}
          </div>
        )}
      </section>

      {!sheet || !result ? (
        !message && <p className="text-label text-muted">Loading the costing…</p>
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
              {describeCostingTotals(sheet, result, effectiveMode)}
            </p>
            <dl
              aria-label="Costing result"
              className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${isStaff ? 'lg:grid-cols-6' : 'lg:grid-cols-5'}`}
            >
              {(isStaff
                ? [
                    ['Materials', formatMoney(result.materials, sheet.costCurrency)],
                    ['Direct cost', formatMoney(result.direct, sheet.costCurrency)],
                    ['Overhead', formatMoney(result.overhead, sheet.costCurrency)],
                    ['Cost per garment', formatMoney(result.cost, sheet.costCurrency)],
                    [`Price (${sheet.costCurrency})`, formatMoney(result.price, sheet.costCurrency)],
                    [`Price (${sheet.quoteCurrency})`, formatMoney(result.quotePrice, sheet.quoteCurrency)],
                  ]
                : [
                    ['Materials', formatMoney(result.materials, sheet.costCurrency)],
                    ['Direct cost', formatMoney(result.direct, sheet.costCurrency)],
                    [`Base FOB (${result.landedCurrency})`, formatMoney(result.baseUnitFob, result.landedCurrency)],
                    [`Duty (${result.landedCurrency})`, formatMoney(result.baseDutyAmount, result.landedCurrency)],
                    [
                      `Landed cost (${result.landedCurrency})`,
                      formatMoney(result.baseLandedCost, result.landedCurrency),
                    ],
                  ]
              ).map(([label, val]) => (
                <div key={label} className="rounded-card bg-raised p-3">
                  <dt className="text-meta text-muted">{label}</dt>
                  <dd className="mt-1 font-mono text-body font-bold text-text">{val}</dd>
                </div>
              ))}
            </dl>
            {result.missing.length > 0 && (
              <p className="rounded-card bg-wash p-3 text-label text-text">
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
                isDisabled={isReadOnly}
                onChange={(value) => {
                  const code = value.toUpperCase().replace(/[^A-Z]/g, '');
                  if (code.length <= 3) update({ costCurrency: code });
                }}
              />
              <TextField
                label="Quote currency"
                value={sheet.quoteCurrency}
                isDisabled={isReadOnly}
                onChange={(value) => {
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
                  disabled={isReadOnly}
                  className={inputStyle}
                  value={numValue('exchangeRate', sheet.exchangeRate)}
                  onChange={(e) =>
                    onNumChange('exchangeRate', e.target.value, (val) =>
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
                  disabled={isReadOnly}
                  className={inputStyle}
                  value={sheet.exchangeRateDate ?? ''}
                  onChange={(e) => update({ exchangeRateDate: e.target.value || undefined })}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Order quantity</span>
                <input
                  type="text"
                  inputMode="numeric"
                  disabled={isReadOnly}
                  className={inputStyle}
                  value={numValue('orderQuantity', sheet.orderQuantity)}
                  onChange={(e) =>
                    onNumChange('orderQuantity', e.target.value, (val) =>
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
                <Button
                  variant="quiet"
                  isDisabled={isReadOnly}
                  onPress={() => update(fillCostLinesFromBom(sheet, project))}
                >
                  {COSTING_PAGE.fillFromParts}
                </Button>
                <Button
                  isDisabled={isReadOnly}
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
              <p className="text-label text-muted">{COSTING_PAGE.noLines}</p>
            ) : desktop ? (
              <div className="max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[760px] border-collapse text-left">
                  <thead>
                    <tr className="bg-wash text-label font-semibold text-text">
                      <th scope="col" className="px-3 py-3">
                        Line
                      </th>
                      <th scope="col" className="w-28 px-3 py-3">
                        Amount
                      </th>
                      <th scope="col" className="w-24 px-3 py-3">
                        Unit
                      </th>
                      <th scope="col" className="w-24 px-3 py-3">
                        Waste %
                      </th>
                      <th scope="col" className="w-32 px-3 py-3">
                        Price ({sheet.costCurrency})
                      </th>
                      <th scope="col" className="px-3 py-3">
                        Line cost
                      </th>
                      <th scope="col" className="px-3 py-3">
                        <span className="sr-only">Remove</span>
                      </th>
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
                              disabled={isReadOnly}
                              className={inputStyle}
                              maxLength={140}
                              value={line.description}
                              onChange={(e) => setLine(line.id, { description: e.target.value })}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Amount, line ${index + 1}`}
                              disabled={isReadOnly}
                              className={inputStyle}
                              value={numValue(`${line.id}-cons`, line.consumption)}
                              onChange={(e) =>
                                onNumChange(`${line.id}-cons`, e.target.value, (consumption) =>
                                  setLine(line.id, { consumption }),
                                )
                              }
                              onBlur={() => onNumBlur(`${line.id}-cons`)}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              aria-label={`Unit, line ${index + 1}`}
                              disabled={isReadOnly}
                              className={inputStyle}
                              maxLength={16}
                              value={line.unit}
                              onChange={(e) => setLine(line.id, { unit: e.target.value })}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Waste %, line ${index + 1}`}
                              disabled={isReadOnly}
                              className={inputStyle}
                              value={numValue(`${line.id}-waste`, line.wastePct)}
                              onChange={(e) =>
                                onNumChange(`${line.id}-waste`, e.target.value, (val) =>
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
                              aria-label={`Price (${sheet.costCurrency}), line ${index + 1}`}
                              disabled={isReadOnly}
                              className={inputStyle}
                              value={numValue(`${line.id}-price`, line.unitPrice)}
                              onChange={(e) =>
                                onNumChange(`${line.id}-price`, e.target.value, (unitPrice) =>
                                  setLine(line.id, { unitPrice }),
                                )
                              }
                              onBlur={() => onNumBlur(`${line.id}-price`)}
                            />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-label text-text">
                            {lineResult.cost === null
                              ? `Needs ${lineResult.missing.join(' and ')}`
                              : formatMoney(lineResult.cost, sheet.costCurrency)}
                          </td>
                          <td className="p-2">
                            <Button
                              variant="quiet"
                              aria-label={`Remove line ${index + 1}`}
                              isDisabled={isReadOnly}
                              onPress={() =>
                                update({
                                  materialLines: sheet.materialLines.filter((entry) => entry.id !== line.id),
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
                        <span className="font-mono text-label font-bold text-text">
                          Line {index + 1}:{' '}
                          {lineResult.cost === null
                            ? `Needs ${lineResult.missing.join(' and ')}`
                            : formatMoney(lineResult.cost, sheet.costCurrency)}
                        </span>
                        <Button
                          variant="quiet"
                          aria-label={`Remove line ${index + 1}`}
                          isDisabled={isReadOnly}
                          onPress={() =>
                            update({
                              materialLines: sheet.materialLines.filter((entry) => entry.id !== line.id),
                            })
                          }
                        >
                          <Trash2 className="size-4 text-danger" aria-hidden />
                        </Button>
                      </div>
                      <TextField
                        label={`Line ${index + 1} description`}
                        value={line.description}
                        isDisabled={isReadOnly}
                        onChange={(description) => setLine(line.id, { description: description.slice(0, 140) })}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Amount</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Amount, line ${index + 1}`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${line.id}-cons`, line.consumption)}
                            onChange={(e) =>
                              onNumChange(`${line.id}-cons`, e.target.value, (consumption) =>
                                setLine(line.id, { consumption }),
                              )
                            }
                            onBlur={() => onNumBlur(`${line.id}-cons`)}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Unit</span>
                          <input
                            type="text"
                            aria-label={`Unit, line ${index + 1}`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            maxLength={16}
                            value={line.unit}
                            onChange={(e) => setLine(line.id, { unit: e.target.value })}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Waste %</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Waste %, line ${index + 1}`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${line.id}-waste`, line.wastePct)}
                            onChange={(e) =>
                              onNumChange(`${line.id}-waste`, e.target.value, (val) =>
                                setLine(line.id, { wastePct: Math.min(100, val ?? 0) }),
                              )
                            }
                            onBlur={() => onNumBlur(`${line.id}-waste`)}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Price ({sheet.costCurrency})</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Price (${sheet.costCurrency}), line ${index + 1}`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${line.id}-price`, line.unitPrice)}
                            onChange={(e) =>
                              onNumChange(`${line.id}-price`, e.target.value, (unitPrice) =>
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

          {/* Landed costs */}
          <section
            aria-labelledby="costing-landed-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            data-testid="costing-landed-section"
          >
            <h3 id="costing-landed-title" className="text-body font-bold text-text">
              {COSTING_PAGE.landedCostsTitle} ({result.landedCurrency})
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Freight per unit ({result.landedCurrency})</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Freight per unit"
                  disabled={isReadOnly}
                  className={inputStyle}
                  value={numValue('landed-freight', sheet.landedCosts?.freightPerUnit ?? null)}
                  onChange={(e) =>
                    onNumChange('landed-freight', e.target.value, (freightPerUnit) => setLandedCost({ freightPerUnit }))
                  }
                  onBlur={() => onNumBlur('landed-freight')}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Duty %</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Duty percent"
                  disabled={isReadOnly}
                  className={inputStyle}
                  value={numValue('landed-duty', sheet.landedCosts?.dutyPct ?? null)}
                  onChange={(e) =>
                    onNumChange('landed-duty', e.target.value, (val) =>
                      setLandedCost({ dutyPct: val === null ? null : Math.min(200, val) }),
                    )
                  }
                  onBlur={() => onNumBlur('landed-duty')}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Insurance per unit ({result.landedCurrency})</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Insurance per unit"
                  disabled={isReadOnly}
                  className={inputStyle}
                  value={numValue('landed-insurance', sheet.landedCosts?.insurancePerUnit ?? null)}
                  onChange={(e) =>
                    onNumChange('landed-insurance', e.target.value, (insurancePerUnit) =>
                      setLandedCost({ insurancePerUnit }),
                    )
                  }
                  onBlur={() => onNumBlur('landed-insurance')}
                />
              </label>
            </div>
          </section>

          {/* MOQ quantity break tiers */}
          <section
            aria-labelledby="costing-moq-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            data-testid="costing-moq-section"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 id="costing-moq-title" className="text-body font-bold text-text">
                {COSTING_PAGE.moqTiersTitle} ({(sheet.moqTiers ?? []).length})
              </h3>
              <Button
                isDisabled={isReadOnly}
                onPress={() =>
                  update({
                    moqTiers: [
                      ...(sheet.moqTiers ?? []),
                      MoqTierSchema.parse({
                        id: `tier_${crypto.randomUUID().slice(0, 12)}`,
                        minQuantity: nextDefaultMoq(sheet.moqTiers ?? []),
                      }),
                    ],
                  })
                }
              >
                <Plus className="size-4" aria-hidden />
                {COSTING_PAGE.addMoqTier}
              </Button>
            </div>

            {(sheet.moqTiers ?? []).length === 0 ? (
              <p className="text-label text-muted">{COSTING_PAGE.noMoqTiers}</p>
            ) : desktop ? (
              <div className="max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[820px] border-collapse text-left">
                  <thead>
                    <tr className="bg-wash text-label font-semibold text-text">
                      <th scope="col" className="px-3 py-3">
                        Tier label
                      </th>
                      <th scope="col" className="w-28 px-3 py-3">
                        Min qty
                      </th>
                      <th scope="col" className="w-32 px-3 py-3">
                        Target FOB ({result.landedCurrency})
                      </th>
                      <th scope="col" className="w-28 px-3 py-3">
                        Cost adj.
                      </th>
                      <th scope="col" className="px-3 py-3">
                        Unit FOB
                      </th>
                      <th scope="col" className="px-3 py-3">
                        Duty
                      </th>
                      <th scope="col" className="px-3 py-3">
                        Landed cost
                      </th>
                      <th scope="col" className="px-3 py-3">
                        Order landed
                      </th>
                      <th scope="col" className="px-3 py-3">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(sheet.moqTiers ?? []).map((tier, index) => {
                      const tierResult = result.moqTiers[index];
                      return (
                        <tr key={tier.id} className="border-t border-line">
                          <td className="p-2">
                            <input
                              type="text"
                              aria-label={`Tier ${index + 1} label`}
                              placeholder={`${tier.minQuantity} pcs`}
                              disabled={isReadOnly}
                              className={inputStyle}
                              maxLength={60}
                              value={tier.label}
                              onChange={(e) => setMoqTier(tier.id, { label: e.target.value })}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`Tier ${index + 1} minimum quantity`}
                              disabled={isReadOnly}
                              className={inputStyle}
                              value={numValue(`${tier.id}-qty`, tier.minQuantity)}
                              onChange={(e) =>
                                onNumChange(`${tier.id}-qty`, e.target.value, (val) =>
                                  setMoqTier(tier.id, {
                                    minQuantity: Math.max(1, Math.round(val ?? 1)),
                                  }),
                                )
                              }
                              onBlur={() => onNumBlur(`${tier.id}-qty`)}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Tier ${index + 1} target FOB`}
                              placeholder={result.baseUnitFob.toFixed(2)}
                              disabled={isReadOnly}
                              className={inputStyle}
                              value={numValue(`${tier.id}-fob`, tier.targetUnitFob)}
                              onChange={(e) =>
                                onNumChange(`${tier.id}-fob`, e.target.value, (targetUnitFob) =>
                                  setMoqTier(tier.id, { targetUnitFob }),
                                )
                              }
                              onBlur={() => onNumBlur(`${tier.id}-fob`)}
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Tier ${index + 1} unit cost adjustment`}
                              placeholder="0.00"
                              disabled={isReadOnly}
                              className={inputStyle}
                              value={numValue(`${tier.id}-adj`, tier.unitCostAdjustment)}
                              onChange={(e) =>
                                onSignedNumChange(`${tier.id}-adj`, e.target.value, (unitCostAdjustment) =>
                                  setMoqTier(tier.id, { unitCostAdjustment }),
                                )
                              }
                              onBlur={() => onNumBlur(`${tier.id}-adj`)}
                            />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-label text-text">
                            {formatMoney(tierResult.unitFob, result.landedCurrency)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-label text-text">
                            {formatMoney(tierResult.dutyAmount, result.landedCurrency)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-label font-bold text-text">
                            {formatMoney(tierResult.landedCost, result.landedCurrency)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-label text-text">
                            {formatMoney(tierResult.totalOrderLanded, result.landedCurrency)}
                          </td>
                          <td className="p-2">
                            <Button
                              variant="quiet"
                              aria-label={`Remove tier ${index + 1}`}
                              isDisabled={isReadOnly}
                              onPress={() =>
                                update({
                                  moqTiers: (sheet.moqTiers ?? []).filter((entry) => entry.id !== tier.id),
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
                {(sheet.moqTiers ?? []).map((tier, index) => {
                  const tierResult = result.moqTiers[index];
                  return (
                    <li key={tier.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-label font-bold text-text">
                          {tier.label || `${tier.minQuantity} pcs`} · Landed{' '}
                          {formatMoney(tierResult.landedCost, result.landedCurrency)}
                        </span>
                        <Button
                          variant="quiet"
                          aria-label={`Remove tier ${index + 1}`}
                          isDisabled={isReadOnly}
                          onPress={() =>
                            update({
                              moqTiers: (sheet.moqTiers ?? []).filter((entry) => entry.id !== tier.id),
                            })
                          }
                        >
                          <Trash2 className="size-4 text-danger" aria-hidden />
                        </Button>
                      </div>
                      <TextField
                        label={`Tier ${index + 1} label`}
                        value={tier.label}
                        isDisabled={isReadOnly}
                        onChange={(label) => setMoqTier(tier.id, { label: label.slice(0, 60) })}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Min qty</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Tier ${index + 1} minimum quantity`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${tier.id}-qty`, tier.minQuantity)}
                            onChange={(e) =>
                              onNumChange(`${tier.id}-qty`, e.target.value, (val) =>
                                setMoqTier(tier.id, {
                                  minQuantity: Math.max(1, Math.round(val ?? 1)),
                                }),
                              )
                            }
                            onBlur={() => onNumBlur(`${tier.id}-qty`)}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">
                            Target FOB ({result.landedCurrency})
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Tier ${index + 1} target FOB`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${tier.id}-fob`, tier.targetUnitFob)}
                            onChange={(e) =>
                              onNumChange(`${tier.id}-fob`, e.target.value, (targetUnitFob) =>
                                setMoqTier(tier.id, { targetUnitFob }),
                              )
                            }
                            onBlur={() => onNumBlur(`${tier.id}-fob`)}
                          />
                        </label>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Cost adj.</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Tier ${index + 1} unit cost adjustment`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${tier.id}-adj`, tier.unitCostAdjustment)}
                            onChange={(e) =>
                              onSignedNumChange(`${tier.id}-adj`, e.target.value, (unitCostAdjustment) =>
                                setMoqTier(tier.id, { unitCostAdjustment }),
                              )
                            }
                            onBlur={() => onNumBlur(`${tier.id}-adj`)}
                          />
                        </label>
                        <div className="flex flex-col justify-center rounded-card bg-wash px-3 py-2">
                          <span className="text-meta text-muted">Unit FOB / Duty</span>
                          <span className="font-mono text-compact font-semibold text-text">
                            {formatMoney(tierResult.unitFob, result.landedCurrency)} /{' '}
                            {formatMoney(tierResult.dutyAmount, result.landedCurrency)}
                          </span>
                        </div>
                      </div>
                      <p className="font-mono text-compact text-muted">
                        Order total: {formatMoney(tierResult.totalOrderLanded, result.landedCurrency)} landed
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}

            {result.moqTiers.some((tier) => tier.matchedQuotes.length > 0) && (
              <div className="flex flex-col gap-2 rounded-card bg-wash p-4" data-testid="moq-quote-comparisons">
                <p className="text-label font-semibold text-text">Quote comparison by MOQ tier</p>
                <ul className="flex flex-col gap-2">
                  {result.moqTiers.flatMap((tier) =>
                    tier.matchedQuotes.map((match) => (
                      <li
                        key={`${tier.id}-${match.quoteId}`}
                        className="flex flex-wrap items-center justify-between gap-2 text-compact text-text"
                      >
                        <span>
                          <strong>{tier.label || `${tier.minQuantity} pcs`}</strong> · {match.party || 'Vendor quote'} (
                          {match.incoterm})
                        </span>
                        <span className="font-mono">
                          Quoted {formatMoney(match.quotedFob, result.landedCurrency)} (landed{' '}
                          {formatMoney(match.quotedLanded, result.landedCurrency)})
                          {match.landedVariancePct !== null
                            ? ` · ${match.landedVariancePct > 0 ? '+' : ''}${match.landedVariancePct.toFixed(1)}% vs target landed`
                            : ''}
                        </span>
                      </li>
                    )),
                  )}
                </ul>
              </div>
            )}
          </section>

          {/* Other costs per garment */}
          <section
            aria-labelledby="costing-other-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <h3 id="costing-other-title" className="text-body font-bold text-text">
              {isStaff ? COSTING_PAGE.otherCostsTitle : COSTING_PAGE.brandOtherCostsTitle} ({sheet.costCurrency})
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {(isStaff ? STAFF_OTHER_COSTS : BRAND_OTHER_COSTS).map(([key, label]) => (
                <label key={key} className="flex flex-col gap-2">
                  <span className="text-body font-semibold text-text">{label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={label}
                    disabled={isReadOnly}
                    className={inputStyle}
                    value={numValue(key, key === 'labourCmt' ? (staffSheet?.labourCmt ?? null) : sheet[key])}
                    onChange={(e) =>
                      onNumChange(key, e.target.value, (val) => update({ [key]: val } as Partial<CostingSheet>))
                    }
                    onBlur={() => onNumBlur(key)}
                  />
                </label>
              ))}
              {staffSheet && (
                <>
                  <label className="flex flex-col gap-2">
                    <span className="text-body font-semibold text-text">Overhead %</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={isReadOnly}
                      className={inputStyle}
                      value={numValue('overheadPct', staffSheet.overheadPct)}
                      onChange={(e) =>
                        onNumChange('overheadPct', e.target.value, (val) =>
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
                      disabled={isReadOnly}
                      className={inputStyle}
                      value={numValue('marginPct', staffSheet.marginPct)}
                      onChange={(e) =>
                        onNumChange('marginPct', e.target.value, (val) => update({ marginPct: Math.min(95, val ?? 0) }))
                      }
                      onBlur={() => onNumBlur('marginPct')}
                    />
                  </label>
                </>
              )}
            </div>
          </section>

          {/* Factory / shared quotes */}
          <section
            aria-labelledby="costing-quotes-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 id="costing-quotes-title" className="text-body font-bold text-text">
                {isStaff ? COSTING_PAGE.quotesTitle : COSTING_PAGE.brandQuotesTitle} ({sheet.quotes.length})
              </h3>
              <Button
                isDisabled={isReadOnly}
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
              <p className="text-label text-muted">{COSTING_PAGE.noQuotes}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {sheet.quotes.map((quote, index) => {
                  const comparison = result.quotes[index];
                  return (
                    <li key={quote.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-label text-text">
                          Quote {index + 1}
                          {comparison?.differencePct !== null && comparison?.differencePct !== undefined
                            ? ` · ${comparison.differencePct > 0 ? '+' : ''}${comparison.differencePct.toFixed(1)}% vs target`
                            : ''}
                        </span>
                        <Button
                          variant="quiet"
                          aria-label={`Remove quote ${index + 1}`}
                          isDisabled={isReadOnly}
                          onPress={() => update({ quotes: sheet.quotes.filter((entry) => entry.id !== quote.id) })}
                        >
                          <Trash2 className="size-4 text-danger" aria-hidden />
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <TextField
                          label={`Quote ${index + 1} from`}
                          value={quote.party}
                          isDisabled={isReadOnly}
                          onChange={(party) => setQuote(quote.id, { party: party.slice(0, 140) })}
                        />
                        <label className="flex flex-col gap-2">
                          <span className="text-body font-semibold text-text">Price ({sheet.quoteCurrency})</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Quote ${index + 1} price`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${quote.id}-price`, quote.price)}
                            onChange={(e) =>
                              onNumChange(`${quote.id}-price`, e.target.value, (price) => setQuote(quote.id, { price }))
                            }
                            onBlur={() => onNumBlur(`${quote.id}-price`)}
                          />
                        </label>
                        <SelectWithCustom
                          label={`Quote ${index + 1} terms`}
                          options={INCOTERMS.map((term) => ({ id: term, label: term }))}
                          customOptionId="other"
                          selectedKey={quote.incoterm}
                          customValue={quote.customIncotermLabel ?? ''}
                          customFieldLabel="Delivery terms"
                          customPlaceholder="e.g. DAP Karachi Port"
                          isDisabled={isReadOnly}
                          onSelectChange={(key) => setQuote(quote.id, { incoterm: key as FactoryQuote['incoterm'] })}
                          onCustomChange={(customIncotermLabel) => setQuote(quote.id, { customIncotermLabel })}
                        />
                        <label className="flex flex-col gap-2">
                          <span className="text-body font-semibold text-text">MOQ</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Quote ${index + 1} MOQ`}
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${quote.id}-moq`, quote.moq)}
                            onChange={(e) =>
                              onNumChange(`${quote.id}-moq`, e.target.value, (val) =>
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
                            disabled={isReadOnly}
                            className={inputStyle}
                            value={numValue(`${quote.id}-lead`, quote.leadTimeDays)}
                            onChange={(e) =>
                              onNumChange(`${quote.id}-lead`, e.target.value, (val) =>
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

          {/* Internal staff notes (staff/admin only) */}
          {staffSheet && (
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
                value={staffSheet.notes}
                isDisabled={isReadOnly}
                onChange={(notes) => update({ notes: notes.slice(0, 1000) })}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
