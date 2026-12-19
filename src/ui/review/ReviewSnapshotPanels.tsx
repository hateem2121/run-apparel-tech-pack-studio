import { Download, FileDiff, MessageSquarePlus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  BOM_QUANTITY_UNIT_LABELS,
  getApplicablePartSizes,
  isPartSizeAmount,
} from '../../domain/bomUnits';
import { getBomMaterialLabel } from '../../domain/materialReferences';
import { filterMeasurements, MEASUREMENTS_PER_PAGE } from '../../domain/measurementList';
import {
  BOM_COMPONENT_CATEGORY_LABELS,
  type BomEntry,
  type SizeEntry,
  type TechPackProject,
} from '../../domain/schemas';
import type {
  DrawingFeedbackReference,
  EnrichedSubmissionSummary,
  StructuredFeedbackItem,
  SubmissionFrozenAsset,
} from '../../domain/submissionWorkflowSchemas';
import type { ValidationReadinessReport } from '../../domain/validationEngine';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { SearchField } from '../components/SearchField';
import { StatusChip } from '../components/StatusChip';
import { KIND_NAMES, STAFF_REVIEW } from '../copy/terms';
import { CompareVersionsPanel } from '../editor/check/CompareVersionsPanel';
import { ReviewDrawingOverlay } from './ReviewDrawingOverlay';
import { StaffFactoryOverlayPanel } from './StaffFactoryOverlayPanel';
import {
  formatMeasurementCell,
  formatTolerancePair,
  formatVerificationLabel,
  type PinFeedbackInput,
  type ReviewSectionTab,
} from './reviewHelpers';

export interface ReviewSnapshotPanelsProps {
  activeTab: ReviewSectionTab;
  submission: EnrichedSubmissionSummary;
  snapshotProject: TechPackProject;
  frozenAssets: SubmissionFrozenAsset[];
  validationReport: ValidationReadinessReport;
  siblingSubmissions: EnrichedSubmissionSummary[];
  feedbackItems: StructuredFeedbackItem[];
  pendingDrawingRef: DrawingFeedbackReference | null;
  onPinFeedback(input: PinFeedbackInput): void;
  onDownloadFrozenAsset(assetId: string): void;
}

function scrollReviewTable(event: React.KeyboardEvent<HTMLDivElement>) {
  const region = event.currentTarget;
  if (event.target !== region || region.scrollWidth <= region.clientWidth) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    region.scrollLeft += event.key === 'ArrowLeft' ? -48 : 48;
  }
}

function ReadOnlyPartSizeButton({ part, sizes }: { part: BomEntry; sizes: SizeEntry[] }) {
  const [open, setOpen] = useState(false);
  const applicableSizes = getApplicablePartSizes(part, sizes);
  const hasOverrides = applicableSizes.some(
    size => part.sizeVariants?.[size.code]?.quantityOverride != null,
  );
  if (!applicableSizes.length || !hasOverrides) return null;

  const unit = BOM_QUANTITY_UNIT_LABELS[part.consumptionUnit];
  const usualAmount = part.consumptionPerUnit.value ?? part.quantityPerUnit?.value ?? null;
  const hasUsual = usualAmount !== null && usualAmount > 0 && isPartSizeAmount(usualAmount);

  return (
    <>
      <div className="mt-1">
        <Button
          size="small"
          variant="quiet"
          aria-label={`Amounts by size for ${part.partCode}`}
          onPress={() => setOpen(true)}
        >
          By size
        </Button>
      </div>
      <Dialog title="Amounts by size" isOpen={open} onOpenChange={setOpen}>
        <div className="flex flex-col gap-4">
          <p className="text-[15px] text-muted">
            {part.partCode} · {part.componentName}
          </p>
          <p className="text-[15px] text-text">
            {hasUsual
              ? `Usual amount per garment is ${usualAmount} ${unit}.`
              : 'No usual amount is saved.'}
          </p>
          <ul className="flex flex-col gap-2">
            {applicableSizes.map(size => {
              const override = part.sizeVariants?.[size.code]?.quantityOverride;
              return (
                <li
                  key={size.id}
                  className="flex items-center justify-between gap-3 rounded-card bg-wash px-4 py-3 text-[15px]"
                >
                  <span className="font-semibold text-text">{size.code}</span>
                  <span className="font-mono text-muted tabular-nums">
                    {override == null
                      ? hasUsual
                        ? 'Uses usual amount'
                        : 'Missing'
                      : isPartSizeAmount(override)
                        ? `${override} ${unit}`
                        : 'Check amount'}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end">
            <Button onPress={() => setOpen(false)}>Close</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

/**
 * Paper & Ink read-only snapshot inspection panels for Staff Review Workspace (Plan 5, Task 3).
 * Uses soft surface hierarchy (zero nested borders), 44px controls, readable 15–17px typography,
 * and Plan 4's CompareVersionsPanel.
 */
export function ReviewSnapshotPanels({
  activeTab,
  submission,
  snapshotProject,
  frozenAssets,
  validationReport,
  siblingSubmissions,
  feedbackItems,
  pendingDrawingRef,
  onPinFeedback,
  onDownloadFrozenAsset,
}: ReviewSnapshotPanelsProps) {
  const [activeDrawingIdx, setActiveDrawingIdx] = useState(0);
  const [measurementSearch, setMeasurementSearch] = useState('');
  const [measurementPage, setMeasurementPage] = useState(0);
  const [showAllMeasurements, setShowAllMeasurements] = useState(false);
  const [showAllSizes, setShowAllSizes] = useState(false);
  const measurementTableRef = useRef<HTMLDivElement>(null);

  const sizeOrder = useMemo(
    () => [...snapshotProject.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshotProject.sizeSystem.sizes],
  );
  const baseSize = sizeOrder.find(size => size.isBaseSize) ?? sizeOrder[0];
  const displayedSizes = showAllSizes ? sizeOrder : baseSize ? [baseSize] : [];

  const filteredMeasurements = useMemo(
    () => filterMeasurements(snapshotProject.pointsOfMeasure, measurementSearch),
    [snapshotProject.pointsOfMeasure, measurementSearch],
  );
  const measurementStart = showAllMeasurements ? 0 : measurementPage * MEASUREMENTS_PER_PAGE;
  const displayedMeasurements = showAllMeasurements
    ? filteredMeasurements
    : filteredMeasurements.slice(measurementStart, measurementStart + MEASUREMENTS_PER_PAGE);

  if (activeTab === 'overview') {
    const findingsCount = validationReport.findings.length;
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <h2 className="text-[20px] font-bold text-text">Overview and customer notes</h2>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1 rounded-card bg-wash p-4">
            <span className="text-[13px] font-mono text-muted">Submitted by</span>
            <span className="font-semibold text-text">{submission.submittedByName}</span>
            <time dateTime={submission.submittedAt} className="font-mono text-[13px] text-muted tabular-nums">
              {new Date(submission.submittedAt).toLocaleString()}
            </time>
          </div>
          <div className="flex flex-col gap-1 rounded-card bg-wash p-4">
            <span className="text-[13px] font-mono text-muted">Base size and units</span>
            <span className="font-mono text-[15px] font-semibold text-text">
              Base {baseSize?.code ?? 'M'} · {sizeOrder.map(size => size.code).join(', ')} (
              {snapshotProject.baseMeasurementUnit})
            </span>
            <span className="font-mono text-[13px] text-muted">
              Type: {KIND_NAMES[snapshotProject.style.categoryId] ?? snapshotProject.style.categoryId}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-3 rounded-card bg-wash p-4">
          <h3 className="text-[15px] font-bold text-text">Customer notes</h3>
          <p className="text-[15px] text-text">
            {submission.customerNotes || 'No customer notes were sent with this copy.'}
          </p>
          {submission.developmentQuestions && (
            <div className="flex flex-col gap-1 pt-2">
              <h4 className="text-[13px] font-mono text-muted">Questions for RUN APPAREL</h4>
              <p className="text-[15px] text-text">{submission.developmentQuestions}</p>
            </div>
          )}
          {submission.requestedReviewAreas.length > 0 && (
            <p className="font-mono text-[13px] text-muted">
              Focus areas: {submission.requestedReviewAreas.join(' · ')}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-[15px] font-bold text-text">
            Automated checks at send time ({findingsCount})
          </h3>
          {findingsCount === 0 ? (
            <div className="flex items-center gap-2 rounded-card bg-wash p-4">
              <StatusChip tone="done">Ready</StatusChip>
              <p className="text-[15px] text-text">
                No missing details or warnings were found on this copy.
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {validationReport.findings.map(finding => (
                <li
                  key={finding.id}
                  className="flex flex-col gap-1 rounded-card bg-wash p-4 [overflow-wrap:anywhere]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip tone={finding.severity === 'error' ? 'error' : 'warning'}>
                      {finding.severity === 'error' ? 'Missing' : 'Check'}
                    </StatusChip>
                    <span className="text-[15px] font-semibold text-text">{finding.title}</span>
                  </div>
                  <p className="text-[15px] text-muted">{finding.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <details className="rounded-card bg-wash px-4 py-1">
          <summary className="flex min-h-11 cursor-pointer items-center text-[15px] font-semibold text-text">
            File details
          </summary>
          <p className="pb-3 font-mono text-[13px] break-all text-muted">
            Snapshot checksum: {submission.snapshotSha256Hex}
          </p>
        </details>
      </div>
    );
  }

  if (activeTab === 'measurements') {
    const canGoBack = measurementStart > 0;
    const canGoForward = measurementStart + displayedMeasurements.length < filteredMeasurements.length;
    const showPager =
      filteredMeasurements.length > MEASUREMENTS_PER_PAGE ||
      (showAllMeasurements && filteredMeasurements.length > 0);

    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[20px] font-bold text-text">Measurements</h2>
          <span className="font-mono text-[13px] text-muted">
            Default unit: {snapshotProject.baseMeasurementUnit}
          </span>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full min-w-0 sm:flex-1 sm:max-w-xs">
            <SearchField
              label="Search measurements"
              value={measurementSearch}
              placeholder="Code, name, or how to measure"
              onChange={value => {
                setMeasurementSearch(value);
                setMeasurementPage(0);
                if (measurementTableRef.current) measurementTableRef.current.scrollLeft = 0;
              }}
            />
          </div>
          {sizeOrder.length > 1 && displayedMeasurements.length > 0 && (
            <Button onPress={() => setShowAllSizes(current => !current)}>
              {showAllSizes ? 'Show base size only' : 'Show all sizes'}
            </Button>
          )}
        </div>

        {showPager && (
          <nav
            aria-label="Measurement pages"
            className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-wash px-4 py-2"
          >
            <p role="status" className="font-mono text-[13px] text-muted tabular-nums">
              {showAllMeasurements
                ? `${filteredMeasurements.length} measurements`
                : `${measurementStart + 1}–${measurementStart + displayedMeasurements.length} of ${filteredMeasurements.length}`}
            </p>
            <div className="flex flex-wrap gap-2">
              {!showAllMeasurements && (
                <>
                  <Button
                    size="small"
                    isDisabled={!canGoBack}
                    onPress={() => setMeasurementPage(current => Math.max(0, current - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    size="small"
                    isDisabled={!canGoForward}
                    onPress={() => setMeasurementPage(current => current + 1)}
                  >
                    Next
                  </Button>
                </>
              )}
              <Button
                size="small"
                variant="quiet"
                onPress={() => setShowAllMeasurements(current => !current)}
              >
                {showAllMeasurements ? `Show ${MEASUREMENTS_PER_PAGE} at a time` : 'Show all'}
              </Button>
            </div>
          </nav>
        )}

        {filteredMeasurements.length === 0 ? (
          <p role="status" className="rounded-card bg-wash p-5 text-[15px] text-muted">
            {measurementSearch.trim()
              ? 'No measurements match your search.'
              : 'There are no measurements in this copy.'}
          </p>
        ) : (
          <div
            ref={measurementTableRef}
            data-scroll-region
            role="region"
            tabIndex={0}
            aria-label="Measurements table"
            onKeyDown={scrollReviewTable}
            className="overflow-x-auto rounded-card bg-surface"
          >
            <table
              className="w-full border-separate border-spacing-0 text-left text-[15px]"
              style={{ minWidth: 560 + Math.max(0, displayedSizes.length - 1) * 72 }}
            >
              <thead>
                <tr className="bg-wash font-mono text-[13px] text-muted">
                  <th scope="col" className="sticky left-0 z-10 bg-wash px-3 py-3 font-semibold">
                    Code
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Measurement
                  </th>
                  {displayedSizes.map(size => (
                    <th key={size.id} scope="col" className="px-3 py-3 font-semibold">
                      {baseSize && size.id === baseSize.id ? `Base (${size.code})` : size.code}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Tolerance (−/+)
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Check
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">
                    Note
                  </th>
                </tr>
              </thead>
              <tbody className="[&_tr+tr>*]:border-t [&_tr+tr>*]:border-line">
                {displayedMeasurements.map(pom => (
                  <tr key={pom.id} className="align-top">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 max-w-28 bg-surface px-3 py-3 font-mono text-[13px] font-semibold break-words text-text"
                    >
                      {pom.pomCode}
                    </th>
                    <td className="px-3 py-3">
                      <div className="font-semibold text-text [overflow-wrap:anywhere]">{pom.name}</div>
                      {pom.measurementMethod && (
                        <div className="text-[13px] text-muted [overflow-wrap:anywhere]">
                          {pom.measurementMethod}
                        </div>
                      )}
                    </td>
                    {displayedSizes.map(size => {
                      const isBase = Boolean(baseSize && size.id === baseSize.id);
                      const val = isBase
                        ? pom.baseSizeValue.value
                        : pom.gradedValues[size.code]?.value;
                      return (
                        <td
                          key={size.id}
                          className={`whitespace-nowrap px-3 py-3 font-mono text-[15px] tabular-nums ${
                            isBase ? 'font-bold text-text' : 'text-text'
                          }`}
                        >
                          {formatMeasurementCell(val, pom.unit, snapshotProject.baseMeasurementUnit)}
                        </td>
                      );
                    })}
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[13px] text-muted tabular-nums">
                      {formatTolerancePair(
                        pom.toleranceMinus.value,
                        pom.tolerancePlus.value,
                        pom.unit,
                        snapshotProject.baseMeasurementUnit,
                      )}
                    </td>
                    <td className="px-3 py-3 text-[13px] text-muted">
                      {formatVerificationLabel(pom.baseSizeValue.verificationStatus)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        size="small"
                        variant="quiet"
                        className="whitespace-nowrap"
                        data-testid={`btn-pin-pom-${pom.pomCode}`}
                        aria-label={`Add feedback for ${pom.pomCode}`}
                        onPress={() =>
                          onPinFeedback({
                            category: 'measurement_clarification',
                            sectionId: 'measurements',
                            entityType: 'pom',
                            entityId: pom.id,
                            entityCodeOrLabel: `${pom.pomCode} — ${pom.name}`,
                          })
                        }
                      >
                        <MessageSquarePlus aria-hidden className="size-4" />
                        Add feedback
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (activeTab === 'materials_bom') {
    const bomCount = snapshotProject.bomEntries.length;
    const matCount = (snapshotProject.materials ?? []).length;

    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[20px] font-bold text-text">Materials and parts</h2>
          <span className="font-mono text-[13px] text-muted tabular-nums">
            {bomCount} {bomCount === 1 ? 'part' : 'parts'} · {matCount}{' '}
            {matCount === 1 ? 'fabric' : 'fabrics'}
          </span>
        </div>

        {bomCount === 0 ? (
          <p className="rounded-card bg-wash p-5 text-[15px] text-muted">
            No parts were included in this copy.
          </p>
        ) : (
          <div
            data-scroll-region
            role="region"
            tabIndex={0}
            aria-label="Materials and parts table"
            onKeyDown={scrollReviewTable}
            className="overflow-x-auto rounded-card bg-surface"
          >
            <table className="w-full min-w-[540px] border-separate border-spacing-0 text-left text-[15px]">
              <thead>
                <tr className="bg-wash font-mono text-[13px] text-muted">
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Code
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Part and placement
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Amount
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Supplier
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">
                    Note
                  </th>
                </tr>
              </thead>
              <tbody className="[&_tr+tr>*]:border-t [&_tr+tr>*]:border-line">
                {snapshotProject.bomEntries.map(bom => (
                  <tr key={bom.id} className="align-top">
                    <th scope="row" className="px-3 py-3 font-mono text-[13px] font-semibold text-text">
                      {bom.partCode}
                    </th>
                    <td className="px-3 py-3 [overflow-wrap:anywhere]">
                      <div className="font-semibold text-text">{bom.componentName}</div>
                      <div className="text-[13px] text-muted">
                        {BOM_COMPONENT_CATEGORY_LABELS[bom.componentCategory]}
                      </div>
                      {(bom.materialId || bom.materialCode) && (
                        <div className="text-[13px] text-muted">
                          {getBomMaterialLabel(
                            bom,
                            snapshotProject.materials?.find(material => material.id === bom.materialId),
                          )}
                        </div>
                      )}
                      {bom.placement && <div className="text-[13px] text-muted">{bom.placement}</div>}
                    </td>
                    <td className="px-3 py-3 font-mono text-[13px] text-text tabular-nums">
                      <div>
                        {bom.consumptionPerUnit.value ?? bom.quantityPerUnit?.value ?? '—'}{' '}
                        {bom.consumptionUnit}
                      </div>
                      <ReadOnlyPartSizeButton
                        part={bom}
                        sizes={snapshotProject.sizeSystem.sizes}
                      />
                    </td>
                    <td className="px-3 py-3 text-[13px] text-muted">{bom.supplierRef || '—'}</td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        size="small"
                        variant="quiet"
                        className="whitespace-nowrap"
                        data-testid={`btn-pin-bom-${bom.partCode}`}
                        aria-label={`Add feedback for ${bom.partCode}`}
                        onPress={() =>
                          onPinFeedback({
                            category: 'bom_material_clarification',
                            sectionId: 'bom',
                            entityType: 'bom',
                            entityId: bom.id,
                            entityCodeOrLabel: `${bom.partCode} — ${bom.componentName}`,
                          })
                        }
                      >
                        <MessageSquarePlus aria-hidden className="size-4" />
                        Add feedback
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (activeTab === 'construction') {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[20px] font-bold text-text">Sewing and seams</h2>
          <span className="font-mono text-[13px] text-muted tabular-nums">
            {snapshotProject.constructionSpecs.length}{' '}
            {snapshotProject.constructionSpecs.length === 1 ? 'step' : 'steps'}
          </span>
        </div>

        {snapshotProject.constructionSpecs.length === 0 ? (
          <p className="rounded-card bg-wash p-5 text-[15px] text-muted">
            No sewing steps were included in this copy.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {snapshotProject.constructionSpecs.map(op => (
              <li
                key={op.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-card bg-wash p-4"
              >
                <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
                  <p className="font-mono text-[13px] text-muted">
                    {[op.operationCode, op.operationCategory].filter(Boolean).join(' · ')}
                  </p>
                  <p className="font-semibold text-text">{op.areaOrSeam}</p>
                  <dl className="space-y-1 text-[15px] text-muted">
                    {[
                      ['Stitch type', op.stitchTypeIsoCode],
                      ['Seam type', op.seamType],
                      ['Seam width', op.seamAllowance.value],
                      ['Stitch density', op.stitchesPerInchOrCm.value],
                      ['Instructions', op.description],
                      ['Notes', op.workmanshipNote],
                      ['Checks', op.qualityCheckpoints],
                    ]
                      .filter(([, value]) => value)
                      .map(([label, value]) => (
                        <div key={label}>
                          <dt className="inline font-semibold text-text">{label}:</dt>{' '}
                          <dd className="inline whitespace-pre-line">{value}</dd>
                        </div>
                      ))}
                  </dl>
                </div>
                <Button
                  size="small"
                  variant="quiet"
                  onPress={() =>
                    onPinFeedback({
                      category: 'construction_instruction',
                      sectionId: 'construction',
                      entityType: 'construction',
                      entityId: op.id,
                      entityCodeOrLabel: `${op.operationCode} — ${op.areaOrSeam}`,
                    })
                  }
                >
                  <MessageSquarePlus aria-hidden className="size-4" />
                  Add feedback
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (activeTab === 'drawings') {
    return (
      <ReviewDrawingOverlay
        drawings={snapshotProject.drawings}
        activeDrawingIdx={activeDrawingIdx}
        onSelectDrawing={setActiveDrawingIdx}
        feedbackItems={feedbackItems}
        pendingDrawingRef={pendingDrawingRef}
        onPinFeedback={onPinFeedback}
      />
    );
  }

  if (activeTab === 'colorways_artwork') {
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <h2 className="text-[20px] font-bold text-text">Colours and artwork</h2>

        <div className="flex flex-col gap-3">
          <h3 className="text-[15px] font-bold text-text">
            Colours ({snapshotProject.colorways.length})
          </h3>
          {snapshotProject.colorways.length === 0 ? (
            <p className="rounded-card bg-wash p-4 text-[15px] text-muted">
              No colours were included in this copy.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {snapshotProject.colorways.map(cw => (
                <li
                  key={cw.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {cw.hexPreview && (
                      <span
                        aria-hidden
                        className="inline-block size-6 shrink-0 rounded-chip border border-line-control"
                        style={{ backgroundColor: cw.hexPreview }}
                      />
                    )}
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <p className="font-semibold text-text">
                        {cw.code} — {cw.name}
                      </p>
                      <p className="font-mono text-[13px] text-muted">
                        Ref: {cw.pantoneOrColorRef.value || '—'} · Status: {cw.status}
                      </p>
                      <p className="text-[13px] text-muted">
                        {cw.physicalSwatchApproved
                          ? 'Physical swatch approved'
                          : 'Physical swatch not approved'}
                        {cw.hexPreview ? ` · Screen preview ${cw.hexPreview}` : ''}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="small"
                    variant="quiet"
                    onPress={() =>
                      onPinFeedback({
                        category: 'general_technical_observation',
                        sectionId: 'colorways',
                        entityType: 'colorway',
                        entityId: cw.id,
                        entityCodeOrLabel: `${cw.code} — ${cw.name}`,
                      })
                    }
                  >
                    <MessageSquarePlus aria-hidden className="size-4" />
                    Add feedback
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-[15px] font-bold text-text">
            Artwork and prints ({snapshotProject.decorationSpecs.length})
          </h3>
          {snapshotProject.decorationSpecs.length === 0 ? (
            <p className="rounded-card bg-wash p-4 text-[15px] text-muted">
              No artwork items were included in this copy.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {snapshotProject.decorationSpecs.map(dec => (
                <li
                  key={dec.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4"
                >
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="font-semibold text-text">
                      {dec.code} — {dec.name} ({dec.method})
                    </p>
                    <p className="font-mono text-[13px] text-muted">
                      Placement: {dec.placement} · Size: {dec.dimensionsSpec.value || '—'}
                    </p>
                  </div>
                  <Button
                    size="small"
                    variant="quiet"
                    onPress={() =>
                      onPinFeedback({
                        category: 'artwork_placement',
                        sectionId: 'artwork',
                        entityType: 'decoration',
                        entityId: dec.id,
                        entityCodeOrLabel: `${dec.code} — ${dec.name}`,
                      })
                    }
                  >
                    <MessageSquarePlus aria-hidden className="size-4" />
                    Add feedback
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  }

  if (activeTab === 'labels_packaging_quality') {
    const qualityList = snapshotProject.qualityRequirements ?? [];
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <h2 className="text-[20px] font-bold text-text">Labels, packing and quality</h2>

        <div className="flex flex-col gap-3">
          <h3 className="text-[15px] font-bold text-text">
            Labels and packing ({snapshotProject.labelPackagingSpecs.length})
          </h3>
          {snapshotProject.labelPackagingSpecs.length === 0 ? (
            <p className="rounded-card bg-wash p-4 text-[15px] text-muted">
              No label or packing items were included in this copy.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {snapshotProject.labelPackagingSpecs.map(lp => (
                <li
                  key={lp.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4"
                >
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="font-semibold text-text">
                      {lp.type.replaceAll('_', ' ')} — {lp.placement}
                    </p>
                    <p className="text-[15px] text-muted">
                      {lp.careOrContentText || lp.attachmentMethod || lp.dimensionsSpec.value || '—'}
                    </p>
                  </div>
                  <Button
                    size="small"
                    variant="quiet"
                    onPress={() =>
                      onPinFeedback({
                        category: 'labeling_packaging',
                        sectionId: 'labels_packaging',
                        entityType: 'label_packaging',
                        entityId: lp.id,
                        entityCodeOrLabel: `${lp.type} — ${lp.placement}`,
                      })
                    }
                  >
                    <MessageSquarePlus aria-hidden className="size-4" />
                    Add feedback
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-[15px] font-bold text-text">Quality checks ({qualityList.length})</h3>
          {qualityList.length === 0 ? (
            <p className="rounded-card bg-wash p-4 text-[15px] text-muted">
              No quality checks were included in this copy.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {qualityList.map(qc => (
                <li
                  key={qc.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4"
                >
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="font-semibold text-text">
                      {qc.code} — {qc.requiredSpecification}
                    </p>
                    <p className="text-[15px] text-muted">
                      Pass rule: {qc.acceptanceCriteria.value || '—'} · Standard:{' '}
                      {qc.testMethodStandard || '—'}
                    </p>
                  </div>
                  <Button
                    size="small"
                    variant="quiet"
                    onPress={() =>
                      onPinFeedback({
                        category: 'quality_requirement',
                        sectionId: 'quality',
                        entityType: 'quality',
                        entityId: qc.id,
                        entityCodeOrLabel: `${qc.code} — ${qc.requiredSpecification}`,
                      })
                    }
                  >
                    <MessageSquarePlus aria-hidden className="size-4" />
                    Add feedback
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  }

  if (activeTab === 'factory_overlay') {
    return <StaffFactoryOverlayPanel project={snapshotProject} />;
  }

  if (activeTab === 'attachments') {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[20px] font-bold text-text">Shared files</h2>
          <span className="font-mono text-[13px] text-muted tabular-nums">
            {frozenAssets.length} {frozenAssets.length === 1 ? 'file' : 'files'}
          </span>
        </div>
        <p className="text-[15px] text-muted">
          Locked copies saved when the customer sent this round. Later draft edits never change these files.
        </p>
        {frozenAssets.length === 0 ? (
          <p className="rounded-card bg-wash p-5 text-[15px] text-muted">
            No files were attached to this copy.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {frozenAssets.map(asset => (
              <li
                key={asset.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4"
              >
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-semibold text-text">{asset.fileName}</p>
                  <p className="font-mono text-[13px] text-muted tabular-nums">
                    {asset.assetCategory} · {(asset.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                    {asset.sha256Hex.slice(0, 12)}…
                  </p>
                </div>
                <Button
                  size="small"
                  data-testid={`btn-download-frozen-asset-${asset.id}`}
                  onPress={() => onDownloadFrozenAsset(asset.id)}
                >
                  <Download aria-hidden className="size-4" />
                  Download
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {siblingSubmissions.length < 2 ? (
        <div className="flex flex-col items-start gap-2 rounded-card bg-wash p-5">
          <FileDiff aria-hidden className="size-5 text-muted" />
          <p className="text-[15px] text-muted">{STAFF_REVIEW.compareEmpty}</p>
        </div>
      ) : (
        <CompareVersionsPanel
          key={submission.id}
          submissions={siblingSubmissions}
          initialTargetId={submission.id}
        />
      )}
    </div>
  );
}
