import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { useState } from 'react';
import { type CostingResult, roundMoney } from '../../../domain/costingEngine';
import type { CostingAudience, CostingSheetLike, PurchaseOrderDraft } from '../../../domain/costingSchemas';
import { summarizeOrderQuantities } from '../../../domain/orderQuantities';
import type { TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { Sheet } from '../../components/Sheet';
import { TextField } from '../../components/TextField';
import { formatMoney, parseNonNegativeNumber } from './costingHelpers';

export type CommercialDocumentTab = 'cost-sheet' | 'rfq-packet' | 'purchase-order';

export type CommercialDocumentsDrawerProps = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  activeTab: CommercialDocumentTab;
  onTabChange: (tab: CommercialDocumentTab) => void;
  project: TechPackProject;
  sheet: CostingSheetLike;
  result: CostingResult;
  effectiveMode: CostingAudience;
  onUpdatePoDraft: (patch: Partial<PurchaseOrderDraft>) => void;
  onFlushSave: () => Promise<boolean>;
};

const fieldInputStyle =
  'min-h-11 w-full rounded-button border border-line-control bg-raised px-3 text-body text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus';

const monoInputStyle = `${fieldInputStyle} font-mono tabular-nums`;

function SizeRunSummaryCard({
  project,
  currency,
  unitPrice,
  showExtended,
}: {
  project: TechPackProject;
  currency: string;
  unitPrice: number | null;
  showExtended: boolean;
}) {
  const colours = project.colorways;
  const sizes = project.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const summary = summarizeOrderQuantities(project);
  const raw = project.orderQuantities?.byColorwaySize ?? {};
  const extended = unitPrice !== null ? roundMoney(summary.grandTotal * unitPrice) : null;

  return (
    <div
      className="overflow-hidden rounded-card border border-line bg-raised"
      data-testid="commercial-size-run-summary"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <span className="text-body font-semibold text-text">Size-Run Order Summary</span>
        <span className="text-meta text-muted">From Order Quantities</span>
      </div>

      {colours.length === 0 || sizes.length === 0 ? (
        <p className="px-4 py-3 text-label text-muted">
          No colourway-by-size order quantities entered yet. Add quantities in Materials to include them here.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-surface">
                <th scope="col" className="py-2 pr-2 pl-4 font-mono text-meta font-semibold text-muted">
                  COLOURWAY
                </th>
                {sizes.map((sz) => (
                  <th
                    key={sz.id}
                    scope="col"
                    className="px-1.5 py-2 text-right font-mono text-meta font-semibold text-muted"
                  >
                    {sz.code}
                  </th>
                ))}
                <th scope="col" className="py-2 pr-4 pl-2 text-right font-mono text-meta font-semibold text-muted">
                  TOTAL
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {colours.map((cw) => (
                <tr key={cw.id}>
                  <td className="py-2.5 pr-2 pl-4 text-label font-medium text-text">
                    {cw.code} {cw.name}
                  </td>
                  {sizes.map((sz) => (
                    <td key={sz.id} className="px-1.5 py-2.5 text-right font-mono text-label text-text tabular-nums">
                      {raw[cw.id]?.[sz.code] ?? 0}
                    </td>
                  ))}
                  <td className="py-2.5 pr-4 pl-2 text-right font-mono text-label font-semibold text-text tabular-nums">
                    {(summary.byColorway[cw.id] ?? 0).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-3">
        <div className="text-label text-muted">
          Total Quantity:{' '}
          <span className="font-mono font-semibold text-text tabular-nums" data-testid="commercial-total-qty">
            {summary.grandTotal.toLocaleString()} pcs
          </span>
        </div>
        {showExtended && (
          <div className="text-label text-muted">
            Extended:{' '}
            <span className="font-mono font-semibold text-text tabular-nums" data-testid="commercial-extended-total">
              {formatMoney(extended, currency)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function CommercialDocumentsDrawer({
  isOpen,
  onOpenChange,
  activeTab,
  onTabChange,
  project,
  sheet,
  result,
  effectiveMode,
  onUpdatePoDraft,
  onFlushSave,
}: CommercialDocumentsDrawerProps) {
  const [rfqDeadline, setRfqDeadline] = useState('');
  const [rfqIncoterm, setRfqIncoterm] = useState('FOB');
  const [rfqNotes, setRfqNotes] = useState('');
  const [unitPriceDraft, setUnitPriceDraft] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const poDraft = sheet.purchaseOrderDraft;
  const currency = sheet.quoteCurrency || 'USD';
  const resolvedUnitPrice = poDraft?.unitPrice ?? null;
  const unitPriceInput = unitPriceDraft ?? (resolvedUnitPrice === null ? '' : String(resolvedUnitPrice));

  const runExport = async (key: string, action: () => Promise<{ blob: Blob; fileName: string }>) => {
    setExportError(null);
    setExportingKey(key);
    try {
      const saved = await onFlushSave();
      if (!saved) {
        setExportError('Save your latest costing edits before exporting.');
        return;
      }
      const { blob, fileName } = await action();
      downloadBlob(blob, fileName);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'The document could not be exported.');
    } finally {
      setExportingKey(null);
    }
  };

  const tabs: Array<{ id: CommercialDocumentTab; label: string }> = [
    { id: 'cost-sheet', label: 'Cost Sheet' },
    { id: 'rfq-packet', label: 'RFQ Packet' },
    { id: 'purchase-order', label: 'Purchase Order' },
  ];

  return (
    <Sheet title="Commercial Documents" width="wide" isOpen={isOpen} onOpenChange={onOpenChange}>
      <div className="flex min-h-0 flex-1 flex-col gap-5" data-testid="commercial-documents-drawer">
        {/* Segmented Tab Bar */}
        <div
          role="tablist"
          aria-label="Commercial document type"
          className="grid grid-cols-3 rounded-button border border-line bg-surface p-1"
        >
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`commercial-tab-${tab.id}`}
                onClick={() => {
                  setExportError(null);
                  onTabChange(tab.id);
                }}
                className={`min-h-10 cursor-pointer rounded-button px-2 py-1.5 text-center text-label font-semibold transition-colors ${
                  selected ? 'bg-btn-bg text-btn-text' : 'text-muted hover:text-text'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {exportError && (
          <p role="alert" className="rounded-card border border-danger bg-wash p-3 text-label text-danger">
            {exportError}
          </p>
        )}

        {/* TAB 1: COST SHEET */}
        {activeTab === 'cost-sheet' && (
          <div className="flex flex-1 flex-col gap-5" data-testid="commercial-panel-cost-sheet">
            <div className="rounded-card border border-line bg-surface p-4">
              <h3 className="text-body font-bold text-text">
                {effectiveMode === 'brand' ? 'Target Cost Sheet' : 'Internal Cost Sheet'}
              </h3>
              <p className="mt-1 text-label text-muted">
                {effectiveMode === 'brand'
                  ? 'Exports BOM material lines, landed cost inputs, MOQ tiers, and factory quotes. Internal factory labour, overhead, margin, and staff notes are omitted.'
                  : 'Exports full material breakdown, direct costs, overhead, margin, MOQ tiers, and factory quotes with live Excel formulas.'}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-card bg-raised p-3">
                  <dt className="text-meta text-muted">Materials</dt>
                  <dd className="mt-1 font-mono text-body font-bold text-text tabular-nums">
                    {formatMoney(result.materials, sheet.costCurrency)}
                  </dd>
                </div>
                <div className="rounded-card bg-raised p-3">
                  <dt className="text-meta text-muted">
                    {effectiveMode === 'brand' ? `Landed (${result.landedCurrency})` : `Price (${sheet.costCurrency})`}
                  </dt>
                  <dd className="mt-1 font-mono text-body font-bold text-text tabular-nums">
                    {effectiveMode === 'brand'
                      ? formatMoney(result.baseLandedCost, result.landedCurrency)
                      : formatMoney(result.price, sheet.costCurrency)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <Button
                variant="secondary"
                isDisabled={exportingKey !== null}
                data-testid="btn-export-cost-sheet-xlsx"
                onPress={() => void runExport('cost-xlsx', () => techPackApiClient.downloadCostSheetExcel(project.id))}
              >
                <FileSpreadsheet className="size-4" aria-hidden />
                {exportingKey === 'cost-xlsx' ? 'Preparing Excel…' : 'Download Excel (.xlsx)'}
              </Button>
              <Button
                variant="primary"
                isDisabled={exportingKey !== null}
                data-testid="btn-export-cost-sheet-pdf"
                onPress={() => void runExport('cost-pdf', () => techPackApiClient.downloadCostSheetPdf(project.id))}
              >
                <FileText className="size-4" aria-hidden />
                {exportingKey === 'cost-pdf' ? 'Preparing PDF…' : 'Download Cost Sheet PDF'}
              </Button>
            </div>
          </div>
        )}

        {/* TAB 2: RFQ PACKET */}
        {activeTab === 'rfq-packet' && (
          <div className="flex flex-1 flex-col gap-5" data-testid="commercial-panel-rfq-packet">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Quote Deadline</span>
                <input
                  type="date"
                  className={monoInputStyle}
                  value={rfqDeadline}
                  onChange={(e) => setRfqDeadline(e.target.value)}
                />
              </label>
              <TextField
                label="Target Incoterm"
                placeholder="e.g. FOB Karachi"
                value={rfqIncoterm}
                onChange={(value) => setRfqIncoterm(value.slice(0, 80))}
              />
            </div>

            <TextField
              label="RFQ instructions for supplier (optional)"
              multiline
              placeholder="e.g. Quote fabric alternatives, packaging breakdown, or split-shipment pricing."
              value={rfqNotes}
              onChange={(value) => setRfqNotes(value.slice(0, 500))}
            />

            <SizeRunSummaryCard project={project} currency={currency} unitPrice={null} showExtended={false} />

            <p className="text-meta text-muted">
              Includes style header, colourway-by-size matrix, BOM consumption and waste, MOQ tiers, delivery notes, and
              a blank supplier quote response block. Internal factory labour, overhead, margin, and staff notes are
              never included.
            </p>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <Button
                variant="secondary"
                isDisabled={exportingKey !== null}
                data-testid="btn-export-rfq-xlsx"
                onPress={() =>
                  void runExport('rfq-xlsx', () =>
                    techPackApiClient.downloadRfqPacketExcel(project.id, {
                      quoteDeadline: rfqDeadline || undefined,
                      targetIncoterm: rfqIncoterm || undefined,
                      notes: rfqNotes || undefined,
                    }),
                  )
                }
              >
                <FileSpreadsheet className="size-4" aria-hidden />
                {exportingKey === 'rfq-xlsx' ? 'Preparing Excel…' : 'Download Excel (.xlsx)'}
              </Button>
              <Button
                variant="primary"
                isDisabled={exportingKey !== null}
                data-testid="btn-export-rfq-pdf"
                onPress={() =>
                  void runExport('rfq-pdf', () =>
                    techPackApiClient.downloadRfqPacketPdf(project.id, {
                      quoteDeadline: rfqDeadline || undefined,
                      targetIncoterm: rfqIncoterm || undefined,
                      notes: rfqNotes || undefined,
                    }),
                  )
                }
              >
                <FileText className="size-4" aria-hidden />
                {exportingKey === 'rfq-pdf' ? 'Preparing PDF…' : 'Download RFQ Packet PDF'}
              </Button>
            </div>
          </div>
        )}

        {/* TAB 3: PURCHASE ORDER */}
        {activeTab === 'purchase-order' && (
          <div className="flex flex-1 flex-col gap-5" data-testid="commercial-panel-purchase-order">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">PO Number</span>
                <input
                  type="text"
                  data-testid="po-input-number"
                  placeholder={`PO-${project.style.styleCode || '2026-001'}`}
                  className={monoInputStyle}
                  value={poDraft?.poNumber ?? ''}
                  onChange={(e) => onUpdatePoDraft({ poNumber: e.target.value.slice(0, 80) })}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Vendor</span>
                <input
                  type="text"
                  data-testid="po-input-vendor"
                  placeholder="Factory / vendor name"
                  className={fieldInputStyle}
                  value={poDraft?.vendorName ?? ''}
                  onChange={(e) => onUpdatePoDraft({ vendorName: e.target.value.slice(0, 140) })}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Incoterm</span>
                <input
                  type="text"
                  data-testid="po-input-incoterm"
                  placeholder="e.g. FOB Karachi"
                  className={fieldInputStyle}
                  value={poDraft?.incoterm ?? ''}
                  onChange={(e) => onUpdatePoDraft({ incoterm: e.target.value.slice(0, 80) })}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Payment Terms</span>
                <input
                  type="text"
                  data-testid="po-input-payment-terms"
                  placeholder="30% deposit / 70% before ship"
                  className={fieldInputStyle}
                  value={poDraft?.paymentTerms ?? ''}
                  onChange={(e) => onUpdatePoDraft({ paymentTerms: e.target.value.slice(0, 140) })}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Ex-Factory Date</span>
                <input
                  type="date"
                  data-testid="po-input-ex-factory-date"
                  className={monoInputStyle}
                  value={poDraft?.exFactoryDate ?? ''}
                  onChange={(e) => onUpdatePoDraft({ exFactoryDate: e.target.value || undefined })}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Unit Price ({currency})</span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid="po-input-unit-price"
                  placeholder="0.00"
                  className={`${monoInputStyle} text-right`}
                  value={unitPriceInput}
                  onChange={(e) => {
                    setUnitPriceDraft(e.target.value);
                    onUpdatePoDraft({ unitPrice: parseNonNegativeNumber(e.target.value) });
                  }}
                  onBlur={() => setUnitPriceDraft(null)}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Destination Port</span>
                <input
                  type="text"
                  data-testid="po-input-destination-port"
                  placeholder="e.g. Los Angeles / Rotterdam"
                  className={fieldInputStyle}
                  value={poDraft?.destinationPort ?? ''}
                  onChange={(e) => onUpdatePoDraft({ destinationPort: e.target.value.slice(0, 120) })}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">Vendor Address</span>
                <input
                  type="text"
                  data-testid="po-input-vendor-address"
                  placeholder="Street, city, country"
                  className={fieldInputStyle}
                  value={poDraft?.vendorAddress ?? ''}
                  onChange={(e) => onUpdatePoDraft({ vendorAddress: e.target.value.slice(0, 400) })}
                />
              </label>
            </div>

            <SizeRunSummaryCard project={project} currency={currency} unitPrice={resolvedUnitPrice} showExtended />

            <div className="mt-auto flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
              <Button
                variant="primary"
                isDisabled={exportingKey !== null}
                data-testid="btn-export-po-pdf"
                onPress={() =>
                  void runExport('po-pdf', () => techPackApiClient.downloadPurchaseOrderPdf(project.id, poDraft))
                }
              >
                <Download className="size-4" aria-hidden />
                {exportingKey === 'po-pdf' ? 'Preparing PO PDF…' : 'Download Purchase Order PDF'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
