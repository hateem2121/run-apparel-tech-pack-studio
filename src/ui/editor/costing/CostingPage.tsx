import { AlertTriangle, CheckCircle2, Download, FileText, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
  type PurchaseOrderDraft,
  PurchaseOrderDraftSchema,
} from '../../../domain/costingSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { ApiRequestError, techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { TextField } from '../../components/TextField';
import { COSTING_PAGE } from '../../copy/terms';
import { CommercialDocumentsDrawer, type CommercialDocumentTab } from './CommercialDocumentsDrawer';
import {
  buildCostingCsv,
  describeCostingTotals,
  formatMoney,
  parseNonNegativeNumber,
  parseSignedNumber,
} from './costingHelpers';

export type CostingPageProps = {
  project: TechPackProject;
  mode?: CostingAudience;
  onDirtyChange?: (dirty: boolean) => void;
  onRegisterFlush?: (flush: (() => Promise<boolean>) | null) => void;
};

type CostingSaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

const COSTING_AUTOSAVE_DEBOUNCE_MS = 900;

function addDaysIso(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + Math.max(0, days));
  return date.toISOString().slice(0, 10);
}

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
  'min-h-11 w-full min-w-[72px] rounded-button border border-line-control bg-raised px-3 font-mono text-body text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus';

/**
 * Costing page: full internal factory costing for staff/admin, and brand target-costing
 * (BOM rollup, MOQ quantity breaks, and landed costs) for customers on owned projects.
 * Stacks into clean cards on phones/tablets so the page never scrolls sideways at 320px,
 * and shows totals in both plain words and numbers.
 */
export function CostingPage({ project, mode = 'staff', onDirtyChange, onRegisterFlush }: CostingPageProps) {
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [sheet, setSheet] = useState<CostingSheetLike | null>(null);
  const [audience, setAudience] = useState<CostingAudience>(mode);
  const [stateVersion, setStateVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState<CostingSaveStatus>('saved');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<CommercialDocumentTab>('cost-sheet');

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
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const loadRequestIdRef = useRef(0);
  const sheetRef = useRef<CostingSheetLike | null>(sheet);
  const stateVersionRef = useRef(stateVersion);
  const dirtyRef = useRef(dirty);
  const isStaffRef = useRef(isStaff);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const queuedSaveRef = useRef(false);
  const editGenerationRef = useRef(0);

  sheetRef.current = sheet;
  stateVersionRef.current = stateVersion;
  dirtyRef.current = dirty;
  isStaffRef.current = isStaff;

  const clearAutosaveTimer = useCallback(() => {
    if (autosaveTimerRef.current !== null) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
  }, []);

  const loadCosting = useCallback(async () => {
    clearAutosaveTimer();
    const requestId = ++loadRequestIdRef.current;
    setMessage(null);
    try {
      const { costing } = await techPackApiClient.getProjectCosting(project.id);
      if (loadRequestIdRef.current !== requestId) return;
      setSheet(costing.sheet);
      if (costing.audience) setAudience(costing.audience);
      setStateVersion(costing.stateVersion);
      setDirty(false);
      setSaveStatus('saved');
      setDrafts({});
      setMessage(null);
    } catch (error) {
      if (loadRequestIdRef.current !== requestId) return;
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'The costing could not be loaded.',
      });
    }
  }, [project.id, clearAutosaveTimer]);

  useEffect(() => {
    void loadCosting();
    return () => {
      loadRequestIdRef.current += 1;
      clearAutosaveTimer();
    };
  }, [loadCosting, clearAutosaveTimer]);

  const result = useMemo(() => (sheet ? computeCosting(sheet) : null), [sheet]);

  const update = useCallback((patch: Partial<CostingSheet>) => {
    const current = sheetRef.current;
    if (!current) return;
    editGenerationRef.current += 1;
    const nextSheet = { ...current, ...patch } as CostingSheetLike;
    sheetRef.current = nextSheet;
    setSheet(nextSheet);
    setDirty(true);
    dirtyRef.current = true;
    setSaveStatus((prev) => (prev === 'conflict' ? 'conflict' : 'dirty'));
    setMessage(null);
  }, []);

  const updatePoDraft = useCallback(
    (patch: Partial<PurchaseOrderDraft>) => {
      const current = sheetRef.current;
      if (!current) return;
      const nextDraft = PurchaseOrderDraftSchema.parse({
        ...(current.purchaseOrderDraft ?? {}),
        ...patch,
      });
      update({ purchaseOrderDraft: nextDraft });
    },
    [update],
  );

  const openPoFromQuote = useCallback(
    (quote: FactoryQuote) => {
      const current = sheetRef.current;
      if (!current) return;
      const existing = current.purchaseOrderDraft;
      const resolvedIncoterm =
        quote.incoterm === 'other' && quote.customIncotermLabel ? quote.customIncotermLabel : quote.incoterm;
      const defaultPoNumber =
        existing?.poNumber?.trim() ||
        `PO-${project.style.styleCode || 'DRAFT'}-${new Date().toISOString().slice(0, 4)}`;
      const nextExFactory =
        existing?.exFactoryDate || (quote.leadTimeDays !== null ? addDaysIso(quote.leadTimeDays) : undefined);

      updatePoDraft({
        poNumber: defaultPoNumber,
        vendorName: quote.party || existing?.vendorName || '',
        incoterm: resolvedIncoterm || existing?.incoterm || 'FOB',
        exFactoryDate: nextExFactory,
        unitPrice: quote.price ?? existing?.unitPrice ?? null,
        selectedQuoteId: quote.id,
      });
      setDrawerTab('purchase-order');
      setDrawerOpen(true);
    },
    [project.style.styleCode, updatePoDraft],
  );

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

  const save = useCallback(async (): Promise<boolean> => {
    clearAutosaveTimer();
    if (!sheetRef.current) return true;
    if (inFlightSaveRef.current) {
      queuedSaveRef.current = true;
      return inFlightSaveRef.current;
    }

    const runSave = async (): Promise<boolean> => {
      const snapshot = sheetRef.current;
      if (!snapshot) return true;
      const startGeneration = editGenerationRef.current;
      setSaving(true);
      setSaveStatus('saving');
      try {
        const payload = isStaffRef.current
          ? CostingSheetSchema.parse(snapshot)
          : BrandCostingSheetSchema.parse(snapshot);
        const { costing } = await techPackApiClient.saveProjectCosting(project.id, payload, stateVersionRef.current);
        stateVersionRef.current = costing.stateVersion;
        setStateVersion(costing.stateVersion);
        if (costing.audience) setAudience(costing.audience);

        if (editGenerationRef.current === startGeneration) {
          sheetRef.current = costing.sheet;
          setSheet(costing.sheet);
          dirtyRef.current = false;
          setDirty(false);
          setSaveStatus('saved');
          setMessage({ tone: 'ok', text: 'Costing saved.' });
        } else {
          queuedSaveRef.current = true;
        }
        return true;
      } catch (error) {
        const isConflict = error instanceof ApiRequestError && error.status === 409;
        setSaveStatus(isConflict ? 'conflict' : 'error');
        setMessage({
          tone: 'error',
          text: isConflict
            ? 'Someone else updated this costing sheet. Reload the latest version before saving again.'
            : error instanceof Error
              ? error.message
              : 'The costing could not be saved.',
        });
        return false;
      } finally {
        setSaving(false);
        inFlightSaveRef.current = null;
        if (queuedSaveRef.current && dirtyRef.current) {
          queuedSaveRef.current = false;
          void save();
        }
      }
    };

    const promise = runSave();
    inFlightSaveRef.current = promise;
    return promise;
  }, [clearAutosaveTimer, project.id]);

  const flushPendingSave = useCallback(async (): Promise<boolean> => {
    clearAutosaveTimer();
    if (inFlightSaveRef.current) {
      const firstOk = await inFlightSaveRef.current;
      if (!firstOk) return false;
    }
    if (dirtyRef.current && sheetRef.current) {
      return save();
    }
    return saveStatus !== 'conflict' && saveStatus !== 'error';
  }, [clearAutosaveTimer, save, saveStatus]);

  useEffect(() => {
    onRegisterFlush?.(flushPendingSave);
    return () => {
      onRegisterFlush?.(null);
    };
  }, [onRegisterFlush, flushPendingSave]);

  // Debounced autosave after idle input
  useEffect(() => {
    if (!sheet || !dirty || saveStatus === 'conflict') return;
    clearAutosaveTimer();
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      if (dirtyRef.current && sheetRef.current) {
        void save();
      }
    }, COSTING_AUTOSAVE_DEBOUNCE_MS);
    return clearAutosaveTimer;
  }, [sheet, dirty, saveStatus, clearAutosaveTimer, save]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (sheetRef.current && (dirtyRef.current || saveStatus === 'error') && !saving) {
          void save();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving, save, saveStatus]);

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
            {/* Live autosave indicator */}
            {sheet && (
              <div
                className="mr-1 flex items-center gap-1.5 text-label"
                data-testid="costing-autosave-status"
                data-save-status={saveStatus}
              >
                {saveStatus === 'saving' ? (
                  <>
                    <RefreshCw className="size-4 animate-spin text-muted" aria-hidden />
                    <span className="text-muted">{COSTING_PAGE.saving}</span>
                  </>
                ) : saveStatus === 'error' ? (
                  <>
                    <AlertTriangle className="size-4 text-danger" aria-hidden />
                    <span className="text-danger">Save error</span>
                    <Button size="small" variant="quiet" onPress={() => void save()} data-testid="btn-costing-retry">
                      {COSTING_PAGE.retrySave}
                    </Button>
                  </>
                ) : saveStatus === 'conflict' ? (
                  <>
                    <AlertTriangle className="size-4 text-danger" aria-hidden />
                    <span className="text-danger">Save conflict</span>
                  </>
                ) : saveStatus === 'dirty' ? (
                  <>
                    <span className="text-muted">Saving changes…</span>
                    <Button size="small" variant="quiet" onPress={() => void save()} data-testid="btn-costing-save-now">
                      {COSTING_PAGE.saveCosting}
                    </Button>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="size-4 text-ok" aria-hidden />
                    <span className="text-muted">{COSTING_PAGE.savedAutomatically}</span>
                  </>
                )}
              </div>
            )}
            <Button variant="secondary" isDisabled={!sheet} onPress={downloadCsv} data-testid="btn-costing-csv">
              <Download className="size-4" aria-hidden />
              {COSTING_PAGE.downloadCsv}
            </Button>
            <Button
              variant="primary"
              isDisabled={!sheet}
              data-testid="btn-commercial-documents"
              onPress={() => setDrawerOpen(true)}
            >
              <FileText className="size-4" aria-hidden />
              {COSTING_PAGE.commercialDocuments}
            </Button>
          </div>
        </div>

        {saveStatus === 'conflict' && (
          <div
            role="alert"
            data-testid="costing-conflict-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-danger bg-wash p-3 text-label text-danger"
          >
            <p className="m-0">
              {message?.text ||
                'This costing sheet was updated in another session. Reload the latest version to avoid overwriting changes.'}
            </p>
            <Button size="small" onPress={() => void loadCosting()} data-testid="btn-costing-reload">
              {COSTING_PAGE.reloadLatest}
            </Button>
          </div>
        )}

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
            {message && saveStatus !== 'conflict' && (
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
              <label className="flex flex-col gap-2">
                <span className="text-body font-semibold text-text">Order quantity</span>
                <input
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
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Amount</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Amount, line ${index + 1}`}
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
                        <label className="flex flex-col gap-1.5">
                          <span className="text-label font-semibold text-text">Min qty</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Tier ${index + 1} minimum quantity`}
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
                        <div className="flex items-center gap-2">
                          <Button
                            size="small"
                            variant="secondary"
                            data-testid={`btn-generate-po-quote-${index}`}
                            onPress={() => openPoFromQuote(quote)}
                          >
                            {COSTING_PAGE.generatePo}
                          </Button>
                          <Button
                            variant="quiet"
                            aria-label={`Remove quote ${index + 1}`}
                            onPress={() => update({ quotes: sheet.quotes.filter((entry) => entry.id !== quote.id) })}
                          >
                            <Trash2 className="size-4 text-danger" aria-hidden />
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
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

          <CommercialDocumentsDrawer
            isOpen={drawerOpen}
            onOpenChange={setDrawerOpen}
            activeTab={drawerTab}
            onTabChange={setDrawerTab}
            project={project}
            sheet={sheet}
            result={result}
            effectiveMode={effectiveMode}
            onUpdatePoDraft={updatePoDraft}
            onFlushSave={flushPendingSave}
          />
        </>
      )}
    </div>
  );
}
