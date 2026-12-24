import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { type AutosaveState, createSerializedAutosaveController } from '../autosaveHelpers';
import { CommercialDocumentsDrawer, type CommercialDocumentTab } from './CommercialDocumentsDrawer';
import {
  buildCostingCsv,
  type CostingNumberOptions,
  describeCostingTotals,
  formatMoney,
  formatQuantity,
  validateCostingNumber,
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

type CostingSaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

const COSTING_AUTOSAVE_DELAY_MS = 1200;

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

const baseInputStyle =
  'min-h-11 w-full rounded-button border bg-raised px-3 font-mono text-body text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60';

const inputStyleBase = `${baseInputStyle} border-line-control`;
const inputStyle = `${inputStyleBase} min-w-[72px]`;
const invalidInputStyle = `${baseInputStyle} min-w-[72px] border-danger`;

function errorIdFor(key: string): string {
  return `costing-error-${key}`;
}

type NumberFieldHelpers = {
  numFieldProps: (
    key: string,
    saved: number | null,
    apply: (value: number | null) => void,
    options?: CostingNumberOptions,
  ) => {
    ref: (el: HTMLInputElement | null) => void;
    type: 'text';
    inputMode: 'numeric' | 'decimal';
    disabled: boolean;
    className: string;
    'aria-invalid': 'true' | undefined;
    'aria-describedby': string | undefined;
    value: string;
    onChange: (e: ChangeEvent<HTMLInputElement>) => void;
    onBlur: () => void;
  };
  renderFieldError: (key: string) => ReactNode;
};

type CostingNumberInputProps = NumberFieldHelpers & {
  draftKey: string;
  value: number | null;
  ariaLabel: string;
  label?: string;
  placeholder?: string;
  options?: CostingNumberOptions;
  onApply: (value: number | null) => void;
};

function CostingNumberInput({
  draftKey,
  value,
  ariaLabel,
  label,
  placeholder,
  options,
  numFieldProps,
  renderFieldError,
  onApply,
}: CostingNumberInputProps) {
  const inputId = label ? `costing-input-${draftKey}` : undefined;
  const input = (
    <input
      id={inputId}
      aria-label={ariaLabel}
      placeholder={placeholder}
      {...numFieldProps(draftKey, value, onApply, options)}
    />
  );

  if (!label) {
    return (
      <>
        {input}
        {renderFieldError(draftKey)}
      </>
    );
  }

  return (
    <div className="flex flex-col">
      <label htmlFor={inputId} className="flex flex-col gap-1.5">
        <span className="text-label font-semibold text-text">{label}</span>
        {input}
      </label>
      {renderFieldError(draftKey)}
    </div>
  );
}

function renderBomNumericInputs(
  line: CostLine,
  index: number,
  costCurrency: string,
  setLine: (id: string, patch: Partial<CostLine>) => void,
  fieldHelpers: NumberFieldHelpers,
  withLabels = false,
) {
  return {
    amount: (
      <CostingNumberInput
        draftKey={`${line.id}-cons`}
        value={line.consumption}
        ariaLabel={`Amount, line ${index + 1}`}
        label={withLabels ? 'Amount' : undefined}
        onApply={(consumption) => setLine(line.id, { consumption })}
        {...fieldHelpers}
      />
    ),
    wastePct: (
      <CostingNumberInput
        draftKey={`${line.id}-waste`}
        value={line.wastePct}
        ariaLabel={`Waste %, line ${index + 1}`}
        label={withLabels ? 'Waste %' : undefined}
        options={{ max: 100 }}
        onApply={(val) => setLine(line.id, { wastePct: val ?? 0 })}
        {...fieldHelpers}
      />
    ),
    unitPrice: (
      <CostingNumberInput
        draftKey={`${line.id}-price`}
        value={line.unitPrice}
        ariaLabel={`Price (${costCurrency}), line ${index + 1}`}
        label={withLabels ? `Price (${costCurrency})` : undefined}
        onApply={(unitPrice) => setLine(line.id, { unitPrice })}
        {...fieldHelpers}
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
  fieldHelpers: NumberFieldHelpers,
  withLabels = false,
) {
  return {
    minQuantity: (
      <CostingNumberInput
        draftKey={`${tier.id}-qty`}
        value={tier.minQuantity}
        ariaLabel={`Min qty, tier ${index + 1}`}
        label={withLabels ? 'Min qty' : undefined}
        options={{ integer: true, min: 1, required: true }}
        onApply={(val) => {
          if (val !== null) setMoqTier(tier.id, { minQuantity: val });
        }}
        {...fieldHelpers}
      />
    ),
    targetUnitFob: (
      <CostingNumberInput
        draftKey={`${tier.id}-fob`}
        value={tier.targetUnitFob}
        ariaLabel={`Target FOB (${landedCurrency}), tier ${index + 1}`}
        label={withLabels ? `Target FOB (${landedCurrency})` : undefined}
        placeholder={baseUnitFob.toFixed(2)}
        onApply={(targetUnitFob) => setMoqTier(tier.id, { targetUnitFob })}
        {...fieldHelpers}
      />
    ),
    unitCostAdjustment: (
      <CostingNumberInput
        draftKey={`${tier.id}-adj`}
        value={tier.unitCostAdjustment}
        ariaLabel={`Cost adj., tier ${index + 1}`}
        label={withLabels ? 'Cost adj.' : undefined}
        placeholder="0.00"
        options={{ allowNegative: true }}
        onApply={(unitCostAdjustment) => setMoqTier(tier.id, { unitCostAdjustment })}
        {...fieldHelpers}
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
export function CostingPage({
  project,
  mode = 'staff',
  isReadOnly = false,
  onDirtyChange,
  onSaveStateChange,
  onRegisterFlush,
}: CostingPageProps) {
  const desktop = useMediaQuery('(min-width: 1280px)');
  const [sheet, setSheet] = useState<CostingSheetLike | null>(null);
  const [audience, setAudience] = useState<CostingAudience>(mode);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saveStatus, setSaveStatus] = useState<CostingSaveStatus>('saved');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<CommercialDocumentTab>('cost-sheet');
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

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const draftsRef = useRef<Record<string, string>>({});
  draftsRef.current = drafts;
  const fieldErrorsRef = useRef<Record<string, string>>({});
  fieldErrorsRef.current = fieldErrors;
  const fieldRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const fieldValidatorsRef = useRef<
    Record<string, { options: CostingNumberOptions; apply: (value: number | null) => void }>
  >({});

  const saveStatusRef = useRef<CostingSaveStatus>('saved');
  saveStatusRef.current = saveStatus;

  useEffect(() => {
    if (isReadOnly) {
      autosaveControllerRef.current?.cancel();
    }
  }, [isReadOnly]);

  const performSave = useCallback(async (): Promise<boolean> => {
    const currentSheet = sheetRef.current;
    if (!currentSheet || isReadOnlyRef.current) return true;
    if (saveStatusRef.current === 'conflict') return false;

    const nextErrors: Record<string, string> = { ...fieldErrorsRef.current };
    for (const [key, raw] of Object.entries(draftsRef.current)) {
      const validator = fieldValidatorsRef.current[key];
      if (!validator) continue;
      const parsed = validateCostingNumber(raw, validator.options);
      if ('error' in parsed) {
        nextErrors[key] = parsed.error;
      }
    }
    const errorKeys = Object.keys(nextErrors);
    if (errorKeys.length > 0) {
      const errorText =
        errorKeys.length === 1
          ? 'Fix the highlighted number before saving.'
          : `Fix the ${errorKeys.length} highlighted numbers before saving.`;
      lastErrorRef.current = errorText;
      if (mountedRef.current) {
        setFieldErrors(nextErrors);
        setSaveStatus('error');
        setMessage({ tone: 'error', text: errorText });
      }
      const invalidInputs = errorKeys
        .map((key) => fieldRefs.current[key])
        .filter((el): el is HTMLInputElement => Boolean(el));
      invalidInputs.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      invalidInputs[0]?.focus();
      onDirtyChangeRef.current?.(true);
      onSaveStateChangeRef.current?.('error');
      return false;
    }

    const saveProjectId = projectIdRef.current;
    const saveEditSeq = editSeqRef.current;
    const saveStateVersion = stateVersionRef.current;
    const saveAsStaff = isStaffRef.current;

    lastErrorRef.current = null;
    if (mountedRef.current) setSaveStatus('saving');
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
        fieldValidatorsRef.current = {};
        if (mountedRef.current) {
          setSheet(costing.sheet);
          setDrafts({});
          setFieldErrors({});
          setSaveStatus('saved');
          setMessage(null);
        }
        onDirtyChangeRef.current?.(false);
        onSaveStateChangeRef.current?.('saved');
      }
      return true;
    } catch (error) {
      const isConflict = error instanceof ApiRequestError && error.status === 409;
      const errorText = isConflict
        ? 'Someone else updated this costing sheet. Reload the latest version before saving again.'
        : error instanceof Error
          ? error.message
          : 'The costing could not be saved.';
      lastErrorRef.current = errorText;
      if (mountedRef.current) {
        setSaveStatus(isConflict ? 'conflict' : 'error');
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
      canSave: () => Boolean(sheetRef.current) && !isReadOnlyRef.current && saveStatusRef.current !== 'conflict',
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

  const [exportingExcel, setExportingExcel] = useState(false);

  const flushPendingSave = useCallback(async (): Promise<boolean> => {
    const controller = autosaveControllerRef.current;
    if (!controller) return saveStatusRef.current !== 'conflict' && saveStatusRef.current !== 'error';
    return controller.flush();
  }, []);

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
      setSaveStatus('saved');
      setDrafts({});
      setFieldErrors({});
      fieldValidatorsRef.current = {};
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

  const result = useMemo(() => (sheet ? computeCosting(sheet, project) : null), [sheet, project]);
  const isPoSynced = result?.orderQuantitySource === 'po' && result.poGrandTotal > 0;

  const update = useCallback((patch: Partial<CostingSheet>) => {
    if (!sheetRef.current || isReadOnlyRef.current) return;
    const nextSheet = { ...sheetRef.current, ...patch } as CostingSheetLike;
    sheetRef.current = nextSheet;
    editSeqRef.current += 1;
    dirtyRef.current = true;
    lastErrorRef.current = null;
    setSheet(nextSheet);
    setSaveStatus((prev) => (prev === 'conflict' ? 'conflict' : 'dirty'));
    setMessage(null);
    onDirtyChangeRef.current?.(true);
    onSaveStateChangeRef.current?.('unsaved_changes');
    if (saveStatusRef.current !== 'conflict') {
      autosaveControllerRef.current?.schedule();
    }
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

  const registerFieldRef = (key: string) => (el: HTMLInputElement | null) => {
    if (el) {
      fieldRefs.current[key] = el;
    } else {
      delete fieldRefs.current[key];
    }
  };

  const clearFieldPrefix = (prefix: string) => {
    setDrafts((prev) => {
      const keys = Object.keys(prev).filter((k) => k.startsWith(prefix));
      if (keys.length === 0) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
    setFieldErrors((prev) => {
      const keys = Object.keys(prev).filter((k) => k.startsWith(prefix));
      if (keys.length === 0) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
    for (const k of Object.keys(fieldValidatorsRef.current)) {
      if (k.startsWith(prefix)) delete fieldValidatorsRef.current[k];
    }
  };

  const numValue = (key: string, saved: number | null) =>
    key in drafts ? drafts[key] : saved === null ? '' : String(saved);

  const onNumChange = (
    key: string,
    raw: string,
    apply: (value: number | null) => void,
    options: CostingNumberOptions = {},
  ) => {
    if (isReadOnlyRef.current) return;
    fieldValidatorsRef.current[key] = { options, apply };
    setDrafts((prev) => ({ ...prev, [key]: raw }));
    dirtyRef.current = true;
    setMessage(null);
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const parsed = validateCostingNumber(raw, options);
    if ('value' in parsed) {
      apply(parsed.value);
    } else {
      autosaveControllerRef.current?.cancel();
      onDirtyChangeRef.current?.(true);
      onSaveStateChangeRef.current?.('unsaved_changes');
    }
  };

  const onNumBlur = (key: string, apply: (value: number | null) => void, options: CostingNumberOptions = {}) => {
    if (!(key in drafts)) return;
    const raw = drafts[key];
    const parsed = validateCostingNumber(raw, options);
    if ('error' in parsed) {
      setFieldErrors((prev) => ({ ...prev, [key]: parsed.error }));
      return;
    }
    apply(parsed.value);
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    delete fieldValidatorsRef.current[key];
  };

  const numFieldProps = (
    key: string,
    saved: number | null,
    apply: (value: number | null) => void,
    options: CostingNumberOptions = {},
  ) => {
    const error = fieldErrors[key];
    return {
      ref: registerFieldRef(key),
      type: 'text' as const,
      inputMode: (options.integer ? 'numeric' : 'decimal') as 'numeric' | 'decimal',
      disabled: isReadOnly,
      className: error ? invalidInputStyle : inputStyle,
      'aria-invalid': error ? ('true' as const) : undefined,
      'aria-describedby': error ? errorIdFor(key) : undefined,
      value: numValue(key, saved),
      onChange: (e: ChangeEvent<HTMLInputElement>) => onNumChange(key, e.target.value, apply, options),
      onBlur: () => onNumBlur(key, apply, options),
    };
  };

  const renderFieldError = (key: string) =>
    fieldErrors[key] ? (
      <p id={errorIdFor(key)} className="mt-1 text-label text-danger">
        {fieldErrors[key]}
      </p>
    ) : null;

  const fieldHelpers: NumberFieldHelpers = {
    numFieldProps,
    renderFieldError,
  };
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
      const saved = await flushPendingSave();
      if (!saved) return;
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
                    <Button
                      size="small"
                      variant="quiet"
                      onPress={() => void flushPendingSave()}
                      data-testid="btn-costing-retry"
                    >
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
                    <Button
                      size="small"
                      variant="quiet"
                      onPress={() => void flushPendingSave()}
                      data-testid="btn-costing-save-now"
                    >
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
            <Button variant="quiet" isDisabled={!sheet || exportingExcel} onPress={() => void downloadExcel()}>
              <FileSpreadsheet className="size-4" aria-hidden />
              {COSTING_PAGE.exportExcel}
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
          <div>
            <div role="status" aria-live="polite">
              {message?.tone === 'ok' && (
                <p className="rounded-card bg-wash p-3 text-label text-text">{message.text}</p>
              )}
            </div>
            {message?.tone === 'error' && saveStatus !== 'conflict' && (
              <p role="alert" className="rounded-card bg-wash p-3 text-label text-danger">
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
              <div className="flex flex-col">
                <label className="flex flex-col gap-2">
                  <span className="text-body font-semibold text-text">
                    {sheet.costCurrency} per 1 {sheet.quoteCurrency}
                  </span>
                  <input
                    {...numFieldProps('exchangeRate', sheet.exchangeRate, (exchangeRate) => update({ exchangeRate }), {
                      allowZero: false,
                    })}
                  />
                </label>
                {renderFieldError('exchangeRate')}
              </div>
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
              <div className="flex flex-col">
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
                      {...numFieldProps(
                        'orderQuantity',
                        sheet.orderQuantity,
                        (orderQuantity) => update({ orderQuantity }),
                        { integer: true },
                      )}
                    />
                  )}
                </label>
                {!isPoSynced && renderFieldError('orderQuantity')}
              </div>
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
              <div className="relative max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[880px] border-collapse text-left">
                  <caption className="sr-only">{COSTING_PAGE.materialsTitle}</caption>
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
                      const bomInputs = renderBomNumericInputs(line, index, sheet.costCurrency, setLine, fieldHelpers);
                      return (
                        <tr key={line.id} className="border-t border-line align-top">
                          <th scope="row" className="p-2 font-normal">
                            <input
                              type="text"
                              aria-label={`Line ${index + 1} description`}
                              disabled={isReadOnly}
                              className={`${inputStyleBase} min-w-[220px]`}
                              maxLength={140}
                              value={line.description}
                              onChange={(e) => setLine(line.id, { description: e.target.value })}
                            />
                          </th>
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
                              disabled={isReadOnly}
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
                              isDisabled={isReadOnly}
                              onPress={() => {
                                clearFieldPrefix(`${line.id}-`);
                                update({
                                  materialLines: sheet.materialLines.filter((entry) => entry.id !== line.id),
                                });
                              }}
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
                    fieldHelpers,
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
                          isDisabled={isReadOnly}
                          onPress={() => {
                            clearFieldPrefix(`${line.id}-`);
                            update({
                              materialLines: sheet.materialLines.filter((entry) => entry.id !== line.id),
                            });
                          }}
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
                            disabled={isReadOnly}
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
              <div className="flex flex-col">
                <label className="flex flex-col gap-2">
                  <span className="text-body font-semibold text-text">Freight per unit ({result.landedCurrency})</span>
                  <input
                    {...numFieldProps('landed-freight', sheet.landedCosts?.freightPerUnit ?? null, (freightPerUnit) =>
                      setLandedCost({ freightPerUnit }),
                    )}
                  />
                </label>
                {renderFieldError('landed-freight')}
              </div>
              <div className="flex flex-col">
                <label className="flex flex-col gap-2">
                  <span className="text-body font-semibold text-text">Duty %</span>
                  <input
                    {...numFieldProps(
                      'landed-duty',
                      sheet.landedCosts?.dutyPct ?? null,
                      (dutyPct) => setLandedCost({ dutyPct }),
                      { max: 200 },
                    )}
                  />
                </label>
                {renderFieldError('landed-duty')}
              </div>
              <div className="flex flex-col">
                <label className="flex flex-col gap-2">
                  <span className="text-body font-semibold text-text">
                    Insurance per unit ({result.landedCurrency})
                  </span>
                  <input
                    {...numFieldProps(
                      'landed-insurance',
                      sheet.landedCosts?.insurancePerUnit ?? null,
                      (insurancePerUnit) => setLandedCost({ insurancePerUnit }),
                    )}
                  />
                </label>
                {renderFieldError('landed-insurance')}
              </div>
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
              <div className="relative max-w-full overflow-x-auto rounded-card bg-raised" data-scroll-region>
                <table className="w-full min-w-[920px] border-collapse text-left">
                  <caption className="sr-only">{COSTING_PAGE.moqTiersTitle}</caption>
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
                        fieldHelpers,
                      );
                      return (
                        <tr key={tier.id} className="border-t border-line align-top">
                          <th scope="row" className="p-2 font-normal">
                            <input
                              type="text"
                              aria-label={`Tier label, tier ${index + 1}`}
                              placeholder={`${tier.minQuantity} pcs`}
                              disabled={isReadOnly}
                              className={`${inputStyleBase} min-w-[140px]`}
                              maxLength={60}
                              value={tier.label}
                              onChange={(e) => setMoqTier(tier.id, { label: e.target.value })}
                            />
                          </th>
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
                              isDisabled={isReadOnly}
                              onPress={() => {
                                clearFieldPrefix(`${tier.id}-`);
                                update({
                                  moqTiers: (sheet.moqTiers ?? []).filter((entry) => entry.id !== tier.id),
                                });
                              }}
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
                    fieldHelpers,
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
                          isDisabled={isReadOnly}
                          onPress={() => {
                            clearFieldPrefix(`${tier.id}-`);
                            update({
                              moqTiers: (sheet.moqTiers ?? []).filter((entry) => entry.id !== tier.id),
                            });
                          }}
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
                <div key={key} className="flex flex-col">
                  <label className="flex flex-col gap-2">
                    <span className="text-body font-semibold text-text">{label}</span>
                    <input
                      aria-label={label}
                      {...numFieldProps(
                        key,
                        key === 'labourCmt' ? (staffSheet?.labourCmt ?? null) : sheet[key],
                        (val) => update({ [key]: val } as Partial<CostingSheet>),
                      )}
                    />
                  </label>
                  {renderFieldError(key)}
                </div>
              ))}
              {staffSheet && (
                <>
                  <div className="flex flex-col">
                    <label className="flex flex-col gap-2">
                      <span className="text-body font-semibold text-text">Overhead %</span>
                      <input
                        {...numFieldProps(
                          'overheadPct',
                          staffSheet.overheadPct,
                          (val) => update({ overheadPct: val ?? 0 }),
                          { max: 500 },
                        )}
                      />
                    </label>
                    {renderFieldError('overheadPct')}
                  </div>
                  <div className="flex flex-col">
                    <label className="flex flex-col gap-2">
                      <span className="text-body font-semibold text-text">Margin on price %</span>
                      <input
                        {...numFieldProps('marginPct', staffSheet.marginPct, (val) => update({ marginPct: val ?? 0 }), {
                          max: 95,
                        })}
                      />
                    </label>
                    {renderFieldError('marginPct')}
                  </div>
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
                            isDisabled={isReadOnly}
                            onPress={() => {
                              clearFieldPrefix(`${quote.id}-`);
                              update({ quotes: sheet.quotes.filter((entry) => entry.id !== quote.id) });
                            }}
                          >
                            <Trash2 className="size-4 text-danger" aria-hidden />
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <TextField
                          label={`Quote ${index + 1} from`}
                          value={quote.party}
                          isDisabled={isReadOnly}
                          onChange={(party) => setQuote(quote.id, { party: party.slice(0, 140) })}
                        />
                        <div className="flex flex-col">
                          <label className="flex flex-col gap-2">
                            <span className="text-body font-semibold text-text">Price ({sheet.quoteCurrency})</span>
                            <input
                              aria-label={`Price (${sheet.quoteCurrency}), quote ${index + 1}`}
                              {...numFieldProps(`${quote.id}-price`, quote.price, (price) =>
                                setQuote(quote.id, { price }),
                              )}
                            />
                          </label>
                          {renderFieldError(`${quote.id}-price`)}
                        </div>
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
                        <div className="flex flex-col">
                          <label className="flex flex-col gap-2">
                            <span className="text-body font-semibold text-text">MOQ</span>
                            <input
                              aria-label={`MOQ, quote ${index + 1}`}
                              {...numFieldProps(`${quote.id}-moq`, quote.moq, (moq) => setQuote(quote.id, { moq }), {
                                integer: true,
                              })}
                            />
                          </label>
                          {renderFieldError(`${quote.id}-moq`)}
                        </div>
                        <div className="flex flex-col">
                          <label className="flex flex-col gap-2">
                            <span className="text-body font-semibold text-text">Lead time (days)</span>
                            <input
                              aria-label={`Lead time (days), quote ${index + 1}`}
                              {...numFieldProps(
                                `${quote.id}-lead`,
                                quote.leadTimeDays,
                                (leadTimeDays) => setQuote(quote.id, { leadTimeDays }),
                                { integer: true },
                              )}
                            />
                          </label>
                          {renderFieldError(`${quote.id}-lead`)}
                        </div>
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
