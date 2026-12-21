import { Download, FileSpreadsheet, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
import {
  buildCostingCsv,
  describeCostingTotals,
  formatMoney,
  formatQuantity,
  parseNonNegativeNumber,
  parseSignedNumber,
} from './costingHelpers';

export type CostingPageProps = {
  project: TechPackProject;
  mode?: CostingAudience;
  onDirtyChange?: (dirty: boolean) => void;
};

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

const inputStyleBase =
  'min-h-11 w-full rounded-button border border-line-control bg-raised px-3 font-mono text-body text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus';

const inputStyle = `${inputStyleBase} min-w-[72px]`;

type NumberDraftHandlers = {
  numValue: (key: string, saved: number | null) => string;
  onNumChange: (key: string, raw: string, apply: (value: number | null) => void) => void;
  onSignedNumChange: (key: string, raw: string, apply: (value: number | null) => void) => void;
  onNumBlur: (key: string) => void;
};

type CostingNumberInputProps = NumberDraftHandlers & {
  draftKey: string;
  value: number | null;
  inputMode: 'decimal' | 'numeric';
  ariaLabel: string;
  label?: string;
  placeholder?: string;
  signed?: boolean;
  onApply: (value: number | null) => void;
};

function CostingNumberInput({
  draftKey,
  value,
  inputMode,
  ariaLabel,
  label,
  placeholder,
  signed = false,
  numValue,
  onNumChange,
  onSignedNumChange,
  onNumBlur,
  onApply,
}: CostingNumberInputProps) {
  const inputId = label ? `costing-input-${draftKey}` : undefined;
  const input = (
    <input
      id={inputId}
      type="text"
      inputMode={inputMode}
      aria-label={ariaLabel}
      placeholder={placeholder}
      className={inputStyle}
      value={numValue(draftKey, value)}
      onChange={(e) =>
        signed ? onSignedNumChange(draftKey, e.target.value, onApply) : onNumChange(draftKey, e.target.value, onApply)
      }
      onBlur={() => onNumBlur(draftKey)}
    />
  );

  if (!label) return input;

  return (
    <label htmlFor={inputId} className="flex flex-col gap-1.5">
      <span className="text-label font-semibold text-text">{label}</span>
      {input}
    </label>
  );
}

function renderBomNumericInputs(
  line: CostLine,
  index: number,
  costCurrency: string,
  setLine: (id: string, patch: Partial<CostLine>) => void,
  draftHandlers: NumberDraftHandlers,
  withLabels = false,
) {
  return {
    amount: (
      <CostingNumberInput
        draftKey={`${line.id}-cons`}
        value={line.consumption}
        inputMode="decimal"
        ariaLabel={`Amount, line ${index + 1}`}
        label={withLabels ? 'Amount' : undefined}
        onApply={(consumption) => setLine(line.id, { consumption })}
        {...draftHandlers}
      />
    ),
    wastePct: (
      <CostingNumberInput
        draftKey={`${line.id}-waste`}
        value={line.wastePct}
        inputMode="decimal"
        ariaLabel={`Waste %, line ${index + 1}`}
        label={withLabels ? 'Waste %' : undefined}
        onApply={(val) => setLine(line.id, { wastePct: Math.min(100, val ?? 0) })}
        {...draftHandlers}
      />
    ),
    unitPrice: (
      <CostingNumberInput
        draftKey={`${line.id}-price`}
        value={line.unitPrice}
        inputMode="decimal"
        ariaLabel={`Price (${costCurrency}), line ${index + 1}`}
        label={withLabels ? `Price (${costCurrency})` : undefined}
        onApply={(unitPrice) => setLine(line.id, { unitPrice })}
        {...draftHandlers}
      />
    ),
  };
}

function renderMoqNumericInputs(
  tier: MoqTier,
  index: number,
  baseUnitFob: number,
  landedCurrency: string,
  setMoqTier: (id: string, patch: Partial<MoqTier>) => void,
  draftHandlers: NumberDraftHandlers,
  withLabels = false,
) {
  return {
    minQuantity: (
      <CostingNumberInput
        draftKey={`${tier.id}-qty`}
        value={tier.minQuantity}
        inputMode="numeric"
        ariaLabel={`Tier ${index + 1} minimum quantity`}
        label={withLabels ? 'Min qty' : undefined}
        onApply={(val) => setMoqTier(tier.id, { minQuantity: Math.max(1, Math.round(val ?? 1)) })}
        {...draftHandlers}
      />
    ),
    targetUnitFob: (
      <CostingNumberInput
        draftKey={`${tier.id}-fob`}
        value={tier.targetUnitFob}
        inputMode="decimal"
        ariaLabel={`Tier ${index + 1} target FOB`}
        label={withLabels ? `Target FOB (${landedCurrency})` : undefined}
        placeholder={baseUnitFob.toFixed(2)}
        onApply={(targetUnitFob) => setMoqTier(tier.id, { targetUnitFob })}
        {...draftHandlers}
      />
    ),
    unitCostAdjustment: (
      <CostingNumberInput
        draftKey={`${tier.id}-adj`}
        value={tier.unitCostAdjustment}
        inputMode="decimal"
        ariaLabel={`Tier ${index + 1} unit cost adjustment`}
        label={withLabels ? 'Cost adj.' : undefined}
        placeholder="0.00"
        signed
        onApply={(unitCostAdjustment) => setMoqTier(tier.id, { unitCostAdjustment })}
        {...draftHandlers}
      />
    ),
  };
}

/**
 * Costing page: full internal factory costing for staff/admin, and brand target-costing
 * (BOM rollup, MOQ quantity breaks, and landed costs) for customers on owned projects.
 * Stacks into clean cards on phones/tablets so the page never scrolls sideways at 320px,
 * and shows totals in both plain words and numbers.
 */
export function CostingPage({ project, mode = 'staff', onDirtyChange }: CostingPageProps) {
  const desktop = useMediaQuery('(min-width: 1280px)');
  const [sheet, setSheet] = useState<CostingSheetLike | null>(null);
  const [audience, setAudience] = useState<CostingAudience>(mode);
  const [stateVersion, setStateVersion] = useState(0);
  const [dirty, setDirty] = useState(false);

  const effectiveMode: CostingAudience = mode === 'brand' || audience === 'brand' ? 'brand' : 'staff';
  const isStaff = effectiveMode === 'staff';
  const staffSheet = isStaff && sheet ? (sheet as CostingSheet) : null;

  useEffect(() => {
    setAudience(mode);
  }, [mode]);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const loadRequestIdRef = useRef(0);

  const loadCosting = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    setMessage(null);
    try {
      const { costing } = await techPackApiClient.getProjectCosting(project.id);
      if (loadRequestIdRef.current !== requestId) return;
      setSheet(costing.sheet);
      if (costing.audience) setAudience(costing.audience);
      setStateVersion(costing.stateVersion);
      setDirty(false);
      setDrafts({});
      setMessage(null);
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

  const result = useMemo(() => (sheet ? computeCosting(sheet, project) : null), [sheet, project]);
  const isPoSynced = result?.orderQuantitySource === 'po' && result.poGrandTotal > 0;

  const update = (patch: Partial<CostingSheet>) => {
    if (!sheet) return;
    setSheet({ ...sheet, ...patch } as CostingSheetLike);
    setDirty(true);
    setMessage(null);
  };

  const setLine = (id: string, patch: Partial<CostLine>) => {
    if (!sheet) return;
    update({
      materialLines: sheet.materialLines.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    });
  };

  const setLandedCost = (patch: Partial<LandedCostInputs>) => {
    if (!sheet) return;
    update({
      landedCosts: {
        freightPerUnit: sheet.landedCosts?.freightPerUnit ?? null,
        dutyPct: sheet.landedCosts?.dutyPct ?? null,
        insurancePerUnit: sheet.landedCosts?.insurancePerUnit ?? null,
        ...patch,
      },
    });
  };

  const setMoqTier = (id: string, patch: Partial<MoqTier>) => {
    if (!sheet) return;
    update({
      moqTiers: (sheet.moqTiers ?? []).map((tier) => (tier.id === id ? { ...tier, ...patch } : tier)),
    });
  };

  const setQuote = (id: string, patch: Partial<FactoryQuote>) => {
    if (!sheet) return;
    update({
      quotes: sheet.quotes.map((quote) => (quote.id === id ? { ...quote, ...patch } : quote)),
    });
  };

  const numValue = (key: string, saved: number | null) =>
    key in drafts ? drafts[key] : saved === null ? '' : String(saved);

  const onNumChange = (key: string, raw: string, apply: (value: number | null) => void) => {
    setDrafts((prev) => ({ ...prev, [key]: raw }));
    apply(parseNonNegativeNumber(raw));
  };

  const onSignedNumChange = (key: string, raw: string, apply: (value: number | null) => void) => {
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

  const draftHandlers: NumberDraftHandlers = {
    numValue,
    onNumChange,
    onSignedNumChange,
    onNumBlur,
  };

  const save = useCallback(async () => {
    if (!sheet) return;
    setSaving(true);
    try {
      const payload = isStaff ? CostingSheetSchema.parse(sheet) : BrandCostingSheetSchema.parse(sheet);
      const { costing } = await techPackApiClient.saveProjectCosting(project.id, payload, stateVersion);
      setSheet(costing.sheet);
      if (costing.audience) setAudience(costing.audience);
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
  }, [sheet, isStaff, project.id, stateVersion]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (sheet && dirty && !saving) void save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheet, dirty, saving, save]);

  const downloadCsv = () => {
    if (!sheet || !result) return;
    const csv = buildCostingCsv(project, sheet, result, effectiveMode);
    downloadBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${project.style.styleCode}-${isStaff ? 'costing' : 'target-costing'}.csv`,
    );
  };

  const downloadExcel = async () => {
    if (!sheet) return;
    setExportingExcel(true);
    setMessage(null);
    try {
      const fileName = `${project.style.styleCode}-${isStaff ? 'costing-mrp' : 'target-costing-mrp'}.xlsx`;
      await techPackApiClient.downloadCostingExcel(project.id, fileName);
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The Excel workbook could not be exported.',
      });
    } finally {
      setExportingExcel(false);
    }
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
            <Button variant="quiet" isDisabled={!sheet || exportingExcel} onPress={() => void downloadExcel()}>
              <FileSpreadsheet className="size-4" aria-hidden />
              {COSTING_PAGE.exportExcel}
            </Button>
            <Button isDisabled={!sheet || !dirty || saving} onPress={() => void save()}>
              {saving ? COSTING_PAGE.saving : dirty ? COSTING_PAGE.saveCosting : COSTING_PAGE.saved}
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
                    [
                      isPoSynced ? `Weighted FOB (${sheet.quoteCurrency})` : `Price (${sheet.quoteCurrency})`,
                      formatMoney(result.quotePrice, sheet.quoteCurrency),
                    ],
                  ]
                : [
                    ['Materials', formatMoney(result.materials, sheet.costCurrency)],
                    ['Direct cost', formatMoney(result.direct, sheet.costCurrency)],
                    [
                      isPoSynced ? `Weighted FOB (${result.landedCurrency})` : `Base FOB (${result.landedCurrency})`,
                      formatMoney(result.baseUnitFob, result.landedCurrency),
                    ],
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
            {result.colorwaySummaries.length > 0 && (
              <ul
                data-testid="costing-colorway-strip"
                className="grid grid-cols-1 gap-3 md:grid-cols-3"
                aria-label="Colourway cost summary"
              >
                {result.colorwaySummaries.map((cw) => (
                  <li
                    key={cw.colorwayId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-raised px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="size-3.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cw.hexPreview || 'var(--color-text)' }}
                        aria-hidden
                      />
                      <span className="truncate text-label font-semibold text-text">{cw.name}</span>
                    </div>
                    <span className="font-mono text-compact text-muted">
                      {cw.quantity.toLocaleString('en-US')} pcs ·{' '}
                      <strong className="font-semibold text-text">
                        {formatMoney(cw.unitFob, result.landedCurrency)}
                      </strong>
                    </span>
                  </li>
                ))}
              </ul>
            )}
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
            <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <TextField
                label="Cost currency"
                value={sheet.costCurrency}
                onChange={(value) => {
                  const code = value.toUpperCase().replace(/[^A-Z]/g, '');
                  if (code.length <= 3) update({ costCurrency: code });
                }}
              />
              <TextField
                label="Quote currency"
                value={sheet.quoteCurrency}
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
                  className={inputStyle}
                  value={sheet.exchangeRateDate ?? ''}
                  onChange={(e) => update({ exchangeRateDate: e.target.value || undefined })}
                />
              </label>
              <label htmlFor="costing-order-quantity" className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Order quantity</span>
                {isPoSynced ? (
                  <input
                    id="costing-order-quantity"
                    type="text"
                    readOnly
                    aria-label="Order quantity (synced from PO)"
                    className={`${inputStyle} bg-wash text-muted`}
                    value={String(result.poGrandTotal)}
                  />
                ) : (
                  <input
                    id="costing-order-quantity"
                    type="text"
                    inputMode="numeric"
                    className={inputStyle}
                    value={numValue('orderQuantity', sheet.orderQuantity)}
                    onChange={(e) =>
                      onNumChange('orderQuantity', e.target.value, (val) =>
                        update({ orderQuantity: val === null ? null : Math.round(val) }),
                      )
                    }
                    onBlur={() => onNumBlur('orderQuantity')}
                  />
                )}
              </label>
            </div>
            {result.poGrandTotal > 0 && (
              <div
                data-testid="costing-po-sync-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash px-4 py-2"
              >
                {isPoSynced ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-chip bg-accent px-3 py-1 font-mono text-compact font-semibold text-on-accent">
                      <RefreshCw className="size-3.5" aria-hidden />
                      Synced from PO: {result.poGrandTotal.toLocaleString('en-US')} pcs
                    </span>
                    <Button
                      variant="link"
                      size="small"
                      onPress={() =>
                        update({
                          orderQuantitySource: 'manual',
                          orderQuantity: sheet.orderQuantity ?? result.poGrandTotal,
                        })
                      }
                    >
                      {COSTING_PAGE.useManualQty}
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="text-compact text-muted">
                      Manual order quantity active (PO size run has {result.poGrandTotal.toLocaleString('en-US')} pcs).
                    </span>
                    <Button variant="link" size="small" onPress={() => update({ orderQuantitySource: 'po' })}>
                      {COSTING_PAGE.syncFromPo} ({result.poGrandTotal.toLocaleString('en-US')} pcs)
                    </Button>
                  </>
                )}
              </div>
            )}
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
              <p className="text-label text-muted">{COSTING_PAGE.noLines}</p>
            ) : desktop ? (
              <div className="relative max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[880px] border-collapse text-left">
                  <thead>
                    <tr className="bg-wash text-label font-semibold text-text">
                      <th scope="col" className="min-w-[220px] px-3 py-3">
                        Line
                      </th>
                      <th scope="col" className="w-28 px-3 py-3">
                        {isPoSynced ? 'Weighted avg' : 'Amount'}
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
                      <th scope="col" className="relative px-3 py-3">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.materialLines.map((line, index) => {
                      const lineResult = result.lines[index];
                      const bomInputs = renderBomNumericInputs(line, index, sheet.costCurrency, setLine, draftHandlers);
                      return (
                        <tr key={line.id} className="border-t border-line">
                          <td className="p-2">
                            <input
                              type="text"
                              aria-label={`Line ${index + 1} description`}
                              className={`${inputStyleBase} min-w-[220px]`}
                              maxLength={140}
                              value={line.description}
                              onChange={(e) => setLine(line.id, { description: e.target.value })}
                            />
                          </td>
                          <td className="p-2">
                            <div className="flex flex-col gap-1">
                              {bomInputs.amount}
                              {isPoSynced &&
                                (lineResult.hasSizeVariantOverride || lineResult.isScoped) &&
                                lineResult.effectiveConsumption !== null && (
                                  <span className="inline-flex w-fit items-center rounded-chip bg-wash px-2 py-0.5 font-mono text-meta text-text">
                                    {lineResult.hasSizeVariantOverride ? 'By size' : 'Scoped'}:{' '}
                                    {formatQuantity(lineResult.effectiveConsumption)}
                                  </span>
                                )}
                            </div>
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              aria-label={`Unit, line ${index + 1}`}
                              className={inputStyle}
                              maxLength={16}
                              value={line.unit}
                              onChange={(e) => setLine(line.id, { unit: e.target.value })}
                            />
                          </td>
                          <td className="p-2">{bomInputs.wastePct}</td>
                          <td className="p-2">{bomInputs.unitPrice}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-label text-text">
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
                  const bomInputs = renderBomNumericInputs(
                    line,
                    index,
                    sheet.costCurrency,
                    setLine,
                    draftHandlers,
                    true,
                  );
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
                        onChange={(description) => setLine(line.id, { description: description.slice(0, 140) })}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                          {bomInputs.amount}
                          {isPoSynced &&
                            (lineResult.hasSizeVariantOverride || lineResult.isScoped) &&
                            lineResult.effectiveConsumption !== null && (
                              <span className="inline-flex w-fit items-center rounded-chip bg-wash px-2 py-0.5 font-mono text-meta text-text">
                                {lineResult.hasSizeVariantOverride ? 'By size' : 'Scoped'}:{' '}
                                {formatQuantity(lineResult.effectiveConsumption)}
                              </span>
                            )}
                        </div>
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Unit</span>
                          <input
                            type="text"
                            aria-label={`Unit, line ${index + 1}`}
                            className={inputStyle}
                            maxLength={16}
                            value={line.unit}
                            onChange={(e) => setLine(line.id, { unit: e.target.value })}
                          />
                        </label>
                        {bomInputs.wastePct}
                        {bomInputs.unitPrice}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Material requirements (MRP) */}
          <section
            aria-labelledby="costing-mrp-title"
            className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            data-testid="costing-mrp-section"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 id="costing-mrp-title" className="text-body font-bold text-text">
                  {COSTING_PAGE.mrpTitle}
                </h3>
                {result.mrpRows.length > 0 && result.effectiveOrderQuantity !== null && (
                  <p className="mt-0.5 text-compact text-muted">
                    Aggregated purchasing quantities across {result.effectiveOrderQuantity.toLocaleString('en-US')} pcs
                    {isPoSynced ? ' from the PO size run' : ''}.
                  </p>
                )}
              </div>
              {result.mrpRows.length > 0 && (
                <span className="inline-flex items-center rounded-chip bg-wash px-3 py-1.5 font-mono text-compact font-semibold text-text">
                  Total MRP spend: {formatMoney(result.totalMrpSpend, sheet.costCurrency)}
                </span>
              )}
            </div>

            {result.mrpRows.length === 0 ? (
              <p className="text-label text-muted">{COSTING_PAGE.noMrpRows}</p>
            ) : desktop ? (
              <div className="relative max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[780px] border-collapse text-left">
                  <thead>
                    <tr className="bg-wash text-label font-semibold text-text">
                      <th scope="col" className="px-3 py-3">
                        Component
                      </th>
                      <th scope="col" className="px-3 py-3">
                        Colourway shade
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        Net qty
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        Waste %
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        Gross order qty
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        Total spend
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.mrpRows.map((mrp) => {
                      const shadeText =
                        mrp.shadeMapping && mrp.shadeMapping.toLowerCase() !== mrp.colorwayLabel.toLowerCase()
                          ? `${mrp.colorwayLabel} · ${mrp.shadeMapping}`
                          : mrp.colorwayLabel;
                      return (
                        <tr key={mrp.id} className="border-t border-line">
                          <td className="px-3 py-3 text-label font-semibold text-text">{mrp.componentName}</td>
                          <td className="px-3 py-3 text-label text-text">
                            <div className="flex items-center gap-2">
                              {mrp.colorwayId && (
                                <span
                                  className="size-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: mrp.hexPreview || 'var(--color-text)' }}
                                  aria-hidden
                                />
                              )}
                              <span>
                                {shadeText} ({mrp.garmentQuantity.toLocaleString('en-US')} pcs)
                              </span>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-label text-text">
                            {formatQuantity(mrp.netQuantity)} {mrp.unit}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-label text-text">
                            {mrp.wastePct}%
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-label font-semibold text-text">
                            {formatQuantity(mrp.grossQuantity)} {mrp.unit}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-label font-semibold text-text">
                            {formatMoney(mrp.estimatedSpend, sheet.costCurrency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {result.mrpRows.map((mrp) => {
                  const shadeText =
                    mrp.shadeMapping && mrp.shadeMapping.toLowerCase() !== mrp.colorwayLabel.toLowerCase()
                      ? `${mrp.colorwayLabel} · ${mrp.shadeMapping}`
                      : mrp.colorwayLabel;
                  return (
                    <li key={mrp.id} className="flex flex-col gap-2.5 rounded-card bg-raised p-4">
                      <div className="flex flex-col gap-1">
                        <span className="text-label font-bold text-text">{mrp.componentName}</span>
                        <span className="flex items-center gap-2 text-compact text-muted">
                          {mrp.colorwayId && (
                            <span
                              className="size-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: mrp.hexPreview || 'var(--color-text)' }}
                              aria-hidden
                            />
                          )}
                          <span>
                            {shadeText} ({mrp.garmentQuantity.toLocaleString('en-US')} pcs)
                          </span>
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 gap-2">
                        <div className="rounded-card bg-wash px-3 py-2">
                          <dt className="text-meta text-muted">Net qty</dt>
                          <dd className="font-mono text-compact font-semibold text-text">
                            {formatQuantity(mrp.netQuantity)} {mrp.unit}
                          </dd>
                        </div>
                        <div className="rounded-card bg-wash px-3 py-2">
                          <dt className="text-meta text-muted">Waste %</dt>
                          <dd className="font-mono text-compact font-semibold text-text">{mrp.wastePct}%</dd>
                        </div>
                        <div className="rounded-card bg-wash px-3 py-2">
                          <dt className="text-meta text-muted">Gross order qty</dt>
                          <dd className="font-mono text-compact font-semibold text-text">
                            {formatQuantity(mrp.grossQuantity)} {mrp.unit}
                          </dd>
                        </div>
                        <div className="rounded-card bg-wash px-3 py-2">
                          <dt className="text-meta text-muted">Total spend</dt>
                          <dd className="font-mono text-compact font-semibold text-text">
                            {formatMoney(mrp.estimatedSpend, sheet.costCurrency)}
                          </dd>
                        </div>
                      </dl>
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
            <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3">
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Freight per unit ({result.landedCurrency})</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Freight per unit"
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
              <div className="relative max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[920px] border-collapse text-left">
                  <thead>
                    <tr className="bg-wash text-label font-semibold text-text">
                      <th scope="col" className="min-w-[140px] px-3 py-3">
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
                      <th scope="col" className="relative px-3 py-3">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(sheet.moqTiers ?? []).map((tier, index) => {
                      const tierResult = result.moqTiers[index];
                      const moqInputs = renderMoqNumericInputs(
                        tier,
                        index,
                        result.baseUnitFob,
                        result.landedCurrency,
                        setMoqTier,
                        draftHandlers,
                      );
                      return (
                        <tr key={tier.id} className="border-t border-line">
                          <td className="p-2">
                            <input
                              type="text"
                              aria-label={`Tier ${index + 1} label`}
                              placeholder={`${tier.minQuantity} pcs`}
                              className={`${inputStyleBase} min-w-[140px]`}
                              maxLength={60}
                              value={tier.label}
                              onChange={(e) => setMoqTier(tier.id, { label: e.target.value })}
                            />
                          </td>
                          <td className="p-2">{moqInputs.minQuantity}</td>
                          <td className="p-2">{moqInputs.targetUnitFob}</td>
                          <td className="p-2">{moqInputs.unitCostAdjustment}</td>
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
                  const moqInputs = renderMoqNumericInputs(
                    tier,
                    index,
                    result.baseUnitFob,
                    result.landedCurrency,
                    setMoqTier,
                    draftHandlers,
                    true,
                  );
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
                        onChange={(label) => setMoqTier(tier.id, { label: label.slice(0, 60) })}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        {moqInputs.minQuantity}
                        {moqInputs.targetUnitFob}
                        {moqInputs.unitCostAdjustment}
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
            <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {(isStaff ? STAFF_OTHER_COSTS : BRAND_OTHER_COSTS).map(([key, label]) => (
                <label key={key} className="flex flex-col gap-2">
                  <span className="text-body font-semibold text-text">{label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={label}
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
                          onPress={() => update({ quotes: sheet.quotes.filter((entry) => entry.id !== quote.id) })}
                        >
                          <Trash2 className="size-4 text-danger" aria-hidden />
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <TextField
                          label={`Quote ${index + 1} from`}
                          value={quote.party}
                          onChange={(party) => setQuote(quote.id, { party: party.slice(0, 140) })}
                        />
                        <label className="flex flex-col gap-2">
                          <span className="text-body font-semibold text-text">Price ({sheet.quoteCurrency})</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Quote ${index + 1} price`}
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
                          onSelectChange={(key) => setQuote(quote.id, { incoterm: key as FactoryQuote['incoterm'] })}
                          onCustomChange={(customIncotermLabel) => setQuote(quote.id, { customIncotermLabel })}
                        />
                        <label className="flex flex-col gap-2">
                          <span className="text-body font-semibold text-text">MOQ</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Quote ${index + 1} MOQ`}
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
                onChange={(notes) => update({ notes: notes.slice(0, 1000) })}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
