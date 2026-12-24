import crypto from 'node:crypto';
import path from 'node:path';
import {
  clip,
  closePath,
  degrees,
  endPath,
  lineTo,
  moveTo,
  type PDFArray,
  PDFDocument,
  type PDFFont,
  PDFHexString,
  type PDFImage,
  PDFName,
  type PDFPage,
  type PDFRef,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from 'pdf-lib';
import QRCode from 'qrcode';
import { ensureHydratedDrawingDoc } from '../services/drawingAdapter';
import {
  buildArtworkColorwayInkRows,
  formatApplicableColorwaysSummary,
  formatApplicableSizesSummary,
  formatColorwayInkBreakdownInline,
} from './artworkFormatting';
import { isPartSizeAmount } from './bomUnits';
import {
  type CareGlyphPrimitive,
  mapCareInstructionsToSymbols,
  type ResolvedCareSymbolStrip,
  type WorkspaceCareSymbolPack,
} from './careSymbols';
import { approvedLabDip, evaluateLabDipOption, sortedLabDips } from './colourApprovalEngine';
import { applicableSizeCodes, certificateLabel, certificateState, hasComplianceRecords } from './complianceEngine';
import {
  PFAS_STATUS_LABELS,
  SUPPLY_CHAIN_TIER_LABELS,
  TARGET_MARKET_LABELS,
  TEST_SCOPE_LABELS,
} from './complianceSchemas';
import { computeCosting, roundMoney } from './costingEngine';
import {
  type CostingAudience,
  type CostingSheet,
  type CostingSheetLike,
  type PurchaseOrderDraft,
  PurchaseOrderDraftSchema,
  toBrandCostingSheet,
} from './costingSchemas';
import { mergeFactoryOverlayIntoProject } from './factoryOverlayEngine';
import type { FactoryEngineeringOverlay } from './factoryOverlaySchemas';
import { buildLabelSheets, careToFtcWords } from './labelSheetEngine';
import {
  calculateBomEntryRequirement,
  formatMaterialFiberComposition,
  inspectCrossModuleRelationships,
  validateMaterialFiberComposition,
} from './manufacturingEngine';
import { getBomMaterialLabel } from './materialReferences';
import { requireValidProjectDimensions } from './measurementBounds';
import {
  convertDimensionUnit,
  formatDimensionDisplay,
  fromScaledInt,
  isSizeMeasurementOverride,
  SCALE_FACTOR,
} from './measurementEngine';
import { summarizeOrderQuantities } from './orderQuantities';
import {
  CURRENT_PDF_CONFIG_SCHEMA_VERSION,
  completePdfSectionConfiguration,
  PDF_PUBLISHING_ENGINE_VERSION,
  PDF_SECTION_CATALOG,
  type PdfDocumentConfiguration,
  type PdfDocumentStatusLabel,
  type PdfExportSourceType,
  type PdfPageOrientation,
  type PdfPaperSize,
  type PdfSectionId,
} from './pdfPublishingSchemas';
import { beginPdfStructure, markPdfDecoration, type PdfStructureElement } from './pdfStructure';
import { drawPdfText, embedPdfBodyFont, installPdfLanguageFonts, measurePdfText, preparePdfText } from './pdfText';
import { endOfLifeSummary, sizeLabelLines } from './productSafetyEngine';
import {
  BULK_RELEASE_LABELS,
  buildSampleProgressionMatrix,
  bulkReleaseStatus,
  evaluateSampleMeasurement,
  evaluateSampleMeasurementForSize,
  getSampleSizeMeasurement,
  isPendingSampleChangeForSize,
  roundSizeCodes,
  type SampleMeasurementStatus,
  sampleDecisionAllowsChanges,
  sortedSampleRounds,
  summarizeSampleRound,
} from './sampleEngine';
import {
  FIT_COMMENT_CATEGORY_LABELS,
  type PhotoAnnotation,
  SAMPLE_DECISION_LABELS,
  SAMPLE_STAGE_LABELS,
  SIGN_OFF_AREA_LABELS,
  SIGN_OFF_AREAS,
} from './sampleSchemas';
import {
  BOM_COMPONENT_CATEGORY_LABELS,
  type BomEntry,
  type ConstructionSpec,
  type DecorationSpec,
  type DimensionType,
  type DrawingAnnotation,
  type DrawingVectorObject,
  GARMENT_LAYER_LABELS,
  IMPORTED_EXTRA_FIELDS_SECTION_ID,
  type ImportFieldProvenance,
  type LabelPackagingSpec,
  type MaterialSpec,
  type MeasurementUnit,
  type PointOfMeasure,
  type ProjectRevisionRecord,
  type QualityTestRequirement,
  type SeamStitchStyle,
  type SizeEntry,
  type SubmissionSnapshotRecord,
  type TechnicalDrawingDoc,
  type TechPackProject,
  type TraceableNumber,
  type TraceableString,
  type VerificationStatus,
} from './schemas';
import { pdfSectionStepName } from './stepNames';
import type { FieldChangeEntry, SubmissionComparisonReport } from './submissionComparisonEngine';
import { validateTechPackProject } from './validationEngine';

// ============================================================================
// 1. PAPER GEOMETRY & TYPOGRAPHIC CONSTANTS (Prompt 08 §§8–10)
// ============================================================================

const PAPER_DIMENSIONS_PT: Record<PdfPaperSize, { widthPt: number; heightPt: number }> = {
  A4: { widthPt: 595.28, heightPt: 841.89 },
  LETTER: { widthPt: 612.0, heightPt: 792.0 },
};

const PAGE_MARGIN_PT = 36;
const HEADER_ZONE_HEIGHT_PT = 40;
const FOOTER_ZONE_HEIGHT_PT = 30;

function getPageDimensionsPt(
  paperSize: PdfPaperSize,
  orientation: PdfPageOrientation,
): { widthPt: number; heightPt: number; contentWidthPt: number; contentTopY: number; contentBottomY: number } {
  const base = PAPER_DIMENSIONS_PT[paperSize];
  const widthPt = orientation === 'portrait' ? base.widthPt : base.heightPt;
  const heightPt = orientation === 'portrait' ? base.heightPt : base.widthPt;
  const contentWidthPt = widthPt - PAGE_MARGIN_PT * 2;
  const contentTopY = heightPt - PAGE_MARGIN_PT - HEADER_ZONE_HEIGHT_PT;
  const contentBottomY = PAGE_MARGIN_PT + FOOTER_ZONE_HEIGHT_PT;
  return { widthPt, heightPt, contentWidthPt, contentTopY, contentBottomY };
}

/**
 * Strips any internal server filesystem paths (`/tmp/...`), database IDs, or tokens
 * from import provenance filenames or notes (Prompt 08 §22).
 */
function sanitizeProvenanceFilename(rawName?: string | null): string {
  if (!rawName) return 'Unspecified Source';
  const cleaned = rawName.replace(/\\/g, '/');
  const base = path.posix.basename(cleaned);
  return preparePdfText(base || 'Source Document');
}

function formatVerificationBadge(
  status?: VerificationStatus,
  importProvenance?: ImportFieldProvenance,
  isManualOverride?: boolean,
): string {
  const tags: string[] = [];
  if (status === 'factory_approved') {
    tags.push('FACTORY APPROVED');
  } else if (status === 'verified') {
    tags.push('STAFF VERIFIED');
  } else if (status === 'staff_reviewed') {
    tags.push('STAFF REVIEWED');
  } else if (status === 'customer_checked') {
    tags.push('CUSTOMER CHECKED');
  } else if (status === 'rejected') {
    tags.push('REJECTED');
  } else {
    tags.push('UNVERIFIED');
  }

  if (isManualOverride) {
    tags.push('MANUAL OVERRIDE');
  }
  if (importProvenance) {
    const src = sanitizeProvenanceFilename(importProvenance.fileName);
    if (importProvenance.ocrConfidence !== undefined) {
      tags.push(`IMPORTED OCR ${Math.round(importProvenance.ocrConfidence)}% (${src})`);
    } else {
      tags.push(`IMPORTED (${src})`);
    }
  }
  return tags.join(' · ');
}

function formatTraceableStringForPdf(ts: TraceableString | undefined | null, includeProvenance = false): string {
  if (!ts || ts.value === null || ts.value.trim() === '') {
    return 'MISSING (—)';
  }
  const base = preparePdfText(ts.value);
  if (!includeProvenance) return base;
  return `${base} [${formatVerificationBadge(ts.verificationStatus, ts.importProvenance)}]`;
}

function formatTraceableNumberForPdf(
  tn: TraceableNumber | undefined | null,
  precisionDecimals = 2,
  unit?: string,
  includeProvenance = false,
): string {
  if (!tn || tn.value === null || !Number.isFinite(tn.value)) {
    return 'MISSING (—)';
  }
  const formatted = formatDimensionDisplay(tn.value, precisionDecimals);
  const withUnit = unit && unit !== 'not_applicable' ? `${formatted} ${unit}` : formatted;
  if (!includeProvenance) return withUnit;
  return `${withUnit} [${formatVerificationBadge(tn.verificationStatus, tn.importProvenance)}]`;
}

/**
 * Formats an imperial decimal inch value as a nearest-1/16" engineering fraction
 * (e.g. 20.5 -> '20 1/2"', 0.375 -> '3/8"') as a supplementary display reference
 * without ever mutating the authoritative decimal dimension.
 */
export function formatImperialFractionDisplay(decimalInches: number): string {
  if (!Number.isFinite(decimalInches)) return '';
  const sign = decimalInches < 0 ? '-' : '';
  const absVal = Math.abs(decimalInches);
  let whole = Math.floor(absVal);
  let sixteenths = Math.round((absVal - whole) * 16);
  if (sixteenths === 16) {
    whole += 1;
    sixteenths = 0;
  }
  if (sixteenths === 0) {
    return `${sign}${whole}"`;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(sixteenths, 16);
  const num = sixteenths / d;
  const den = 16 / d;
  return whole > 0 ? `${sign}${whole} ${num}/${den}"` : `${sign}${num}/${den}"`;
}

// ============================================================================
// 2. IMMUTABLE EXPORT INPUT & DOCUMENT STATUS RESOLUTION (Prompt 08 §§19–20)
// ============================================================================

export type ExportRevisionMetadata = Omit<ProjectRevisionRecord, 'snapshotJson'> & {
  snapshotJson?: string;
};

export type ExportSubmissionMetadata = Omit<SubmissionSnapshotRecord, 'immutablePayloadJson'> & {
  immutablePayloadJson?: string;
};

export interface PdfAutomatedChangelogSnapshot {
  baselineRef: string;
  baselineLabel: string;
  targetLabel: string;
  report: SubmissionComparisonReport;
}

export interface CapturedExportSourceSnapshot {
  capturedAt: string;
  sourceType: PdfExportSourceType;
  sourceReferenceId: string | null;
  submissionSequence: number | null;
  project: TechPackProject;
  revisions: ExportRevisionMetadata[];
  submissions: ExportSubmissionMetadata[];
  documentStatusLabel: PdfDocumentStatusLabel;
  statusJustification: string;
  isDraftOrUnapproved: boolean;
  omitRevisionHistory?: boolean;
  automatedChangelog?: PdfAutomatedChangelogSnapshot;
}

function computeAuthoritativeDocumentStatus(
  project: TechPackProject,
  submissions: ExportSubmissionMetadata[],
  sourceType: PdfExportSourceType,
  options?: {
    sourceReferenceId?: string | null;
    explicitSubmissionState?: string | null;
    explicitFactoryApprovalStatus?: 'not_approved' | 'factory_approved' | null;
  },
): { statusLabel: PdfDocumentStatusLabel; justification: string; isDraftOrUnapproved: boolean } {
  // Match the exact submission when exporting a submitted snapshot, or strictly the same revision
  // NEVER borrow an older revision's accepted status for a newer live_draft!
  const matchedSubmission =
    sourceType === 'submitted_snapshot' && options?.sourceReferenceId
      ? submissions.find((s) => s.id === options.sourceReferenceId)
      : sourceType === 'submitted_snapshot'
        ? submissions[0]
        : submissions.find((s) => s.projectId === project.id && s.submittedRevision === project.revisionNumber);

  const hasFactoryApprovedPoms =
    project.pointsOfMeasure.length > 0 &&
    project.pointsOfMeasure.every(
      (p) =>
        p.baseSizeValue.value !== null &&
        p.baseSizeValue.verificationStatus === 'factory_approved' &&
        p.baseSizeValue.verificationMeta?.isFactoryApproved === true,
    );

  // CRITICAL APPROVAL BOUNDARY (Prompt 09 §5):
  // Factory approval is NEVER inferred from staff acceptance alone. It requires explicit
  // factory_approved status AND evidence-backed factory-approved POM provenance on this exact revision.
  if (
    options?.explicitFactoryApprovalStatus === 'factory_approved' &&
    hasFactoryApprovedPoms &&
    matchedSubmission &&
    matchedSubmission.reviewStatus === 'accepted'
  ) {
    return {
      statusLabel: 'Factory Approved',
      justification: `Backed by explicit factory sample approval evidence and verified POM records on Rev ${project.revisionNumber} (${matchedSubmission.id}).`,
      isDraftOrUnapproved: false,
    };
  }

  // If exporting a live working draft whose lifecycleState is draft/in_progress, keep it Draft
  // even if an older revision was previously reviewed or submitted.
  if (
    sourceType === 'live_draft' &&
    (project.lifecycleState === 'draft' || project.lifecycleState === 'in_progress') &&
    !matchedSubmission
  ) {
    return {
      statusLabel: 'Draft',
      justification: `Working draft specification (${project.revisionLabel}, Rev ${project.revisionNumber}) — not yet reviewed or approved for factory production.`,
      isDraftOrUnapproved: true,
    };
  }

  const explicitState = options?.explicitSubmissionState ?? null;
  if (explicitState === 'withdrawn') {
    return {
      statusLabel: 'Withdrawn',
      justification: `Submission ${matchedSubmission?.id ?? ''} was withdrawn by the customer (Rev ${project.revisionNumber}) — NOT factory approved.`,
      isDraftOrUnapproved: true,
    };
  }
  if (explicitState === 'superseded') {
    return {
      statusLabel: 'Superseded',
      justification: `Historical submission ${matchedSubmission?.id ?? ''} (Rev ${project.revisionNumber}) has been superseded by a newer submission — NOT factory approved.`,
      isDraftOrUnapproved: true,
    };
  }

  // Staff Accepted is strictly a RUN APPAREL technical review milestone — NOT factory approval!
  // Keeps isDraftOrUnapproved = true so the "NOT FACTORY APPROVED" disclosure is NEVER silently removed.
  if (explicitState === 'staff_accepted' || matchedSubmission?.reviewStatus === 'accepted') {
    return {
      statusLabel: 'Staff Accepted',
      justification: matchedSubmission
        ? `Technical specification accepted by RUN APPAREL staff (${matchedSubmission.id}, Rev ${matchedSubmission.submittedRevision}). NOT factory or physical sample approved.`
        : `Technical specification accepted by RUN APPAREL staff at Rev ${project.revisionNumber}. NOT factory or physical sample approved.`,
      isDraftOrUnapproved: true,
    };
  }

  if (explicitState === 'revision_requested' || matchedSubmission?.reviewStatus === 'revision_requested') {
    return {
      statusLabel: 'Revision Requested',
      justification: `RUN APPAREL staff requested revisions on submission ${matchedSubmission?.id ?? ''} (Rev ${project.revisionNumber}) — NOT factory approved.`,
      isDraftOrUnapproved: true,
    };
  }

  if (
    sourceType === 'submitted_snapshot' ||
    explicitState === 'submitted_awaiting_review' ||
    explicitState === 'in_technical_review' ||
    matchedSubmission?.reviewStatus === 'pending_staff_review' ||
    (project.lifecycleState === 'submitted' && Boolean(matchedSubmission))
  ) {
    return {
      statusLabel: 'In Review',
      justification: `Submitted snapshot awaiting RUN APPAREL technical review (Rev ${project.revisionNumber}) — NOT factory approved.`,
      isDraftOrUnapproved: true,
    };
  }

  return {
    statusLabel: 'Draft',
    justification: `Working draft specification (${project.revisionLabel}, Rev ${project.revisionNumber}) — not yet reviewed or approved for factory production.`,
    isDraftOrUnapproved: true,
  };
}

function cloneExportRevisionMetadata(revision: ExportRevisionMetadata): ExportRevisionMetadata {
  return {
    id: revision.id,
    projectId: revision.projectId,
    organizationId: revision.organizationId,
    revisionNumber: revision.revisionNumber,
    revisionLabel: revision.revisionLabel,
    revisionNotes: revision.revisionNotes,
    createdByUserId: revision.createdByUserId,
    createdAt: revision.createdAt,
  };
}

function cloneExportSubmissionMetadata(submission: ExportSubmissionMetadata): ExportSubmissionMetadata {
  return {
    id: submission.id,
    projectId: submission.projectId,
    submittedRevision: submission.submittedRevision,
    submittedByUserId: submission.submittedByUserId,
    submittedByName: submission.submittedByName,
    submittedAt: submission.submittedAt,
    customerNotes: submission.customerNotes,
    reviewStatus: submission.reviewStatus,
    feedbackEntries: (submission.feedbackEntries ?? []).map((entry) => ({ ...entry })),
  };
}

export function captureConsistentExportSource(params: {
  project: TechPackProject;
  revisions: ExportRevisionMetadata[];
  submissions: ExportSubmissionMetadata[];
  sourceType?: PdfExportSourceType;
  sourceReferenceId?: string;
  submissionSequence?: number | null;
  explicitSubmissionState?: string | null;
  explicitFactoryApprovalStatus?: 'not_approved' | 'factory_approved' | null;
  useProvidedProject?: boolean;
  useProvidedProjectSnapshot?: boolean;
  omitRevisionHistory?: boolean;
  automatedChangelog?: PdfAutomatedChangelogSnapshot;
}): CapturedExportSourceSnapshot {
  const sourceType = params.sourceType ?? 'live_draft';
  const useProvidedProject = params.useProvidedProject ?? false;

  let resolvedProject: TechPackProject;
  let sourceReferenceId: string | null = params.sourceReferenceId ?? null;

  if (sourceType === 'revision_snapshot') {
    const rev = params.sourceReferenceId
      ? params.revisions.find((r) => r.id === params.sourceReferenceId)
      : params.revisions[0];
    if (!rev) {
      throw new Error(`Requested project revision snapshot "${params.sourceReferenceId ?? 'latest'}" was not found.`);
    }
    if (useProvidedProject) {
      resolvedProject = JSON.parse(JSON.stringify(params.project)) as TechPackProject;
    } else {
      if (typeof rev.snapshotJson !== 'string' || rev.snapshotJson.length === 0) {
        throw new Error(`Requested project revision snapshot "${rev.id}" is missing its snapshot payload.`);
      }
      resolvedProject = JSON.parse(rev.snapshotJson) as TechPackProject;
    }
    sourceReferenceId = rev.id;
  } else if (sourceType === 'submitted_snapshot') {
    const sub = params.sourceReferenceId
      ? params.submissions.find((s) => s.id === params.sourceReferenceId)
      : params.submissions[0];
    if (sub) {
      if (useProvidedProject) {
        resolvedProject = JSON.parse(JSON.stringify(params.project)) as TechPackProject;
      } else {
        if (typeof sub.immutablePayloadJson !== 'string' || sub.immutablePayloadJson.length === 0) {
          throw new Error(`Requested submitted project snapshot "${sub.id}" is missing its immutable payload.`);
        }
        resolvedProject = JSON.parse(sub.immutablePayloadJson) as TechPackProject;
      }
      sourceReferenceId = sub.id;
    } else if (params.useProvidedProjectSnapshot && params.submissions.length === 0) {
      resolvedProject = JSON.parse(JSON.stringify(params.project)) as TechPackProject;
    } else {
      throw new Error(`Requested submitted project snapshot "${params.sourceReferenceId ?? 'latest'}" was not found.`);
    }
  } else {
    resolvedProject = JSON.parse(JSON.stringify(params.project)) as TechPackProject;
  }

  const clonedRevisions: ExportRevisionMetadata[] = params.revisions.map(cloneExportRevisionMetadata);
  const clonedSubmissions: ExportSubmissionMetadata[] = params.submissions.map(cloneExportSubmissionMetadata);

  const statusInfo = computeAuthoritativeDocumentStatus(resolvedProject, clonedSubmissions, sourceType, {
    sourceReferenceId,
    explicitSubmissionState: params.explicitSubmissionState,
    explicitFactoryApprovalStatus: params.explicitFactoryApprovalStatus,
  });

  const resolvedSubmissionSequence =
    sourceType === 'submitted_snapshot' &&
    typeof params.submissionSequence === 'number' &&
    Number.isInteger(params.submissionSequence) &&
    params.submissionSequence > 0
      ? params.submissionSequence
      : null;

  return {
    capturedAt: new Date().toISOString(),
    sourceType,
    sourceReferenceId,
    submissionSequence: resolvedSubmissionSequence,
    project: resolvedProject,
    revisions: clonedRevisions,
    submissions: clonedSubmissions,
    documentStatusLabel: statusInfo.statusLabel,
    statusJustification: statusInfo.justification,
    isDraftOrUnapproved: statusInfo.isDraftOrUnapproved,
    omitRevisionHistory: params.omitRevisionHistory === true ? true : undefined,
    automatedChangelog: params.automatedChangelog,
  };
}

// ============================================================================
// 3. CATEGORY-AWARE SECTION APPLICABILITY & READINESS AUDIT (Prompt 08 §§7, 13, 20)
// ============================================================================

interface SectionApplicabilityEvaluation {
  sectionId: PdfSectionId;
  includedInOutput: boolean;
  reason: string;
  isEmptySection: boolean;
  /** Compact sample-room pack: an empty required section named in the cover's outstanding list instead of printed. */
  listedInGapSummary?: boolean;
}

function evaluateCategoryAwareSections(
  project: TechPackProject,
  config: PdfDocumentConfiguration,
): SectionApplicabilityEvaluation[] {
  const orderedConfig = [...completePdfSectionConfiguration(config).sections].sort((a, b) => a.order - b.order);
  const evaluations: SectionApplicabilityEvaluation[] = [];
  const projApplicability = project.sectionApplicability ?? {};

  for (const item of orderedConfig) {
    if (!item.included) {
      evaluations.push({
        sectionId: item.sectionId,
        includedInOutput: false,
        reason: 'Excluded by user document configuration.',
        isEmptySection: false,
      });
      continue;
    }

    const secId = item.sectionId;
    let isEmpty = false;
    let applicabilityKey: string | null = null;

    switch (secId) {
      case 'cover':
      case 'overview':
        isEmpty = false;
        break;
      case 'drawings':
        applicabilityKey = 'drawings';
        isEmpty = project.drawings.filter((d) => config.includedDrawingViews.includes(d.viewType)).length === 0;
        break;
      case 'measurements':
        applicabilityKey = 'measurements';
        isEmpty = project.pointsOfMeasure.length === 0;
        break;
      case 'grading':
        applicabilityKey = 'measurements';
        isEmpty =
          project.pointsOfMeasure.length === 0 ||
          (project.sizeSystem.sizes.length <= 1 &&
            project.pointsOfMeasure.every((p) => p.gradingMethod === 'not_applicable'));
        break;
      case 'materials':
        applicabilityKey = 'materials';
        isEmpty = (project.materials ?? []).length === 0;
        break;
      case 'bom':
        applicabilityKey = 'bom';
        isEmpty = project.bomEntries.length === 0;
        break;
      case 'construction':
        applicabilityKey = 'construction';
        isEmpty = project.constructionSpecs.length === 0;
        break;
      case 'artwork':
        applicabilityKey = 'artwork';
        isEmpty = project.decorationSpecs.length === 0;
        break;
      case 'labels_care':
        applicabilityKey = 'labels_packaging';
        isEmpty = project.labelPackagingSpecs.length === 0 && !project.compliance?.careInstructions;
        break;
      case 'packaging':
        applicabilityKey = 'labels_packaging';
        isEmpty =
          project.packagingConfig?.applicabilityMode === 'not_applicable' &&
          project.labelPackagingSpecs.filter((l) => l.type === 'polybag' || l.type === 'carton_packing').length === 0;
        break;
      case 'quality':
        applicabilityKey = 'quality';
        isEmpty = (project.qualityRequirements ?? []).length === 0;
        break;
      case 'samples':
        isEmpty =
          (project.sampleRounds ?? []).every((round) => round.decision === 'cancelled') &&
          project.colorways.every((colorway) => (colorway.labDips ?? []).length === 0);
        break;
      case 'compliance':
        isEmpty = !hasComplianceRecords(project);
        break;
      case 'label_sheets':
        isEmpty = (project.compliance?.targetMarkets ?? []).length === 0;
        break;
      case 'revisions':
        isEmpty = false;
        break;
      case 'custom_sections':
        applicabilityKey = 'custom_sections';
        isEmpty = project.customSections.length === 0;
        break;
    }

    const categoryLevel = applicabilityKey ? projApplicability[applicabilityKey] : 'required';

    if (categoryLevel === 'not_applicable' && !item.forceIncludeIfEmpty) {
      evaluations.push({
        sectionId: secId,
        includedInOutput: false,
        reason: `Section is marked not_applicable for product category "${project.style.categoryId}".`,
        isEmptySection: isEmpty,
      });
      continue;
    }

    // Compact sample-room pack: an empty required section is named once in the cover's
    // "Outstanding instructions" list rather than printed as a near-empty page. This needs the
    // cover, so a pack without one keeps the normal missing-specification pages. Empty artwork
    // and custom sections are left out as in the full pack, since many garments have none.
    const compactGap =
      config.presetId === 'compact_sample_room' &&
      secId !== 'artwork' &&
      secId !== 'custom_sections' &&
      secId !== 'samples' &&
      secId !== 'compliance' &&
      secId !== 'label_sheets' &&
      orderedConfig.some((section) => section.sectionId === 'cover' && section.included) &&
      (isEmpty || (secId === 'packaging' && !project.packagingConfig));
    if (compactGap && !item.forceIncludeIfEmpty && categoryLevel !== 'optional') {
      evaluations.push({
        sectionId: secId,
        includedInOutput: false,
        reason: 'Listed under Outstanding instructions on the cover.',
        isEmptySection: true,
        listedInGapSummary: true,
      });
      continue;
    }

    // Optional empty sections (such as Artwork or Custom Sections when unused) are omitted unless forced
    if (
      isEmpty &&
      !item.forceIncludeIfEmpty &&
      (secId === 'artwork' ||
        secId === 'custom_sections' ||
        secId === 'samples' ||
        secId === 'compliance' ||
        secId === 'label_sheets' ||
        categoryLevel === 'optional')
    ) {
      evaluations.push({
        sectionId: secId,
        includedInOutput: false,
        reason: 'Optional section has no records and was omitted to keep the factory document concise.',
        isEmptySection: true,
      });
      continue;
    }

    evaluations.push({
      sectionId: secId,
      includedInOutput: true,
      reason: isEmpty
        ? 'Included with missing-specification warning indicator.'
        : 'Included with structured project specifications.',
      isEmptySection: isEmpty,
    });
  }

  return evaluations;
}

// ============================================================================
// 4. VECTOR DRAWING & CALLOUT LINK RESOLUTION (Prompt 08 §§12–13)
// ============================================================================

interface ResolvedDrawingCalloutLegendEntry {
  annotationId: string;
  badgeNumber: number;
  annotationKind: DrawingAnnotation['annotationKind'];
  label: string;
  leaderStyle: DrawingAnnotation['leaderStyle'];
  anchorX: number;
  anchorY: number;
  targetX: number;
  targetY: number;
  resolvedTargetType: 'pom' | 'bom' | 'construction' | 'visual_note' | 'broken_reference';
  resolvedCode: string;
  resolvedSummary: string;
  isBrokenLink: boolean;
  brokenLinkDetail?: string;
}

type CalloutLegendResolution = Pick<
  ResolvedDrawingCalloutLegendEntry,
  'resolvedTargetType' | 'resolvedCode' | 'resolvedSummary' | 'isBrokenLink' | 'brokenLinkDetail'
>;

function buildCalloutLegendEntry(
  ann: DrawingAnnotation,
  badgeNumber: number,
  resolution: CalloutLegendResolution,
): ResolvedDrawingCalloutLegendEntry {
  return {
    annotationId: ann.id,
    badgeNumber,
    annotationKind: ann.annotationKind,
    label: preparePdfText(ann.label),
    leaderStyle: ann.leaderStyle,
    anchorX: ann.anchorX,
    anchorY: ann.anchorY,
    targetX: ann.targetX,
    targetY: ann.targetY,
    ...resolution,
  };
}

function buildBrokenCalloutLegendEntry(
  ann: DrawingAnnotation,
  badgeNumber: number,
  resolvedCode: string,
  resolvedSummary: string,
  brokenLinkDetail: string,
): ResolvedDrawingCalloutLegendEntry {
  return buildCalloutLegendEntry(ann, badgeNumber, {
    resolvedTargetType: 'broken_reference',
    resolvedCode,
    resolvedSummary,
    isBrokenLink: true,
    brokenLinkDetail,
  });
}

type PhotoCalloutTableRow = {
  photo: string;
  num: string;
  kind: string;
  position: string;
  note: string;
};

function buildPhotoCalloutRows(
  annotations: readonly PhotoAnnotation[] | undefined,
  photoLabel: string,
): PhotoCalloutTableRow[] {
  const list = annotations ?? [];
  const sanitizedPhotoLabel = preparePdfText(photoLabel);
  return [...list]
    .sort((a, b) => a.number - b.number)
    .map((ann) => ({
      photo: sanitizedPhotoLabel,
      num: `#${ann.number}`,
      kind: ann.kind === 'arrow' ? 'Arrow' : 'Pin',
      position:
        ann.kind === 'arrow' && ann.x2 !== undefined && ann.y2 !== undefined
          ? `${Math.round(ann.x)}%,${Math.round(ann.y)}% -> ${Math.round(ann.x2)}%,${Math.round(ann.y2)}%`
          : `${Math.round(ann.x)}%,${Math.round(ann.y)}%`,
      note: preparePdfText(ann.note || '-'),
    }));
}

interface PdfVectorPrimitive {
  kind: 'rect' | 'ellipse' | 'line' | 'polygon' | 'svg_path' | 'text';
  x: number;
  y: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  radius?: number;
  points?: Array<{ x: number; y: number }>;
  svgPathD?: string;
  textValue?: string;
  fontSize?: number;
  strokeColor: string;
  strokeWidth: number;
  fillColor: string;
  seamStyle?: SeamStitchStyle;
  dashPattern?: number[];
}

export interface ResolvedPdfTechnicalDrawing {
  drawingId: string;
  title: string;
  viewType: TechnicalDrawingDoc['viewType'];
  engineAdapter: TechnicalDrawingDoc['engineAdapter'];
  artboardWidth: number;
  artboardHeight: number;
  illustrativeDisclaimer: string;
  vectorPrimitives: PdfVectorPrimitive[];
  calloutLegends: ResolvedDrawingCalloutLegendEntry[];
  brokenCalloutLinksCount: number;
  backgroundAssetId?: string;
  unsupportedRasterOrFilterConstructs: string[];
}

function parseHexColorToRgb(hex: string | undefined): { r: number; g: number; b: number } | null {
  if (!hex || hex === 'none' || hex === 'transparent') return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9A-Fa-f]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16) / 255;
    const g = parseInt(cleaned.slice(2, 4), 16) / 255;
    const b = parseInt(cleaned.slice(4, 6), 16) / 255;
    return { r, g, b };
  }
  if (/^[0-9A-Fa-f]{3}$/.test(cleaned)) {
    const r = parseInt(cleaned[0] + cleaned[0], 16) / 255;
    const g = parseInt(cleaned[1] + cleaned[1], 16) / 255;
    const b = parseInt(cleaned[2] + cleaned[2], 16) / 255;
    return { r, g, b };
  }
  return { r: 0.11, g: 0.1, b: 0.09 };
}

function seamStyleToDashPattern(seamStyle?: SeamStitchStyle): number[] | undefined {
  switch (seamStyle) {
    case 'single_needle_topstitch':
      return [4, 2.5];
    case 'double_needle_coverstitch':
      return [5, 2];
    case 'flatlock_seam':
      return [2.5, 1.5];
    case 'overlock_edge':
      return [3, 2, 1, 2];
    case 'bartack_reinforcement':
      return [1.5, 1];
    case 'zipper_teeth':
      return [2, 2];
    case 'construction_guide':
      return [6, 3];
    default:
      return undefined;
  }
}

function bezierPointsToSvgPathD(points: DrawingVectorObject['points'], closed: boolean): string {
  if (!points || points.length === 0) return '';
  const cmds: string[] = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const c1x = prev.handleOutX ?? prev.x;
    const c1y = prev.handleOutY ?? prev.y;
    const c2x = curr.handleInX ?? curr.x;
    const c2y = curr.handleInY ?? curr.y;
    if (
      prev.handleOutX !== undefined ||
      prev.handleOutY !== undefined ||
      curr.handleInX !== undefined ||
      curr.handleInY !== undefined
    ) {
      cmds.push(`C ${c1x} ${c1y}, ${c2x} ${c2y}, ${curr.x} ${curr.y}`);
    } else {
      cmds.push(`L ${curr.x} ${curr.y}`);
    }
  }
  if (closed && points.length > 2) {
    cmds.push('Z');
  }
  return cmds.join(' ');
}

function extractRawSvgPayloadPrimitives(svgPayload: string): {
  primitives: PdfVectorPrimitive[];
  unsupportedConstructs: string[];
} {
  const primitives: PdfVectorPrimitive[] = [];
  const unsupportedConstructs: string[] = [];
  if (!svgPayload?.trim()) {
    return { primitives, unsupportedConstructs };
  }

  // Deep SVG security neutralization prior to primitive extraction (Prompt 08 §§12, 18, 29)
  let safeSvg = svgPayload;
  if (/<!ENTITY\b|<!DOCTYPE\b[^>]*(?:\[|\bSYSTEM\b|\bPUBLIC\b)/i.test(safeSvg)) {
    unsupportedConstructs.push('Neutralized unsafe XML <!DOCTYPE>/<!ENTITY> declaration');
    safeSvg = safeSvg.replace(/<!DOCTYPE[\s\S]*?(?:\]\s*>|>)/gi, '');
    safeSvg = safeSvg.replace(/<!ENTITY[^>]*>/gi, '');
  }
  if (/<script\b/i.test(safeSvg)) {
    unsupportedConstructs.push('Neutralized unsafe <script> element in SVG payload');
    safeSvg = safeSvg.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
    safeSvg = safeSvg.replace(/<script\b[^>]*\/?>/gi, '');
  }
  if (/<foreignObject\b/i.test(safeSvg)) {
    unsupportedConstructs.push('SVG <foreignObject> HTML embed (excluded from vector stream)');
    safeSvg = safeSvg.replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '');
    safeSvg = safeSvg.replace(/<foreignObject\b[^>]*\/?>/gi, '');
  }
  if (/<(iframe|object|embed|applet)\b/i.test(safeSvg)) {
    unsupportedConstructs.push('Neutralized forbidden embedded element in SVG payload');
    safeSvg = safeSvg.replace(/<(iframe|object|embed|applet)\b[\s\S]*?<\/\1>/gi, '');
    safeSvg = safeSvg.replace(/<(iframe|object|embed|applet)\b[^>]*\/?>/gi, '');
  }
  if (/\son[a-z0-9_]+\s*=/i.test(safeSvg)) {
    unsupportedConstructs.push('Neutralized inline event handler attribute(s) in SVG payload');
    safeSvg = safeSvg.replace(/\s+on[a-z0-9_]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }
  if (/javascript:/i.test(safeSvg)) {
    unsupportedConstructs.push('Neutralized javascript: URI scheme in SVG payload');
    safeSvg = safeSvg.replace(/javascript:/gi, 'blocked:');
  }
  if (/<filter\b/i.test(safeSvg)) {
    unsupportedConstructs.push('SVG <filter> effect (rendered as clean vector contour without raster filter)');
  }
  if (/<image\b/i.test(safeSvg)) {
    unsupportedConstructs.push('Embedded raster <image> inside SVG (vector geometry preserved)');
  }

  const getAttr = (tag: string, attr: string): string | undefined => {
    const regex = new RegExp(`\\b${attr}\\s*=\\s*["']([^"']*)["']`, 'i');
    return tag.match(regex)?.[1];
  };

  const parseDash = (raw?: string): number[] | undefined => {
    if (!raw) return undefined;
    const nums = raw
      .split(/[\s,]+/)
      .map((n) => Number.parseFloat(n))
      .filter((n) => Number.isFinite(n) && n > 0);
    return nums.length > 0 ? nums : undefined;
  };

  // Extract <path> elements
  const pathTags = safeSvg.match(/<path\b[^>]*>/gi) ?? [];
  for (const tag of pathTags) {
    const d = getAttr(tag, 'd');
    if (!d || d.length > 65536 || !/^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\sEe]+$/.test(d.trim())) {
      continue;
    }
    const stroke = getAttr(tag, 'stroke') || '#1C1917';
    const fill = getAttr(tag, 'fill') || 'none';
    const strokeWidth = Number.parseFloat(getAttr(tag, 'stroke-width') || '2') || 2;
    primitives.push({
      kind: 'svg_path',
      x: 0,
      y: 0,
      svgPathD: d,
      strokeColor: stroke,
      strokeWidth,
      fillColor: fill,
      dashPattern: parseDash(getAttr(tag, 'stroke-dasharray')),
    });
  }

  // Extract <rect> elements
  const rectTags = safeSvg.match(/<rect\b[^>]*>/gi) ?? [];
  for (const tag of rectTags) {
    const x = Number.parseFloat(getAttr(tag, 'x') || '0') || 0;
    const y = Number.parseFloat(getAttr(tag, 'y') || '0') || 0;
    const width = Number.parseFloat(getAttr(tag, 'width') || '0') || 0;
    const height = Number.parseFloat(getAttr(tag, 'height') || '0') || 0;
    if (width <= 0 || height <= 0) continue;
    // Skip full-artboard background rects
    if (x === 0 && y === 0 && width >= 900 && height >= 550) continue;
    primitives.push({
      kind: 'rect',
      x,
      y,
      width,
      height,
      strokeColor: getAttr(tag, 'stroke') || '#1C1917',
      strokeWidth: Number.parseFloat(getAttr(tag, 'stroke-width') || '1.5') || 1.5,
      fillColor: getAttr(tag, 'fill') || 'none',
      dashPattern: parseDash(getAttr(tag, 'stroke-dasharray')),
    });
  }

  // Extract <circle> elements
  const circleTags = safeSvg.match(/<circle\b[^>]*>/gi) ?? [];
  for (const tag of circleTags) {
    const cx = Number.parseFloat(getAttr(tag, 'cx') || '0') || 0;
    const cy = Number.parseFloat(getAttr(tag, 'cy') || '0') || 0;
    const r = Number.parseFloat(getAttr(tag, 'r') || '0') || 0;
    if (r <= 0) continue;
    primitives.push({
      kind: 'ellipse',
      x: cx - r,
      y: cy - r,
      width: r * 2,
      height: r * 2,
      strokeColor: getAttr(tag, 'stroke') || '#1C1917',
      strokeWidth: Number.parseFloat(getAttr(tag, 'stroke-width') || '1.5') || 1.5,
      fillColor: getAttr(tag, 'fill') || 'none',
      dashPattern: parseDash(getAttr(tag, 'stroke-dasharray')),
    });
  }

  // Extract <ellipse> elements
  const ellipseTags = safeSvg.match(/<ellipse\b[^>]*>/gi) ?? [];
  for (const tag of ellipseTags) {
    const cx = Number.parseFloat(getAttr(tag, 'cx') || '0') || 0;
    const cy = Number.parseFloat(getAttr(tag, 'cy') || '0') || 0;
    const rx = Number.parseFloat(getAttr(tag, 'rx') || '0') || 0;
    const ry = Number.parseFloat(getAttr(tag, 'ry') || '0') || 0;
    if (rx <= 0 || ry <= 0) continue;
    primitives.push({
      kind: 'ellipse',
      x: cx - rx,
      y: cy - ry,
      width: rx * 2,
      height: ry * 2,
      strokeColor: getAttr(tag, 'stroke') || '#1C1917',
      strokeWidth: Number.parseFloat(getAttr(tag, 'stroke-width') || '1.5') || 1.5,
      fillColor: getAttr(tag, 'fill') || 'none',
      dashPattern: parseDash(getAttr(tag, 'stroke-dasharray')),
    });
  }

  // Extract <line> elements
  const lineTags = safeSvg.match(/<line\b[^>]*>/gi) ?? [];
  for (const tag of lineTags) {
    const x1 = Number.parseFloat(getAttr(tag, 'x1') || '0') || 0;
    const y1 = Number.parseFloat(getAttr(tag, 'y1') || '0') || 0;
    const x2 = Number.parseFloat(getAttr(tag, 'x2') || '0') || 0;
    const y2 = Number.parseFloat(getAttr(tag, 'y2') || '0') || 0;
    primitives.push({
      kind: 'line',
      x: x1,
      y: y1,
      x2,
      y2,
      strokeColor: getAttr(tag, 'stroke') || '#1C1917',
      strokeWidth: Number.parseFloat(getAttr(tag, 'stroke-width') || '1.5') || 1.5,
      fillColor: 'none',
      dashPattern: parseDash(getAttr(tag, 'stroke-dasharray')),
    });
  }

  // Extract <polygon> and <polyline> elements
  const polyMatches = safeSvg.matchAll(/<(polygon|polyline)\b([^>]*)>/gi);
  for (const match of polyMatches) {
    const isClosed = match[1].toLowerCase() === 'polygon';
    const tag = match[0];
    const ptsRaw = getAttr(tag, 'points') || '';
    const coords = ptsRaw
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number.parseFloat(n))
      .filter((n) => Number.isFinite(n));
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i + 1 < coords.length; i += 2) {
      pts.push({ x: coords[i], y: coords[i + 1] });
    }
    if (pts.length >= 2) {
      if (isClosed && pts.length >= 3) {
        pts.push({ ...pts[0] });
      }
      primitives.push({
        kind: 'polygon',
        x: pts[0].x,
        y: pts[0].y,
        points: pts,
        strokeColor: getAttr(tag, 'stroke') || '#1C1917',
        strokeWidth: Number.parseFloat(getAttr(tag, 'stroke-width') || '1.5') || 1.5,
        fillColor: getAttr(tag, 'fill') || 'none',
        dashPattern: parseDash(getAttr(tag, 'stroke-dasharray')),
      });
    }
  }

  // Extract <text> elements
  const textMatches = safeSvg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi);
  for (const match of textMatches) {
    const tag = `<text ${match[1]}>`;
    const innerText = preparePdfText(match[2].replace(/<[^>]+>/g, ''));
    if (!innerText) continue;
    const x = Number.parseFloat(getAttr(tag, 'x') || '0') || 0;
    const y = Number.parseFloat(getAttr(tag, 'y') || '0') || 0;
    const fontSize = Number.parseFloat(getAttr(tag, 'font-size') || '11') || 11;
    primitives.push({
      kind: 'text',
      x,
      y,
      textValue: innerText,
      fontSize,
      strokeColor: getAttr(tag, 'fill') || getAttr(tag, 'stroke') || '#1C1917',
      strokeWidth: 1,
      fillColor: getAttr(tag, 'fill') || '#1C1917',
    });
  }

  return { primitives, unsupportedConstructs };
}

export function resolveDrawingForPdf(
  rawDrawing: TechnicalDrawingDoc,
  project: TechPackProject,
): ResolvedPdfTechnicalDrawing {
  const hasExplicitVectorObjects = Array.isArray(rawDrawing.vectorObjects) && rawDrawing.vectorObjects.length > 0;
  const svgExtracted = extractRawSvgPayloadPrimitives(rawDrawing.svgPayload);
  const drawing = ensureHydratedDrawingDoc(rawDrawing, project.style.categoryId);
  const visibleLayerIds = new Set(drawing.layers.filter((l) => l.visible !== false).map((l) => l.id));

  const vectorPrimitives: PdfVectorPrimitive[] = [];
  if (!hasExplicitVectorObjects && svgExtracted.primitives.length > 0) {
    // Imported or raw SVG drawing: render actual sanitized SVG primitives rather than a generic starter silhouette
    vectorPrimitives.push(...svgExtracted.primitives);
  } else {
    for (const obj of drawing.vectorObjects) {
      if (obj.visible === false) continue;
      if (drawing.layers.length > 0 && !visibleLayerIds.has(obj.layerId)) continue;

      const dashPattern = seamStyleToDashPattern(obj.seamStyle);
      if (obj.kind === 'rect') {
        vectorPrimitives.push({
          kind: 'rect',
          x: obj.x,
          y: obj.y,
          width: obj.width,
          height: obj.height,
          strokeColor: obj.strokeColor,
          strokeWidth: obj.strokeWidth,
          fillColor: obj.fillColor,
          seamStyle: obj.seamStyle,
          dashPattern,
        });
      } else if (obj.kind === 'ellipse') {
        vectorPrimitives.push({
          kind: 'ellipse',
          x: obj.x,
          y: obj.y,
          width: obj.width,
          height: obj.height,
          strokeColor: obj.strokeColor,
          strokeWidth: obj.strokeWidth,
          fillColor: obj.fillColor,
          seamStyle: obj.seamStyle,
          dashPattern,
        });
      } else if (obj.kind === 'line') {
        vectorPrimitives.push({
          kind: 'line',
          x: obj.x,
          y: obj.y,
          x2: obj.x2 ?? obj.x + obj.width,
          y2: obj.y2 ?? obj.y + obj.height,
          strokeColor: obj.strokeColor,
          strokeWidth: obj.strokeWidth,
          fillColor: 'none',
          seamStyle: obj.seamStyle,
          dashPattern,
        });
      } else if (obj.kind === 'text' && obj.textValue) {
        vectorPrimitives.push({
          kind: 'text',
          x: obj.x,
          y: obj.y,
          textValue: preparePdfText(obj.textValue),
          fontSize: obj.fontSize ?? 12,
          strokeColor: obj.strokeColor,
          strokeWidth: 1,
          fillColor: obj.fillColor !== 'none' ? obj.fillColor : obj.strokeColor,
        });
      } else if (
        obj.kind === 'path' ||
        obj.kind === 'bezier_path' ||
        obj.kind === 'polygon' ||
        obj.kind === 'garment_component'
      ) {
        const pathD =
          obj.svgPathD && obj.svgPathD.trim().length > 0
            ? obj.svgPathD
            : bezierPointsToSvgPathD(obj.points, obj.closed);
        if (pathD) {
          vectorPrimitives.push({
            kind: 'svg_path',
            x: obj.x,
            y: obj.y,
            svgPathD: pathD,
            strokeColor: obj.strokeColor,
            strokeWidth: obj.strokeWidth,
            fillColor: obj.fillColor,
            seamStyle: obj.seamStyle,
            dashPattern,
          });
        } else if (obj.points.length >= 2) {
          vectorPrimitives.push({
            kind: 'polygon',
            x: obj.x,
            y: obj.y,
            points: obj.points.map((pt) => ({ x: pt.x, y: pt.y })),
            strokeColor: obj.strokeColor,
            strokeWidth: obj.strokeWidth,
            fillColor: obj.fillColor,
            seamStyle: obj.seamStyle,
            dashPattern,
          });
        }
      }
    }

    if (vectorPrimitives.length === 0 && svgExtracted.primitives.length > 0) {
      vectorPrimitives.push(...svgExtracted.primitives);
    }
  }

  const pomMap = new Map<string, PointOfMeasure>(project.pointsOfMeasure.map((p) => [p.id, p]));
  const bomMap = new Map<string, BomEntry>(project.bomEntries.map((b) => [b.id, b]));
  const conMap = new Map<string, ConstructionSpec>(project.constructionSpecs.map((c) => [c.id, c]));

  const calloutLegends: ResolvedDrawingCalloutLegendEntry[] = [];
  let brokenCalloutLinksCount = 0;

  const pushLegend = (entry: ResolvedDrawingCalloutLegendEntry): void => {
    if (entry.isBrokenLink) {
      brokenCalloutLinksCount++;
    }
    calloutLegends.push(entry);
  };

  drawing.annotations.forEach((ann, index) => {
    const badgeNumber = ann.badgeNumber ?? index + 1;
    const noteText = preparePdfText(ann.notes);
    const noteSuffix = noteText ? ` · Drawing note · ${noteText}` : '';

    if (ann.linkedPomId) {
      const targetPom = pomMap.get(ann.linkedPomId);
      if (targetPom) {
        const precision = targetPom.precisionDecimals ?? 2;
        const unit = targetPom.unit;
        const base = targetPom.baseSizeValue.value;
        const lower = targetPom.toleranceMinus.value;
        const upper = targetPom.tolerancePlus.value;
        const baseText =
          base === null
            ? 'Base size measurement missing'
            : `Base size ${formatDimensionDisplay(base, precision)} ${unit}`;
        const lowerText =
          lower === null
            ? 'Lower tolerance missing'
            : `Lower tolerance -${formatDimensionDisplay(Math.abs(lower), precision)} ${unit}`;
        const upperText =
          upper === null
            ? 'Upper tolerance missing'
            : `Upper tolerance +${formatDimensionDisplay(Math.abs(upper), precision)} ${unit}`;
        pushLegend(
          buildCalloutLegendEntry(ann, badgeNumber, {
            resolvedTargetType: 'pom',
            resolvedCode: targetPom.pomCode,
            resolvedSummary: `${targetPom.name} · ${baseText} · ${lowerText} · ${upperText}${noteSuffix}`,
            isBrokenLink: false,
          }),
        );
      } else {
        pushLegend(
          buildBrokenCalloutLegendEntry(
            ann,
            badgeNumber,
            'UNRESOLVED-POM',
            `Linked measurement is missing from revision ${project.revisionNumber}.${noteSuffix}`,
            `Annotation #${badgeNumber} ("${ann.label}") references missing POM "${ann.linkedPomId}".`,
          ),
        );
      }
      return;
    }

    if (ann.linkedBomId) {
      const targetBom = bomMap.get(ann.linkedBomId);
      if (targetBom) {
        pushLegend(
          buildCalloutLegendEntry(ann, badgeNumber, {
            resolvedTargetType: 'bom',
            resolvedCode: targetBom.partCode,
            resolvedSummary: `${targetBom.componentName} · Placement · ${targetBom.placement}${noteSuffix}`,
            isBrokenLink: false,
          }),
        );
      } else {
        pushLegend(
          buildBrokenCalloutLegendEntry(
            ann,
            badgeNumber,
            'UNRESOLVED-BOM',
            `Linked material is missing from revision ${project.revisionNumber}.${noteSuffix}`,
            `Annotation #${badgeNumber} ("${ann.label}") references missing BOM entry "${ann.linkedBomId}".`,
          ),
        );
      }
      return;
    }

    if (ann.linkedConstructionId) {
      const targetCon = conMap.get(ann.linkedConstructionId);
      if (targetCon) {
        pushLegend(
          buildCalloutLegendEntry(ann, badgeNumber, {
            resolvedTargetType: 'construction',
            resolvedCode: targetCon.operationCode,
            resolvedSummary: `${targetCon.areaOrSeam} (${targetCon.stitchTypeIsoCode || 'Stitch TBD'} / ${targetCon.seamType || 'Seam TBD'})${noteSuffix}`,
            isBrokenLink: false,
          }),
        );
      } else {
        pushLegend(
          buildBrokenCalloutLegendEntry(
            ann,
            badgeNumber,
            'UNRESOLVED-OP',
            `Linked construction step is missing from revision ${project.revisionNumber}.${noteSuffix}`,
            `Annotation #${badgeNumber} ("${ann.label}") references missing Construction Op "${ann.linkedConstructionId}".`,
          ),
        );
      }
      return;
    }

    // Visual note or unlinked dimension marker
    pushLegend(
      buildCalloutLegendEntry(ann, badgeNumber, {
        resolvedTargetType: 'visual_note',
        resolvedCode: `NOTE-${badgeNumber}`,
        resolvedSummary: noteText || 'Drawing note with no linked specification.',
        isBrokenLink: false,
      }),
    );
  });

  return {
    drawingId: drawing.id,
    title: preparePdfText(drawing.title),
    viewType: drawing.viewType,
    engineAdapter: drawing.engineAdapter,
    artboardWidth: drawing.artboard?.width ?? 1000,
    artboardHeight: drawing.artboard?.height ?? 620,
    illustrativeDisclaimer: preparePdfText(
      drawing.artboard?.illustrativeDisclaimer ||
        'Illustrative 2D Technical Flat — Visual canvas coordinates are not graded production patterns.',
    ),
    vectorPrimitives,
    calloutLegends,
    brokenCalloutLinksCount,
    backgroundAssetId: drawing.backgroundAssetId,
    unsupportedRasterOrFilterConstructs: svgExtracted.unsupportedConstructs,
  };
}

// ============================================================================
// 5. TYPED DOCUMENT LAYOUT & PAGINATION MODEL (Prompt 08 §§5, 9, 10, 11)
// ============================================================================

interface PdfTableColumnModel {
  key: string;
  header: string;
  widthPt: number;
  align: 'left' | 'center' | 'right';
  isMonospace?: boolean;
  isRowHeader?: boolean;
}

export interface PdfTableBlockModel {
  kind: 'table';
  tableTitle: string;
  tableSubtitle?: string;
  partitionLabel?: string;
  columns: PdfTableColumnModel[];
  rows: Array<Record<string, string>>;
  /** Per row and column key, the language of a cell that is not in English (label sheets). */
  rowLanguages?: Array<Partial<Record<string, string>>>;
}

interface PdfKeyValueGridBlockModel {
  kind: 'key_value_grid';
  title?: string;
  showsPackIdentity?: true;
  items: Array<{ label: string; value: string; isMonospace?: boolean }>;
  columnsCount: 1 | 2 | 3 | 4;
}

interface PdfWarningCalloutBlockModel {
  kind: 'warning_box';
  title: string;
  items: string[];
}

interface PdfDrawingBlockModel {
  kind: 'drawing_panel';
  drawing: ResolvedPdfTechnicalDrawing;
  notesInDrawingsSection?: boolean;
}

interface PdfImageGalleryItemModel {
  assetId: string;
  caption: string;
  subcaption?: string;
  annotations?: PhotoAnnotation[];
}

interface PdfImageGalleryBlockModel {
  kind: 'image_gallery';
  title: string;
  items: PdfImageGalleryItemModel[];
  columns?: 1 | 2 | 3;
  imageBoxHeightPt?: number;
}

interface PdfCareSymbolStripBlockModel {
  kind: 'care_symbol_strip';
  title: string;
  strip: ResolvedCareSymbolStrip;
  ftcText: string;
  iso3758SymbolNote?: string;
}

const drawingAnnotationLabels: Record<ResolvedDrawingCalloutLegendEntry['annotationKind'], string> = {
  callout_pom: 'Measurement',
  callout_bom: 'Material',
  callout_construction: 'Construction',
  dimension_line: 'Dimension line',
  detail_marker: 'Detail marker',
  text_note: 'Text note',
};

function drawingCalloutTable(drawing: ResolvedPdfTechnicalDrawing, contentWidthPt: number): PdfTableBlockModel {
  return {
    kind: 'table',
    tableTitle: `Callout Legend — ${drawing.title} (${drawing.viewType.toUpperCase()} VIEW)`,
    tableSubtitle:
      drawing.brokenCalloutLinksCount > 0 ? 'The table marks numbered notes that point to missing items.' : undefined,
    columns: [
      {
        key: 'pin',
        header: 'Pin #',
        widthPt: contentWidthPt * 0.08,
        align: 'center',
        isMonospace: true,
        isRowHeader: true,
      },
      { key: 'kind', header: 'Callout Type', widthPt: contentWidthPt * 0.16, align: 'left' },
      { key: 'code', header: 'Linked Spec ID', widthPt: contentWidthPt * 0.16, align: 'left', isMonospace: true },
      { key: 'label', header: 'Drawing Label', widthPt: contentWidthPt * 0.22, align: 'left' },
      { key: 'summary', header: 'Resolved Specification / Status', widthPt: contentWidthPt * 0.38, align: 'left' },
    ],
    rows: drawing.calloutLegends.map((note) => ({
      pin: `#${note.badgeNumber}`,
      kind: drawingAnnotationLabels[note.annotationKind],
      code: preparePdfText(note.resolvedCode),
      label: preparePdfText(note.label),
      summary: preparePdfText(note.resolvedSummary),
    })),
  };
}

export type PdfSectionContentBlock =
  | PdfTableBlockModel
  | PdfKeyValueGridBlockModel
  | PdfWarningCalloutBlockModel
  | PdfDrawingBlockModel
  | PdfImageGalleryBlockModel
  | PdfCareSymbolStripBlockModel;

interface PdfLogicalSectionModel {
  sectionId: PdfSectionId;
  sectionCode: string;
  stepName: string;
  sectionTitle: string;
  sectionSubtitle: string;
  preferredOrientation: PdfPageOrientation;
  blocks: PdfSectionContentBlock[];
}

type PdfPublishWarningCategory = 'validation_error' | 'validation_warning' | 'missing_section' | 'broken_link';

export interface PdfPublishWarningItem {
  code: string;
  category: PdfPublishWarningCategory;
  severity: 'critical_missing' | 'warning' | 'info';
  sectionId: PdfSectionId;
  message: string;
}

interface PdfPublishWarningSummary {
  validationErrors: number;
  validationWarnings: number;
  missingSections: number;
  brokenLinks: number;
  pdfGaps: number;
  total: number;
}

export interface PdfDocumentLayoutModel {
  schemaVersion: string;
  engineVersion: string;
  generatedAt: string;
  projectId: string;
  projectUpdatedAt: string;
  styleCode: string;
  styleName: string;
  categoryId: string;
  revisionNumber: number;
  revisionLabel: string;
  submissionSequence: number | null;
  sourceType: PdfExportSourceType;
  sourceReferenceId: string | null;
  documentStatusLabel: PdfDocumentStatusLabel;
  statusJustification: string;
  isDraftOrUnapproved: boolean;
  effectiveWatermarkText: string | null;
  brandingHeaderTitle: string;
  brandingSubtitle: string;
  confidentialityLabel: string;
  paperSize: PdfPaperSize;
  orientationMode: PdfDocumentConfiguration['orientationMode'];
  tableDensity: PdfDocumentConfiguration['tableDensity'];
  sectionEvaluations: SectionApplicabilityEvaluation[];
  warnings: PdfPublishWarningItem[];
  warningSummary: PdfPublishWarningSummary;
  brokenCalloutLinks: string[];
  sections: PdfLogicalSectionModel[];
}

/**
 * Splits size columns into readable horizontal partitions so wide grading matrices
 * never shrink columns to illegible widths or silently omit sizes (Prompt 08 §§10–11).
 */
export function partitionSizeColumns(sizes: SizeEntry[], maxSizesPerPartition: number): SizeEntry[][] {
  const ordered = [...sizes].filter((s) => s.applicable !== false).sort((a, b) => a.sortOrder - b.sortOrder);
  if (ordered.length <= maxSizesPerPartition) {
    return [ordered];
  }
  const partitions: SizeEntry[][] = [];
  for (let i = 0; i < ordered.length; i += maxSizesPerPartition) {
    partitions.push(ordered.slice(i, i + maxSizesPerPartition));
  }
  return partitions;
}

export function buildTypedDocumentLayoutModel(
  snapshot: CapturedExportSourceSnapshot,
  config: PdfDocumentConfiguration,
  actorDisplayName = 'Authorized User',
  careSymbolPack?: WorkspaceCareSymbolPack | null,
): PdfDocumentLayoutModel {
  const { project, revisions, submissions } = snapshot;
  const validationReport = validateTechPackProject(project);
  const outdatedGrading = validationReport.findings.find((finding) => finding.ruleId === 'VAL-GRD-006');
  if (snapshot.sourceType === 'live_draft' && outdatedGrading) {
    throw new Error(`${outdatedGrading.detail} ${outdatedGrading.remediationHint}`);
  }
  const crossModuleBrokenLinks = inspectCrossModuleRelationships(project);
  const sectionEvaluations = evaluateCategoryAwareSections(project, config);
  // Supplier, factory and certificate-holder names print only when this export asks for them
  // (Hateem, 29 Nov 2026). Callers set the default from the pack owner; unset means withheld.
  const showSupplierNames = config.showSupplierNames === true;
  const supplierName = (name: string, empty = '') => (!name.trim() ? empty : showSupplierNames ? name : 'withheld');

  const warnings: PdfPublishWarningItem[] = [];
  for (const section of sectionEvaluations.filter((item) => item.listedInGapSummary)) {
    const title = PDF_SECTION_CATALOG.find((meta) => meta.id === section.sectionId)?.title;
    warnings.push({
      code: 'MISSING-SECTION',
      category: 'missing_section',
      severity: 'critical_missing',
      sectionId: section.sectionId,
      message: preparePdfText(`${title ?? section.sectionId}: instructions still needed.`),
    });
  }
  const brokenCalloutLinks: string[] = [];

  for (const finding of validationReport.findings) {
    if (finding.severity === 'error') {
      warnings.push({
        code: finding.ruleId,
        category: 'validation_error',
        severity: 'critical_missing',
        sectionId: 'overview',
        message: preparePdfText(`${finding.title}: ${finding.detail}`),
      });
    } else if (finding.severity === 'warning') {
      warnings.push({
        code: finding.ruleId,
        category: 'validation_warning',
        severity: 'warning',
        sectionId: 'overview',
        message: preparePdfText(`${finding.title}: ${finding.detail}`),
      });
    }
  }
  for (const broken of crossModuleBrokenLinks) {
    const msg = preparePdfText(broken.description);
    brokenCalloutLinks.push(msg);
    warnings.push({
      code: 'LINK-BROKEN-REF',
      category: 'broken_link',
      severity: 'warning',
      sectionId: 'drawings',
      message: msg,
    });
  }

  // Resolve drawings and detect any annotation broken links
  const resolvedDrawings = project.drawings
    .filter((d) => config.includedDrawingViews.includes(d.viewType))
    .map((d) => resolveDrawingForPdf(d, project));

  for (const rd of resolvedDrawings) {
    for (const leg of rd.calloutLegends) {
      if (leg.isBrokenLink && leg.brokenLinkDetail) {
        if (!brokenCalloutLinks.includes(leg.brokenLinkDetail)) {
          brokenCalloutLinks.push(leg.brokenLinkDetail);
          warnings.push({
            code: 'DRAWING-CALLOUT-BROKEN',
            category: 'broken_link',
            severity: 'warning',
            sectionId: 'drawings',
            message: preparePdfText(leg.brokenLinkDetail),
          });
        }
      }
    }
  }

  const missingSectionsCount = warnings.filter((w) => w.category === 'missing_section').length;
  const brokenLinksCount = warnings.filter((w) => w.category === 'broken_link').length;
  const warningSummary: PdfPublishWarningSummary = {
    validationErrors: warnings.filter((w) => w.category === 'validation_error').length,
    validationWarnings: warnings.filter((w) => w.category === 'validation_warning').length,
    missingSections: missingSectionsCount,
    brokenLinks: brokenLinksCount,
    pdfGaps: missingSectionsCount + brokenLinksCount,
    total: warnings.length,
  };

  // Resolve branding identity
  let brandingHeaderTitle = 'RUN APPAREL — MANUFACTURING SPECIFICATION DOSSIER';
  let brandingSubtitle = 'RUN APPAREL Technical Development & Factory Publishing System';
  if (config.brandingMode === 'customer_brand') {
    const custName =
      config.customBrandName.trim() ||
      project.style.customerReference.trim() ||
      project.organization.collectionName.trim() ||
      'Customer Brand Specification';
    brandingHeaderTitle = `${preparePdfText(custName).toUpperCase()} — TECHNICAL SPECIFICATION`;
    brandingSubtitle = `Prepared via RUN APPAREL Tech Pack Studio · Style ${preparePdfText(project.style.styleCode)}`;
  } else if (config.brandingMode === 'neutral_factory') {
    brandingHeaderTitle = 'MANUFACTURING TECHNICAL SPECIFICATION PACKET';
    brandingSubtitle = `Neutral Factory Production Dossier · Style ${preparePdfText(project.style.styleCode)}`;
  }

  const normalizedStatusLower = snapshot.documentStatusLabel.trim().toLowerCase();
  const effectiveWatermarkText =
    config.includeDraftWatermark && snapshot.isDraftOrUnapproved
      ? normalizedStatusLower === 'draft'
        ? 'DRAFT — NOT FACTORY APPROVED'
        : normalizedStatusLower === 'staff accepted'
          ? 'STAFF ACCEPTED — NOT FACTORY APPROVED'
          : normalizedStatusLower === 'in review'
            ? 'SUBMITTED FOR REVIEW — NOT FACTORY APPROVED'
            : `${snapshot.documentStatusLabel.toUpperCase()} — NOT FACTORY APPROVED`
      : null;

  const resolveOrientationForSection = (secId: PdfSectionId, override?: PdfPageOrientation): PdfPageOrientation => {
    if (override) return override;
    if (config.orientationMode === 'portrait') return 'portrait';
    if (config.orientationMode === 'landscape') return 'landscape';
    // mixed_auto_landscape_matrices: use landscape for wide grading matrices (4+ sizes + 4 spec columns = 8+ cols) or 5+ size measurement tables
    const sizeCount = project.sizeSystem.sizes.filter((s) => s.applicable !== false).length;
    if ((secId === 'grading' && sizeCount >= 4) || (secId === 'measurements' && sizeCount >= 5)) {
      return 'landscape';
    }
    return 'portrait';
  };

  const orderedSizes = [...project.sizeSystem.sizes]
    .filter((s) => s.applicable !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const baseSizeObj = orderedSizes.find((s) => s.isBaseSize) ?? orderedSizes[0];
  const baseSizeLabel = baseSizeObj ? `${baseSizeObj.code} (${baseSizeObj.label})` : 'Unspecified';

  const sections: PdfLogicalSectionModel[] = [];
  const includesDrawingsSection = sectionEvaluations.some(
    (section) => section.sectionId === 'drawings' && section.includedInOutput,
  );

  for (const evalItem of sectionEvaluations) {
    if (!evalItem.includedInOutput) continue;
    const secId = evalItem.sectionId;
    const catalogMeta = PDF_SECTION_CATALOG.find((c) => c.id === secId) ?? PDF_SECTION_CATALOG[0];
    const secConfig = config.sections.find((s) => s.sectionId === secId);
    const orientation = resolveOrientationForSection(secId, secConfig?.pageOrientationOverride);
    const { contentWidthPt } = getPageDimensionsPt(config.paperSize, orientation);

    const blocks: PdfSectionContentBlock[] = [];
    if (sections.length === 0 && secId !== 'cover') {
      blocks.push({
        kind: 'key_value_grid',
        showsPackIdentity: true,
        columnsCount: 1,
        items: [
          {
            label: 'Approval status',
            value: snapshot.isDraftOrUnapproved
              ? `${snapshot.documentStatusLabel} - Not factory approved`
              : snapshot.documentStatusLabel,
          },
          {
            label: 'Style and revision',
            value: preparePdfText(
              `${project.style.styleCode} · ${project.style.styleName} · ${project.revisionLabel} (#${project.revisionNumber})${
                snapshot.submissionSequence != null ? ` · Submission #${snapshot.submissionSequence}` : ''
              }`,
            ),
          },
        ],
      });
    }

    if (secId === 'cover') {
      const coverItems: Array<{ label: string; value: string; isMonospace?: boolean }> = [
        { label: 'Style Code', value: preparePdfText(project.style.styleCode), isMonospace: true },
        { label: 'Product / Style Name', value: preparePdfText(project.style.styleName) },
        { label: 'Product Category', value: preparePdfText(project.style.categoryId) },
        {
          label: 'Season / Collection',
          value: preparePdfText(
            project.style.seasonOrCollection || project.organization.collectionName || 'Unspecified',
          ),
        },
        {
          label: 'Customer / Brand Reference',
          value: preparePdfText(config.customBrandName || project.style.customerReference || 'RUN APPAREL Standard'),
        },
        {
          label: 'Document Revision',
          value: `${preparePdfText(project.revisionLabel)} (Revision #${project.revisionNumber})${
            snapshot.submissionSequence != null ? ` · Submission #${snapshot.submissionSequence}` : ''
          }`,
          isMonospace: true,
        },
        {
          label: 'Document Status',
          value: `${snapshot.documentStatusLabel} — ${preparePdfText(snapshot.statusJustification)}`,
        },
        {
          label: 'Source Snapshot',
          value: `${snapshot.sourceType}${snapshot.sourceReferenceId ? ` (${snapshot.sourceReferenceId})` : ''}`,
          isMonospace: true,
        },
        {
          label: 'Export Timestamp (UTC)',
          value: snapshot.capturedAt,
          isMonospace: true,
        },
        {
          label: 'Exported By Actor',
          value: preparePdfText(actorDisplayName),
        },
        {
          label: 'Base Measurement Unit',
          value: project.baseMeasurementUnit.toUpperCase(),
          isMonospace: true,
        },
        {
          label: 'Sample Base Size',
          value: preparePdfText(baseSizeLabel),
          isMonospace: true,
        },
      ];

      if (config.coverLayoutStyle === 'minimal_technical') {
        blocks.push({
          kind: 'key_value_grid',
          title: `${preparePdfText(project.style.styleCode)} — ${preparePdfText(project.style.styleName)} (${snapshot.documentStatusLabel.toUpperCase()})`,
          columnsCount: 3,
          items: coverItems,
        });
      } else if (config.coverLayoutStyle === 'split_visual') {
        const primaryCoverDrawing = resolvedDrawings.find((d) => d.viewType === 'front') ?? resolvedDrawings[0] ?? null;
        if (primaryCoverDrawing) {
          blocks.push({
            kind: 'drawing_panel',
            drawing: primaryCoverDrawing,
            notesInDrawingsSection: includesDrawingsSection,
          });
        }
        blocks.push({
          kind: 'key_value_grid',
          title: 'Style Identification & Authority Summary (Split Visual Cover)',
          columnsCount: 3,
          items: coverItems,
        });
        if (primaryCoverDrawing?.calloutLegends.length && !includesDrawingsSection) {
          blocks.push(drawingCalloutTable(primaryCoverDrawing, contentWidthPt));
        }
      } else {
        blocks.push({
          kind: 'key_value_grid',
          title: 'Document Identification & Authority Summary',
          columnsCount: 2,
          items: coverItems,
        });
      }

      if (project.sourceTemplate) {
        blocks.push({
          kind: 'key_value_grid',
          title: 'Source Template Provenance (Blueprint Structural Origin Only)',
          columnsCount: 3,
          items: [
            {
              label: 'Source Template Name',
              value: preparePdfText(project.sourceTemplate.templateName),
            },
            {
              label: 'Template ID & Version',
              value: `${project.sourceTemplate.templateId} (v${project.sourceTemplate.templateVersionLabel})`,
              isMonospace: true,
            },
            {
              label: 'Product Family / Type',
              value: `${project.sourceTemplate.productFamily} / ${project.sourceTemplate.productType}`,
            },
          ],
        });
      }

      if (config.presetId === 'compact_sample_room') {
        // One list of what the sample room still needs, each item once. Unverified base sizes are
        // marked in the measurement table itself, so they are not repeated here.
        // A check that only repeats "this whole section is empty" is dropped when the gap list
        // already names that section.
        const gapSections = new Set(
          warnings.filter((warning) => warning.code === 'MISSING-SECTION').map((warning) => warning.sectionId),
        );
        const repeatsGapSection: Record<string, PdfSectionId> = { 'VAL-CON-001': 'construction' };
        const outstanding = [
          ...new Set(
            warnings
              .filter(
                (warning) => warning.severity !== 'info' && !warning.message.startsWith('Unverified Base Dimension'),
              )
              .filter((warning) => !gapSections.has(repeatsGapSection[warning.code]))
              .map((warning) => warning.message),
          ),
        ];
        if (outstanding.length > 0) {
          blocks.push({ kind: 'warning_box', title: 'Outstanding instructions', items: outstanding });
        }
      } else if (config.includeMissingDataWarningSummary && warnings.length > 0) {
        const shown = warnings.slice(0, 14);
        blocks.push({
          kind: 'warning_box',
          title:
            shown.length < warnings.length
              ? `Readiness and missing details (${shown.length} of ${warnings.length} notices)`
              : `Readiness and missing details (${shown.length} ${shown.length === 1 ? 'notice' : 'notices'})`,
          items: shown.map((warning) => `[${warning.code}] ${warning.message}`),
        });
      }

      if (config.optionalDocumentNotes.trim().length > 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'Publisher / Cover Notes',
          items: [preparePdfText(config.optionalDocumentNotes)],
        });
      }
    } else if (secId === 'overview') {
      const overviewItems: Array<{ label: string; value: string; isMonospace?: boolean }> = [
        { label: 'Style Code', value: preparePdfText(project.style.styleCode), isMonospace: true },
        { label: 'Style Name', value: preparePdfText(project.style.styleName) },
        { label: 'Category ID', value: preparePdfText(project.style.categoryId), isMonospace: true },
        { label: 'Target Fit / Gender', value: preparePdfText(project.style.targetGenderOrFit) },
        { label: 'Size Scale System', value: preparePdfText(project.sizeSystem.systemName) },
        {
          label: 'Ordered Size Range',
          value: orderedSizes.map((s) => (s.isBaseSize ? `${s.code}*` : s.code)).join(', '),
          isMonospace: true,
        },
        { label: 'Designated Base Size', value: preparePdfText(baseSizeLabel), isMonospace: true },
        {
          label: 'Product Summary',
          value: preparePdfText(project.style.productSummary || 'Unspecified'),
        },
      ];

      if (project.style.intendedUse?.trim()) {
        overviewItems.push({
          label: 'Intended End Use',
          value: preparePdfText(project.style.intendedUse),
        });
      }
      if (project.style.fitDescription?.trim()) {
        overviewItems.push({
          label: 'Fit & Silhouette Block',
          value: preparePdfText(project.style.fitDescription),
        });
      }
      if (project.style.countryOfOriginTarget?.trim()) {
        overviewItems.push({
          label: 'Target Country of Origin',
          value: preparePdfText(project.style.countryOfOriginTarget),
        });
      }
      if (project.style.technicalNotes?.trim()) {
        overviewItems.push({
          label: 'Project Manufacturing Notes',
          value: preparePdfText(project.style.technicalNotes),
        });
      }

      blocks.push({
        kind: 'key_value_grid',
        title: 'Product Identity, Fit & Size Range Overview',
        columnsCount: 2,
        items: overviewItems,
      });

      // Style Reference Photos Gallery (when uploaded)
      const styleAssetIds = project.style.referenceImageAssetIds ?? [];
      if (styleAssetIds.length > 0) {
        blocks.push({
          kind: 'image_gallery',
          title: 'Style Reference Photos & Moodboard',
          items: styleAssetIds.map((assetId, idx) => ({
            assetId,
            caption: `Style Reference ${idx + 1}`,
          })),
        });
      }

      // Colorway Matrix Table
      if (project.colorways.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: `Colorway & Variant Schedule (${project.colorways.length} Colorway${project.colorways.length === 1 ? '' : 's'})`,
          tableSubtitle:
            'Digital HEX previews are screen references only and do not replace physical lab-dip or swatch approval.',
          columns: [
            {
              key: 'code',
              header: 'CW Code',
              widthPt: contentWidthPt * 0.14,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'name', header: 'Colorway Name', widthPt: contentWidthPt * 0.22, align: 'left' },
            {
              key: 'pantone',
              header: 'Color Standard / Pantone Ref',
              widthPt: contentWidthPt * 0.26,
              align: 'left',
              isMonospace: true,
            },
            { key: 'status', header: 'Status & Swatch State', widthPt: contentWidthPt * 0.18, align: 'left' },
            { key: 'notes', header: 'Variant & Material Notes', widthPt: contentWidthPt * 0.2, align: 'left' },
          ],
          rows: project.colorways.map((cw) => ({
            code: preparePdfText(cw.code),
            name: preparePdfText(cw.name),
            pantone: formatTraceableStringForPdf(cw.pantoneOrColorRef, config.includeProvenanceIndicators),
            status: `${cw.status.toUpperCase()} · ${cw.physicalSwatchApproved ? 'Physical Swatch Approved' : cw.hexPreview ? `Screen Preview (${cw.hexPreview})` : 'No screen preview'}`,
            notes: preparePdfText(cw.notes || cw.artworkVariationNotes || '—'),
          })),
        });

        // Colorway Physical Swatch Images
        const cwImages = project.colorways.flatMap((cw) =>
          (cw.supportingAssetIds ?? []).map((assetId, idx) => ({
            assetId,
            caption: `${cw.code} · ${cw.name}`,
            subcaption: cw.pantoneOrColorRef.value || `Swatch ${idx + 1}`,
          })),
        );
        if (cwImages.length > 0) {
          blocks.push({
            kind: 'image_gallery',
            title: 'Colorway Swatch Photos',
            items: cwImages,
          });
        }

        // Order Quantities (PO Size-Run Breakdown)
        const poSummary = summarizeOrderQuantities(project);
        if (poSummary.grandTotal > 0 && orderedSizes.length > 0) {
          const rawPo = project.orderQuantities?.byColorwaySize ?? {};
          const sizeColWidth = (contentWidthPt * 0.58) / Math.max(1, orderedSizes.length);
          blocks.push({
            kind: 'table',
            tableTitle: `Order Quantities (PO Size-Run Breakdown · Total: ${poSummary.grandTotal.toLocaleString()} pcs)`,
            tableSubtitle: project.orderQuantities?.notes
              ? preparePdfText(project.orderQuantities.notes)
              : 'Planned piece quantities per colorway and size.',
            columns: [
              { key: 'cw', header: 'Colorway', widthPt: contentWidthPt * 0.28, align: 'left', isRowHeader: true },
              ...orderedSizes.map((sz) => ({
                key: `sz_${sz.code}`,
                header: sz.code,
                widthPt: sizeColWidth,
                align: 'right' as const,
                isMonospace: true,
              })),
              { key: 'rowTotal', header: 'Total', widthPt: contentWidthPt * 0.14, align: 'right', isMonospace: true },
            ],
            rows: [
              ...project.colorways.map((cw) => {
                const row: Record<string, string> = {
                  cw: preparePdfText(`${cw.code} · ${cw.name}`),
                  rowTotal: String(poSummary.byColorway[cw.id] ?? 0),
                };
                for (const sz of orderedSizes) {
                  row[`sz_${sz.code}`] = String(rawPo[cw.id]?.[sz.code] ?? 0);
                }
                return row;
              }),
              (() => {
                const totRow: Record<string, string> = {
                  cw: 'SIZE TOTALS',
                  rowTotal: String(poSummary.grandTotal),
                };
                for (const sz of orderedSizes) {
                  totRow[`sz_${sz.code}`] = String(poSummary.bySize[sz.code] ?? 0);
                }
                return totRow;
              })(),
            ],
          });
        }
      }
    } else if (secId === 'drawings') {
      if (resolvedDrawings.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'No Technical Flat Drawings Selected or Present',
          items: ['No technical flat drawings matched the active view filter in this project revision.'],
        });
      } else {
        for (const rd of resolvedDrawings) {
          blocks.push({
            kind: 'drawing_panel',
            drawing: rd,
          });
          if (rd.calloutLegends.length > 0) {
            blocks.push(drawingCalloutTable(rd, contentWidthPt));
          }
        }
      }
    } else if (secId === 'measurements') {
      if (project.pointsOfMeasure.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'Missing Point of Measure (POM) Specifications',
          items: ['No Points of Measure have been defined for this project revision yet.'],
        });
      } else {
        // Group POMs by (dimensionType + unit) so distinct dimensional systems render in separate tables (Prompt 08 §6.D)
        const groups = new Map<
          string,
          { dimensionType: DimensionType; unit: MeasurementUnit; poms: PointOfMeasure[] }
        >();
        for (const pom of project.pointsOfMeasure) {
          const gKey = `${pom.dimensionType}__${pom.unit}`;
          const existing = groups.get(gKey);
          if (existing) {
            existing.poms.push(pom);
          } else {
            groups.set(gKey, {
              dimensionType: pom.dimensionType,
              unit: pom.unit,
              poms: [pom],
            });
          }
        }

        for (const grp of groups.values()) {
          blocks.push({
            kind: 'table',
            tableTitle: `Measurement Specification Schedule — ${grp.dimensionType.replace(/_/g, ' ').toUpperCase()} (${grp.unit.toUpperCase()})`,
            tableSubtitle: `Base Size: ${baseSizeLabel} · Missing values are explicitly shown as "MISSING (—)" and never converted to zero.`,
            columns: [
              {
                key: 'code',
                header: 'POM Code',
                widthPt: contentWidthPt * 0.11,
                align: 'left',
                isMonospace: true,
                isRowHeader: true,
              },
              { key: 'name', header: 'Point of Measure & Instructions', widthPt: contentWidthPt * 0.31, align: 'left' },
              { key: 'type', header: 'Dim Type', widthPt: contentWidthPt * 0.11, align: 'left' },
              {
                key: 'tol',
                header: `Tol (-/+) [${grp.unit}]`,
                widthPt: contentWidthPt * 0.12,
                align: 'right',
                isMonospace: true,
              },
              {
                key: 'base',
                header: `Base (${baseSizeObj?.code ?? 'Base'}) [${grp.unit}]`,
                widthPt: contentWidthPt * 0.17,
                align: 'right',
                isMonospace: true,
              },
              { key: 'provenance', header: 'Verification & Source', widthPt: contentWidthPt * 0.18, align: 'left' },
            ],
            rows: grp.poms.map((pom) => {
              const prec = pom.precisionDecimals ?? 2;
              const tolMinus =
                pom.toleranceMinus.value !== null
                  ? `-${formatDimensionDisplay(Math.abs(pom.toleranceMinus.value), prec)}`
                  : '—';
              const tolPlus =
                pom.tolerancePlus.value !== null
                  ? `+${formatDimensionDisplay(Math.abs(pom.tolerancePlus.value), prec)}`
                  : '—';
              const methodText = pom.measurementMethod?.trim()
                ? ` — How to Measure: ${pom.measurementMethod.trim()}`
                : '';
              const notesText = pom.notes?.trim() ? ` (Note: ${pom.notes.trim()})` : '';
              let baseFormatted = 'MISSING (—)';
              if (pom.baseSizeValue.value !== null) {
                const primaryStr = `${formatDimensionDisplay(pom.baseSizeValue.value, prec)} ${grp.unit}`;
                if (grp.unit === 'cm' || grp.unit === 'mm') {
                  const inVal = convertDimensionUnit(pom.baseSizeValue.value, grp.unit, 'in', prec);
                  baseFormatted = `${primaryStr} (${formatDimensionDisplay(inVal, prec)} in)`;
                } else if (grp.unit === 'in') {
                  const cmVal = convertDimensionUnit(pom.baseSizeValue.value, 'in', 'cm', prec);
                  const fracStr = formatImperialFractionDisplay(pom.baseSizeValue.value);
                  baseFormatted = `${primaryStr} [${fracStr}] (${formatDimensionDisplay(cmVal, prec)} cm)`;
                } else {
                  baseFormatted = primaryStr;
                }
              }
              return {
                code: preparePdfText(pom.pomCode),
                name: preparePdfText(`${pom.name}${methodText}${notesText}`),
                type: preparePdfText(pom.dimensionType.replace(/_/g, ' ')),
                tol: `${tolMinus} / ${tolPlus}`,
                base: baseFormatted,
                provenance: formatVerificationBadge(
                  pom.baseSizeValue.verificationStatus,
                  pom.baseSizeValue.importProvenance,
                ),
              };
            }),
          });
        }
      }
    } else if (secId === 'grading') {
      if (project.pointsOfMeasure.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'Missing Grading Matrix Specifications',
          items: ['No Points of Measure are available to grade across sizes.'],
        });
      } else {
        const maxSizesPerTable = orientation === 'landscape' ? 10 : 6;
        const sizePartitions = partitionSizeColumns(orderedSizes, maxSizesPerTable);

        sizePartitions.forEach((partSizes, partIdx) => {
          const fixedColsWidth = contentWidthPt * 0.44;
          const remainingWidth = contentWidthPt - fixedColsWidth;
          const perSizeWidth = remainingWidth / Math.max(1, partSizes.length);

          const cols: PdfTableColumnModel[] = [
            {
              key: 'code',
              header: 'POM Code',
              widthPt: contentWidthPt * 0.1,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'name', header: 'POM Name', widthPt: contentWidthPt * 0.18, align: 'left' },
            { key: 'rule', header: 'Grading Rule', widthPt: contentWidthPt * 0.1, align: 'left', isMonospace: true },
            { key: 'unit', header: 'Unit / Tol', widthPt: contentWidthPt * 0.06, align: 'center', isMonospace: true },
          ];

          for (const sz of partSizes) {
            cols.push({
              key: `sz_${sz.code}`,
              header: sz.isBaseSize ? `${sz.code} [BASE]` : sz.code,
              widthPt: perSizeWidth,
              align: 'right',
              isMonospace: true,
            });
          }

          const partitionLabel =
            sizePartitions.length > 1
              ? `Horizontal Size Partition ${partIdx + 1} of ${sizePartitions.length} (Sizes ${partSizes[0].code} to ${partSizes[partSizes.length - 1].code})`
              : undefined;

          blocks.push({
            kind: 'table',
            tableTitle: `Multi-Size Graded Measurement Matrix${partitionLabel ? ` — ${partitionLabel}` : ''}`,
            tableSubtitle:
              '[M] marks a value set by hand. A dash means a value is missing. Formula units may differ from the units of the finished measurements.',
            partitionLabel,
            columns: cols,
            rows: project.pointsOfMeasure.map((pom) => {
              const prec = pom.precisionDecimals ?? 2;
              let ruleDesc: string = pom.gradingMethod;
              if (pom.gradingMethod === 'incremental') {
                ruleDesc =
                  pom.stepIncrement !== null
                    ? `Step ${pom.stepIncrement >= 0 ? '+' : ''}${formatDimensionDisplay(pom.stepIncrement, prec)}`
                    : 'Step (Missing)';
              } else if (pom.gradingMethod === 'formula' && pom.gradingFormula) {
                const formulaUnit = pom.gradingFormulaUnit ?? pom.unit;
                ruleDesc = `Formula (${formulaUnit})\n${pom.gradingFormula}`;
              } else if (pom.gradingMethod === 'asymmetric_per_size') {
                ruleDesc = 'Steps vary by size';
              }

              const minus = pom.toleranceMinus.value;
              const plus = pom.tolerancePlus.value;
              const lower = minus === null ? '—' : `-${formatDimensionDisplay(Math.abs(minus), prec)}`;
              const upper = plus === null ? '—' : `+${formatDimensionDisplay(Math.abs(plus), prec)}`;
              const tolStr = `${pom.unit} (${lower}/${upper})`;

              const rowObj: Record<string, string> = {
                code: preparePdfText(pom.pomCode),
                name: preparePdfText(pom.name),
                rule: preparePdfText(ruleDesc),
                unit: preparePdfText(tolStr),
              };

              for (const sz of partSizes) {
                const cell = sz.isBaseSize ? pom.baseSizeValue : (pom.gradedValues[sz.code] ?? null);
                const valStr = cell && cell.value !== null ? formatDimensionDisplay(cell.value, prec) : '—';
                const isManual = !sz.isBaseSize && isSizeMeasurementOverride(pom, sz.code);
                rowObj[`sz_${sz.code}`] = isManual ? `${valStr} [M]` : valStr;
              }

              return rowObj;
            }),
          });
        });
      }
    } else if (secId === 'materials') {
      const mats = project.materials ?? [];
      if (mats.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'Missing Material & Fabric Specifications',
          items: ['No structured Material Library specifications have been entered for this project.'],
        });
      } else {
        blocks.push({
          kind: 'table',
          tableTitle: `Materials & Textile Specifications (${mats.length} Material${mats.length === 1 ? '' : 's'})`,
          tableSubtitle:
            'Includes fiber composition audit, GSM/weight, usable width, finishes, performance requirements, and verification state.',
          columns: [
            {
              key: 'code',
              header: 'Mat Code',
              widthPt: contentWidthPt * 0.135,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'name', header: 'Material Name & Type', widthPt: contentWidthPt * 0.2, align: 'left' },
            { key: 'comp', header: 'Fiber Composition', widthPt: contentWidthPt * 0.22, align: 'left' },
            {
              key: 'weightWidth',
              header: 'Weight / Width',
              widthPt: contentWidthPt * 0.14,
              align: 'right',
              isMonospace: true,
            },
            {
              key: 'finishPerf',
              header: 'Finishes, Placement & Supplier',
              widthPt: contentWidthPt * 0.175,
              align: 'left',
            },
            { key: 'status', header: 'Verification', widthPt: contentWidthPt * 0.13, align: 'left' },
          ],
          rows: mats.map((m: MaterialSpec) => {
            const fiberAudit = validateMaterialFiberComposition(m);
            const fiberListStr =
              m.compositionFibers.length > 0
                ? formatMaterialFiberComposition(m.compositionFibers)
                : formatTraceableStringForPdf(m.compositionSummary, false);
            const fiberStatus = {
              empty_draft: 'Percentages missing',
              valid_complete_100: `${fiberAudit.totalPercentage}% total`,
              incomplete_partial_draft: `Incomplete blend (${fiberAudit.totalPercentage}% total)`,
              invalid_marked_complete_total: 'Check the blend total',
              invalid_exceeds_100: `Check the blend total (${fiberAudit.totalPercentage}%)`,
              invalid_negative_fiber: 'Check the fiber percentages',
            }[fiberAudit.status];
            const weightStr = formatTraceableNumberForPdf(m.weightSpec, 1, m.weightUnit, false);
            const widthStr = formatTraceableNumberForPdf(m.usableWidth, 1, m.widthUnit, false);
            return {
              code: preparePdfText(m.materialCode),
              name: preparePdfText(
                `${m.materialName} (${
                  m.garmentLayer ? GARMENT_LAYER_LABELS[m.garmentLayer] : m.materialType.replace(/_/g, ' ')
                })`,
              ),
              comp: preparePdfText(`${fiberListStr} · ${fiberStatus}`),
              weightWidth: `${weightStr} / W: ${widthStr}`,
              finishPerf: preparePdfText(
                [
                  m.placementUsage ? `Placement: ${m.placementUsage}` : '',
                  m.finishTreatment ? `Finish: ${m.finishTreatment}` : '',
                  m.performanceProperties ? `Perf: ${m.performanceProperties}` : '',
                  m.supplierRef ? `Supplier: ${supplierName(m.supplierRef)}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || '—',
              ),
              status: formatVerificationBadge(m.verificationStatus, m.compositionSummary.importProvenance),
            };
          }),
        });

        const matImages = mats.flatMap((m) =>
          (m.supportingAssetIds ?? []).map((assetId, idx) => ({
            assetId,
            caption: `${m.materialCode} · ${m.materialName}`,
            subcaption: m.garmentLayer ? GARMENT_LAYER_LABELS[m.garmentLayer] : `Swatch ${idx + 1}`,
          })),
        );
        if (matImages.length > 0) {
          blocks.push({
            kind: 'image_gallery',
            title: 'Fabric Swatches & Trim Reference Images',
            items: matImages,
          });
        }
      }
    } else if (secId === 'bom') {
      if (project.bomEntries.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'Missing Bill of Materials (BOM)',
          items: ['No BOM components have been recorded for this project revision.'],
        });
      } else {
        const sizeCodes = orderedSizes.map((s) => s.code);
        const partQuantities = project.bomEntries.map((part: BomEntry) => ({
          part,
          quantities: calculateBomEntryRequirement(part, sizeCodes),
        }));
        const formatQuantity = (amount: number, unit: BomEntry['consumptionUnit']) =>
          `${fromScaledInt(Math.round(amount * SCALE_FACTOR), 3).toFixed(3)} ${unit}`;
        blocks.push({
          kind: 'table',
          tableTitle: `Bill of Materials (BOM) Schedule (${project.bomEntries.length} Component${project.bomEntries.length === 1 ? '' : 's'})`,
          tableSubtitle: 'Gross consumption is shown when both net consumption and waste allowance are supplied.',
          columns: [
            {
              key: 'partCode',
              header: 'Part Code',
              widthPt: contentWidthPt * 0.1,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'component', header: 'Component & Category', widthPt: contentWidthPt * 0.2, align: 'left' },
            { key: 'material', header: 'Composition & Weight/Spec', widthPt: contentWidthPt * 0.22, align: 'left' },
            { key: 'placement', header: 'Placement', widthPt: contentWidthPt * 0.16, align: 'left' },
            {
              key: 'yield',
              header: 'Net / Gross Yield',
              widthPt: contentWidthPt * 0.15,
              align: 'right',
              isMonospace: true,
            },
            {
              key: 'applicability',
              header: 'Sizes / Colorways / Source',
              widthPt: contentWidthPt * 0.17,
              align: 'left',
            },
          ],
          rows: partQuantities.map(({ part: b, quantities: calc }) => {
            const invalidNet =
              calc.netConsumptionPerUnit !== null &&
              (!isPartSizeAmount(calc.netConsumptionPerUnit) || calc.netConsumptionPerUnit === 0);
            const netStr = invalidNet
              ? 'Check quantity'
              : calc.netConsumptionPerUnit !== null
                ? formatQuantity(calc.netConsumptionPerUnit, b.consumptionUnit)
                : 'MISSING (—)';
            const grossStr = invalidNet
              ? '—'
              : calc.grossRequirementPerUnit !== null
                ? `${formatQuantity(calc.grossRequirementPerUnit, b.consumptionUnit)} (+${calc.wasteAllowancePct}% waste)`
                : calc.netConsumptionPerUnit === null
                  ? '—'
                  : b.wasteAllowancePct?.value == null
                    ? 'Waste not entered'
                    : 'Check waste allowance';
            const cwMapStr = Object.entries(b.colorwayMappings ?? {})
              .map(([k, v]) => `${k}:${v}`)
              .join(', ');
            const activeSizes = Object.keys(calc.sizeSpecificGrossRequirements);
            const sizeScope = b.applicableSizeCodes?.length
              ? activeSizes.length
                ? `Sizes: ${activeSizes.join(', ')}`
                : 'No active sizes'
              : 'All Sizes';

            const linkedMaterial = project.materials?.find((material) => material.id === b.materialId);
            return {
              partCode: preparePdfText(b.partCode),
              component: preparePdfText(`${b.componentName} (${BOM_COMPONENT_CATEGORY_LABELS[b.componentCategory]})`),
              material: preparePdfText(
                [
                  getBomMaterialLabel(b, linkedMaterial),
                  formatTraceableStringForPdf(b.composition, false),
                  formatTraceableStringForPdf(b.weightSpec, false),
                ]
                  .filter(Boolean)
                  .join(' · '),
              ),
              placement: preparePdfText(b.placement),
              yield: `Net: ${netStr} | Gross: ${grossStr}`,
              applicability: preparePdfText(
                [
                  sizeScope,
                  cwMapStr ? `CW: ${cwMapStr}` : '',
                  b.supplierRef ? `Ref: ${supplierName(b.supplierRef)}` : '',
                  formatVerificationBadge(b.verificationStatus, b.consumptionPerUnit.importProvenance),
                ]
                  .filter(Boolean)
                  .join(' · '),
              ),
            };
          }),
        });
        const sizeRows = partQuantities.flatMap(({ part, quantities }) =>
          Object.entries(quantities.sizeSpecificGrossRequirements).flatMap(([size, amount]) => {
            if (part.sizeVariants?.[size]?.quantityOverride == null || amount.netQuantity === null) return [];
            const invalid = !isPartSizeAmount(amount.netQuantity);
            return [
              {
                partCode: preparePdfText(amount.partCodeEffective),
                component: preparePdfText(part.componentName),
                size: preparePdfText(size),
                net: invalid ? 'Check quantity' : formatQuantity(amount.netQuantity, part.consumptionUnit),
                gross:
                  invalid || amount.grossQuantity === null
                    ? '—'
                    : formatQuantity(amount.grossQuantity, part.consumptionUnit),
              },
            ];
          }),
        );
        if (sizeRows.length) {
          blocks.push({
            kind: 'table',
            tableTitle: 'Part quantities by size',
            tableSubtitle:
              'Use these amounts for the listed sizes. Other sizes use the amounts in the main parts table.',
            columns: [
              {
                key: 'partCode',
                header: 'Part code',
                widthPt: contentWidthPt * 0.15,
                align: 'left',
                isMonospace: true,
                isRowHeader: true,
              },
              { key: 'component', header: 'Part name', widthPt: contentWidthPt * 0.35, align: 'left' },
              { key: 'size', header: 'Size', widthPt: contentWidthPt * 0.1, align: 'left' },
              { key: 'net', header: 'Quantity', widthPt: contentWidthPt * 0.2, align: 'right' },
              { key: 'gross', header: 'With waste', widthPt: contentWidthPt * 0.2, align: 'right' },
            ],
            rows: sizeRows,
          });
        }
      }
    } else if (secId === 'construction') {
      if (project.constructionSpecs.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'Missing Seam & Construction Specifications',
          items: ['No sewing construction operations have been defined for this project revision.'],
        });
      } else {
        blocks.push({
          kind: 'table',
          tableTitle: `Seam & Construction Operation Schedule (${project.constructionSpecs.length} Operation${project.constructionSpecs.length === 1 ? '' : 's'})`,
          tableSubtitle:
            'References ISO 4915 stitch classes and ISO 4916 seam classifications where supplied. Never invents machine settings.',
          columns: [
            {
              key: 'opCode',
              header: 'Op # / Code',
              widthPt: contentWidthPt * 0.11,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'area', header: 'Construction Area & Description', widthPt: contentWidthPt * 0.27, align: 'left' },
            {
              key: 'stitchSeam',
              header: 'ISO 4915 Stitch / ISO 4916 Seam',
              widthPt: contentWidthPt * 0.2,
              align: 'left',
              isMonospace: true,
            },
            {
              key: 'allowanceSpi',
              header: 'Seam Allowance & Stitch Density',
              widthPt: contentWidthPt * 0.16,
              align: 'right',
              isMonospace: true,
            },
            {
              key: 'qcNotes',
              header: 'Reinforcement, Edge Finish & QC',
              widthPt: contentWidthPt * 0.26,
              align: 'left',
            },
          ],
          rows: project.constructionSpecs.map((c: ConstructionSpec, idx: number) => ({
            opCode: preparePdfText(`${c.sequenceNumber ?? idx + 1}. ${c.operationCode}`),
            area: preparePdfText(
              [c.areaOrSeam, c.operationCategory, c.description, c.workmanshipNote].filter(Boolean).join(' — '),
            ),
            stitchSeam: preparePdfText(
              `Stitch: ${c.stitchTypeIsoCode || 'Unspecified'} | Seam: ${c.seamType || 'Unspecified'}`,
            ),
            allowanceSpi: preparePdfText(
              `Allowance: ${formatTraceableStringForPdf(c.seamAllowance, false)} | Density: ${formatTraceableStringForPdf(c.stitchesPerInchOrCm, false)}`,
            ),
            qcNotes: preparePdfText(
              [
                c.edgeFinish ? `Edge: ${c.edgeFinish}` : '',
                c.reinforcementDetail ? `Reinf: ${c.reinforcementDetail}` : '',
                c.qualityCheckpoints ? `QC: ${c.qualityCheckpoints}` : '',
                formatVerificationBadge(c.verificationStatus),
              ]
                .filter(Boolean)
                .join(' · ') || '—',
            ),
          })),
        });

        const constructionImages = project.constructionSpecs.flatMap((c: ConstructionSpec) =>
          (c.supportingAssetIds ?? []).map((assetId) => ({
            assetId,
            caption: `${c.operationCode} · ${c.areaOrSeam}`,
            subcaption: c.stitchTypeIsoCode || c.seamType || 'Construction detail',
          })),
        );
        if (constructionImages.length > 0) {
          blocks.push({
            kind: 'image_gallery',
            title: 'Construction & Seam Reference Photos',
            items: constructionImages,
          });
        }
      }
    } else if (secId === 'artwork') {
      if (project.decorationSpecs.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'No Artwork or Decoration Specifications',
          items: ['No print, embroidery, or embellishment records are present in this revision.'],
        });
      } else {
        blocks.push({
          kind: 'table',
          tableTitle: `Artwork, Decoration & Placement Schedule (${project.decorationSpecs.length} Item${project.decorationSpecs.length === 1 ? '' : 's'})`,
          tableSubtitle:
            'Clearly distinguishes illustrative placement previews from manufacturing-approved placement coordinates.',
          columns: [
            {
              key: 'code',
              header: 'Art Code',
              widthPt: contentWidthPt * 0.11,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'nameMethod', header: 'Artwork Name & Method', widthPt: contentWidthPt * 0.21, align: 'left' },
            {
              key: 'placement',
              header: 'Placement & Reference Landmark',
              widthPt: contentWidthPt * 0.22,
              align: 'left',
            },
            {
              key: 'dimensions',
              header: 'Dimensions (W x H)',
              widthPt: contentWidthPt * 0.16,
              align: 'right',
              isMonospace: true,
            },
            { key: 'approval', header: 'Placement Approval State', widthPt: contentWidthPt * 0.15, align: 'left' },
            { key: 'notes', header: 'Colors & Production Instructions', widthPt: contentWidthPt * 0.15, align: 'left' },
          ],
          rows: project.decorationSpecs.map((d: DecorationSpec) => ({
            code: preparePdfText(d.code),
            nameMethod: preparePdfText(`${d.name} (${d.method.replace(/_/g, ' ')})`),
            placement: preparePdfText(
              [
                d.placement,
                d.placementReferencePoint ? `Ref: ${d.placementReferencePoint}` : '',
                d.positioningMeasurements?.value ? `Offset: ${d.positioningMeasurements.value}` : '',
              ]
                .filter(Boolean)
                .join(' · ') || 'Unspecified',
            ),
            dimensions: formatTraceableStringForPdf(d.dimensionsSpec, false),
            approval: d.isPositionManufacturingApproved
              ? 'MANUFACTURING APPROVED POSITION'
              : 'ILLUSTRATIVE PLACEMENT ONLY (UNVERIFIED)',
            notes: preparePdfText(
              [
                d.artworkColors?.length ? `Ink colors: ${d.artworkColors.join(', ')}` : '',
                d.applicableColorwayIds?.length
                  ? `Colorways: ${formatApplicableColorwaysSummary(d, project.colorways)}`
                  : '',
                d.applicableSizeCodes?.length ? `Sizes: ${formatApplicableSizesSummary(d)}` : '',
                d.colorwayInkMappings?.length
                  ? `Per-colorway inks: ${formatColorwayInkBreakdownInline(d, project.colorways)}`
                  : '',
                d.colorwayNote,
                d.productionNotes,
              ]
                .filter(Boolean)
                .join(' · ') || '—',
            ),
          })),
        });

        const colorwayInkRows = buildArtworkColorwayInkRows(project.decorationSpecs, project.colorways);
        if (colorwayInkRows.length > 0) {
          blocks.push({
            kind: 'table',
            tableTitle: `Artwork Colourway Ink Breakdown (${colorwayInkRows.length} Mapping${colorwayInkRows.length === 1 ? '' : 's'})`,
            tableSubtitle: 'Per-colorway ink, thread, and print overrides for factory screen and embroidery setup.',
            columns: [
              {
                key: 'artCode',
                header: 'Art Code',
                widthPt: contentWidthPt * 0.12,
                align: 'left',
                isMonospace: true,
                isRowHeader: true,
              },
              { key: 'artName', header: 'Artwork', widthPt: contentWidthPt * 0.22, align: 'left' },
              {
                key: 'colorway',
                header: 'Garment Colourway',
                widthPt: contentWidthPt * 0.22,
                align: 'left',
              },
              {
                key: 'inkColors',
                header: 'Ink / Thread Colours',
                widthPt: contentWidthPt * 0.26,
                align: 'left',
                isMonospace: true,
              },
              { key: 'note', header: 'Ink Notes', widthPt: contentWidthPt * 0.18, align: 'left' },
            ],
            rows: colorwayInkRows.map((row) => ({
              artCode: preparePdfText(row.artCode),
              artName: preparePdfText(row.artName),
              colorway: preparePdfText(`${row.colorwayCode} · ${row.colorwayName}`),
              inkColors: preparePdfText(row.inkColors),
              note: preparePdfText(row.note),
            })),
          });
        }

        const artImages = project.decorationSpecs.flatMap((d) => {
          const ids = Array.from(
            new Set([...(d.artworkAssetId ? [d.artworkAssetId] : []), ...(d.supportingAssetIds ?? [])]),
          );
          return ids.map((assetId) => ({
            assetId,
            caption: `${d.code} · ${d.name}`,
            subcaption: `${d.method.replace(/_/g, ' ')} · ${d.placement}`,
          }));
        });
        if (artImages.length > 0) {
          blocks.push({
            kind: 'image_gallery',
            title: 'Artwork Graphics & Production Files',
            items: artImages,
          });
        }
      }
    } else if (secId === 'labels_care') {
      const care = project.compliance?.careInstructions;
      if (care) {
        const strip = mapCareInstructionsToSymbols(care, careSymbolPack);
        blocks.push({
          kind: 'care_symbol_strip',
          title: 'Care Instructions & Visual Symbol Strip',
          strip,
          ftcText: careToFtcWords(care).join('. '),
          iso3758SymbolNote: care.iso3758SymbolNote.trim() || undefined,
        });
      }
      if (project.labelPackagingSpecs.length === 0 && !care) {
        blocks.push({
          kind: 'warning_box',
          title: 'Missing Labels & Care Specifications',
          items: ['No label or care marking entries have been defined for this project revision.'],
        });
      } else if (project.labelPackagingSpecs.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: `Labels, Care & Origin Marking Schedule (${project.labelPackagingSpecs.length} Item${project.labelPackagingSpecs.length === 1 ? '' : 's'})`,
          tableSubtitle:
            'Care instructions reference ISO 3758:2023 where specified. Does not constitute an automatic legal/regulatory compliance declaration.',
          columns: [
            { key: 'type', header: 'Label Type', widthPt: contentWidthPt * 0.16, align: 'left' },
            { key: 'placement', header: 'Placement & Attachment', widthPt: contentWidthPt * 0.22, align: 'left' },
            {
              key: 'dimensions',
              header: 'Dimensions',
              widthPt: contentWidthPt * 0.14,
              align: 'right',
              isMonospace: true,
            },
            {
              key: 'careContent',
              header: 'Care / Content / Origin Text',
              widthPt: contentWidthPt * 0.3,
              align: 'left',
            },
            {
              key: 'compliance',
              header: 'Verification & Regional Notes',
              widthPt: contentWidthPt * 0.18,
              align: 'left',
            },
          ],
          rows: project.labelPackagingSpecs.map((l: LabelPackagingSpec) => ({
            type: preparePdfText(l.type.replace(/_/g, ' ').toUpperCase()),
            placement: preparePdfText([l.placement, l.attachmentMethod].filter(Boolean).join(' · ') || 'Unspecified'),
            dimensions: formatTraceableStringForPdf(l.dimensionsSpec, false),
            careContent: preparePdfText(
              [
                l.careOrContentText,
                l.countryOfOriginText ? `COO: ${l.countryOfOriginText}` : '',
                l.iso3758ReferenceNote ? `Std: ${l.iso3758ReferenceNote}` : '',
              ]
                .filter(Boolean)
                .join(' · ') || 'MISSING (—)',
            ),
            compliance: preparePdfText(
              [
                l.legalComplianceVerifiedByExpert ? 'Expert Legal Review Recorded' : 'Not Legal/Regulatory Certified',
                l.regionalRequirements?.length ? `Regions: ${l.regionalRequirements.join(', ')}` : '',
                formatVerificationBadge(l.verificationStatus),
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          })),
        });

        const labelImages = project.labelPackagingSpecs.flatMap((l: LabelPackagingSpec) => {
          const ids = Array.from(
            new Set([...(l.artworkAssetId ? [l.artworkAssetId] : []), ...(l.supportingAssetIds ?? [])]),
          );
          return ids.map((assetId) => ({
            assetId,
            caption: l.type.replace(/_/g, ' ').toUpperCase(),
            subcaption: l.placement || 'Label artwork',
          }));
        });
        if (labelImages.length > 0) {
          blocks.push({
            kind: 'image_gallery',
            title: 'Label & Hangtag Artwork Files',
            items: labelImages,
          });
        }
      }
    } else if (secId === 'packaging') {
      const pkg = project.packagingConfig;
      if (!pkg) {
        blocks.push({
          kind: 'warning_box',
          title: 'Structured Packaging Configuration Not Supplied',
          items: [
            'No dedicated PackagingConfiguration block is populated; refer to Labels & Care schedule for polybag/carton entries.',
          ],
        });
      } else {
        const isBagOrHeadwear =
          pkg.applicabilityMode === 'bag_accessory' ||
          pkg.applicabilityMode === 'headwear_structured' ||
          project.style.categoryId === 'bags_packs' ||
          project.style.categoryId === 'caps_headwear';

        const pkgItems: Array<{ label: string; value: string; isMonospace?: boolean }> = [
          {
            label: 'Packaging Applicability Mode',
            value: preparePdfText(pkg.applicabilityMode.replace(/_/g, ' ').toUpperCase()),
            isMonospace: true,
          },
          {
            label: isBagOrHeadwear
              ? 'Structural Stuffing / Crown & Strap Handling'
              : 'Garment Folding & Presentation Instructions',
            value: formatTraceableStringForPdf(pkg.foldingInstructions, config.includeProvenanceIndicators),
          },
          {
            label: 'Individual Unit Packaging Material',
            value: formatTraceableStringForPdf(pkg.individualPackagingMaterial, config.includeProvenanceIndicators),
          },
          {
            label: 'Polybag Dimensions & Suffocation Warning',
            value: formatTraceableStringForPdf(pkg.polybagDimensionsAndWarning, config.includeProvenanceIndicators),
          },
          {
            label: 'Master Carton Dimensions',
            value: formatTraceableStringForPdf(pkg.masterCartonDimensionsSpec, config.includeProvenanceIndicators),
            isMonospace: true,
          },
          {
            label: 'Units Per Master Carton',
            value: formatTraceableNumberForPdf(pkg.unitsPerCarton, 0, 'pcs', config.includeProvenanceIndicators),
            isMonospace: true,
          },
          {
            label: 'Assortment / Size Ratio',
            value: preparePdfText(pkg.assortmentRatioSpec || 'Unspecified'),
          },
          {
            label: 'Barcode / Carton Marking Format',
            value: preparePdfText(pkg.barcodeOrCustomerRefFormat || 'Unspecified'),
          },
          {
            label: 'Moisture & Transit Protection',
            value: preparePdfText(pkg.handlingAndMoistureInstructions || 'Unspecified'),
          },
          {
            label: 'Additional Packing Notes',
            value: preparePdfText(pkg.packingNotes || '—'),
          },
        ];

        blocks.push({
          kind: 'key_value_grid',
          title: `Category-Aware Packaging & Carton Specification (${pkg.applicabilityMode})`,
          columnsCount: 2,
          items: pkgItems,
        });

        const pkgImages = (pkg.supportingAssetIds ?? []).map((assetId) => ({
          assetId,
          caption: 'Packaging & Folding Reference',
          subcaption: pkg.applicabilityMode.replace(/_/g, ' '),
        }));
        if (pkgImages.length > 0) {
          blocks.push({
            kind: 'image_gallery',
            title: 'Packaging & Carton Visual References',
            items: pkgImages,
          });
        }
      }
    } else if (secId === 'quality') {
      const qReqs = project.qualityRequirements ?? [];
      if (qReqs.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'Missing Quality & Inspection Requirements',
          items: [
            'No structured quality or laboratory test requirements have been specified. Industry-default thresholds are never substituted automatically.',
          ],
        });
      } else {
        blocks.push({
          kind: 'table',
          tableTitle: `Quality Assurance & Inspection Requirements (${qReqs.length} Requirement${qReqs.length === 1 ? '' : 's'})`,
          tableSubtitle:
            'Distinguishes required specification, test method standard, acceptance criteria, actual recorded results, and review decision.',
          columns: [
            {
              key: 'code',
              header: 'QC Code',
              widthPt: contentWidthPt * 0.1,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            {
              key: 'categoryReq',
              header: 'Inspection Requirement & Category',
              widthPt: contentWidthPt * 0.24,
              align: 'left',
            },
            {
              key: 'method',
              header: 'Test Method Standard',
              widthPt: contentWidthPt * 0.18,
              align: 'left',
              isMonospace: true,
            },
            { key: 'criteria', header: 'Acceptance Criteria', widthPt: contentWidthPt * 0.18, align: 'left' },
            { key: 'result', header: 'Recorded Result & Evidence', widthPt: contentWidthPt * 0.16, align: 'left' },
            {
              key: 'decision',
              header: 'Review Decision',
              widthPt: contentWidthPt * 0.14,
              align: 'left',
              isMonospace: true,
            },
          ],
          rows: qReqs.map((q: QualityTestRequirement) => ({
            code: preparePdfText(q.code),
            categoryReq: preparePdfText(
              `[${q.category.replace(/_/g, ' ')}] ${q.requiredSpecification || 'Unspecified'}`,
            ),
            method: preparePdfText(
              [q.testMethodStandard || 'Unspecified Method', q.plannedTest].filter(Boolean).join(' — '),
            ),
            criteria: formatTraceableStringForPdf(q.acceptanceCriteria, false),
            result: preparePdfText(
              `${formatTraceableStringForPdf(q.actualResult, false)}${q.supportingEvidenceNote ? ` (Evidence: ${q.supportingEvidenceNote})` : ''}`,
            ),
            decision: preparePdfText(q.reviewDecision.toUpperCase()),
          })),
        });

        const qcImages = qReqs.flatMap((q: QualityTestRequirement) =>
          (q.supportingEvidenceAssetIds ?? []).map((assetId) => ({
            assetId,
            caption: `${q.code} · ${q.category.replace(/_/g, ' ')}`,
            subcaption: q.testMethodStandard || 'Quality evidence',
          })),
        );
        if (qcImages.length > 0) {
          blocks.push({
            kind: 'image_gallery',
            title: 'Quality Inspection & Lab Evidence',
            items: qcImages,
          });
        }
      }
    } else if (secId === 'label_sheets') {
      for (const sheet of buildLabelSheets(project)) {
        if (sheet.missing.length > 0) {
          blocks.push({
            kind: 'warning_box',
            title: preparePdfText(`${sheet.title}: still needed`),
            items: sheet.missing.map((item) => preparePdfText(item)),
          });
        }
        blocks.push({
          kind: 'table',
          tableTitle: preparePdfText(sheet.title),
          tableSubtitle: preparePdfText(sheet.notes.join(' ')),
          columns: [
            { key: 'part', header: 'Section', widthPt: contentWidthPt * 0.18, align: 'left', isRowHeader: true },
            { key: 'label', header: 'Line', widthPt: contentWidthPt * 0.16, align: 'left' },
            { key: 'text', header: 'Text for the label', widthPt: contentWidthPt * 0.54, align: 'left' },
            { key: 'status', header: 'Status', widthPt: contentWidthPt * 0.12, align: 'left' },
          ],
          rows: sheet.sections.flatMap((section) =>
            section.lines.map((line) => ({
              part: preparePdfText(section.heading),
              label: preparePdfText(line.label ?? ''),
              text: preparePdfText(line.text),
              status: line.status === 'ok' ? 'OK' : line.status === 'missing' ? 'MISSING' : 'CHECK',
            })),
          ),
          // Each label line is tagged with its own language so a screen reader uses the right voice.
          rowLanguages: sheet.sections.flatMap((section) =>
            section.lines.map((line) => (line.lang && line.lang !== 'en' ? { text: line.lang } : {})),
          ),
        });
      }
    } else if (secId === 'compliance') {
      const profile = project.compliance;
      const today = snapshot.capturedAt.slice(0, 10);
      const weights = profile?.garmentWeightsGrams ?? {};
      const sizes = applicableSizeCodes(project);
      blocks.push({
        kind: 'key_value_grid',
        title: 'Markets and garment weight',
        columnsCount: 2,
        items: [
          {
            label: 'Target markets',
            value: preparePdfText(
              (profile?.targetMarkets ?? []).map((market) => TARGET_MARKET_LABELS[market]).join(', ') || 'Not chosen',
            ),
          },
          {
            label: 'Finished weight per size (g)',
            value: preparePdfText(sizes.map((code) => `${code} ${weights[code] ?? '-'}`).join(' / ')),
            isMonospace: true,
          },
        ],
      });
      const orders = profile?.productionOrders ?? [];
      if (orders.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: `Production orders and batch numbers (${orders.length})`,
          columns: [
            {
              key: 'order',
              header: 'Order',
              widthPt: contentWidthPt * 0.16,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'batch', header: 'Batch or lot', widthPt: contentWidthPt * 0.18, align: 'left', isMonospace: true },
            { key: 'qty', header: 'Quantity', widthPt: contentWidthPt * 0.1, align: 'right', isMonospace: true },
            { key: 'factory', header: 'Factory', widthPt: contentWidthPt * 0.26, align: 'left' },
            { key: 'country', header: 'Country', widthPt: contentWidthPt * 0.1, align: 'left', isMonospace: true },
            {
              key: 'dates',
              header: 'Production dates',
              widthPt: contentWidthPt * 0.2,
              align: 'left',
              isMonospace: true,
            },
          ],
          rows: orders.map((order) => ({
            order: preparePdfText(order.orderReference || '-'),
            batch: preparePdfText(order.batchOrLotNumber || 'MISSING'),
            qty: order.quantity === null ? '-' : String(order.quantity),
            factory: preparePdfText(supplierName(order.factoryName, '-')),
            country: preparePdfText(order.factoryCountryCode || '-'),
            dates: preparePdfText([order.productionStartOn, order.productionEndOn].filter(Boolean).join(' to ') || '-'),
          })),
        });
      }
      const child = profile?.childSafety;
      if (profile && child?.isChildrensProduct) {
        blocks.push({
          kind: 'key_value_grid',
          title: "Children's product",
          columnsCount: 3,
          items: [
            {
              label: 'Sizes (US equivalent)',
              value: preparePdfText(`${child.youngestSize ?? '?'} to ${child.oldestSize ?? '?'}`),
            },
            { label: 'Upper outerwear', value: child.isUpperOuterwear ? 'Yes' : 'No' },
            {
              label: 'Sleepwear',
              value: child.isSleepwear ? (child.isTightFitting ? 'Yes, tight-fitting' : 'Yes') : 'No',
            },
            { label: 'Flammability (16 CFR 1610)', value: preparePdfText(profile.flammabilityClass.replace('_', ' ')) },
            {
              label: "Children's Product Certificate",
              value: preparePdfText(
                child.cpcReference
                  ? `${child.cpcReference}${child.cpcIssuedOn ? `, ${child.cpcIssuedOn}` : ''}${child.cpcLaboratory ? `, ${child.cpcLaboratory}` : ''}`
                  : 'Not recorded',
              ),
            },
          ],
        });
        if (child.drawstrings.length > 0) {
          blocks.push({
            kind: 'table',
            tableTitle: `Drawstrings (${child.drawstrings.length})`,
            tableSubtitle:
              'US and Canada, sizes 2T to 16: at most 76.2 mm outside the channel, no end attachments, continuous strings bar-tacked; no hood or neck drawstrings up to size 12.',
            columns: [
              { key: 'where', header: 'Where', widthPt: contentWidthPt * 0.2, align: 'left', isRowHeader: true },
              {
                key: 'length',
                header: 'Outside channel',
                widthPt: contentWidthPt * 0.18,
                align: 'right',
                isMonospace: true,
              },
              { key: 'ends', header: 'End attachments', widthPt: contentWidthPt * 0.2, align: 'left' },
              { key: 'continuous', header: 'Continuous', widthPt: contentWidthPt * 0.2, align: 'left' },
              { key: 'tacked', header: 'Bar-tacked', widthPt: contentWidthPt * 0.22, align: 'left' },
            ],
            rows: child.drawstrings.map((entry) => ({
              where:
                entry.location === 'hood_neck'
                  ? 'Hood or neck'
                  : entry.location === 'waist'
                    ? 'Waist'
                    : entry.location === 'bottom_hem'
                      ? 'Bottom hem'
                      : 'Other',
              length: entry.lengthOutsideChannelMm === null ? 'NOT MEASURED' : `${entry.lengthOutsideChannelMm} mm`,
              ends: entry.hasToggleOrKnot ? 'TOGGLE OR KNOT' : 'None',
              continuous: entry.isContinuous ? 'Yes' : 'No',
              tacked: entry.bartacked ? 'Yes' : 'No',
            })),
          });
        }
      }
      const sizeLines = profile ? sizeLabelLines(project, profile) : [];
      if (sizeLines.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: 'Size label body measurements (cm)',
          columns: [
            {
              key: 'size',
              header: 'Size',
              widthPt: contentWidthPt * 0.15,
              align: 'left',
              isMonospace: true,
              isRowHeader: true,
            },
            { key: 'text', header: 'Printed on the size label', widthPt: contentWidthPt * 0.85, align: 'left' },
          ],
          rows: sizeLines.map((line) => ({
            size: preparePdfText(line.sizeCode),
            text: preparePdfText(line.complete ? line.text : `${line.text} (INCOMPLETE)`),
          })),
        });
      }
      if (profile && profile.packagingComponents.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: `Packaging parts (${profile.packagingComponents.length})`,
          columns: [
            { key: 'part', header: 'Part', widthPt: contentWidthPt * 0.14, align: 'left', isRowHeader: true },
            { key: 'material', header: 'Material', widthPt: contentWidthPt * 0.16, align: 'left' },
            { key: 'weight', header: 'Weight', widthPt: contentWidthPt * 0.1, align: 'right', isMonospace: true },
            {
              key: 'recycled',
              header: 'Post-consumer recycled',
              widthPt: contentWidthPt * 0.16,
              align: 'right',
              isMonospace: true,
            },
            { key: 'recyclable', header: 'Recyclable', widthPt: contentWidthPt * 0.12, align: 'left' },
            { key: 'marking', header: 'Printed marking', widthPt: contentWidthPt * 0.32, align: 'left' },
          ],
          rows: profile.packagingComponents.map((entry) => ({
            part: preparePdfText(entry.kind),
            material: preparePdfText(entry.material.replace('_', ' ').toUpperCase()),
            weight: entry.weightGrams === null ? '-' : `${entry.weightGrams} g`,
            recycled: `${entry.postConsumerRecycledPct}%`,
            recyclable: entry.recyclable,
            marking: preparePdfText(entry.marking || '-'),
          })),
        });
      }
      if (profile?.endOfLife) {
        const summary = endOfLifeSummary(project, profile);
        blocks.push({
          kind: 'key_value_grid',
          title: 'End of life and take-back data',
          columnsCount: 2,
          items: [
            { label: 'Main fabric', value: preparePdfText(summary.mainFabricMix || '-') },
            {
              label: 'Mono-material / elastane',
              value: `${summary.monoMaterial ? 'Mono-material' : 'Blend'} / ${summary.containsElastane ? 'contains elastane' : 'no elastane'}`,
            },
            { label: 'Designed to come apart', value: profile.endOfLife.designedForDisassembly ? 'Yes' : 'No' },
            { label: 'Trims removable', value: profile.endOfLife.trimsRemovable },
            { label: 'Durability', value: preparePdfText(profile.endOfLife.durabilityNote || '-') },
            { label: 'Repair information', value: preparePdfText(profile.endOfLife.repairInformation || '-') },
          ],
        });
      }
      const materialsWithRecords = (project.materials ?? []).flatMap((material) =>
        material.compliance ? [{ material, record: material.compliance }] : [],
      );
      if (materialsWithRecords.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: `Chemical status, certificates and tests per material (${materialsWithRecords.length})`,
          tableSubtitle:
            'Certificate dates are checked against the export date. Statuses are as recorded; this is not a legal certification.',
          columns: [
            { key: 'material', header: 'Material', widthPt: contentWidthPt * 0.18, align: 'left', isRowHeader: true },
            { key: 'chem', header: 'PFAS and restricted substances', widthPt: contentWidthPt * 0.22, align: 'left' },
            { key: 'certs', header: 'Certificates', widthPt: contentWidthPt * 0.3, align: 'left' },
            { key: 'tests', header: 'Test reports', widthPt: contentWidthPt * 0.3, align: 'left' },
          ],
          rows: materialsWithRecords.map(({ material, record }) => {
            return {
              material: preparePdfText(`${material.materialCode} ${material.materialName}`),
              chem: preparePdfText(
                `PFAS: ${PFAS_STATUS_LABELS[record.pfasStatus]}. Restricted substances: ${
                  record.rslStatus === 'conforms'
                    ? 'conforms'
                    : record.rslStatus === 'does_not_conform'
                      ? 'DOES NOT CONFORM'
                      : 'not assessed'
                } (${record.rslReference}).`,
              ),
              certs: preparePdfText(
                record.certificates.length === 0
                  ? 'None recorded'
                  : record.certificates
                      .map((certificate) => {
                        const state = certificateState(certificate, today);
                        return `${certificateLabel(certificate)} ${certificate.certificateNumber}${certificate.validUntil ? `, until ${certificate.validUntil}` : ''}${state === 'expired' ? ' (EXPIRED)' : state === 'expiring' ? ' (expires soon)' : ''}`;
                      })
                      .join('; '),
              ),
              tests: preparePdfText(
                record.testReports.length === 0
                  ? 'None recorded'
                  : record.testReports
                      .map(
                        (report) =>
                          `${TEST_SCOPE_LABELS[report.scope]}: ${report.result === 'see_report' ? 'see report' : report.result.toUpperCase()}${report.measuredValue === null ? '' : ` ${report.measuredValue} ${report.unit === 'mg_kg' ? 'mg/kg' : report.unit === 'percent' ? '%' : report.unit}`}${report.issuedOn ? ` (${report.issuedOn}${report.laboratory ? `, ${report.laboratory}` : ''})` : ''}`,
                      )
                      .join('; '),
              ),
            };
          }),
        });
        const sourcingRows = materialsWithRecords.flatMap(({ material, record }) =>
          record.fiberSourcing
            .filter((entry) => entry.recycledPct > 0 || entry.organicPct > 0)
            .map((entry) => {
              const certificate = record.certificates.find((item) => item.id === entry.certificateId);
              return {
                material: preparePdfText(material.materialCode),
                fibre: preparePdfText(entry.fiberName),
                recycled: preparePdfText(
                  entry.recycledPct > 0 ? `${entry.recycledPct}% (${entry.recycledSource.replace('_', '-')})` : '-',
                ),
                organic: entry.organicPct > 0 ? `${entry.organicPct}%` : '-',
                certificate: preparePdfText(
                  certificate
                    ? `${certificateLabel(certificate)} ${certificate.certificateNumber}`
                    : 'No certificate linked',
                ),
              };
            }),
        );
        if (sourcingRows.length > 0) {
          blocks.push({
            kind: 'table',
            tableTitle: 'Recycled and organic content',
            tableSubtitle: 'Share of each fibre that is recycled or organic, with the certificate that backs it.',
            columns: [
              {
                key: 'material',
                header: 'Material',
                widthPt: contentWidthPt * 0.14,
                align: 'left',
                isMonospace: true,
                isRowHeader: true,
              },
              { key: 'fibre', header: 'Fibre', widthPt: contentWidthPt * 0.18, align: 'left' },
              { key: 'recycled', header: 'Recycled', widthPt: contentWidthPt * 0.2, align: 'left' },
              { key: 'organic', header: 'Organic', widthPt: contentWidthPt * 0.1, align: 'left' },
              { key: 'certificate', header: 'Certificate', widthPt: contentWidthPt * 0.38, align: 'left' },
            ],
            rows: sourcingRows,
          });
        }
        const chainRows = materialsWithRecords.flatMap(({ material, record }) =>
          record.supplyChain.map((entry) => ({
            material: preparePdfText(material.materialCode),
            stage: preparePdfText(SUPPLY_CHAIN_TIER_LABELS[entry.tier]),
            supplier: preparePdfText(supplierName(entry.name, '-')),
            place: preparePdfText([entry.region, entry.countryCode].filter(Boolean).join(', ') || '-'),
          })),
        );
        if (chainRows.length > 0) {
          blocks.push({
            kind: 'table',
            tableTitle: `Supply chain (${chainRows.length} entries)`,
            columns: [
              {
                key: 'material',
                header: 'Material',
                widthPt: contentWidthPt * 0.14,
                align: 'left',
                isMonospace: true,
                isRowHeader: true,
              },
              { key: 'stage', header: 'Stage', widthPt: contentWidthPt * 0.22, align: 'left' },
              { key: 'supplier', header: 'Supplier', widthPt: contentWidthPt * 0.38, align: 'left' },
              { key: 'place', header: 'Region, country', widthPt: contentWidthPt * 0.26, align: 'left' },
            ],
            rows: chainRows,
          });
        }
      }
    } else if (secId === 'samples') {
      const rounds = sortedSampleRounds(project).filter((round) => round.decision !== 'cancelled');
      const latest = rounds[rounds.length - 1];
      const precisionFor = (pomId: string) =>
        project.pointsOfMeasure.find((pom) => pom.id === pomId)?.precisionDecimals ?? 2;
      const signed = (value: number | null, precision: number) =>
        value === null
          ? '-'
          : `${value > 0 ? '+' : value < 0 ? '-' : ''}${formatDimensionDisplay(Math.abs(value), precision)}`;
      const resultText: Record<SampleMeasurementStatus, string> = {
        within: 'Within',
        over: 'OVER',
        under: 'UNDER',
        not_measured: 'Not measured',
        no_spec: 'No spec',
        no_tolerance: 'No tolerance',
      };
      const release = bulkReleaseStatus(project);
      if (rounds.length > 0) {
        blocks.push({
          kind: release.status === 'released' ? 'key_value_grid' : 'warning_box',
          ...(release.status === 'released'
            ? {
                title: 'Bulk release',
                columnsCount: 1 as const,
                items: [
                  {
                    label: 'Status',
                    value: preparePdfText(
                      `${BULK_RELEASE_LABELS[release.status]}${release.topApproved ? '; top-of-production sample approved' : ''}`,
                    ),
                  },
                ],
              }
            : {
                title: preparePdfText(`Bulk release: ${BULK_RELEASE_LABELS[release.status]}`),
                items: release.openItems.length
                  ? release.openItems.map((item) => preparePdfText(`Open sign-off item: ${item}`))
                  : ['Do not start bulk cutting until a pre-production sample is approved.'],
              }),
        } as PdfSectionContentBlock);
      }
      if (latest) {
        const latestSizes = roundSizeCodes(latest);
        const latestIsMultiSize = latestSizes.length > 1;
        const summary = summarizeSampleRound(latest);
        const roundName = (round: typeof latest) => round.label || SAMPLE_STAGE_LABELS[round.stage];
        const decisionText = `${SAMPLE_DECISION_LABELS[latest.decision]}${
          latest.decidedByName && latest.decidedAt ? ` (${latest.decidedByName}, ${latest.decidedAt.slice(0, 10)})` : ''
        }`;
        blocks.push({
          kind: 'key_value_grid',
          title: preparePdfText(`Latest sample: round ${latest.roundNumber}, ${roundName(latest)}`),
          columnsCount: 3,
          items: [
            {
              label: latestIsMultiSize ? 'Sizes measured' : 'Size measured',
              value: preparePdfText(latestSizes.join(', ')),
              isMonospace: true,
            },
            {
              label: 'Cut from',
              value: preparePdfText(latest.cutFromRevisionLabel || `Revision ${latest.cutFromRevisionNumber}`),
            },
            { label: 'Factory', value: preparePdfText(supplierName(latest.factoryName, 'Not stated')) },
            { label: 'Received', value: preparePdfText(latest.receivedOn ?? 'Not recorded') },
            { label: 'Decision', value: preparePdfText(decisionText) },
            {
              label: 'Result',
              value: preparePdfText(
                `${summary.within} within, ${summary.outOfTolerance} out of tolerance, ${summary.notMeasured} not measured`,
              ),
            },
            ...(latest.fabricUsed ? [{ label: 'Fabric used', value: preparePdfText(latest.fabricUsed) }] : []),
            ...(latest.fitModel ? [{ label: 'Fit model or form', value: preparePdfText(latest.fitModel) }] : []),
            ...(latest.decisionNote ? [{ label: 'Decision note', value: preparePdfText(latest.decisionNote) }] : []),
          ],
        });

        const pending = rounds.flatMap((round) => {
          if (!sampleDecisionAllowsChanges(round)) return [];
          const rSizes = roundSizeCodes(round);
          return round.measurements.flatMap((measurement) =>
            rSizes
              .map((sz) => ({
                round,
                measurement,
                sizeCode: sz,
                cell: getSampleSizeMeasurement(measurement, sz, round.sizeCode),
              }))
              .filter(({ cell }) => isPendingSampleChangeForSize(cell)),
          );
        });
        if (pending.length > 0) {
          blocks.push({
            kind: 'warning_box',
            title: 'Agreed changes not yet in this pack',
            items: pending.map(({ round, measurement, sizeCode: sz, cell }) =>
              preparePdfText(
                `${measurement.pomCode} ${measurement.pomName}, size ${sz}: change to ${formatDimensionDisplay(cell.requestedSpecValue, precisionFor(measurement.pomId))} ${measurement.unit} (round ${round.roundNumber}). The measurement pages still show the old value.`,
              ),
            ),
          });
        }

        if (latestIsMultiSize) {
          // Chunk multi-size matrices to at most 5 sizes per table so cells remain legible on portrait pages.
          const MAX_SIZES_PER_TABLE = 5;
          for (let offset = 0; offset < latestSizes.length; offset += MAX_SIZES_PER_TABLE) {
            const chunk = latestSizes.slice(offset, offset + MAX_SIZES_PER_TABLE);
            const codeW = contentWidthPt * 0.09;
            const nameW = contentWidthPt * 0.22;
            const tolW = contentWidthPt * 0.11;
            const sizeW = (contentWidthPt - codeW - nameW - tolW) / chunk.length;
            blocks.push({
              kind: 'table',
              tableTitle: preparePdfText(
                `Measured against spec, sizes ${chunk.join(', ')} (round ${latest.roundNumber})`,
              ),
              tableSubtitle: 'Format per size: Spec / Measured (Diff, status). "-> value" shows agreed new spec.',
              columns: [
                { key: 'code', header: 'Code', widthPt: codeW, align: 'left', isMonospace: true, isRowHeader: true },
                { key: 'name', header: 'Measurement', widthPt: nameW, align: 'left' },
                { key: 'tol', header: 'Tolerance', widthPt: tolW, align: 'right', isMonospace: true },
                ...chunk.map((sz) => ({
                  key: `sz_${sz}`,
                  header: `Size ${sz}`,
                  widthPt: sizeW,
                  align: 'right' as const,
                  isMonospace: true,
                })),
              ],
              rows: latest.measurements.map((measurement) => {
                const precision = precisionFor(measurement.pomId);
                const row: Record<string, string> = {
                  code: preparePdfText(measurement.pomCode),
                  name: preparePdfText(
                    measurement.note
                      ? `${measurement.pomName} (${measurement.unit}; ${measurement.note})`
                      : `${measurement.pomName} (${measurement.unit})`,
                  ),
                  tol: preparePdfText(
                    `${measurement.toleranceMinus === null ? '-' : `-${formatDimensionDisplay(measurement.toleranceMinus, precision)}`} / ${
                      measurement.tolerancePlus === null
                        ? '-'
                        : `+${formatDimensionDisplay(measurement.tolerancePlus, precision)}`
                    }`,
                  ),
                };
                for (const sz of chunk) {
                  const cell = getSampleSizeMeasurement(measurement, sz, latest.sizeCode);
                  const evaluation = evaluateSampleMeasurementForSize(measurement, sz, latest.sizeCode);
                  const specStr = formatDimensionDisplay(cell.specValue, precision);
                  const measStr =
                    cell.measuredValue === null ? '-' : formatDimensionDisplay(cell.measuredValue, precision);
                  const statusFlag =
                    evaluation.status === 'over'
                      ? ` ${signed(evaluation.deviation, precision)} OVER`
                      : evaluation.status === 'under'
                        ? ` ${signed(evaluation.deviation, precision)} UNDER`
                        : evaluation.status === 'within'
                          ? ` (${signed(evaluation.deviation, precision)})`
                          : '';
                  const nextStr =
                    cell.requestedSpecValue !== null
                      ? ` -> ${formatDimensionDisplay(cell.requestedSpecValue, precision)}${cell.changeAppliedAt ? ' (in pack)' : ''}`
                      : '';
                  row[`sz_${sz}`] = preparePdfText(`${specStr} / ${measStr}${statusFlag}${nextStr}`);
                }
                return row;
              }),
            });
          }
        } else {
          blocks.push({
            kind: 'table',
            tableTitle: preparePdfText(`Measured against spec, size ${latest.sizeCode} (round ${latest.roundNumber})`),
            tableSubtitle:
              'Spec and tolerance as they were when the sample was cut. New spec is the value agreed after this sample.',
            columns: [
              {
                key: 'code',
                header: 'Code',
                widthPt: contentWidthPt * 0.1,
                align: 'left',
                isMonospace: true,
                isRowHeader: true,
              },
              { key: 'name', header: 'Measurement', widthPt: contentWidthPt * 0.25, align: 'left' },
              { key: 'spec', header: 'Spec', widthPt: contentWidthPt * 0.11, align: 'right', isMonospace: true },
              { key: 'tol', header: 'Tolerance', widthPt: contentWidthPt * 0.12, align: 'right', isMonospace: true },
              {
                key: 'measured',
                header: 'Measured',
                widthPt: contentWidthPt * 0.11,
                align: 'right',
                isMonospace: true,
              },
              { key: 'diff', header: 'Diff.', widthPt: contentWidthPt * 0.09, align: 'right', isMonospace: true },
              { key: 'result', header: 'Result', widthPt: contentWidthPt * 0.1, align: 'left' },
              { key: 'next', header: 'New spec', widthPt: contentWidthPt * 0.12, align: 'right', isMonospace: true },
            ],
            rows: latest.measurements.map((measurement) => {
              const precision = precisionFor(measurement.pomId);
              const evaluation = evaluateSampleMeasurement(measurement);
              return {
                code: preparePdfText(measurement.pomCode),
                name: preparePdfText(
                  measurement.note ? `${measurement.pomName} (${measurement.note})` : measurement.pomName,
                ),
                spec: preparePdfText(`${formatDimensionDisplay(measurement.specValue, precision)} ${measurement.unit}`),
                tol: preparePdfText(
                  `${measurement.toleranceMinus === null ? '-' : `-${formatDimensionDisplay(measurement.toleranceMinus, precision)}`} / ${
                    measurement.tolerancePlus === null
                      ? '-'
                      : `+${formatDimensionDisplay(measurement.tolerancePlus, precision)}`
                  }`,
                ),
                measured: preparePdfText(formatDimensionDisplay(measurement.measuredValue, precision)),
                diff: preparePdfText(signed(evaluation.deviation, precision)),
                result: preparePdfText(resultText[evaluation.status]),
                next: preparePdfText(
                  measurement.requestedSpecValue === null
                    ? '-'
                    : `${formatDimensionDisplay(measurement.requestedSpecValue, precision)}${measurement.changeAppliedAt ? ' (in pack)' : ''}`,
                ),
              };
            }),
          });
        }

        if (latest.comments.length > 0) {
          blocks.push({
            kind: 'table',
            tableTitle: preparePdfText(`Fit comments, round ${latest.roundNumber} (${latest.comments.length})`),
            columns: [
              { key: 'area', header: 'Area', widthPt: contentWidthPt * 0.14, align: 'left', isRowHeader: true },
              { key: 'issue', header: 'What was seen', widthPt: contentWidthPt * 0.3, align: 'left' },
              { key: 'change', header: 'Change to make', widthPt: contentWidthPt * 0.3, align: 'left' },
              { key: 'type', header: 'Type', widthPt: contentWidthPt * 0.1, align: 'left' },
              { key: 'priority', header: 'Priority', widthPt: contentWidthPt * 0.08, align: 'left' },
              { key: 'status', header: 'Status', widthPt: contentWidthPt * 0.08, align: 'left' },
            ],
            rows: latest.comments.map((comment) => {
              const pomCode = comment.pomId
                ? project.pointsOfMeasure.find((pom) => pom.id === comment.pomId)?.pomCode
                : undefined;
              return {
                area: preparePdfText([comment.section || 'General', pomCode].filter(Boolean).join(' / ')),
                issue: preparePdfText(comment.issue),
                change: preparePdfText(comment.requestedChange || '-'),
                type: preparePdfText(FIT_COMMENT_CATEGORY_LABELS[comment.category]),
                priority: preparePdfText(comment.priority),
                status: preparePdfText(comment.status === 'resolved' ? 'Resolved' : 'Open'),
              };
            }),
          });
        }

        const calloutRows: PhotoCalloutTableRow[] = [];
        latest.photoAssetIds.forEach((assetId, idx) => {
          calloutRows.push(
            ...buildPhotoCalloutRows(
              latest.photoAnnotations?.[assetId],
              `Round ${latest.roundNumber} photo ${idx + 1}`,
            ),
          );
        });
        latest.comments.forEach((comment) => {
          comment.photoAssetIds.forEach((assetId, idx) => {
            calloutRows.push(
              ...buildPhotoCalloutRows(
                comment.photoAnnotations?.[assetId],
                `Comment (${comment.section || 'General'}) photo ${idx + 1}`,
              ),
            );
          });
        });
        if (calloutRows.length > 0) {
          blocks.push({
            kind: 'table',
            tableTitle: preparePdfText(`Photo callout legend, round ${latest.roundNumber} (${calloutRows.length})`),
            tableSubtitle:
              'Numbered markers match the callout pins and arrows drawn on each sample photo below (0-100% photo coordinates).',
            columns: [
              { key: 'photo', header: 'Photo', widthPt: contentWidthPt * 0.24, align: 'left', isRowHeader: true },
              { key: 'num', header: '#', widthPt: contentWidthPt * 0.07, align: 'left', isMonospace: true },
              { key: 'kind', header: 'Type', widthPt: contentWidthPt * 0.09, align: 'left' },
              { key: 'position', header: 'Position', widthPt: contentWidthPt * 0.2, align: 'left', isMonospace: true },
              { key: 'note', header: 'Callout note', widthPt: contentWidthPt * 0.4, align: 'left' },
            ],
            rows: calloutRows,
          });
        }

        const signedRound = [...rounds]
          .reverse()
          .find(
            (round) =>
              (round.stage === 'pre_production' || round.stage === 'top_of_production') &&
              round.signOff &&
              Object.keys(round.signOff).length > 0,
          );
        if (signedRound) {
          const labels: Record<string, string> = {
            pending: 'NOT CHECKED',
            ok: 'OK',
            not_ok: 'NOT OK',
            not_applicable: 'Not applicable',
          };
          blocks.push({
            kind: 'table',
            tableTitle: preparePdfText(
              `Sign-off, round ${signedRound.roundNumber} (${SAMPLE_STAGE_LABELS[signedRound.stage]})`,
            ),
            columns: [
              { key: 'area', header: 'Area', widthPt: contentWidthPt * 0.5, align: 'left', isRowHeader: true },
              { key: 'state', header: 'Result', widthPt: contentWidthPt * 0.5, align: 'left' },
            ],
            rows: SIGN_OFF_AREAS.map((area) => ({
              area: SIGN_OFF_AREA_LABELS[area],
              state: labels[signedRound.signOff?.[area] ?? 'pending'],
            })),
          });
        }
        if (rounds.length > 1) {
          blocks.push({
            kind: 'table',
            tableTitle: `Sample history (${rounds.length} rounds)`,
            columns: [
              {
                key: 'round',
                header: 'Round',
                widthPt: contentWidthPt * 0.08,
                align: 'left',
                isMonospace: true,
                isRowHeader: true,
              },
              { key: 'sample', header: 'Sample', widthPt: contentWidthPt * 0.2, align: 'left' },
              { key: 'size', header: 'Size(s)', widthPt: contentWidthPt * 0.12, align: 'left', isMonospace: true },
              { key: 'cut', header: 'Cut from', widthPt: contentWidthPt * 0.14, align: 'left' },
              { key: 'received', header: 'Received', widthPt: contentWidthPt * 0.12, align: 'left', isMonospace: true },
              { key: 'decision', header: 'Decision', widthPt: contentWidthPt * 0.18, align: 'left' },
              { key: 'result', header: 'Out of tol.', widthPt: contentWidthPt * 0.16, align: 'left' },
            ],
            rows: rounds.map((round) => {
              const roundSummary = summarizeSampleRound(round);
              return {
                round: String(round.roundNumber),
                sample: preparePdfText(roundName(round)),
                size: preparePdfText(roundSizeCodes(round).join(', ')),
                cut: preparePdfText(round.cutFromRevisionLabel || `Revision ${round.cutFromRevisionNumber}`),
                received: preparePdfText(round.receivedOn ?? '-'),
                decision: preparePdfText(SAMPLE_DECISION_LABELS[round.decision]),
                result: preparePdfText(`${roundSummary.outOfTolerance} of ${roundSummary.measured} measured`),
              };
            }),
          });

          const progression = buildSampleProgressionMatrix(project);
          if (progression.rounds.length >= 2 && progression.rows.length > 0) {
            const MAX_ROUNDS_PER_TABLE = 4;
            for (let offset = 0; offset < progression.rounds.length; offset += MAX_ROUNDS_PER_TABLE) {
              const chunk = progression.rounds.slice(offset, offset + MAX_ROUNDS_PER_TABLE);
              const codeW = contentWidthPt * 0.09;
              const nameW = contentWidthPt * 0.21;
              const tolW = contentWidthPt * 0.1;
              const roundW = (contentWidthPt - codeW - nameW - tolW) / chunk.length;
              const rangeLabel =
                progression.rounds.length > MAX_ROUNDS_PER_TABLE
                  ? `rounds ${chunk[0].round.roundNumber}-${chunk[chunk.length - 1].round.roundNumber}`
                  : `${progression.rounds.length} rounds`;
              blocks.push({
                kind: 'table',
                tableTitle: preparePdfText(
                  `Measurement progression across rounds, size ${progression.sizeCode} (${rangeLabel})`,
                ),
                tableSubtitle: 'Format per round: Spec / Measured (Diff, status). "-> value" shows agreed new spec.',
                columns: [
                  { key: 'code', header: 'Code', widthPt: codeW, align: 'left', isMonospace: true, isRowHeader: true },
                  { key: 'name', header: 'Measurement', widthPt: nameW, align: 'left' },
                  { key: 'tol', header: 'Tolerance', widthPt: tolW, align: 'right', isMonospace: true },
                  ...chunk.map(({ round }) => {
                    const rev = round.cutFromRevisionLabel || `Rev ${round.cutFromRevisionNumber}`;
                    return {
                      key: `r_${round.id}`,
                      header: preparePdfText(`R${round.roundNumber} ${roundName(round)} (${rev})`),
                      widthPt: roundW,
                      align: 'right' as const,
                      isMonospace: true,
                    };
                  }),
                ],
                rows: progression.rows.map((progRow) => {
                  const precision = progRow.precisionDecimals;
                  const row: Record<string, string> = {
                    code: preparePdfText(progRow.pomCode),
                    name: preparePdfText(`${progRow.pomName} (${progRow.unit})`),
                    tol: preparePdfText(
                      `${progRow.toleranceMinus === null ? '-' : `-${formatDimensionDisplay(progRow.toleranceMinus, precision)}`} / ${
                        progRow.tolerancePlus === null
                          ? '-'
                          : `+${formatDimensionDisplay(progRow.tolerancePlus, precision)}`
                      }`,
                    ),
                  };
                  for (let chunkIdx = 0; chunkIdx < chunk.length; chunkIdx++) {
                    const roundEntry = chunk[chunkIdx];
                    const cell = progRow.cells[offset + chunkIdx];
                    if (!cell?.sizeMeasuredInRound) {
                      row[`r_${roundEntry.round.id}`] = '-';
                      continue;
                    }
                    const specStr = formatDimensionDisplay(cell.specValue, precision);
                    const measStr =
                      cell.measuredValue === null ? '-' : formatDimensionDisplay(cell.measuredValue, precision);
                    const statusFlag =
                      cell.status === 'over'
                        ? ` ${signed(cell.deviation, precision)} OVER`
                        : cell.status === 'under'
                          ? ` ${signed(cell.deviation, precision)} UNDER`
                          : cell.status === 'within'
                            ? ` (${signed(cell.deviation, precision)})`
                            : '';
                    const nextStr =
                      cell.requestedSpecValue !== null
                        ? ` -> ${formatDimensionDisplay(cell.requestedSpecValue, precision)}${cell.changeAppliedAt ? ' (in pack)' : ''}`
                        : '';
                    row[`r_${roundEntry.round.id}`] = preparePdfText(`${specStr} / ${measStr}${statusFlag}${nextStr}`);
                  }
                  return row;
                }),
              });
            }
          }
        }
      }
      const dipColours = project.colorways.filter((colorway) => (colorway.labDips ?? []).length > 0);
      if (dipColours.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: `Colour approval (${dipColours.length} colour${dipColours.length === 1 ? '' : 's'})`,
          tableSubtitle: 'Bulk must match the approved lab-dip option within the buyer tolerance.',
          columns: [
            { key: 'colour', header: 'Colour', widthPt: contentWidthPt * 0.2, align: 'left', isRowHeader: true },
            { key: 'standard', header: 'Standard', widthPt: contentWidthPt * 0.18, align: 'left' },
            { key: 'tolerance', header: 'Tolerance', widthPt: contentWidthPt * 0.2, align: 'left' },
            { key: 'status', header: 'Lab dip', widthPt: contentWidthPt * 0.24, align: 'left' },
            { key: 'delta', header: 'Approved ΔE', widthPt: contentWidthPt * 0.18, align: 'left', isMonospace: true },
          ],
          rows: dipColours.map((colorway) => {
            const approved = approvedLabDip(colorway);
            const latestDip = sortedLabDips(colorway).at(-1);
            const option = approved?.options.find((entry) => entry.code === approved.approvedOptionCode);
            const tol = colorway.colourTolerance;
            const within = option ? evaluateLabDipOption(option, tol).withinTolerance : null;
            return {
              colour: preparePdfText(`${colorway.code} ${colorway.name}`),
              standard: preparePdfText(colorway.pantoneOrColorRef.value || '-'),
              tolerance: preparePdfText(
                tol
                  ? `${tol.formula.replace(/_/g, ' ').toUpperCase()} ${tol.primaryLight} ${tol.primaryMax}${tol.secondaryLight ? `, ${tol.secondaryLight} ${tol.secondaryMax ?? '-'}` : ''}`
                  : 'Not set',
              ),
              status: preparePdfText(
                approved
                  ? `Approved: round ${approved.roundNumber}, option ${approved.approvedOptionCode ?? '?'}${approved.millName ? ` (${approved.millName})` : ''}`
                  : latestDip
                    ? `Round ${latestDip.roundNumber}: ${latestDip.decision}`
                    : '-',
              ),
              delta: preparePdfText(
                option
                  ? `${option.deltaEPrimary ?? '-'} / ${option.deltaESecondary ?? '-'}${within === false ? ' OUTSIDE' : ''}`
                  : '-',
              ),
            };
          }),
        });
      }
      if (latest) {
        const sampleImages: PdfImageGalleryItemModel[] = [
          ...(latest.photoAssetIds ?? []).map((assetId) => ({
            assetId,
            caption: `Sample Round ${latest.roundNumber}`,
            subcaption: `Size ${latest.sizeCode} · ${SAMPLE_STAGE_LABELS[latest.stage]}`,
            annotations: latest.photoAnnotations?.[assetId],
          })),
          ...latest.comments.flatMap((c) =>
            (c.photoAssetIds ?? []).map((assetId) => ({
              assetId,
              caption: `Fit Comment · ${c.section || 'General'}`,
              subcaption: c.issue.slice(0, 48),
              annotations: c.photoAnnotations?.[assetId],
            })),
          ),
        ];
        if (sampleImages.length > 0) {
          const hasPhotoAnnotations = sampleImages.some((item) => (item.annotations?.length ?? 0) > 0);
          blocks.push({
            kind: 'image_gallery',
            title: `Sample & Fit Review Photos (Round ${latest.roundNumber})`,
            items: sampleImages,
            ...(hasPhotoAnnotations ? { columns: 2 as const, imageBoxHeightPt: 180 } : {}),
          });
        }
      }
    } else if (secId === 'revisions') {
      const revisionsConfig = config.sections.find((s) => s.sectionId === 'revisions');
      if (snapshot.omitRevisionHistory || (revisions.length === 0 && revisionsConfig?.included === false)) {
        continue;
      }
      const revRows =
        revisions.length > 0
          ? revisions.map((r) => ({
              rev: `${preparePdfText(r.revisionLabel)} (#${r.revisionNumber})`,
              date: preparePdfText(r.createdAt.slice(0, 19).replace('T', ' ')),
              actor: preparePdfText(r.createdByUserId),
              notes: preparePdfText(r.revisionNotes?.trim() ? r.revisionNotes : 'Unspecified change reason'),
              state:
                r.revisionNumber === project.revisionNumber
                  ? `ACTIVE EXPORTED REVISION (${snapshot.documentStatusLabel})`
                  : 'Historical Snapshot',
            }))
          : [
              {
                rev: `${preparePdfText(project.revisionLabel)} (#${project.revisionNumber})`,
                date: preparePdfText(project.updatedAt.slice(0, 19).replace('T', ' ')),
                actor: preparePdfText(project.lastSavedByUserId),
                notes: preparePdfText(
                  project.revisionNotes?.trim() ? project.revisionNotes : 'Unspecified change reason',
                ),
                state: `ACTIVE EXPORTED REVISION (${snapshot.documentStatusLabel})`,
              },
            ];

      blocks.push({
        kind: 'table',
        tableTitle: `Revision & Change Control History (Exported Source: ${project.revisionLabel})`,
        tableSubtitle:
          'Chronological revision audit trail. Missing change descriptions are explicitly labeled as unspecified.',
        columns: [
          { key: 'rev', header: 'Revision', widthPt: contentWidthPt * 0.14, align: 'left', isMonospace: true },
          { key: 'date', header: 'Timestamp (UTC)', widthPt: contentWidthPt * 0.18, align: 'left', isMonospace: true },
          {
            key: 'actor',
            header: 'Responsible Actor',
            widthPt: contentWidthPt * 0.16,
            align: 'left',
            isMonospace: true,
          },
          { key: 'notes', header: 'Documented Change Summary', widthPt: contentWidthPt * 0.34, align: 'left' },
          { key: 'state', header: 'Document / Review State', widthPt: contentWidthPt * 0.18, align: 'left' },
        ],
        rows: revRows,
      });

      if (config.includeAutomatedChangelog && snapshot.automatedChangelog) {
        const { baselineLabel, targetLabel, report } = snapshot.automatedChangelog;
        const changelogSectionLabel: Record<FieldChangeEntry['section'], string> = {
          product_metadata: 'STYLE',
          pom_values: 'POM',
          size_grading: 'GRADING',
          tolerances: 'TOLERANCE',
          materials: 'MATERIAL',
          bom: 'BOM',
          construction: 'SEW',
          colorways: 'COLOUR',
          artwork: 'ARTWORK',
          labels: 'LABEL',
          packaging: 'PACK',
          quality: 'QC',
          custom_sections: 'CUSTOM',
          drawings: 'DRAWING',
          attachments: 'FILE',
        };
        const formatChangelogField = (fieldPath: string): string => {
          const clean = fieldPath.replace(/^style\./, '');
          if (clean.startsWith('gradedValues.')) return `Size ${clean.slice('gradedValues.'.length)}`;
          if (clean.startsWith('quantityBySize.')) return `Qty (${clean.slice('quantityBySize.'.length)})`;
          if (clean === 'baseSizeValue') return 'Base size';
          if (clean === 'tolerancePlus') return 'Tol +';
          if (clean === 'toleranceMinus') return 'Tol -';
          return clean.replaceAll('_', ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
        };
        const formatChangelogVal = (val: string | number | null, unit?: string, emptyFallback = 'None'): string => {
          if (val === null || val === '') return emptyFallback;
          return unit ? `${val} ${unit}` : String(val);
        };

        if (report.isIdenticalTechnicalContent) {
          blocks.push({
            kind: 'warning_box',
            title: `Automated Technical Changelog (${preparePdfText(baselineLabel)} -> ${preparePdfText(targetLabel)})`,
            items: [
              `No technical fields changed between ${preparePdfText(baselineLabel)} and ${preparePdfText(targetLabel)}.`,
            ],
          });
        } else {
          const unitMismatchEntries = report.changes.filter((entry) => Boolean(entry.unitMismatchWarning));
          if (unitMismatchEntries.length > 0) {
            blocks.push({
              kind: 'warning_box',
              title: `Unit Mismatch Warning (${unitMismatchEntries.length} ${unitMismatchEntries.length === 1 ? 'field' : 'fields'})`,
              items: unitMismatchEntries.slice(0, 10).map((entry) => {
                const itemTag = entry.entityCode ? `${entry.entityCode} ${entry.entityLabel}` : entry.entityLabel;
                return preparePdfText(
                  `${itemTag} (${formatChangelogField(entry.fieldPath)}): ${entry.unitMismatchWarning ?? 'Unit changed.'}`,
                );
              }),
            });
          }

          blocks.push({
            kind: 'table',
            tableTitle: `Automated Technical Changelog (${preparePdfText(baselineLabel)} -> ${preparePdfText(targetLabel)})`,
            tableSubtitle: `${report.summaryCounts.totalChanges} ${report.summaryCounts.totalChanges === 1 ? 'change' : 'changes'} (${report.summaryCounts.added} added, ${report.summaryCounts.modified} modified, ${report.summaryCounts.removed} removed)`,
            columns: [
              { key: 'section', header: 'Section', widthPt: contentWidthPt * 0.12, align: 'left', isMonospace: true },
              { key: 'item', header: 'Item', widthPt: contentWidthPt * 0.22, align: 'left', isRowHeader: true },
              { key: 'field', header: 'Field', widthPt: contentWidthPt * 0.2, align: 'left' },
              {
                key: 'was',
                header: 'Previous Value',
                widthPt: contentWidthPt * 0.22,
                align: 'left',
                isMonospace: true,
              },
              { key: 'now', header: 'New Value', widthPt: contentWidthPt * 0.24, align: 'left', isMonospace: true },
            ],
            rows: report.changes.map((entry) => {
              const itemText = entry.entityCode
                ? `${entry.entityCode} · ${entry.entityLabel}`
                : entry.entityLabel || entry.entityId;
              const prevText = formatChangelogVal(entry.previousValue, entry.previousUnit, 'None');
              const baseNewText =
                entry.changeKind === 'removed'
                  ? 'Removed'
                  : formatChangelogVal(entry.currentValue, entry.currentUnit, 'None');
              const newText = entry.unitMismatchWarning
                ? `${baseNewText} [UNIT WARNING: ${entry.unitMismatchWarning}]`
                : baseNewText;
              return {
                section: changelogSectionLabel[entry.section] ?? entry.section.toUpperCase(),
                item: preparePdfText(itemText),
                field: preparePdfText(formatChangelogField(entry.fieldPath)),
                was: preparePdfText(prevText),
                now: preparePdfText(newText),
              };
            }),
          });
        }
      }

      if (submissions.length > 0) {
        blocks.push({
          kind: 'table',
          tableTitle: `Immutable Submission & Staff Review Records (${submissions.length})`,
          columns: [
            { key: 'id', header: 'Submission ID', widthPt: contentWidthPt * 0.18, align: 'left', isMonospace: true },
            { key: 'rev', header: 'Submitted Rev', widthPt: contentWidthPt * 0.12, align: 'center', isMonospace: true },
            { key: 'by', header: 'Submitted By / Date', widthPt: contentWidthPt * 0.22, align: 'left' },
            {
              key: 'status',
              header: 'Review Status',
              widthPt: contentWidthPt * 0.18,
              align: 'left',
              isMonospace: true,
            },
            { key: 'notes', header: 'Customer & Reviewer Notes', widthPt: contentWidthPt * 0.3, align: 'left' },
          ],
          rows: submissions.map((s) => ({
            id: preparePdfText(s.id),
            rev: `Rev #${s.submittedRevision}`,
            by: preparePdfText(`${s.submittedByName} (${s.submittedAt.slice(0, 10)})`),
            status: preparePdfText(s.reviewStatus.toUpperCase()),
            notes: preparePdfText(
              [
                s.customerNotes ? `Customer: ${s.customerNotes}` : '',
                ...(s.feedbackEntries ?? []).map((f) => `Staff (${f.decision}): ${f.summaryNotes}`),
              ]
                .filter(Boolean)
                .join(' | ') || '—',
            ),
          })),
        });
      }
    } else if (secId === 'custom_sections') {
      if (project.customSections.length === 0) {
        blocks.push({
          kind: 'warning_box',
          title: 'No Customer-Defined Custom Sections',
          items: ['No additional customer-defined sections are present in this project.'],
        });
      } else {
        for (const cs of project.customSections) {
          const isSupplierNoteTable =
            cs.id === IMPORTED_EXTRA_FIELDS_SECTION_ID &&
            cs.fields.length > 0 &&
            cs.fields.every((field) => ['text', 'notes'].includes(field.fieldType));
          if (isSupplierNoteTable) {
            blocks.push({
              kind: 'table',
              tableTitle: 'Imported supplier notes',
              tableSubtitle: cs.description,
              columns: [
                {
                  key: 'field',
                  header: 'Extra field',
                  widthPt: contentWidthPt * 0.34,
                  align: 'left',
                  isRowHeader: true,
                },
                { key: 'value', header: 'Supplier detail', widthPt: contentWidthPt * 0.66, align: 'left' },
              ],
              rows: cs.fields.map((field) => ({
                field: preparePdfText(field.label),
                value: preparePdfText(formatTraceableStringForPdf(field.value, config.includeProvenanceIndicators)),
              })),
            });
          }
          const kvItems: Array<{ label: string; value: string; isMonospace?: boolean }> = [];
          for (const field of isSupplierNoteTable ? [] : cs.fields) {
            const valStr = formatTraceableStringForPdf(field.value, config.includeProvenanceIndicators);
            const withUnit = field.unit ? `${valStr} ${field.unit}` : valStr;
            kvItems.push({
              label: preparePdfText(`${field.label} (${field.fieldType})`),
              value: preparePdfText(withUnit),
              isMonospace: field.fieldType === 'number' || field.fieldType === 'unit_measure',
            });

            if (
              field.fieldType === 'table' &&
              field.tableColumns &&
              field.tableColumns.length > 0 &&
              field.tableRows &&
              field.tableRows.length > 0
            ) {
              const colW = contentWidthPt / field.tableColumns.length;
              blocks.push({
                kind: 'table',
                tableTitle: `${preparePdfText(cs.title)} — ${preparePdfText(field.label)}`,
                columns: field.tableColumns.map((colName) => ({
                  key: colName,
                  header: preparePdfText(colName),
                  widthPt: colW,
                  align: 'left',
                })),
                rows: field.tableRows.map((tr) => {
                  const out: Record<string, string> = {};
                  for (const colName of field.tableColumns ?? []) {
                    out[colName] = preparePdfText(tr[colName] ?? '—');
                  }
                  return out;
                }),
              });
            }
          }

          // Preserve any unknown custom properties attached via z.looseObject() (Prompt 08 §6.N)
          const knownSectionKeys = new Set(['id', 'title', 'description', 'sortOrder', 'fields']);
          for (const [k, v] of Object.entries(cs)) {
            if (!knownSectionKeys.has(k) && v !== undefined) {
              kvItems.push({
                label: preparePdfText(`Custom Property: ${k}`),
                value: preparePdfText(typeof v === 'object' ? JSON.stringify(v) : String(v)),
                isMonospace: true,
              });
            }
          }

          if (kvItems.length > 0) {
            blocks.push({
              kind: 'key_value_grid',
              title: preparePdfText(`${cs.title}${cs.description ? ` — ${cs.description}` : ''}`),
              columnsCount: 2,
              items: kvItems,
            });
          }
        }
      }
    }

    sections.push({
      sectionId: secId,
      sectionCode: catalogMeta.code,
      stepName: pdfSectionStepName(secId),
      sectionTitle: catalogMeta.title,
      sectionSubtitle: catalogMeta.subtitle,
      preferredOrientation: orientation,
      blocks,
    });
  }

  return {
    schemaVersion: CURRENT_PDF_CONFIG_SCHEMA_VERSION,
    engineVersion: PDF_PUBLISHING_ENGINE_VERSION,
    generatedAt: snapshot.capturedAt,
    projectId: project.id,
    projectUpdatedAt: project.updatedAt,
    styleCode: preparePdfText(project.style.styleCode),
    styleName: preparePdfText(project.style.styleName),
    categoryId: project.style.categoryId,
    revisionNumber: project.revisionNumber,
    revisionLabel: preparePdfText(project.revisionLabel),
    submissionSequence: snapshot.submissionSequence,
    sourceType: snapshot.sourceType,
    sourceReferenceId: snapshot.sourceReferenceId,
    documentStatusLabel: snapshot.documentStatusLabel,
    statusJustification: preparePdfText(snapshot.statusJustification),
    isDraftOrUnapproved: snapshot.isDraftOrUnapproved,
    effectiveWatermarkText,
    brandingHeaderTitle,
    brandingSubtitle,
    confidentialityLabel: preparePdfText(config.confidentialityLabel),
    paperSize: config.paperSize,
    orientationMode: config.orientationMode,
    tableDensity: config.tableDensity,
    sectionEvaluations,
    warnings,
    warningSummary,
    brokenCalloutLinks,
    sections,
  };
}

// ============================================================================
// 6. DETERMINISTIC MULTIPAGE PDF RENDERER (Prompt 08 §§8–13, 23)
// ============================================================================

export interface RenderedPdfDocumentResult {
  pdfBytes: Uint8Array;
  fileSha256Hex: string;
  fileSizeBytes: number;
  pageCount: number;
  pageSummaries: Array<{
    pageNumber: number;
    orientation: PdfPageOrientation;
    widthPt: number;
    heightPt: number;
    sectionIds: PdfSectionId[];
    sectionTitles: string[];
  }>;
  layoutModel: PdfDocumentLayoutModel;
  tableHeaderLabels: Record<string, string>;
  renderDurationMs: number;
}

function wrapTextToLines(text: string, font: PDFFont, fontSize: number, maxWidthPt: number): string[] {
  const cleaned = preparePdfText(text);
  if (!cleaned) return ['—'];
  const words = cleaned.split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';

  const pushLongWordChunks = (word: string) => {
    let chunk = '';
    for (const ch of word) {
      const candidate = chunk + ch;
      if (measurePdfText(font, candidate, fontSize) > maxWidthPt && chunk.length > 0) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = candidate;
      }
    }
    if (chunk) {
      currentLine = chunk;
    }
  };

  for (const word of words) {
    if (!currentLine) {
      if (measurePdfText(font, word, fontSize) <= maxWidthPt) {
        currentLine = word;
      } else {
        pushLongWordChunks(word);
      }
    } else {
      const candidate = `${currentLine} ${word}`;
      if (measurePdfText(font, candidate, fontSize) <= maxWidthPt) {
        currentLine = candidate;
      } else {
        lines.push(currentLine);
        currentLine = '';
        if (measurePdfText(font, word, fontSize) <= maxWidthPt) {
          currentLine = word;
        } else {
          pushLongWordChunks(word);
        }
      }
    }
  }
  if (currentLine) {
    lines.push(currentLine);
  }
  return lines.length > 0 ? lines : ['—'];
}

function fitSingleLineToWidth(text: string, font: PDFFont, size: number, maxWidthPt: number): string {
  const clean = preparePdfText(text);
  if (measurePdfText(font, clean, size) <= maxWidthPt) return clean;
  let out = clean;
  while (out.length > 4 && measurePdfText(font, `${out}...`, size) > maxWidthPt) {
    out = out.slice(0, -1);
  }
  return `${out}...`;
}

interface PdfResolvedBinaryAsset {
  assetId: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface PdfResolvedBinaryAssets {
  customerLogo?: PdfResolvedBinaryAsset | null;
  /** Pre-authorized section media assets keyed by assetId (photos, swatches, artwork, labels, samples). */
  embeddedAssets?: Record<string, PdfResolvedBinaryAsset>;
  /** Optional RUN APPAREL Staff Factory-Engineering Overlay merged cleanly without mutating customer snapshots. */
  factoryOverlay?: FactoryEngineeringOverlay | null;
  /** Optional live revision verification URL rendered as a crisp Factory-Floor QR code on the cover page. */
  verificationQrUrl?: string | null;
  /** Optional workspace-level licensed ISO 3758 care symbol pack override. */
  careSymbolPack?: WorkspaceCareSymbolPack | null;
}

export async function renderTechPackPdfDocument(
  snapshot: CapturedExportSourceSnapshot,
  config: PdfDocumentConfiguration,
  actorDisplayName = 'Authorized User',
  resolvedAssets?: PdfResolvedBinaryAssets,
): Promise<RenderedPdfDocumentResult> {
  const effectiveSnapshot: CapturedExportSourceSnapshot = resolvedAssets?.factoryOverlay
    ? {
        ...snapshot,
        project: mergeFactoryOverlayIntoProject(snapshot.project, resolvedAssets.factoryOverlay),
      }
    : snapshot;
  requireValidProjectDimensions(effectiveSnapshot.project);
  const startMs = performance.now();
  const layoutModel = buildTypedDocumentLayoutModel(
    effectiveSnapshot,
    config,
    actorDisplayName,
    resolvedAssets?.careSymbolPack,
  );

  const pdfDoc = await PDFDocument.create();
  const tags = beginPdfStructure(pdfDoc);

  const includesMeasurementTable = layoutModel.sections.some(
    (section) => section.sectionId === 'measurements' && section.blocks.some((block) => block.kind === 'table'),
  );

  // Optional authorized branding logo embedding (PNG / JPEG only; strictly pre-authorized by server)
  let embeddedLogoImage: PDFImage | null = null;
  if (resolvedAssets?.customerLogo && resolvedAssets.customerLogo.bytes.byteLength > 0) {
    try {
      const mime = resolvedAssets.customerLogo.mimeType.toLowerCase();
      if (mime === 'image/png') {
        embeddedLogoImage = await pdfDoc.embedPng(resolvedAssets.customerLogo.bytes);
      } else if (mime === 'image/jpeg' || mime === 'image/jpg') {
        embeddedLogoImage = await pdfDoc.embedJpg(resolvedAssets.customerLogo.bytes);
      }
    } catch {
      embeddedLogoImage = null;
    }
  }

  // Populate standard PDF catalog metadata (Prompt 08 §23)
  const subTag = layoutModel.submissionSequence != null ? ` · SUB #${layoutModel.submissionSequence}` : '';
  const docTitle = `${layoutModel.styleCode} — ${layoutModel.styleName} (${layoutModel.revisionLabel}${subTag} · ${layoutModel.documentStatusLabel})`;
  pdfDoc.setTitle(docTitle);
  pdfDoc.setAuthor(
    config.brandingMode === 'customer_brand' && config.customBrandName.trim()
      ? preparePdfText(config.customBrandName)
      : 'RUN APPAREL Tech Pack Studio',
  );
  pdfDoc.setSubject(
    `Manufacturing Tech Pack Specification · Style ${layoutModel.styleCode} · ${layoutModel.revisionLabel}${subTag} · Status: ${layoutModel.documentStatusLabel}`,
  );
  pdfDoc.setCreator(`RUN APPAREL Tech Pack Studio (${PDF_PUBLISHING_ENGINE_VERSION})`);
  pdfDoc.setProducer(`RUN APPAREL PDF Publisher (${PDF_PUBLISHING_ENGINE_VERSION} / pdf-lib)`);
  pdfDoc.setKeywords([
    layoutModel.styleCode,
    layoutModel.categoryId,
    layoutModel.revisionLabel,
    layoutModel.documentStatusLabel,
    'Tech Pack',
    'Manufacturing Specification',
  ]);
  const creationDate = new Date(layoutModel.generatedAt);
  pdfDoc.setCreationDate(Number.isNaN(creationDate.getTime()) ? new Date() : creationDate);
  pdfDoc.setModificationDate(Number.isNaN(creationDate.getTime()) ? new Date() : creationDate);

  // Embed Paper & Ink brand static OFL TrueType fonts (Archivo, Instrument Serif, IBM Plex Mono)
  // while preserving NotoSansArabic RTL + NotoSansSC/JP/KR fallback coverage via installPdfLanguageFonts.
  const fontSansRegular = await embedPdfBodyFont(pdfDoc, 'Archivo-Regular');
  const fontSansBold = await embedPdfBodyFont(pdfDoc, 'Archivo-Bold');
  const fontSerifDisplay = await embedPdfBodyFont(pdfDoc, 'InstrumentSerif-Regular');
  const fontMonoRegular = await embedPdfBodyFont(pdfDoc, 'IBMPlexMono-Regular');
  const fontMonoBold = await embedPdfBodyFont(pdfDoc, 'IBMPlexMono-Bold');
  await installPdfLanguageFonts(
    pdfDoc,
    [fontSansRegular, fontSansBold, fontSerifDisplay, fontMonoRegular, fontMonoBold],
    { layoutModel, config },
    config.eastAsianLocale,
  );

  // Cache embedded raster images by assetId so repeated references never bloat PDF file size
  const embeddedRasterCache = new Map<string, PDFImage | null>();
  const resolveEmbeddedRaster = async (assetId: string): Promise<PDFImage | null> => {
    if (embeddedRasterCache.has(assetId)) return embeddedRasterCache.get(assetId) ?? null;
    const bin = resolvedAssets?.embeddedAssets?.[assetId];
    if (!bin || bin.bytes.byteLength === 0) {
      embeddedRasterCache.set(assetId, null);
      return null;
    }
    const mime = bin.mimeType.toLowerCase();
    try {
      let img: PDFImage | null = null;
      if (mime === 'image/png') {
        img = await pdfDoc.embedPng(bin.bytes);
      } else if (mime === 'image/jpeg' || mime === 'image/jpg') {
        img = await pdfDoc.embedJpg(bin.bytes);
      }
      embeddedRasterCache.set(assetId, img);
      return img;
    } catch {
      embeddedRasterCache.set(assetId, null);
      return null;
    }
  };

  const densityConfig = {
    compact: { bodyFontSize: 7.5, headerFontSize: 8.0, rowPadY: 3.5, lineGap: 2.0 },
    standard: { bodyFontSize: 8.2, headerFontSize: 8.5, rowPadY: 4.5, lineGap: 2.5 },
    comfortable: { bodyFontSize: 9.0, headerFontSize: 9.2, rowPadY: 6.0, lineGap: 3.0 },
  }[config.tableDensity];

  const trackedPages: Array<{
    page: PDFPage;
    orientation: PdfPageOrientation;
    widthPt: number;
    heightPt: number;
    contentWidthPt: number;
    contentTopY: number;
    contentBottomY: number;
    sectionIds: PdfSectionId[];
    sectionTitles: string[];
  }> = [];

  const paperColor = rgb(250 / 255, 249 / 255, 246 / 255); // Paper & Ink #FAF9F6
  const inkBannerColor = rgb(29 / 255, 31 / 255, 26 / 255); // Paper & Ink #1D1F1A
  const voltAccentColor = rgb(205 / 255, 243 / 255, 69 / 255); // Paper & Ink #CDF345
  const secondaryText = rgb(0.42, 0.41, 0.38);
  const sectionFirstPageMap = new Map<PdfSectionId, number>();
  let tableCount = 0;
  const tableHeaderLabels: Record<string, string> = {};
  const sectionBannerHeight = 28;
  const sectionBannerGap = 12;

  /** Draws a section's title band from `topY` down and returns the cursor below it. */
  const drawSectionBanner = (
    page: PDFPage,
    contentWidthPt: number,
    topY: number,
    sec: PdfLogicalSectionModel,
    isContinuation: boolean,
  ) => {
    const bannerHeight = sectionBannerHeight;
    markPdfDecoration(page, () => {
      page.drawRectangle({
        x: PAGE_MARGIN_PT,
        y: topY - bannerHeight,
        width: contentWidthPt,
        height: bannerHeight,
        color: inkBannerColor,
      });
      // Crisp Paper & Ink Volt hairline accent at bottom edge of section banner
      page.drawRectangle({
        x: PAGE_MARGIN_PT,
        y: topY - bannerHeight,
        width: contentWidthPt,
        height: 2,
        color: voltAccentColor,
      });
    });

    const bannerTitle = isContinuation
      ? `${sec.sectionCode} · ${sec.sectionTitle.toUpperCase()} (CONTINUED)`
      : `${sec.sectionCode} · ${sec.sectionTitle.toUpperCase()}`;

    drawPdfText(page, preparePdfText(bannerTitle), {
      // Sections are peers (PDF/UA allows several H1s); their sub-headings are H2.
      role: isContinuation ? 'Artifact' : 'H1',
      x: PAGE_MARGIN_PT + 10,
      y: topY - 12,
      size: 9.5,
      font: fontSansBold,
      color: rgb(0.98, 0.97, 0.95),
    });

    drawPdfText(page, preparePdfText(sec.sectionSubtitle), {
      role: isContinuation ? 'Artifact' : 'P',
      x: PAGE_MARGIN_PT + 10,
      y: topY - 23,
      size: 7.2,
      font: fontSansRegular,
      color: rgb(0.82, 0.79, 0.75),
    });

    return topY - bannerHeight - sectionBannerGap;
  };

  const createNewPage = (orientation: PdfPageOrientation, sec: PdfLogicalSectionModel, isContinuation = false) => {
    const geom = getPageDimensionsPt(config.paperSize, orientation);
    const page = pdfDoc.addPage([geom.widthPt, geom.heightPt]);

    // Paper & Ink warm ivory background tint (#FAF9F6)
    markPdfDecoration(page, () =>
      page.drawRectangle({
        x: 0,
        y: 0,
        width: geom.widthPt,
        height: geom.heightPt,
        color: paperColor,
      }),
    );

    const pageIndex = trackedPages.length + 1;
    if (!sectionFirstPageMap.has(sec.sectionId)) {
      sectionFirstPageMap.set(sec.sectionId, pageIndex);
    }

    trackedPages.push({
      page,
      orientation,
      ...geom,
      sectionIds: [sec.sectionId],
      sectionTitles: [sec.sectionTitle],
    });

    let cursorY = drawSectionBanner(page, geom.contentWidthPt, geom.contentTopY, sec, isContinuation);
    if (pageIndex === 1 && layoutModel.effectiveWatermarkText) {
      drawPdfText(page, layoutModel.effectiveWatermarkText, {
        x: PAGE_MARGIN_PT,
        y: cursorY - 5,
        size: 9,
        font: fontSansBold,
        color: rgb(0.5, 0.21, 0.04),
      });
      cursorY -= 18;
    }
    return { tracked: trackedPages[trackedPages.length - 1], cursorY };
  };

  const tocPageStampSlots: Array<{
    page: PDFPage;
    colX: number;
    colWidth: number;
    textY: number;
    sectionId: PdfSectionId;
    tag: PdfStructureElement;
  }> = [];

  // Compact sample-room pack: a section may start on the previous page when that page has the
  // same orientation and at least 310 pt (about 11 cm) left. The cover and drawings keep their own pages.
  const useCompactLayout = config.presetId === 'compact_sample_room';
  const COMPACT_SHARE_MIN_SPACE_PT = 310;
  let previousSectionEnd: number | undefined;

  // Render each section deterministically
  for (const sec of layoutModel.sections) {
    tags.enter('Sect');
    const previous = trackedPages.at(-1);
    const shareTarget =
      useCompactLayout &&
      previous !== undefined &&
      previousSectionEnd !== undefined &&
      previous.orientation === sec.preferredOrientation &&
      !previous.sectionIds.includes('drawings') &&
      !previous.sectionIds.includes('cover') &&
      sec.sectionId !== 'drawings' &&
      previousSectionEnd - previous.contentBottomY >= COMPACT_SHARE_MIN_SPACE_PT
        ? { tracked: previous, sectionEnd: previousSectionEnd }
        : null;
    let { tracked, cursorY } = shareTarget
      ? {
          tracked: shareTarget.tracked,
          cursorY: drawSectionBanner(
            shareTarget.tracked.page,
            shareTarget.tracked.contentWidthPt,
            shareTarget.sectionEnd - 14,
            sec,
            false,
          ),
        }
      : createNewPage(sec.preferredOrientation, sec, false);
    if (shareTarget) {
      tracked.sectionIds.push(sec.sectionId);
      tracked.sectionTitles.push(sec.sectionTitle);
      if (!sectionFirstPageMap.has(sec.sectionId)) sectionFirstPageMap.set(sec.sectionId, trackedPages.length);
    }

    // On Cover Page, embed authorized customer brand logo banner if provided
    if (sec.sectionId === 'cover' && embeddedLogoImage) {
      const logoMaxW = 120;
      const logoMaxH = 34;
      const dims = embeddedLogoImage.scaleToFit(logoMaxW, logoMaxH);
      const boxH = Math.max(dims.height + 12, 38);
      markPdfDecoration(tracked.page, () =>
        tracked.page.drawRectangle({
          x: PAGE_MARGIN_PT,
          y: cursorY - boxH,
          width: tracked.contentWidthPt,
          height: boxH,
          color: rgb(1, 1, 1),
          borderColor: rgb(0.84, 0.82, 0.78),
          borderWidth: 0.6,
        }),
      );
      tags.startFigure(tracked.page, `${config.customBrandName.trim() || layoutModel.brandingHeaderTitle} logo`);
      tracked.page.drawImage(embeddedLogoImage, {
        x: PAGE_MARGIN_PT + 10,
        y: cursorY - boxH + (boxH - dims.height) / 2,
        width: dims.width,
        height: dims.height,
      });
      tags.endFigure(tracked.page);
      drawPdfText(
        tracked.page,
        preparePdfText(`${config.customBrandName.trim() || layoutModel.brandingHeaderTitle} · Authorized Brand Mark`),
        {
          x: PAGE_MARGIN_PT + dims.width + 20,
          y: cursorY - boxH / 2 + 2,
          size: 8.5,
          font: fontSansBold,
          color: rgb(0.15, 0.14, 0.13),
        },
      );
      drawPdfText(
        tracked.page,
        preparePdfText(
          `Asset: ${sanitizeProvenanceFilename(resolvedAssets?.customerLogo?.fileName)} · Tenant Verified`,
        ),
        {
          x: PAGE_MARGIN_PT + dims.width + 20,
          y: cursorY - boxH / 2 - 9,
          size: 6.8,
          font: fontMonoRegular,
          color: rgb(0.45, 0.42, 0.38),
        },
      );
      cursorY -= boxH + 10;
    }

    // On Cover Page, stamp crisp vector Factory-Floor QR code linking to live revision verification
    if (sec.sectionId === 'cover' && resolvedAssets?.verificationQrUrl) {
      const qrUrl = resolvedAssets.verificationQrUrl.trim();
      if (qrUrl) {
        try {
          const qr = QRCode.create(qrUrl, { errorCorrectionLevel: 'M' });
          const size = qr.modules.size;
          const qrBoxPt = 48;
          const modulePt = qrBoxPt / size;
          const bandH = 58;
          const bandY = cursorY - bandH;
          markPdfDecoration(tracked.page, () => {
            tracked.page.drawRectangle({
              x: PAGE_MARGIN_PT,
              y: bandY,
              width: tracked.contentWidthPt,
              height: bandH,
              color: rgb(1, 1, 1),
              borderColor: rgb(0.84, 0.82, 0.78),
              borderWidth: 0.6,
            });
            const qrStartX = PAGE_MARGIN_PT + 8;
            const qrTopY = bandY + bandH - 5;
            for (let row = 0; row < size; row += 1) {
              for (let col = 0; col < size; col += 1) {
                if (qr.modules.get(row, col)) {
                  tracked.page.drawRectangle({
                    x: qrStartX + col * modulePt,
                    y: qrTopY - (row + 1) * modulePt,
                    width: modulePt + 0.1,
                    height: modulePt + 0.1,
                    color: inkBannerColor,
                  });
                }
              }
            }
          });
          drawPdfText(tracked.page, preparePdfText('FACTORY-FLOOR VERIFICATION · SCAN TO VERIFY LIVE REVISION'), {
            x: PAGE_MARGIN_PT + qrBoxPt + 18,
            y: bandY + bandH - 18,
            size: 7.8,
            font: fontSansBold,
            color: inkBannerColor,
          });
          drawPdfText(
            tracked.page,
            preparePdfText(
              `${layoutModel.styleCode} · ${layoutModel.revisionLabel} (${layoutModel.documentStatusLabel})`,
            ),
            {
              x: PAGE_MARGIN_PT + qrBoxPt + 18,
              y: bandY + bandH - 31,
              size: 7.5,
              font: fontMonoRegular,
              color: rgb(0.28, 0.27, 0.25),
            },
          );
          drawPdfText(
            tracked.page,
            fitSingleLineToWidth(preparePdfText(qrUrl), fontMonoRegular, 6.8, tracked.contentWidthPt - qrBoxPt - 28),
            {
              x: PAGE_MARGIN_PT + qrBoxPt + 18,
              y: bandY + bandH - 44,
              size: 6.8,
              font: fontMonoRegular,
              color: secondaryText,
            },
          );
          cursorY -= bandH + 10;
        } catch {
          // Non-fatal: skip QR stamp if URL cannot be encoded
        }
      }
    }

    // If Cover section and Table of Contents is enabled, inject a TOC block with exact Pass-2 Page # stamping
    const blocksToRender: PdfSectionContentBlock[] = [...sec.blocks];
    if (sec.sectionId === 'cover' && config.includeTableOfContents) {
      blocksToRender.push({
        kind: 'table',
        tableTitle: 'Included Tech-Pack Document Sections (Table of Contents)',
        tableSubtitle: 'Exact starting page numbers are stamped automatically after full multipage layout resolution.',
        columns: [
          { key: 'code', header: 'Sec Code', widthPt: tracked.contentWidthPt * 0.1, align: 'left', isMonospace: true },
          { key: 'step', header: 'Step', widthPt: tracked.contentWidthPt * 0.22, align: 'left' },
          { key: 'title', header: 'Section Title', widthPt: tracked.contentWidthPt * 0.28, align: 'left' },
          {
            key: 'orientation',
            header: 'Page Layout',
            widthPt: tracked.contentWidthPt * 0.14,
            align: 'center',
            isMonospace: true,
          },
          { key: 'summary', header: 'Content Scope', widthPt: tracked.contentWidthPt * 0.18, align: 'left' },
          { key: 'pageNum', header: 'Page', widthPt: tracked.contentWidthPt * 0.08, align: 'right', isMonospace: true },
        ],
        rows: layoutModel.sections.map((s) => ({
          code: s.sectionCode,
          step: s.stepName,
          title: s.sectionTitle,
          orientation: `${config.paperSize} ${s.preferredOrientation.toUpperCase()}`,
          summary: s.sectionSubtitle,
          pageNum: `__TOC_PAGE_${s.sectionId}__`,
        })),
      });
    }

    for (const block of blocksToRender) {
      if (block.kind === 'key_value_grid') {
        const colsCount = block.columnsCount;
        const colWidth = tracked.contentWidthPt / colsCount;
        const rowsNeeded = Math.ceil(block.items.length / colsCount);

        if (block.title) {
          if (cursorY - 24 < tracked.contentBottomY) {
            ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
          }
          drawPdfText(tracked.page, preparePdfText(block.title), {
            role: 'H2',
            x: PAGE_MARGIN_PT,
            y: cursorY - 10,
            size: 9.5,
            font: fontSerifDisplay,
            color: rgb(0.11, 0.1, 0.09),
          });
          cursorY -= 16;
        }

        for (let r = 0; r < rowsNeeded; r++) {
          const rowItems = block.items.slice(r * colsCount, (r + 1) * colsCount);
          // Measure wrapped height for this grid row
          let maxValLines = 1;
          const wrappedPerCell = rowItems.map((item) => {
            const valFont = item.isMonospace ? fontMonoRegular : fontSansRegular;
            const lines = wrapTextToLines(item.value, valFont, 8.2, colWidth - 14);
            if (lines.length > maxValLines) maxValLines = lines.length;
            return { item, lines, valFont };
          });

          const cellHeight = 16 + maxValLines * 10.5 + 6;
          if (cursorY - cellHeight < tracked.contentBottomY) {
            ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
          }

          wrappedPerCell.forEach((cell, cIdx) => {
            const cellX = PAGE_MARGIN_PT + cIdx * colWidth;
            markPdfDecoration(tracked.page, () =>
              tracked.page.drawRectangle({
                x: cellX,
                y: cursorY - cellHeight,
                width: colWidth,
                height: cellHeight,
                color: rgb(1, 1, 1),
                borderColor: rgb(0.84, 0.82, 0.78),
                borderWidth: 0.6,
              }),
            );

            tags.enter('P');
            drawPdfText(tracked.page, preparePdfText(cell.item.label.toUpperCase()), {
              x: cellX + 6,
              y: cursorY - 10,
              size: 6.8,
              font: fontSansBold,
              color: rgb(0.45, 0.42, 0.38),
            });

            cell.lines.forEach((ln, lIdx) => {
              drawPdfText(tracked.page, ln, {
                x: cellX + 6,
                y: cursorY - 21 - lIdx * 10.5,
                size: 8.2,
                font: cell.valFont,
                color: rgb(0.11, 0.1, 0.09),
              });
            });
            tags.leave();
          });

          cursorY -= cellHeight;
        }
        cursorY -= 10;
      } else if (block.kind === 'warning_box') {
        // Tagged as a list (Matterhorn 16-003): the bullet is the label and the text, indented after it, the body.
        const bulletIndent = 8;
        const wrappedItems = block.items.map((item) =>
          wrapTextToLines(item, fontSansRegular, 7.8, tracked.contentWidthPt - 20 - bulletIndent),
        );
        const listTag = tags.group('L');
        const lineHeight = 10;
        const boxPadding = 28;
        const lineCapacity = (top: number) => Math.floor((top - tracked.contentBottomY - boxPadding) / lineHeight);
        const fullPageCapacity = lineCapacity(tracked.contentTopY - sectionBannerHeight - sectionBannerGap);
        const itemTags: Array<{ body: PdfStructureElement }> = [];
        let itemIndex = 0;
        let lineOffset = 0;
        let isContinuation = false;
        while (itemIndex < wrappedItems.length) {
          const nextItemLength = wrappedItems[itemIndex].length - lineOffset;
          if (lineCapacity(cursorY) < Math.min(nextItemLength, fullPageCapacity)) {
            ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
          }
          let space = lineCapacity(cursorY);
          const segments: Array<{ index: number; lines: string[] }> = [];
          while (space > 0 && itemIndex < wrappedItems.length) {
            const lines = wrappedItems[itemIndex];
            const linesLeft = lines.length - lineOffset;
            if (linesLeft > space && linesLeft <= fullPageCapacity) break;
            const used = Math.min(linesLeft, space);
            segments.push({ index: itemIndex, lines: lines.slice(lineOffset, lineOffset + used) });
            space -= used;
            lineOffset += used;
            if (lineOffset === lines.length) {
              itemIndex++;
              lineOffset = 0;
            }
          }
          const boxHeight = boxPadding + (lineCapacity(cursorY) - space) * lineHeight;
          markPdfDecoration(tracked.page, () =>
            tracked.page.drawRectangle({
              x: PAGE_MARGIN_PT,
              y: cursorY - boxHeight,
              width: tracked.contentWidthPt,
              height: boxHeight,
              color: rgb(0.995, 0.965, 0.91),
              borderColor: rgb(0.85, 0.55, 0.15),
              borderWidth: 0.8,
            }),
          );
          drawPdfText(tracked.page, isContinuation ? `${block.title} (continued)` : block.title, {
            role: isContinuation ? 'Artifact' : 'H2',
            x: PAGE_MARGIN_PT + 8,
            y: cursorY - 12,
            size: 8.5,
            font: fontSansBold,
            color: rgb(0.55, 0.28, 0.04),
          });
          let itemY = cursorY - 24;
          for (const segment of segments) {
            let item = itemTags[segment.index];
            if (!item) {
              const listItem = tags.child(listTag, 'LI');
              drawPdfText(tracked.page, '•', {
                parentTag: tags.child(listItem, 'Lbl'),
                x: PAGE_MARGIN_PT + 10,
                y: itemY,
                size: 7.8,
                font: fontSansRegular,
                color: rgb(0.35, 0.2, 0.05),
              });
              item = itemTags[segment.index] = { body: tags.child(listItem, 'LBody') };
            }
            for (const line of segment.lines) {
              drawPdfText(tracked.page, line, {
                parentTag: item.body,
                x: PAGE_MARGIN_PT + 10 + bulletIndent,
                y: itemY,
                size: 7.8,
                font: fontSansRegular,
                color: rgb(0.35, 0.2, 0.05),
              });
              itemY -= lineHeight;
            }
          }
          cursorY -= boxHeight + 10;
          isContinuation = true;
        }
      } else if (block.kind === 'drawing_panel') {
        const rd = block.drawing;
        const panelHeight = 265;
        const noteCount = rd.calloutLegends.length;
        const labels = rd.vectorPrimitives
          .filter((primitive) => primitive.kind === 'text')
          .map((primitive) => preparePdfText(primitive.textValue))
          .filter(Boolean);
        const labelFontSize = 9;
        const labelLineHeight = 12;
        const labelText = [
          ...(labels.length ? [`Drawing labels · ${labels.join(' · ')}`] : []),
          ...(noteCount && block.notesInDrawingsSection
            ? ['Find the numbered notes in Technical Flat Drawings & Callout Legends.']
            : []),
        ];
        const labelLines = labelText.flatMap((text) =>
          wrapTextToLines(text, fontSansRegular, labelFontSize, tracked.contentWidthPt - 16),
        );
        const firstLabelLinesHeight = Math.min(2, labelLines.length) * labelLineHeight;
        if (cursorY - (panelHeight + 16 + firstLabelLinesHeight) < tracked.contentBottomY) {
          ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
        }

        // Drawing Header Bar
        markPdfDecoration(tracked.page, () =>
          tracked.page.drawRectangle({
            x: PAGE_MARGIN_PT,
            y: cursorY - 22,
            width: tracked.contentWidthPt,
            height: 22,
            color: rgb(0.93, 0.91, 0.88),
            borderColor: rgb(0.78, 0.75, 0.71),
            borderWidth: 0.6,
          }),
        );

        const drawingTitle = `${rd.title} · ${rd.viewType} view`;
        const drawingCaption = noteCount
          ? preparePdfText(`${drawingTitle} · ${noteCount} numbered ${noteCount === 1 ? 'note' : 'notes'}`)
          : preparePdfText(drawingTitle);
        const visibleCaption = fitSingleLineToWidth(drawingCaption, fontSansBold, 8.2, tracked.contentWidthPt - 16);
        drawPdfText(tracked.page, visibleCaption, {
          x: PAGE_MARGIN_PT + 8,
          y: cursorY - 14,
          role: 'H2',
          actualText: visibleCaption === drawingCaption ? undefined : drawingCaption,
          size: 8.2,
          font: fontSansBold,
          color: rgb(0.15, 0.14, 0.13),
        });

        const canvasBoxY = cursorY - panelHeight;
        const canvasBoxH = panelHeight - 22;
        markPdfDecoration(tracked.page, () =>
          tracked.page.drawRectangle({
            x: PAGE_MARGIN_PT,
            y: canvasBoxY,
            width: tracked.contentWidthPt,
            height: canvasBoxH,
            color: rgb(1, 1, 1),
            borderColor: rgb(0.78, 0.75, 0.71),
            borderWidth: 0.6,
          }),
        );

        // Compute uniform scale from artboard (e.g. 1000x620) into canvasBox
        const padPt = 14;
        const availW = tracked.contentWidthPt - padPt * 2;
        const availH = canvasBoxH - padPt * 2 - 14;
        const scale = Math.min(availW / rd.artboardWidth, availH / rd.artboardHeight);
        const drawnW = rd.artboardWidth * scale;
        const drawnH = rd.artboardHeight * scale;
        const originX = PAGE_MARGIN_PT + (tracked.contentWidthPt - drawnW) / 2;
        const originTopY = cursorY - 22 - padPt;

        const mapX = (ax: number) =>
          Math.max(PAGE_MARGIN_PT + 2, Math.min(PAGE_MARGIN_PT + tracked.contentWidthPt - 2, originX + ax * scale));
        const mapY = (ay: number) => Math.max(canvasBoxY + 14, Math.min(cursorY - 24, originTopY - ay * scale));

        // Clip vector stream strictly inside the artboard box so curves/strokes never bleed outside (Prompt 08 §12)
        const clipX = PAGE_MARGIN_PT + 1;
        const clipY = canvasBoxY + 13;
        const clipW = tracked.contentWidthPt - 2;
        const clipH = Math.max(10, canvasBoxH - 14);
        tags.startFigure(
          tracked.page,
          `${[
            `${rd.title}, ${rd.viewType} view`,
            ...(includesMeasurementTable ? ['See the measurement table for dimensions'] : []),
            ...(noteCount === 1 && !block.notesInDrawingsSection ? ['One numbered note follows the drawing'] : []),
            ...(noteCount > 1 && !block.notesInDrawingsSection
              ? [`${noteCount} numbered notes follow the drawing`]
              : []),
          ].join('. ')}.`,
        );
        tracked.page.pushOperators(
          pushGraphicsState(),
          moveTo(clipX, clipY),
          lineTo(clipX + clipW, clipY),
          lineTo(clipX + clipW, clipY + clipH),
          lineTo(clipX, clipY + clipH),
          closePath(),
          clip(),
          endPath(),
        );

        // Optional customer-uploaded raster sketch/photo underlay behind vector primitives
        if (rd.backgroundAssetId) {
          const underlayImg = await resolveEmbeddedRaster(rd.backgroundAssetId);
          if (underlayImg) {
            const fit = underlayImg.scaleToFit(drawnW, drawnH);
            tracked.page.drawImage(underlayImg, {
              x: originX + (drawnW - fit.width) / 2,
              y: originTopY - drawnH + (drawnH - fit.height) / 2,
              width: fit.width,
              height: fit.height,
            });
          }
        }

        // Render true vector primitives into the PDF page stream (Prompt 08 §12)
        for (const prim of rd.vectorPrimitives) {
          const strokeRgb = parseHexColorToRgb(prim.strokeColor) ?? { r: 0.11, g: 0.1, b: 0.09 };
          const fillRgb = parseHexColorToRgb(prim.fillColor);
          const scaledStroke = Math.max(0.5, Math.min(3.5, prim.strokeWidth * scale));

          if (prim.kind === 'rect' && prim.width && prim.height) {
            const rx = mapX(prim.x);
            const ry = mapY(prim.y + prim.height);
            const rw = prim.width * scale;
            const rh = prim.height * scale;
            markPdfDecoration(tracked.page, () =>
              tracked.page.drawRectangle({
                x: rx,
                y: ry,
                width: rw,
                height: rh,
                borderColor: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
                borderWidth: scaledStroke,
                color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
                borderDashArray: prim.dashPattern,
              }),
            );
          } else if (prim.kind === 'ellipse' && prim.width && prim.height) {
            const cx = mapX(prim.x + prim.width / 2);
            const cy = mapY(prim.y + prim.height / 2);
            tracked.page.drawEllipse({
              x: cx,
              y: cy,
              xScale: (prim.width * scale) / 2,
              yScale: (prim.height * scale) / 2,
              borderColor: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
              borderWidth: scaledStroke,
              color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
              borderDashArray: prim.dashPattern,
            });
          } else if (prim.kind === 'line' && prim.x2 !== undefined && prim.y2 !== undefined) {
            const { x2, y2 } = prim;
            markPdfDecoration(tracked.page, () =>
              tracked.page.drawLine({
                start: { x: mapX(prim.x), y: mapY(prim.y) },
                end: { x: mapX(x2), y: mapY(y2) },
                color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
                thickness: scaledStroke,
                dashArray: prim.dashPattern,
              }),
            );
          } else if (prim.kind === 'polygon' && prim.points && prim.points.length >= 2) {
            for (let i = 1; i < prim.points.length; i++) {
              const p1 = prim.points[i - 1];
              const p2 = prim.points[i];
              markPdfDecoration(tracked.page, () =>
                tracked.page.drawLine({
                  start: { x: mapX(p1.x), y: mapY(p1.y) },
                  end: { x: mapX(p2.x), y: mapY(p2.y) },
                  color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
                  thickness: scaledStroke,
                  dashArray: prim.dashPattern,
                }),
              );
            }
          } else if (prim.kind === 'svg_path' && prim.svgPathD) {
            try {
              tracked.page.drawSvgPath(prim.svgPathD, {
                x: originX,
                y: originTopY,
                scale,
                borderColor: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
                borderWidth: scaledStroke,
                color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
                borderDashArray: prim.dashPattern,
              });
            } catch {
              // Fallback if an SVG path contains a command unsupported by pdf-lib's parser
            }
          } else if (prim.kind === 'text' && prim.textValue) {
            drawPdfText(tracked.page, preparePdfText(prim.textValue), {
              x: mapX(prim.x),
              y: mapY(prim.y),
              size: Math.max(6.5, Math.min(12, (prim.fontSize ?? 10) * scale * 1.3)),
              font: fontMonoRegular,
              color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
            });
          }
        }

        // Render numbered callout leader lines, elbow shoulders, arrowheads, and pin badges
        for (const leg of rd.calloutLegends) {
          const ax = mapX(leg.anchorX);
          const ay = mapY(leg.anchorY);
          const tx = mapX(leg.targetX);
          const ty = mapY(leg.targetY);
          const badgeColor = leg.isBrokenLink
            ? rgb(0.78, 0.15, 0.15)
            : leg.resolvedTargetType === 'pom'
              ? rgb(0.11, 0.1, 0.09)
              : leg.resolvedTargetType === 'bom'
                ? rgb(0.12, 0.35, 0.24)
                : rgb(0.55, 0.28, 0.05);

          let leaderFromX = ax;
          let leaderFromY = ay;
          if (leg.leaderStyle === 'elbow_arrow' && Math.abs(tx - ax) > 14) {
            const elbowX = ax + (tx > ax ? 14 : -14);
            markPdfDecoration(tracked.page, () =>
              tracked.page.drawLine({
                start: { x: ax, y: ay },
                end: { x: elbowX, y: ay },
                color: badgeColor,
                thickness: 0.9,
              }),
            );
            leaderFromX = elbowX;
            leaderFromY = ay;
          }

          markPdfDecoration(tracked.page, () =>
            tracked.page.drawLine({
              start: { x: leaderFromX, y: leaderFromY },
              end: { x: tx, y: ty },
              color: badgeColor,
              thickness: 0.9,
              dashArray: leg.annotationKind === 'dimension_line' ? [2, 1.5] : undefined,
            }),
          );

          // Vector arrowhead barb at target endpoint
          const dx = tx - leaderFromX;
          const dy = ty - leaderFromY;
          const segLen = Math.hypot(dx, dy);
          if (segLen > 6 && leg.annotationKind !== 'dimension_line') {
            const ux = dx / segLen;
            const uy = dy / segLen;
            const arrowLen = 5.5;
            const arrowHalfW = 2.4;
            const bx = tx - ux * arrowLen;
            const by = ty - uy * arrowLen;
            const wx1 = bx - uy * arrowHalfW;
            const wy1 = by + ux * arrowHalfW;
            const wx2 = bx + uy * arrowHalfW;
            const wy2 = by - ux * arrowHalfW;
            markPdfDecoration(tracked.page, () =>
              tracked.page.drawLine({
                start: { x: tx, y: ty },
                end: { x: wx1, y: wy1 },
                color: badgeColor,
                thickness: 1.0,
              }),
            );
            markPdfDecoration(tracked.page, () =>
              tracked.page.drawLine({
                start: { x: tx, y: ty },
                end: { x: wx2, y: wy2 },
                color: badgeColor,
                thickness: 1.0,
              }),
            );
          } else {
            tracked.page.drawEllipse({
              x: tx,
              y: ty,
              xScale: 2.2,
              yScale: 2.2,
              color: badgeColor,
            });
          }

          // Numbered Callout Pin Badge
          tracked.page.drawEllipse({
            x: ax,
            y: ay,
            xScale: 7.5,
            yScale: 7.5,
            color: badgeColor,
            borderColor: rgb(1, 1, 1),
            borderWidth: 0.8,
          });

          const pinStr = String(leg.badgeNumber);
          drawPdfText(tracked.page, pinStr, {
            x: ax - (pinStr.length > 1 ? 4.2 : 2.2),
            y: ay - 2.6,
            size: 7.2,
            font: fontMonoBold,
            color: rgb(1, 1, 1),
          });
        }

        // Restore unclipped graphics state after artboard rendering
        tracked.page.pushOperators(popGraphicsState());

        tags.endFigure(tracked.page);

        // Illustrative disclaimer & unsupported construct disclosure at bottom of artboard box
        const drawingDisclaimer = rd.illustrativeDisclaimer.replace(
          'Technical flat is an illustrative specification diagram; authoritative dimensions are governed by the POM & Grading table.',
          'Drawing for reference. Use the written specification for production dimensions.',
        );
        const disclosureText = preparePdfText(
          rd.unsupportedRasterOrFilterConstructs.length > 0
            ? `${drawingDisclaimer} | Disclosed SVG Construct Fallback: ${rd.unsupportedRasterOrFilterConstructs.join('; ')}`
            : drawingDisclaimer,
        );
        const disclosureWidth = tracked.contentWidthPt - 16;
        const visibleDisclosure = fitSingleLineToWidth(disclosureText, fontMonoRegular, 6.5, disclosureWidth);

        drawPdfText(tracked.page, visibleDisclosure, {
          actualText: visibleDisclosure === disclosureText ? undefined : disclosureText,
          x: PAGE_MARGIN_PT + 8,
          y: canvasBoxY + 4,
          size: 6.5,
          font: fontMonoRegular,
          color: rgb(0.45, 0.42, 0.38),
        });

        cursorY -= panelHeight + 10;
        if (labelLines.length) {
          tags.enter('Caption');
          for (const line of labelLines) {
            if (cursorY - labelLineHeight < tracked.contentBottomY) {
              ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
            }
            drawPdfText(tracked.page, line, {
              x: PAGE_MARGIN_PT + 8,
              y: cursorY - labelFontSize,
              size: labelFontSize,
              font: fontSansRegular,
              color: rgb(0.15, 0.14, 0.13),
            });
            cursorY -= labelLineHeight;
          }
          tags.leave();
          cursorY -= 8;
        }
      } else if (block.kind === 'image_gallery') {
        const cols = block.columns ?? 3;
        const gapPt = 10;
        const cardW = (tracked.contentWidthPt - gapPt * (cols - 1)) / cols;
        const imgBoxH = block.imageBoxHeightPt ?? 92;
        const cardH = imgBoxH + 34;

        if (cursorY - (cardH + 26) < tracked.contentBottomY) {
          ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
        }

        drawPdfText(tracked.page, preparePdfText(block.title), {
          role: 'H2',
          x: PAGE_MARGIN_PT,
          y: cursorY - 10,
          size: 10,
          font: fontSerifDisplay,
          color: inkBannerColor,
        });
        cursorY -= 18;

        for (let rowStart = 0; rowStart < block.items.length; rowStart += cols) {
          if (cursorY - cardH < tracked.contentBottomY) {
            ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
          }
          const rowSlice = block.items.slice(rowStart, rowStart + cols);
          for (let c = 0; c < rowSlice.length; c += 1) {
            const item = rowSlice[c];
            const cardX = PAGE_MARGIN_PT + c * (cardW + gapPt);
            const cardY = cursorY - cardH;
            const bin = resolvedAssets?.embeddedAssets?.[item.assetId];
            const embeddedImg = await resolveEmbeddedRaster(item.assetId);

            markPdfDecoration(tracked.page, () => {
              tracked.page.drawRectangle({
                x: cardX,
                y: cardY,
                width: cardW,
                height: cardH,
                color: rgb(1, 1, 1),
                borderColor: rgb(0.84, 0.82, 0.78),
                borderWidth: 0.6,
              });
            });

            if (embeddedImg) {
              const fit = embeddedImg.scaleToFit(cardW - 12, imgBoxH - 8);
              const imgX = cardX + (cardW - fit.width) / 2;
              const imgY = cardY + 32 + (imgBoxH - fit.height) / 2;
              const sortedAnnotations = item.annotations?.length
                ? [...item.annotations].sort((a, b) => a.number - b.number)
                : [];
              const altSuffix =
                sortedAnnotations.length > 0
                  ? ` — ${sortedAnnotations.length} callout${sortedAnnotations.length === 1 ? '' : 's'}`
                  : '';
              tags.startFigure(
                tracked.page,
                preparePdfText(`${item.caption} (${bin?.fileName ?? 'image'})${altSuffix}`),
              );
              tracked.page.drawImage(embeddedImg, {
                x: imgX,
                y: imgY,
                width: fit.width,
                height: fit.height,
              });
              if (sortedAnnotations.length > 0) {
                const clampToImageX = (value: number, pad = 0) => {
                  const effPad = fit.width > pad * 2 ? pad : 0;
                  return Math.max(imgX + effPad, Math.min(imgX + fit.width - effPad, value));
                };
                const clampToImageY = (value: number, pad = 0) => {
                  const effPad = fit.height > pad * 2 ? pad : 0;
                  return Math.max(imgY + effPad, Math.min(imgY + fit.height - effPad, value));
                };
                const markerColor = rgb(0.725, 0.11, 0.11);
                const whiteColor = rgb(1, 1, 1);
                const badgeRadius = 6.5;

                tracked.page.pushOperators(
                  pushGraphicsState(),
                  moveTo(imgX, imgY),
                  lineTo(imgX + fit.width, imgY),
                  lineTo(imgX + fit.width, imgY + fit.height),
                  lineTo(imgX, imgY + fit.height),
                  closePath(),
                  clip(),
                  endPath(),
                );
                try {
                  for (const ann of sortedAnnotations) {
                    const rawAx = imgX + (ann.x / 100) * fit.width;
                    const rawAy = imgY + ((100 - ann.y) / 100) * fit.height;
                    const ax = clampToImageX(rawAx, badgeRadius);
                    const ay = clampToImageY(rawAy, badgeRadius);

                    if (ann.kind === 'arrow' && ann.x2 !== undefined && ann.y2 !== undefined) {
                      const tx = clampToImageX(imgX + (ann.x2 / 100) * fit.width);
                      const ty = clampToImageY(imgY + ((100 - ann.y2) / 100) * fit.height);

                      // White contrast underlay for shaft
                      markPdfDecoration(tracked.page, () =>
                        tracked.page.drawLine({
                          start: { x: ax, y: ay },
                          end: { x: tx, y: ty },
                          color: whiteColor,
                          thickness: 2.8,
                        }),
                      );
                      // Colored arrow shaft
                      markPdfDecoration(tracked.page, () =>
                        tracked.page.drawLine({
                          start: { x: ax, y: ay },
                          end: { x: tx, y: ty },
                          color: markerColor,
                          thickness: 1.4,
                        }),
                      );

                      const dx = tx - ax;
                      const dy = ty - ay;
                      const segLen = Math.hypot(dx, dy);
                      if (segLen > 5) {
                        const ux = dx / segLen;
                        const uy = dy / segLen;
                        const arrowLen = 6;
                        const arrowHalfW = 2.8;
                        const bx = tx - ux * arrowLen;
                        const by = ty - uy * arrowLen;
                        const wx1 = bx - uy * arrowHalfW;
                        const wy1 = by + ux * arrowHalfW;
                        const wx2 = bx + uy * arrowHalfW;
                        const wy2 = by - ux * arrowHalfW;

                        markPdfDecoration(tracked.page, () => {
                          tracked.page.drawLine({
                            start: { x: tx, y: ty },
                            end: { x: wx1, y: wy1 },
                            color: whiteColor,
                            thickness: 2.6,
                          });
                          tracked.page.drawLine({
                            start: { x: tx, y: ty },
                            end: { x: wx2, y: wy2 },
                            color: whiteColor,
                            thickness: 2.6,
                          });
                        });
                        markPdfDecoration(tracked.page, () => {
                          tracked.page.drawLine({
                            start: { x: tx, y: ty },
                            end: { x: wx1, y: wy1 },
                            color: markerColor,
                            thickness: 1.3,
                          });
                          tracked.page.drawLine({
                            start: { x: tx, y: ty },
                            end: { x: wx2, y: wy2 },
                            color: markerColor,
                            thickness: 1.3,
                          });
                        });
                      } else {
                        markPdfDecoration(tracked.page, () =>
                          tracked.page.drawEllipse({
                            x: tx,
                            y: ty,
                            xScale: 2.2,
                            yScale: 2.2,
                            color: markerColor,
                            borderColor: whiteColor,
                            borderWidth: 0.8,
                          }),
                        );
                      }
                    }

                    // Numbered circular callout badge (pin or arrow tail)
                    markPdfDecoration(tracked.page, () =>
                      tracked.page.drawEllipse({
                        x: ax,
                        y: ay,
                        xScale: badgeRadius,
                        yScale: badgeRadius,
                        color: markerColor,
                        borderColor: whiteColor,
                        borderWidth: 1.0,
                      }),
                    );

                    const pinStr = String(ann.number);
                    const pinFontSize = 6.8;
                    const pinWidth = measurePdfText(fontMonoBold, pinStr, pinFontSize);
                    drawPdfText(tracked.page, pinStr, {
                      x: ax - pinWidth / 2,
                      y: ay - 2.4,
                      size: pinFontSize,
                      font: fontMonoBold,
                      color: whiteColor,
                    });
                  }
                } finally {
                  tracked.page.pushOperators(popGraphicsState());
                }
              }
              tags.endFigure(tracked.page);
            } else {
              // Non-raster production file (.ai, .eps, .dst, .psd, .pdf, .svg) renders a clean callout card
              markPdfDecoration(tracked.page, () => {
                tracked.page.drawRectangle({
                  x: cardX + 8,
                  y: cardY + 36,
                  width: cardW - 16,
                  height: imgBoxH - 12,
                  color: paperColor,
                  borderColor: rgb(0.78, 0.75, 0.71),
                  borderWidth: 0.5,
                });
              });
              drawPdfText(tracked.page, 'ATTACHED PRODUCTION FILE', {
                x: cardX + 14,
                y: cardY + 86,
                size: 6.5,
                font: fontMonoBold,
                color: secondaryText,
              });
              const displayFileName = sanitizeProvenanceFilename(bin?.fileName ?? item.assetId);
              drawPdfText(tracked.page, fitSingleLineToWidth(displayFileName, fontMonoRegular, 7.6, cardW - 28), {
                x: cardX + 14,
                y: cardY + 70,
                size: 7.6,
                font: fontMonoRegular,
                color: inkBannerColor,
              });
              drawPdfText(tracked.page, preparePdfText('Included in downloadable asset package'), {
                x: cardX + 14,
                y: cardY + 54,
                size: 6.5,
                font: fontSansRegular,
                color: secondaryText,
              });
            }

            drawPdfText(
              tracked.page,
              fitSingleLineToWidth(preparePdfText(item.caption), fontSansBold, 7.6, cardW - 12),
              {
                x: cardX + 6,
                y: cardY + 19,
                size: 7.6,
                font: fontSansBold,
                color: inkBannerColor,
              },
            );
            if (item.subcaption || bin?.fileName) {
              drawPdfText(
                tracked.page,
                fitSingleLineToWidth(
                  preparePdfText(item.subcaption || sanitizeProvenanceFilename(bin?.fileName)),
                  fontMonoRegular,
                  6.6,
                  cardW - 12,
                ),
                {
                  x: cardX + 6,
                  y: cardY + 8,
                  size: 6.6,
                  font: fontMonoRegular,
                  color: secondaryText,
                },
              );
            }
          }
          cursorY -= cardH + 10;
        }
        cursorY -= 4;
      } else if (block.kind === 'care_symbol_strip') {
        const ftcLines = wrapTextToLines(
          preparePdfText(block.ftcText || 'Care instructions recorded.'),
          fontSansRegular,
          8.2,
          tracked.contentWidthPt - 20,
        );
        const noteLines = block.iso3758SymbolNote
          ? wrapTextToLines(
              preparePdfText(`ISO 3758 note: ${block.iso3758SymbolNote}`),
              fontMonoRegular,
              7.2,
              tracked.contentWidthPt - 20,
            )
          : [];
        const sourceText =
          block.strip.source === 'licensed_iso3758'
            ? `Symbol source: User-supplied licensed ISO 3758 pack (${block.strip.packName ?? 'Workspace pack'}${block.strip.licenseReference ? ` · Ref: ${block.strip.licenseReference}` : ''}) · ${block.strip.legalNotice}`
            : `Symbol source: ${block.strip.sourceBadge} · ${block.strip.legalNotice}`;
        const disclaimerLines = wrapTextToLines(
          preparePdfText(sourceText),
          fontSansRegular,
          6.8,
          tracked.contentWidthPt - 20,
        );

        const iconRowH = 54;
        const headerH = 22;
        const ftcH = Math.max(1, ftcLines.length) * 11 + 8;
        const noteH = noteLines.length > 0 ? noteLines.length * 10 + 4 : 0;
        const disclaimerH = Math.max(1, disclaimerLines.length) * 9.5 + 8;
        const panelH = headerH + iconRowH + ftcH + noteH + disclaimerH + 12;

        if (cursorY - panelH < tracked.contentBottomY) {
          ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
        }

        const panelTopY = cursorY;
        const panelBottomY = panelTopY - panelH;
        const panelX = PAGE_MARGIN_PT;
        const panelW = tracked.contentWidthPt;

        // Outer card container
        markPdfDecoration(tracked.page, () => {
          tracked.page.drawRectangle({
            x: panelX,
            y: panelBottomY,
            width: panelW,
            height: panelH,
            color: rgb(0.99, 0.99, 0.98),
            borderColor: rgb(0.76, 0.75, 0.72),
            borderWidth: 0.7,
          });
          tracked.page.drawLine({
            start: { x: panelX, y: panelTopY - headerH },
            end: { x: panelX + panelW, y: panelTopY - headerH },
            color: rgb(0.84, 0.83, 0.8),
            thickness: 0.5,
          });
        });

        // Header title + source pill text
        drawPdfText(tracked.page, preparePdfText(block.title), {
          x: panelX + 10,
          y: panelTopY - 14.5,
          size: 8.6,
          font: fontSansBold,
          color: inkBannerColor,
          role: 'H3',
        });
        const badgeLabel = preparePdfText(block.strip.sourceBadge);
        const badgeW = fontMonoRegular.widthOfTextAtSize(badgeLabel, 6.8);
        drawPdfText(tracked.page, badgeLabel, {
          x: panelX + panelW - 10 - badgeW,
          y: panelTopY - 14,
          size: 6.8,
          font: fontMonoRegular,
          color: secondaryText,
        });

        // Five monochrome vector symbol cells
        const cellW = (panelW - 20) / 5;
        const iconSizePt = 28;
        const iconBoxTopY = panelTopY - headerH - 6;
        const inkColor = rgb(0.11, 0.12, 0.1);

        const drawCarePrimitive = (
          prim: CareGlyphPrimitive,
          ox: number,
          oyTop: number,
          scale: number,
          vbX: number,
          vbY: number,
        ) => {
          const mapX = (px: number) => ox + (px - vbX) * scale;
          const mapY = (py: number) => oyTop - (py - vbY) * scale;
          const strokeW = Math.max(0.75, 1.65 * scale);
          const dashArray = 'dashed' in prim && prim.dashed ? [2.2, 1.8] : undefined;

          if (prim.kind === 'path') {
            try {
              tracked.page.drawSvgPath(prim.d, {
                x: ox - vbX * scale,
                y: oyTop + vbY * scale,
                scale,
                borderColor: prim.stroked !== false ? inkColor : undefined,
                borderWidth: prim.stroked !== false ? strokeW : 0,
                color: prim.filled ? inkColor : undefined,
                borderDashArray: dashArray,
              });
            } catch {
              // Skip any unsupported path command gracefully
            }
          } else if (prim.kind === 'line') {
            tracked.page.drawLine({
              start: { x: mapX(prim.x1), y: mapY(prim.y1) },
              end: { x: mapX(prim.x2), y: mapY(prim.y2) },
              color: inkColor,
              thickness: strokeW,
              dashArray,
            });
          } else if (prim.kind === 'rect') {
            const rw = prim.width * scale;
            const rh = prim.height * scale;
            tracked.page.drawRectangle({
              x: mapX(prim.x),
              y: mapY(prim.y) - rh,
              width: rw,
              height: rh,
              borderColor: prim.stroked !== false ? inkColor : undefined,
              borderWidth: prim.stroked !== false ? strokeW : 0,
              color: prim.filled ? inkColor : undefined,
              borderDashArray: dashArray,
            });
          } else if (prim.kind === 'circle') {
            tracked.page.drawEllipse({
              x: mapX(prim.cx),
              y: mapY(prim.cy),
              xScale: prim.r * scale,
              yScale: prim.r * scale,
              borderColor: prim.stroked !== false ? inkColor : undefined,
              borderWidth: prim.stroked !== false ? strokeW : 0,
              color: prim.filled ? inkColor : undefined,
              borderDashArray: dashArray,
            });
          } else if (prim.kind === 'ellipse') {
            tracked.page.drawEllipse({
              x: mapX(prim.cx),
              y: mapY(prim.cy),
              xScale: prim.rx * scale,
              yScale: prim.ry * scale,
              borderColor: prim.stroked !== false ? inkColor : undefined,
              borderWidth: prim.stroked !== false ? strokeW : 0,
              color: prim.filled ? inkColor : undefined,
              borderDashArray: dashArray,
            });
          } else if ((prim.kind === 'polygon' || prim.kind === 'polyline') && prim.points.length >= 2) {
            const pts = prim.points;
            for (let i = 1; i < pts.length; i++) {
              tracked.page.drawLine({
                start: { x: mapX(pts[i - 1].x), y: mapY(pts[i - 1].y) },
                end: { x: mapX(pts[i].x), y: mapY(pts[i].y) },
                color: inkColor,
                thickness: strokeW,
              });
            }
            if (prim.kind === 'polygon' && pts.length >= 3) {
              tracked.page.drawLine({
                start: { x: mapX(pts[pts.length - 1].x), y: mapY(pts[pts.length - 1].y) },
                end: { x: mapX(pts[0].x), y: mapY(pts[0].y) },
                color: inkColor,
                thickness: strokeW,
              });
            }
          } else if (prim.kind === 'text' && prim.text) {
            const fSize = Math.max(5.5, prim.fontSize * scale);
            const cleanText = preparePdfText(prim.text);
            const tw = fontMonoBold.widthOfTextAtSize(cleanText, fSize);
            tracked.page.drawText(cleanText, {
              x: mapX(prim.x) - tw / 2,
              y: mapY(prim.y),
              size: fSize,
              font: fontMonoBold,
              color: inkColor,
            });
          }
        };

        for (let idx = 0; idx < block.strip.symbols.length; idx++) {
          const sym = block.strip.symbols[idx];
          const cellX = panelX + 10 + idx * cellW;
          const iconLeft = cellX + (cellW - iconSizePt) / 2;
          const vb = sym.glyph.viewBox;
          const scale = Math.min(iconSizePt / Math.max(1, vb.width), iconSizePt / Math.max(1, vb.height));
          const drawW = vb.width * scale;
          const drawH = vb.height * scale;
          const ox = iconLeft + (iconSizePt - drawW) / 2;
          const oyTop = iconBoxTopY - (iconSizePt - drawH) / 2;

          // Wrap each care symbol glyph in a PDF/UA Figure tag with full accessible Alt text
          tags.startFigure(tracked.page, preparePdfText(sym.accessibleLabel));
          for (const prim of sym.glyph.primitives) {
            drawCarePrimitive(prim, ox, oyTop, scale, vb.x, vb.y);
          }
          tags.endFigure(tracked.page);

          // Short label underneath icon
          const shortLbl = fitSingleLineToWidth(preparePdfText(sym.shortLabel), fontMonoRegular, 6.6, cellW - 6);
          const lblW = fontMonoRegular.widthOfTextAtSize(shortLbl, 6.6);
          drawPdfText(tracked.page, shortLbl, {
            x: cellX + (cellW - lblW) / 2,
            y: iconBoxTopY - iconSizePt - 10,
            size: 6.6,
            font: fontMonoRegular,
            color: secondaryText,
          });
        }

        // Divider between symbol strip and text
        let textY = panelTopY - headerH - iconRowH;
        markPdfDecoration(tracked.page, () => {
          tracked.page.drawLine({
            start: { x: panelX + 10, y: textY + 4 },
            end: { x: panelX + panelW - 10, y: textY + 4 },
            color: rgb(0.86, 0.85, 0.82),
            thickness: 0.45,
          });
        });

        textY -= 8;
        for (const line of ftcLines) {
          drawPdfText(tracked.page, line, {
            x: panelX + 10,
            y: textY,
            size: 8.2,
            font: fontSansRegular,
            color: inkBannerColor,
          });
          textY -= 11;
        }
        if (noteLines.length > 0) {
          textY -= 2;
          for (const line of noteLines) {
            drawPdfText(tracked.page, line, {
              x: panelX + 10,
              y: textY,
              size: 7.2,
              font: fontMonoRegular,
              color: secondaryText,
            });
            textY -= 10;
          }
        }
        textY -= 3;
        for (const line of disclaimerLines) {
          drawPdfText(tracked.page, line, {
            x: panelX + 10,
            y: textY,
            size: 6.8,
            font: fontSansRegular,
            color: secondaryText,
          });
          textY -= 9.5;
        }

        cursorY = panelBottomY - 10;
      } else if (block.kind === 'table') {
        const headerFontSize = densityConfig.headerFontSize;
        const headerLineStep = headerFontSize + 2;
        const columnHeaderLines = block.columns.map((col) =>
          wrapTextToLines(col.header, fontSansBold, headerFontSize, Math.max(10, col.widthPt - 8)),
        );
        const tableKey = `table-${++tableCount}`;
        const columnHeaderIds = block.columns.map((_, index) => `${tableKey}-column-${index + 1}`);
        block.columns.forEach((column, index) => {
          tableHeaderLabels[columnHeaderIds[index]] = column.header;
        });
        const colHeaderH = Math.max(1, ...columnHeaderLines.map((lines) => lines.length)) * headerLineStep + 8;
        const continuationTitleHeight = 16;
        const sectionStartHeight = sectionBannerHeight + sectionBannerGap;

        const drawTableHeader = (isContinuationTable: boolean) => {
          const titleLine = isContinuationTable ? `${block.tableTitle} (Continued)` : block.tableTitle;
          const titleLines = wrapTextToLines(titleLine, fontSerifDisplay, 9.2, tracked.contentWidthPt);
          const subtitleLines =
            block.tableSubtitle && !isContinuationTable
              ? wrapTextToLines(block.tableSubtitle, fontSansRegular, 7.0, tracked.contentWidthPt)
              : [];
          const headerBlockH = Math.max(1, titleLines.length) * continuationTitleHeight + subtitleLines.length * 9;

          if (cursorY - (headerBlockH + colHeaderH + 24) < tracked.contentBottomY) {
            ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
          }

          // A table is one structure element, even when the visual heading repeats.
          for (const [index, line] of titleLines.entries()) {
            drawPdfText(tracked.page, line, {
              x: PAGE_MARGIN_PT,
              y: cursorY - 10 - index * continuationTitleHeight,
              role: isContinuationTable || index > 0 ? 'Artifact' : 'H2',
              actualText: !isContinuationTable && index === 0 && titleLines.length > 1 ? titleLine : undefined,
              size: 9.2,
              font: fontSerifDisplay,
              color: rgb(0.11, 0.1, 0.09),
            });
          }

          subtitleLines.forEach((line, index) => {
            drawPdfText(tracked.page, line, {
              x: PAGE_MARGIN_PT,
              y: cursorY - 11 - titleLines.length * continuationTitleHeight - index * 9,
              size: 7.0,
              font: fontSansRegular,
              color: rgb(0.42, 0.4, 0.37),
            });
          });
          cursorY -= headerBlockH + (subtitleLines.length ? 5 : 0);

          if (!isContinuationTable) {
            tags.enter('Table', { summary: block.tableTitle });
            tags.enter('TR');
          }
          let colX = PAGE_MARGIN_PT;
          for (const [index, col] of block.columns.entries()) {
            markPdfDecoration(tracked.page, () =>
              tracked.page.drawRectangle({
                x: colX,
                y: cursorY - colHeaderH,
                width: col.widthPt,
                height: colHeaderH,
                color: rgb(0.91, 0.89, 0.85),
                borderColor: rgb(0.72, 0.69, 0.64),
                borderWidth: 0.6,
              }),
            );
            if (!isContinuationTable) tags.enter('TH', { scope: 'Column', id: columnHeaderIds[index] });
            for (const [lineIndex, line] of columnHeaderLines[index].entries()) {
              const width = measurePdfText(fontSansBold, line, headerFontSize);
              const inset =
                col.align === 'right'
                  ? Math.max(2, col.widthPt - width - 4)
                  : col.align === 'center'
                    ? Math.max(2, (col.widthPt - width) / 2)
                    : 4;
              drawPdfText(tracked.page, line, {
                role: isContinuationTable ? 'Artifact' : undefined,
                x: colX + inset,
                y: cursorY - 4 - headerFontSize - lineIndex * headerLineStep,
                size: headerFontSize,
                font: fontSansBold,
                color: rgb(0.14, 0.13, 0.12),
              });
            }
            if (!isContinuationTable) tags.leave();
            colX += col.widthPt;
          }
          if (!isContinuationTable) tags.leave();
          cursorY -= colHeaderH;
        };

        drawTableHeader(false);

        // Render rows with deterministic wrapping, super-tall row splitting, & continuation page headers (Prompt 08 §10)
        const lineStep = densityConfig.bodyFontSize + densityConfig.lineGap;
        block.rows.forEach((row, rowIdx) => {
          let maxLinesInRow = 1;
          const fullCellLinesByCol = block.columns.map((col) => {
            const rawVal = row[col.key] ?? '—';
            const tocMatch = rawVal.match(/^__TOC_PAGE_([a-z_]+)__$/);
            const cellFont = col.isMonospace ? fontMonoRegular : fontSansRegular;
            const lines = tocMatch
              ? ['']
              : wrapTextToLines(rawVal, cellFont, densityConfig.bodyFontSize, Math.max(18, col.widthPt - 8));
            if (lines.length > maxLinesInRow) {
              maxLinesInRow = lines.length;
            }
            return {
              col,
              lines,
              cellFont,
              tocSectionId: tocMatch ? (tocMatch[1] as PdfSectionId) : null,
            };
          });

          const continuationTitleLines = wrapTextToLines(
            `${block.tableTitle} (Continued)`,
            fontSerifDisplay,
            9.2,
            tracked.contentWidthPt,
          ).length;
          const fullBodyHeight =
            tracked.contentTopY -
            tracked.contentBottomY -
            sectionStartHeight -
            continuationTitleLines * continuationTitleHeight -
            colHeaderH;
          const maxLinesPerChunk = Math.max(1, Math.floor((fullBodyHeight - densityConfig.rowPadY * 2) / lineStep));

          tags.enter('TR');
          const rowHeaderIds = block.columns.map((col, index) =>
            col.isRowHeader ? `${tableKey}-row-${rowIdx + 1}-column-${index + 1}` : undefined,
          );
          rowHeaderIds.forEach((id, index) => {
            if (id) tableHeaderLabels[id] = row[block.columns[index].key] || '—';
          });
          const rowLinks = rowHeaderIds.filter((id) => id !== undefined);
          const cellTags = fullCellLinesByCol.map((cell, index) =>
            cell.col.isRowHeader
              ? tags.group('TH', { scope: 'Row', id: rowHeaderIds[index], headers: [columnHeaderIds[index]] })
              : tags.group('TD', { headers: [columnHeaderIds[index], ...rowLinks] }),
          );
          for (let lineOffset = 0; lineOffset < maxLinesInRow; lineOffset += maxLinesPerChunk) {
            const chunkLineCount = Math.min(maxLinesPerChunk, maxLinesInRow - lineOffset);
            const rowHeight = chunkLineCount * lineStep + densityConfig.rowPadY * 2;

            if (cursorY - rowHeight < tracked.contentBottomY) {
              ({ tracked, cursorY } = createNewPage(sec.preferredOrientation, sec, true));
              drawTableHeader(true);
            }

            const isEvenRow = rowIdx % 2 === 1;
            const rowBgColor = isEvenRow ? rgb(0.97, 0.965, 0.95) : rgb(1, 1, 1);

            let colX = PAGE_MARGIN_PT;
            for (const [index, cell] of fullCellLinesByCol.entries()) {
              const tag = cellTags[index];
              markPdfDecoration(tracked.page, () =>
                tracked.page.drawRectangle({
                  x: colX,
                  y: cursorY - rowHeight,
                  width: cell.col.widthPt,
                  height: rowHeight,
                  color: rowBgColor,
                  borderColor: rgb(0.84, 0.82, 0.78),
                  borderWidth: 0.45,
                }),
              );

              if (cell.tocSectionId && lineOffset === 0) {
                tocPageStampSlots.push({
                  page: tracked.page,
                  colX,
                  colWidth: cell.col.widthPt,
                  textY: cursorY - densityConfig.rowPadY - densityConfig.bodyFontSize + 1,
                  sectionId: cell.tocSectionId,
                  tag,
                });
              } else {
                const realLines = cell.lines.slice(lineOffset, lineOffset + chunkLineCount);
                const repeatedLabel = cell.col.isRowHeader && lineOffset > 0 && realLines.length === 0;
                const sliceLines = repeatedLabel ? cell.lines.slice(0, 1) : realLines;
                sliceLines.forEach((ln, lIdx) => {
                  const lnWidth = measurePdfText(cell.cellFont, ln, densityConfig.bodyFontSize);
                  let tx = colX + 4;
                  if (cell.col.align === 'right') {
                    tx = Math.max(colX + 2, colX + cell.col.widthPt - lnWidth - 4);
                  } else if (cell.col.align === 'center') {
                    tx = Math.max(colX + 2, colX + (cell.col.widthPt - lnWidth) / 2);
                  }

                  drawPdfText(tracked.page, ln, {
                    role: repeatedLabel ? 'Artifact' : undefined,
                    parentTag: tag,
                    language: block.rowLanguages?.[rowIdx]?.[cell.col.key],
                    x: tx,
                    y: cursorY - densityConfig.rowPadY - densityConfig.bodyFontSize - lIdx * lineStep + 1,
                    size: densityConfig.bodyFontSize,
                    font: cell.cellFont,
                    color: rgb(0.12, 0.11, 0.1),
                  });
                });
              }

              colX += cell.col.widthPt;
            }
            cursorY -= rowHeight;
          }
          tags.leave();
        });

        tags.leave();
        cursorY -= 12;
      }
    }
    previousSectionEnd = tracked === trackedPages.at(-1) ? cursorY : undefined;
    tags.leave();
  }

  // Pass 2A: Stamp exact resolved page numbers into Cover Page Table of Contents cells
  for (const slot of tocPageStampSlots) {
    const resolvedPage = sectionFirstPageMap.get(slot.sectionId);
    const label = resolvedPage ? `p. ${resolvedPage}` : '—';
    const lw = measurePdfText(fontMonoBold, label, densityConfig.bodyFontSize);
    drawPdfText(slot.page, label, {
      parentTag: slot.tag,
      x: Math.max(slot.colX + 2, slot.colX + slot.colWidth - lw - 4),
      y: slot.textY,
      size: densityConfig.bodyFontSize,
      font: fontMonoBold,
      color: rgb(0.11, 0.1, 0.09),
    });
  }

  // Second pass across all pages: draw running headers, running footers, dynamic "Page X of Y", and optional DRAFT watermark
  const totalPages = trackedPages.length;
  const watermarkText = layoutModel.effectiveWatermarkText && preparePdfText(layoutModel.effectiveWatermarkText);
  const watermarkAngle = 32;
  const angleInRadians = (watermarkAngle * Math.PI) / 180;
  const cos = Math.cos(angleInRadians);
  const sin = Math.sin(angleInRadians);
  const watermarkSize = 26;
  const markWidth = watermarkText ? fontSansBold.widthOfTextAtSize(watermarkText, watermarkSize) : 0;
  const markHeight = fontSansBold.heightAtSize(watermarkSize);
  trackedPages.forEach((tp, idx) => {
    const pageNum = idx + 1;
    const { page, widthPt, heightPt, contentWidthPt } = tp;

    // Header rule & metadata
    const headerTopY = heightPt - PAGE_MARGIN_PT;

    const rightHeaderParts: string[] = [];
    if (config.headerFooterConfig.showStyleCodeInHeader) {
      rightHeaderParts.push(`STYLE: ${layoutModel.styleCode}`);
    }
    if (config.headerFooterConfig.showRevisionInHeader) {
      rightHeaderParts.push(
        `REV: ${layoutModel.revisionLabel} (#${layoutModel.revisionNumber})${
          layoutModel.submissionSequence != null ? ` · SUB #${layoutModel.submissionSequence}` : ''
        }`,
      );
    }
    if (config.headerFooterConfig.showStatusInHeader) {
      rightHeaderParts.push(`STATUS: ${layoutModel.documentStatusLabel.toUpperCase()}`);
    }

    const rightHeaderFontSize = 7.3;
    const headerGap = 16;
    const maxRightHeaderWidth = contentWidthPt - 124 - headerGap;
    const combinedHeader = preparePdfText(rightHeaderParts.join(' · '));
    const headerParts =
      combinedHeader && measurePdfText(fontMonoBold, combinedHeader, rightHeaderFontSize) <= maxRightHeaderWidth
        ? [combinedHeader]
        : rightHeaderParts;
    const headerLines = headerParts.map((part) => {
      const fullText = preparePdfText(part);
      const visibleText = fitSingleLineToWidth(fullText, fontMonoBold, rightHeaderFontSize, maxRightHeaderWidth);
      return { fullText, visibleText, width: measurePdfText(fontMonoBold, visibleText, rightHeaderFontSize) };
    });
    const rightHeaderW = Math.max(0, ...headerLines.map((line) => line.width));
    const leftHeaderMaxW = contentWidthPt - (rightHeaderW ? rightHeaderW + headerGap : 0);

    drawPdfText(page, fitSingleLineToWidth(layoutModel.brandingHeaderTitle, fontSansBold, 8.3, leftHeaderMaxW), {
      role: 'Artifact',
      artifact: 'header',
      x: PAGE_MARGIN_PT,
      y: headerTopY - 10,
      size: 8.3,
      font: fontSansBold,
      color: rgb(0.11, 0.1, 0.09),
    });

    drawPdfText(page, fitSingleLineToWidth(layoutModel.brandingSubtitle, fontSansRegular, 6.7, leftHeaderMaxW), {
      role: 'Artifact',
      artifact: 'header',
      x: PAGE_MARGIN_PT,
      y: headerTopY - 20,
      size: 6.7,
      font: fontSansRegular,
      color: rgb(0.45, 0.42, 0.38),
    });

    for (const [index, line] of headerLines.entries()) {
      drawPdfText(page, line.visibleText, {
        role: pageNum === 1 ? 'P' : 'Artifact',
        artifact: 'header',
        actualText: line.visibleText === line.fullText ? undefined : line.fullText,
        x: widthPt - PAGE_MARGIN_PT - line.width,
        y: headerTopY - (headerLines.length > 1 ? 8 + index * 8 : 12),
        size: rightHeaderFontSize,
        font: fontMonoBold,
        color: layoutModel.isDraftOrUnapproved ? rgb(0.65, 0.32, 0.05) : rgb(0.12, 0.38, 0.24),
      });
    }

    markPdfDecoration(
      page,
      () =>
        page.drawLine({
          start: { x: PAGE_MARGIN_PT, y: headerTopY - 26 },
          end: { x: widthPt - PAGE_MARGIN_PT, y: headerTopY - 26 },
          color: rgb(0.75, 0.72, 0.68),
          thickness: 0.7,
        }),
      'header',
    );

    // Footer rule & metadata
    const footerTopY = PAGE_MARGIN_PT + FOOTER_ZONE_HEIGHT_PT - 4;
    markPdfDecoration(
      page,
      () =>
        page.drawLine({
          start: { x: PAGE_MARGIN_PT, y: footerTopY },
          end: { x: widthPt - PAGE_MARGIN_PT, y: footerTopY },
          color: rgb(0.75, 0.72, 0.68),
          thickness: 0.7,
        }),
      'footer',
    );

    const pageLabel = `Page ${pageNum} of ${totalPages}`;
    const pLabelW = config.headerFooterConfig.showPageNumbersInFooter
      ? measurePdfText(fontMonoBold, pageLabel, 7.8)
      : 0;
    const footerLeftMaxW = Math.max(160, contentWidthPt - pLabelW - 14);

    const footerLeft = preparePdfText(
      config.headerFooterConfig.customFooterNote.trim() || layoutModel.confidentialityLabel,
    );
    const visibleFooter = fitSingleLineToWidth(footerLeft, fontSansRegular, 6.5, footerLeftMaxW);
    drawPdfText(page, visibleFooter, {
      role: pageNum === 1 ? 'P' : 'Artifact',
      artifact: 'footer',
      actualText: visibleFooter === footerLeft ? undefined : footerLeft,
      x: PAGE_MARGIN_PT,
      y: PAGE_MARGIN_PT + 12,
      size: 6.5,
      font: fontSansRegular,
      color: secondaryText,
    });

    if (config.headerFooterConfig.showExportTimestampInFooter) {
      drawPdfText(
        page,
        fitSingleLineToWidth(
          `Exported: ${layoutModel.generatedAt.slice(0, 19).replace('T', ' ')} UTC · Engine: ${layoutModel.engineVersion}`,
          fontMonoRegular,
          6.2,
          footerLeftMaxW,
        ),
        {
          role: pageNum === 1 ? 'P' : 'Artifact',
          artifact: 'footer',
          x: PAGE_MARGIN_PT,
          y: PAGE_MARGIN_PT + 3,
          size: 6.2,
          font: fontMonoRegular,
          color: secondaryText,
        },
      );
    }

    if (config.headerFooterConfig.showPageNumbersInFooter) {
      drawPdfText(page, pageLabel, {
        role: 'Artifact',
        artifact: 'footer',
        x: widthPt - PAGE_MARGIN_PT - pLabelW,
        y: PAGE_MARGIN_PT + 10,
        size: 7.8,
        font: fontMonoBold,
        color: rgb(0.15, 0.14, 0.13),
      });
    }

    if (watermarkText) {
      // Center the rotated lettering and fit its full rectangle inside the print margins.
      const projectedWidth = markWidth * cos + markHeight * sin;
      const projectedHeight = markWidth * sin + markHeight * cos;
      const scale = Math.min(
        1,
        (widthPt - PAGE_MARGIN_PT * 2) / projectedWidth,
        (heightPt - PAGE_MARGIN_PT * 2) / projectedHeight,
      );
      drawPdfText(page, watermarkText, {
        role: 'Artifact',
        artifact: 'watermark',
        x: (widthPt - scale * (markWidth * cos - markHeight * sin)) / 2,
        y: (heightPt - scale * projectedHeight) / 2,
        size: watermarkSize * scale,
        font: fontSansBold,
        color: rgb(0.78, 0.38, 0.12),
        opacity: 0.14,
        rotate: degrees(watermarkAngle),
      });
    }
  });

  // Add PDF Outlines / Bookmarks dictionary entries for logical section navigation (Prompt 08 §4 & §27)
  try {
    const context = pdfDoc.context;
    const pages = pdfDoc.getPages();
    if (pages.length > 0 && sectionFirstPageMap.size > 0) {
      const outlineRootRef = context.nextRef();
      const itemRefs = Array.from({ length: sectionFirstPageMap.size }, () => context.nextRef());
      const entries = Array.from(sectionFirstPageMap.entries());

      entries.forEach(([secId, pNum], i) => {
        const meta = PDF_SECTION_CATALOG.find((c) => c.id === secId);
        const title = meta ? `${meta.code}: ${meta.title}` : secId;
        const targetPage = pages[Math.max(0, Math.min(pages.length - 1, pNum - 1))];
        const destArray = context.obj([targetPage.ref, PDFName.of('XYZ'), null, null, null]);

        const itemDict: Record<string, PDFHexString | PDFRef | PDFArray> = {
          Title: PDFHexString.fromText(preparePdfText(title)),
          Parent: outlineRootRef,
          Dest: destArray,
        };
        if (i > 0) itemDict.Prev = itemRefs[i - 1];
        if (i < entries.length - 1) itemDict.Next = itemRefs[i + 1];

        context.assign(itemRefs[i], context.obj(itemDict));
      });

      const outlineRoot = context.obj({
        Type: PDFName.of('Outlines'),
        First: itemRefs[0],
        Last: itemRefs[itemRefs.length - 1],
        Count: entries.length,
      });
      context.assign(outlineRootRef, outlineRoot);
      pdfDoc.catalog.set(PDFName.of('Outlines'), outlineRootRef);
    }
  } catch {
    // Non-fatal if outline attachment is skipped
  }

  tags.finish();
  const pdfBytes = await pdfDoc.save();
  const fileSha256Hex = crypto.createHash('sha256').update(pdfBytes).digest('hex');
  const renderDurationMs = Math.round((performance.now() - startMs) * 100) / 100;

  return {
    pdfBytes,
    fileSha256Hex,
    fileSizeBytes: pdfBytes.byteLength,
    pageCount: trackedPages.length,
    pageSummaries: trackedPages.map((tp, idx) => ({
      pageNumber: idx + 1,
      orientation: tp.orientation,
      widthPt: Math.round(tp.widthPt * 100) / 100,
      heightPt: Math.round(tp.heightPt * 100) / 100,
      sectionIds: tp.sectionIds,
      sectionTitles: tp.sectionTitles,
    })),
    layoutModel,
    tableHeaderLabels,
    renderDurationMs,
  };
}

// ============================================================================
// 7. REAL PDF STRUCTURAL & TEXT EXTRACTION QA VERIFIER (Prompt 08 §26)
// ============================================================================

export interface PdfStructuralVerificationReport {
  isValidPdf: boolean;
  hasValidPdfHeader: boolean;
  pageCount: number;
  metadataTitle: string | undefined;
  metadataAuthor: string | undefined;
  metadataSubject: string | undefined;
  metadataProducer: string | undefined;
  hasOutlinesCatalog: boolean;
  pagesGeometry: Array<{
    pageNumber: number;
    widthPt: number;
    heightPt: number;
    orientation: PdfPageOrientation;
    extractedCharacterCount: number;
    extractedTextSample: string;
    hasExpectedPageNumberFooter: boolean;
  }>;
  fullExtractedText: string;
  unexpectedBlankPagesCount: number;
  errors: string[];
}

/**
 * Validates a generated PDF binary using both `pdf-lib` (structural & catalog inspection)
 * and Mozilla `pdfjs-dist` (actual content stream text & page geometry extraction).
 */
export async function verifyGeneratedPdfBuffer(pdfBytes: Uint8Array): Promise<PdfStructuralVerificationReport> {
  const errors: string[] = [];
  const headerStr = Buffer.from(pdfBytes.slice(0, 8)).toString('ascii');
  const hasValidPdfHeader = headerStr.startsWith('%PDF-');
  if (!hasValidPdfHeader) {
    errors.push(`Invalid PDF magic header: "${headerStr}"`);
  }

  let metadataTitle: string | undefined;
  let metadataAuthor: string | undefined;
  let metadataSubject: string | undefined;
  let metadataProducer: string | undefined;
  let hasOutlinesCatalog = false;
  let pageCount = 0;

  try {
    const loadedDoc = await PDFDocument.load(pdfBytes);
    pageCount = loadedDoc.getPageCount();
    metadataTitle = loadedDoc.getTitle();
    metadataAuthor = loadedDoc.getAuthor();
    metadataSubject = loadedDoc.getSubject();
    metadataProducer = loadedDoc.getProducer();
    hasOutlinesCatalog = loadedDoc.catalog.has(PDFName.of('Outlines'));
  } catch (err) {
    errors.push(`pdf-lib failed to parse PDF buffer: ${err instanceof Error ? err.message : String(err)}`);
  }

  const pagesGeometry: PdfStructuralVerificationReport['pagesGeometry'] = [];
  let fullExtractedText = '';
  let unexpectedBlankPagesCount = 0;

  try {
    // Use Mozilla pdfjs-dist legacy build for Node.js compatibility
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBytes),
      useSystemFonts: true,
      disableFontFace: true,
    });
    const pdfDocument = await loadingTask.promise;
    pageCount = pdfDocument.numPages;

    for (let p = 1; p <= pdfDocument.numPages; p++) {
      const page = await pdfDocument.getPage(p);
      const viewport = page.getViewport({ scale: 1.0 });
      const textContent = await page.getTextContent();
      const pageStrings = textContent.items.map((item) => ('str' in item ? item.str : '')).filter(Boolean);
      const pageText = pageStrings.join(' ').replace(/\s+/g, ' ').trim();
      fullExtractedText += `\n--- PAGE ${p} ---\n${pageText}`;

      const widthPt = Math.round(viewport.width * 100) / 100;
      const heightPt = Math.round(viewport.height * 100) / 100;
      const orientation: PdfPageOrientation = widthPt > heightPt ? 'landscape' : 'portrait';
      const expectedFooter = `Page ${p} of ${pdfDocument.numPages}`;
      const hasExpectedPageNumberFooter = pageText.includes(expectedFooter);

      if (pageText.trim().length === 0) {
        unexpectedBlankPagesCount++;
        errors.push(`Page ${p} has zero extractable text characters (unexpected blank page).`);
      }
      if (!hasExpectedPageNumberFooter) {
        errors.push(`Page ${p} is missing expected footer "${expectedFooter}".`);
      }

      pagesGeometry.push({
        pageNumber: p,
        widthPt,
        heightPt,
        orientation,
        extractedCharacterCount: pageText.length,
        extractedTextSample: pageText.slice(0, 180),
        hasExpectedPageNumberFooter,
      });
    }
  } catch (err) {
    errors.push(`pdfjs-dist text extraction failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    isValidPdf: hasValidPdfHeader && pageCount > 0 && unexpectedBlankPagesCount === 0 && errors.length === 0,
    hasValidPdfHeader,
    pageCount,
    metadataTitle,
    metadataAuthor,
    metadataSubject,
    metadataProducer,
    hasOutlinesCatalog,
    pagesGeometry,
    fullExtractedText,
    unexpectedBlankPagesCount,
    errors,
  };
}

// ============================================================================
// COMMERCIAL DOCUMENTS PDF RENDERERS (COST SHEET, RFQ PACKET, PURCHASE ORDER)
// ============================================================================

const COMMERCIAL_PAGE_W = 595.28; // A4 portrait width (pt)
const COMMERCIAL_PAGE_H = 841.89; // A4 portrait height (pt)
const COMMERCIAL_MARGIN = 40;
const COMMERCIAL_CONTENT_W = COMMERCIAL_PAGE_W - COMMERCIAL_MARGIN * 2;

const COMM_INK = rgb(0.11, 0.12, 0.1);
const COMM_MUTED = rgb(0.38, 0.39, 0.36);
const COMM_LINE = rgb(0.82, 0.82, 0.79);
const COMM_SURFACE = rgb(0.95, 0.94, 0.92);
const COMM_DARK_BG = rgb(0.11, 0.12, 0.1);
const COMM_ACCENT = rgb(0.8, 0.95, 0.19);
const COMM_WHITE = rgb(1, 1, 1);

interface CommercialPdfContext {
  pdfDoc: PDFDocument;
  pages: PDFPage[];
  page: PDFPage;
  y: number;
  sans: PDFFont;
  sansBold: PDFFont;
  mono: PDFFont;
  monoBold: PDFFont;
  docTitle: string;
  docSubtitle: string;
}

function formatCommercialMoney(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${roundMoney(value).toFixed(2)} ${currency}`;
}

function truncateToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const clean = preparePdfText(text);
  if (!clean) return '';
  if (measurePdfText(font, clean, size) <= maxWidth) return clean;
  let end = clean.length;
  while (end > 1 && measurePdfText(font, `${clean.slice(0, end)}...`, size) > maxWidth) {
    end -= 1;
  }
  return `${clean.slice(0, Math.max(1, end))}...`;
}

async function createCommercialPdfContext(
  docTitle: string,
  docSubtitle: string,
  sourcePayload: unknown,
): Promise<CommercialPdfContext> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(preparePdfText(docTitle));
  pdfDoc.setAuthor('RUN APPAREL Tech Pack Studio');
  pdfDoc.setProducer('RUN APPAREL Tech Pack Studio Commercial Publisher');
  pdfDoc.setCreationDate(new Date());

  const sans = await embedPdfBodyFont(pdfDoc, 'Archivo-Regular');
  const sansBold = await embedPdfBodyFont(pdfDoc, 'Archivo-Bold');
  const mono = await embedPdfBodyFont(pdfDoc, 'IBMPlexMono-Regular');
  const monoBold = await embedPdfBodyFont(pdfDoc, 'IBMPlexMono-Bold');
  await installPdfLanguageFonts(pdfDoc, [sans, sansBold, mono, monoBold], sourcePayload, 'auto');

  const firstPage = pdfDoc.addPage([COMMERCIAL_PAGE_W, COMMERCIAL_PAGE_H]);
  const ctx: CommercialPdfContext = {
    pdfDoc,
    pages: [firstPage],
    page: firstPage,
    y: COMMERCIAL_PAGE_H - COMMERCIAL_MARGIN,
    sans,
    sansBold,
    mono,
    monoBold,
    docTitle,
    docSubtitle,
  };
  drawCommercialBanner(ctx);
  return ctx;
}

function drawCommercialBanner(ctx: CommercialPdfContext): void {
  const barH = 54;
  const barY = COMMERCIAL_PAGE_H - COMMERCIAL_MARGIN - barH;
  ctx.page.drawRectangle({
    x: COMMERCIAL_MARGIN,
    y: barY,
    width: COMMERCIAL_CONTENT_W,
    height: barH,
    color: COMM_DARK_BG,
  });
  ctx.page.drawRectangle({
    x: COMMERCIAL_MARGIN,
    y: barY,
    width: 4,
    height: barH,
    color: COMM_ACCENT,
  });
  drawPdfText(ctx.page, preparePdfText(ctx.docTitle), {
    x: COMMERCIAL_MARGIN + 14,
    y: barY + 30,
    size: 14,
    font: ctx.sansBold,
    color: COMM_WHITE,
  });
  drawPdfText(ctx.page, preparePdfText(ctx.docSubtitle), {
    x: COMMERCIAL_MARGIN + 14,
    y: barY + 13,
    size: 8.5,
    font: ctx.mono,
    color: COMM_ACCENT,
  });
  const dateLabel = `Issued ${new Date().toISOString().slice(0, 10)}`;
  const dateW = measurePdfText(ctx.mono, dateLabel, 8);
  drawPdfText(ctx.page, dateLabel, {
    x: COMMERCIAL_PAGE_W - COMMERCIAL_MARGIN - 12 - dateW,
    y: barY + 22,
    size: 8,
    font: ctx.mono,
    color: COMM_WHITE,
  });
  ctx.y = barY - 16;
}

function ensureCommercialSpace(ctx: CommercialPdfContext, neededHeight: number): void {
  const bottomLimit = COMMERCIAL_MARGIN + 28;
  if (ctx.y - neededHeight < bottomLimit) {
    const nextPage = ctx.pdfDoc.addPage([COMMERCIAL_PAGE_W, COMMERCIAL_PAGE_H]);
    ctx.pages.push(nextPage);
    ctx.page = nextPage;
    ctx.y = COMMERCIAL_PAGE_H - COMMERCIAL_MARGIN - 12;
  }
}

function drawCommercialSectionHeading(ctx: CommercialPdfContext, title: string): void {
  ensureCommercialSpace(ctx, 28);
  ctx.y -= 6;
  ctx.page.drawRectangle({
    x: COMMERCIAL_MARGIN,
    y: ctx.y - 16,
    width: COMMERCIAL_CONTENT_W,
    height: 18,
    color: COMM_SURFACE,
  });
  drawPdfText(ctx.page, preparePdfText(title.toUpperCase()), {
    x: COMMERCIAL_MARGIN + 8,
    y: ctx.y - 11,
    size: 8.5,
    font: ctx.sansBold,
    color: COMM_INK,
  });
  ctx.y -= 24;
}

function drawCommercialKeyValueGrid(ctx: CommercialPdfContext, pairs: Array<[string, string]>, cols = 2): void {
  const colW = COMMERCIAL_CONTENT_W / cols;
  const rowH = 26;
  for (let i = 0; i < pairs.length; i += cols) {
    ensureCommercialSpace(ctx, rowH + 4);
    for (let c = 0; c < cols; c++) {
      const pair = pairs[i + c];
      if (!pair) continue;
      const x = COMMERCIAL_MARGIN + c * colW;
      drawPdfText(ctx.page, preparePdfText(pair[0]), {
        x,
        y: ctx.y - 8,
        size: 7.5,
        font: ctx.sansBold,
        color: COMM_MUTED,
      });
      drawPdfText(ctx.page, truncateToWidth(pair[1] || '—', ctx.mono, 9, colW - 12), {
        x,
        y: ctx.y - 20,
        size: 9,
        font: ctx.mono,
        color: COMM_INK,
      });
    }
    ctx.y -= rowH;
  }
  ctx.y -= 4;
}

interface CommercialTableCol {
  header: string;
  width: number;
  align?: 'left' | 'right';
  mono?: boolean;
}

function drawCommercialTable(
  ctx: CommercialPdfContext,
  columns: CommercialTableCol[],
  rows: Array<{ cells: string[]; bold?: boolean; shaded?: boolean }>,
): void {
  const headerH = 20;
  const rowH = 18;
  ensureCommercialSpace(ctx, headerH + rowH);

  const drawHeader = () => {
    ctx.page.drawRectangle({
      x: COMMERCIAL_MARGIN,
      y: ctx.y - headerH,
      width: COMMERCIAL_CONTENT_W,
      height: headerH,
      color: COMM_DARK_BG,
    });
    let x = COMMERCIAL_MARGIN;
    for (const col of columns) {
      const label = truncateToWidth(col.header, ctx.sansBold, 7.5, col.width - 8);
      const drawX = col.align === 'right' ? x + col.width - 5 - measurePdfText(ctx.sansBold, label, 7.5) : x + 5;
      drawPdfText(ctx.page, label, {
        x: drawX,
        y: ctx.y - 13,
        size: 7.5,
        font: ctx.sansBold,
        color: COMM_WHITE,
      });
      x += col.width;
    }
    ctx.y -= headerH;
  };

  drawHeader();

  for (const row of rows) {
    if (ctx.y - rowH < COMMERCIAL_MARGIN + 28) {
      ensureCommercialSpace(ctx, headerH + rowH);
      drawHeader();
    }
    if (row.shaded) {
      ctx.page.drawRectangle({
        x: COMMERCIAL_MARGIN,
        y: ctx.y - rowH,
        width: COMMERCIAL_CONTENT_W,
        height: rowH,
        color: COMM_SURFACE,
      });
    }
    let x = COMMERCIAL_MARGIN;
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const font = col.mono ? (row.bold ? ctx.monoBold : ctx.mono) : row.bold ? ctx.sansBold : ctx.sans;
      const text = truncateToWidth(row.cells[i] ?? '', font, 8, col.width - 8);
      const drawX = col.align === 'right' ? x + col.width - 5 - measurePdfText(font, text, 8) : x + 5;
      drawPdfText(ctx.page, text, {
        x: drawX,
        y: ctx.y - 12.5,
        size: 8,
        font,
        color: COMM_INK,
      });
      x += col.width;
    }
    ctx.page.drawLine({
      start: { x: COMMERCIAL_MARGIN, y: ctx.y - rowH },
      end: { x: COMMERCIAL_PAGE_W - COMMERCIAL_MARGIN, y: ctx.y - rowH },
      thickness: 0.5,
      color: COMM_LINE,
    });
    ctx.y -= rowH;
  }
  ctx.y -= 8;
}

function drawSizeRunMatrix(ctx: CommercialPdfContext, project: TechPackProject): void {
  const activeSizes = project.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const poSummary = summarizeOrderQuantities(project);
  const rawPo = project.orderQuantities?.byColorwaySize ?? {};

  if (project.colorways.length === 0 || activeSizes.length === 0) {
    ensureCommercialSpace(ctx, 20);
    drawPdfText(ctx.page, 'No colourway-by-size order quantities entered yet.', {
      x: COMMERCIAL_MARGIN,
      y: ctx.y - 12,
      size: 8.5,
      font: ctx.sans,
      color: COMM_MUTED,
    });
    ctx.y -= 20;
    return;
  }

  const cwColW = COMMERCIAL_CONTENT_W * 0.3;
  const totalColW = COMMERCIAL_CONTENT_W * 0.14;
  const sizeColW = (COMMERCIAL_CONTENT_W - cwColW - totalColW) / activeSizes.length;

  const cols: CommercialTableCol[] = [
    { header: 'Colourway', width: cwColW, align: 'left' },
    ...activeSizes.map((s) => ({
      header: s.code,
      width: sizeColW,
      align: 'right' as const,
      mono: true,
    })),
    { header: 'Total', width: totalColW, align: 'right', mono: true },
  ];

  const rows = [
    ...project.colorways.map((cw) => ({
      cells: [
        `${cw.code} ${cw.name}`.trim(),
        ...activeSizes.map((s) => String(rawPo[cw.id]?.[s.code] ?? 0)),
        String(poSummary.byColorway[cw.id] ?? 0),
      ],
    })),
    {
      bold: true,
      shaded: true,
      cells: [
        'SIZE TOTALS',
        ...activeSizes.map((s) => String(poSummary.bySize[s.code] ?? 0)),
        `${poSummary.grandTotal.toLocaleString()} pcs`,
      ],
    },
  ];
  drawCommercialTable(ctx, cols, rows);
}

async function finalizeCommercialPdf(ctx: CommercialPdfContext): Promise<Uint8Array> {
  const totalPages = ctx.pages.length;
  for (let i = 0; i < totalPages; i++) {
    const p = ctx.pages[i];
    const footerY = COMMERCIAL_MARGIN - 18;
    p.drawLine({
      start: { x: COMMERCIAL_MARGIN, y: footerY + 12 },
      end: { x: COMMERCIAL_PAGE_W - COMMERCIAL_MARGIN, y: footerY + 12 },
      thickness: 0.5,
      color: COMM_LINE,
    });
    drawPdfText(p, 'RUN APPAREL Tech Pack Studio', {
      x: COMMERCIAL_MARGIN,
      y: footerY,
      size: 7.5,
      font: ctx.sans,
      color: COMM_MUTED,
    });
    const pageLabel = `Page ${i + 1} of ${totalPages}`;
    const labelW = measurePdfText(ctx.mono, pageLabel, 7.5);
    drawPdfText(p, pageLabel, {
      x: COMMERCIAL_PAGE_W - COMMERCIAL_MARGIN - labelW,
      y: footerY,
      size: 7.5,
      font: ctx.mono,
      color: COMM_MUTED,
    });
  }
  return ctx.pdfDoc.save();
}

/**
 * Generates a formatted Cost Sheet PDF with `pdf-lib`.
 * Enforces `BrandCostingSheetSchema` stripping when `audience === 'brand'` so internal
 * staff fields (`labourCmt`, `overheadPct`, `marginPct`, staff `notes`) are never rendered.
 */
export async function renderCostSheetPdf(params: {
  project: TechPackProject;
  sheet: CostingSheetLike;
  audience: CostingAudience;
}): Promise<Uint8Array> {
  const isStaff = params.audience === 'staff';
  const sheet: CostingSheetLike = isStaff ? params.sheet : toBrandCostingSheet(params.sheet);
  const staffSheet = isStaff ? (sheet as CostingSheet) : null;
  const result = computeCosting(sheet);
  const { project } = params;

  const ctx = await createCommercialPdfContext(
    `${isStaff ? 'COST SHEET (INTERNAL)' : 'TARGET COST SHEET'} — ${project.style.styleName || project.style.styleCode}`,
    `STYLE ${project.style.styleCode}  ·  ${project.style.seasonOrCollection || 'SEASON TBD'}  ·  ${sheet.costCurrency} / ${sheet.quoteCurrency}`,
    { project, sheet },
  );

  drawCommercialSectionHeading(ctx, 'Style & Currency Overview');
  drawCommercialKeyValueGrid(
    ctx,
    [
      ['Style Code', project.style.styleCode],
      ['Style Name', project.style.styleName],
      ['Cost Currency', sheet.costCurrency],
      ['Quote Currency', sheet.quoteCurrency],
      [
        'Exchange Rate',
        sheet.exchangeRate
          ? `${sheet.exchangeRate} ${sheet.costCurrency} / 1 ${sheet.quoteCurrency}${sheet.exchangeRateDate ? ` (${sheet.exchangeRateDate})` : ''}`
          : 'Not set',
      ],
      ['Order Quantity', String(sheet.orderQuantity ?? summarizeOrderQuantities(project).grandTotal)],
    ],
    2,
  );

  drawCommercialSectionHeading(ctx, `Materials & Trims (${sheet.costCurrency})`);
  drawCommercialTable(
    ctx,
    [
      { header: 'Description', width: COMMERCIAL_CONTENT_W * 0.38, align: 'left' },
      { header: 'Cons.', width: COMMERCIAL_CONTENT_W * 0.12, align: 'right', mono: true },
      { header: 'Unit', width: COMMERCIAL_CONTENT_W * 0.1, align: 'left' },
      { header: 'Waste %', width: COMMERCIAL_CONTENT_W * 0.12, align: 'right', mono: true },
      { header: 'Unit Price', width: COMMERCIAL_CONTENT_W * 0.14, align: 'right', mono: true },
      { header: 'Line Cost', width: COMMERCIAL_CONTENT_W * 0.14, align: 'right', mono: true },
    ],
    [
      ...sheet.materialLines.map((line, idx) => ({
        cells: [
          line.description || 'Unnamed material',
          line.consumption === null ? '—' : String(line.consumption),
          line.unit || '—',
          `${line.wastePct}%`,
          line.unitPrice === null ? '—' : roundMoney(line.unitPrice).toFixed(2),
          result.lines[idx]?.cost === null || result.lines[idx]?.cost === undefined
            ? '—'
            : roundMoney(result.lines[idx].cost).toFixed(2),
        ],
      })),
      {
        bold: true,
        shaded: true,
        cells: ['Materials Total', '', '', '', '', formatCommercialMoney(result.materials, sheet.costCurrency)],
      },
    ],
  );

  drawCommercialSectionHeading(ctx, 'Costing Rollup & Summary');
  const summaryRows: Array<{ cells: string[]; bold?: boolean; shaded?: boolean }> = [
    { cells: ['Materials total', formatCommercialMoney(result.materials, sheet.costCurrency)] },
  ];
  if (staffSheet) {
    summaryRows.push({
      cells: ['Cut, make and trim (labour)', formatCommercialMoney(staffSheet.labourCmt, sheet.costCurrency)],
    });
  }
  summaryRows.push(
    { cells: ['Washing and finishing', formatCommercialMoney(sheet.washingFinishing, sheet.costCurrency)] },
    { cells: ['Print and embroidery', formatCommercialMoney(sheet.embellishment, sheet.costCurrency)] },
    { cells: ['Packaging', formatCommercialMoney(sheet.packaging, sheet.costCurrency)] },
    { cells: ['Testing', formatCommercialMoney(sheet.testing, sheet.costCurrency)] },
    { cells: ['Other direct costs', formatCommercialMoney(sheet.otherDirect, sheet.costCurrency)] },
    {
      bold: true,
      shaded: true,
      cells: ['Direct Cost Total', formatCommercialMoney(result.direct, sheet.costCurrency)],
    },
  );
  if (staffSheet) {
    summaryRows.push(
      { cells: [`Overhead (${staffSheet.overheadPct}%)`, formatCommercialMoney(result.overhead, sheet.costCurrency)] },
      { bold: true, cells: ['Cost per Garment', formatCommercialMoney(result.cost, sheet.costCurrency)] },
      {
        bold: true,
        cells: [
          `Target Selling Price (Margin ${staffSheet.marginPct}%)`,
          formatCommercialMoney(result.price, sheet.costCurrency),
        ],
      },
    );
    if (result.quotePrice !== null) {
      summaryRows.push({
        bold: true,
        shaded: true,
        cells: [
          `Target Selling Price (${sheet.quoteCurrency})`,
          formatCommercialMoney(result.quotePrice, sheet.quoteCurrency),
        ],
      });
    }
  } else {
    summaryRows.push(
      {
        cells: [
          `Base Unit FOB (${result.landedCurrency})`,
          formatCommercialMoney(result.baseUnitFob, result.landedCurrency),
        ],
      },
      {
        cells: [
          'Freight per unit',
          formatCommercialMoney(sheet.landedCosts?.freightPerUnit ?? 0, result.landedCurrency),
        ],
      },
      {
        cells: [
          `Import duty (${sheet.landedCosts?.dutyPct ?? 0}%)`,
          formatCommercialMoney(result.baseDutyAmount, result.landedCurrency),
        ],
      },
      {
        cells: [
          'Insurance per unit',
          formatCommercialMoney(sheet.landedCosts?.insurancePerUnit ?? 0, result.landedCurrency),
        ],
      },
      {
        bold: true,
        shaded: true,
        cells: [
          `Base Landed Cost (${result.landedCurrency})`,
          formatCommercialMoney(result.baseLandedCost, result.landedCurrency),
        ],
      },
    );
  }
  drawCommercialTable(
    ctx,
    [
      { header: 'Component', width: COMMERCIAL_CONTENT_W * 0.65, align: 'left' },
      { header: 'Amount', width: COMMERCIAL_CONTENT_W * 0.35, align: 'right', mono: true },
    ],
    summaryRows,
  );

  if (result.moqTiers.length > 0) {
    drawCommercialSectionHeading(ctx, `MOQ Volume Tiers (${result.landedCurrency})`);
    drawCommercialTable(
      ctx,
      [
        { header: 'Tier', width: COMMERCIAL_CONTENT_W * 0.24, align: 'left' },
        { header: 'Min Qty', width: COMMERCIAL_CONTENT_W * 0.14, align: 'right', mono: true },
        { header: 'Unit FOB', width: COMMERCIAL_CONTENT_W * 0.16, align: 'right', mono: true },
        { header: 'Landed', width: COMMERCIAL_CONTENT_W * 0.16, align: 'right', mono: true },
        { header: 'Order FOB', width: COMMERCIAL_CONTENT_W * 0.15, align: 'right', mono: true },
        { header: 'Order Landed', width: COMMERCIAL_CONTENT_W * 0.15, align: 'right', mono: true },
      ],
      result.moqTiers.map((tier) => ({
        cells: [
          tier.label || `${tier.minQuantity} pcs`,
          String(tier.minQuantity),
          roundMoney(tier.unitFob).toFixed(2),
          roundMoney(tier.landedCost).toFixed(2),
          roundMoney(tier.totalOrderFob).toFixed(2),
          roundMoney(tier.totalOrderLanded).toFixed(2),
        ],
      })),
    );
  }

  if (sheet.quotes.length > 0) {
    drawCommercialSectionHeading(ctx, `Factory Quotes (${sheet.quoteCurrency})`);
    drawCommercialTable(
      ctx,
      [
        { header: 'Vendor', width: COMMERCIAL_CONTENT_W * 0.34, align: 'left' },
        { header: 'Price', width: COMMERCIAL_CONTENT_W * 0.16, align: 'right', mono: true },
        { header: 'Incoterm', width: COMMERCIAL_CONTENT_W * 0.16, align: 'left' },
        { header: 'MOQ', width: COMMERCIAL_CONTENT_W * 0.14, align: 'right', mono: true },
        { header: 'Lead Time', width: COMMERCIAL_CONTENT_W * 0.2, align: 'right', mono: true },
      ],
      sheet.quotes.map((q) => ({
        cells: [
          q.party || 'Unnamed vendor',
          formatCommercialMoney(q.price, sheet.quoteCurrency),
          q.incoterm === 'other' && q.customIncotermLabel ? q.customIncotermLabel : q.incoterm,
          q.moq === null ? '—' : String(q.moq),
          q.leadTimeDays === null ? '—' : `${q.leadTimeDays} days`,
        ],
      })),
    );
  }

  if (staffSheet?.notes.trim()) {
    drawCommercialSectionHeading(ctx, 'Internal Staff Notes');
    ensureCommercialSpace(ctx, 24);
    drawPdfText(ctx.page, truncateToWidth(staffSheet.notes, ctx.sans, 8.5, COMMERCIAL_CONTENT_W), {
      x: COMMERCIAL_MARGIN,
      y: ctx.y - 10,
      size: 8.5,
      font: ctx.sans,
      color: COMM_INK,
    });
    ctx.y -= 20;
  }

  return finalizeCommercialPdf(ctx);
}

/**
 * Generates a formatted Request for Quotation (RFQ) Packet PDF with `pdf-lib`.
 * Always strips internal staff fields (`labourCmt`, `overheadPct`, `marginPct`, staff `notes`)
 * before rendering so external suppliers never see internal factory costing.
 */
export async function renderRfqPacketPdf(params: {
  project: TechPackProject;
  sheet: CostingSheetLike;
  quoteDeadline?: string;
  targetIncoterm?: string;
  notes?: string;
}): Promise<Uint8Array> {
  const brandSheet = toBrandCostingSheet(params.sheet);
  const result = computeCosting(brandSheet);
  const { project } = params;
  const poSummary = summarizeOrderQuantities(project);

  const ctx = await createCommercialPdfContext(
    `REQUEST FOR QUOTATION (RFQ) — ${project.style.styleName || project.style.styleCode}`,
    `STYLE ${project.style.styleCode}  ·  ${params.targetIncoterm || 'FOB'}  ·  QUOTE DEADLINE: ${params.quoteDeadline || 'TBD'}`,
    { project, brandSheet, options: params },
  );

  drawCommercialSectionHeading(ctx, 'Style & RFQ Terms');
  drawCommercialKeyValueGrid(
    ctx,
    [
      ['Style Code', project.style.styleCode],
      ['Style Name', project.style.styleName],
      ['Season', project.style.seasonOrCollection || '—'],
      ['Revision', `${project.revisionLabel} (Rev #${project.revisionNumber})`],
      ['Target Incoterm', params.targetIncoterm || 'FOB'],
      ['Quote Deadline', params.quoteDeadline || 'TBD'],
      ['Quote Currency', brandSheet.quoteCurrency],
      ['Planned Size-Run Total', `${poSummary.grandTotal.toLocaleString()} pcs`],
    ],
    2,
  );

  drawCommercialSectionHeading(ctx, 'Order Quantities by Colourway & Size');
  drawSizeRunMatrix(ctx, project);

  if (project.orderQuantities?.notes?.trim() || params.notes?.trim()) {
    drawCommercialSectionHeading(ctx, 'Delivery & RFQ Notes');
    const combinedNotes = [project.orderQuantities?.notes?.trim(), params.notes?.trim()].filter(Boolean).join(' · ');
    ensureCommercialSpace(ctx, 22);
    drawPdfText(ctx.page, truncateToWidth(combinedNotes, ctx.sans, 8.5, COMMERCIAL_CONTENT_W), {
      x: COMMERCIAL_MARGIN,
      y: ctx.y - 10,
      size: 8.5,
      font: ctx.sans,
      color: COMM_INK,
    });
    ctx.y -= 20;
  }

  drawCommercialSectionHeading(ctx, 'Bill of Materials (BOM) — Consumption & Waste');
  const bomRows =
    brandSheet.materialLines.length > 0
      ? brandSheet.materialLines.map((line) => ({
          cells: [
            line.description || 'Unnamed material',
            line.consumption === null ? '—' : String(line.consumption),
            line.unit || '—',
            `${line.wastePct}%`,
            line.consumption === null ? '—' : roundMoney(line.consumption * (1 + line.wastePct / 100)).toFixed(2),
          ],
        }))
      : project.bomEntries.map((bom) => {
          const cons = bom.consumptionPerUnit.value ?? bom.quantityPerUnit?.value ?? null;
          const waste = bom.wasteAllowancePct?.value ?? 0;
          return {
            cells: [
              `${bom.partCode} ${bom.componentName}`.trim(),
              cons === null ? '—' : String(cons),
              bom.consumptionUnit || '—',
              `${waste}%`,
              cons === null ? '—' : roundMoney(cons * (1 + waste / 100)).toFixed(2),
            ],
          };
        });

  drawCommercialTable(
    ctx,
    [
      { header: 'Material / Component', width: COMMERCIAL_CONTENT_W * 0.44, align: 'left' },
      { header: 'Consumption', width: COMMERCIAL_CONTENT_W * 0.14, align: 'right', mono: true },
      { header: 'Unit', width: COMMERCIAL_CONTENT_W * 0.12, align: 'left' },
      { header: 'Waste %', width: COMMERCIAL_CONTENT_W * 0.12, align: 'right', mono: true },
      { header: 'Eff. Cons.', width: COMMERCIAL_CONTENT_W * 0.18, align: 'right', mono: true },
    ],
    bomRows.length > 0 ? bomRows : [{ cells: ['No BOM lines entered yet.', '—', '—', '—', '—'] }],
  );

  if (result.moqTiers.length > 0) {
    drawCommercialSectionHeading(ctx, 'Requested MOQ Volume Tiers');
    drawCommercialTable(
      ctx,
      [
        { header: 'Tier', width: COMMERCIAL_CONTENT_W * 0.34, align: 'left' },
        { header: 'Min Quantity', width: COMMERCIAL_CONTENT_W * 0.22, align: 'right', mono: true },
        {
          header: `Target FOB (${result.landedCurrency})`,
          width: COMMERCIAL_CONTENT_W * 0.22,
          align: 'right',
          mono: true,
        },
        { header: 'Vendor Quote', width: COMMERCIAL_CONTENT_W * 0.22, align: 'right', mono: true },
      ],
      result.moqTiers.map((tier) => ({
        cells: [
          tier.label || `${tier.minQuantity} pcs`,
          `${tier.minQuantity.toLocaleString()} pcs`,
          roundMoney(tier.unitFob).toFixed(2),
          '____________',
        ],
      })),
    );
  }

  // Blank Supplier Quote Response Block
  drawCommercialSectionHeading(ctx, 'Supplier Quote Response (Complete & Return)');
  drawCommercialTable(
    ctx,
    [
      { header: 'Field', width: COMMERCIAL_CONTENT_W * 0.36, align: 'left' },
      { header: 'Vendor Response', width: COMMERCIAL_CONTENT_W * 0.64, align: 'left' },
    ],
    [
      { cells: ['Supplier / Factory Name', ''] },
      { cells: [`Quoted Unit Price (${brandSheet.quoteCurrency})`, ''] },
      { cells: ['Quoted Incoterm (FOB / CIF / DDP / EXW)', ''] },
      { cells: ['Minimum Order Quantity (MOQ)', ''] },
      { cells: ['Production Lead Time (days)', ''] },
      { cells: ['Quote Valid Until (YYYY-MM-DD)', ''] },
      { cells: ['Payment Terms', ''] },
      { cells: ['Authorized Name, Date & Signature', ''] },
    ],
  );

  return finalizeCommercialPdf(ctx);
}

/**
 * Generates a formal Commercial Purchase Order PDF with `pdf-lib`.
 * Includes buyer & vendor blocks, PO metadata, colourway-by-size quantity breakdown,
 * unit price, extended total in `quoteCurrency`, and approval signature lines.
 */
export async function renderPurchaseOrderPdf(params: {
  project: TechPackProject;
  sheet: CostingSheetLike;
  draft?: Partial<PurchaseOrderDraft>;
  buyerName?: string;
}): Promise<Uint8Array> {
  const { project, sheet } = params;
  const draft = PurchaseOrderDraftSchema.parse({
    ...(sheet.purchaseOrderDraft ?? {}),
    ...(params.draft ?? {}),
  });
  const poSummary = summarizeOrderQuantities(project);
  const currency = sheet.quoteCurrency || 'USD';
  const unitPrice = draft.unitPrice ?? null;
  const extendedTotal = unitPrice !== null ? roundMoney(poSummary.grandTotal * unitPrice) : null;
  const poNumber = draft.poNumber.trim() || `PO-${project.style.styleCode || 'DRAFT'}`;

  const ctx = await createCommercialPdfContext(
    `PURCHASE ORDER — ${poNumber}`,
    `STYLE ${project.style.styleCode}  ·  ${project.style.styleName}  ·  ${currency}`,
    { project, draft, buyerName: params.buyerName },
  );

  // Buyer & Vendor Blocks
  drawCommercialSectionHeading(ctx, 'Buyer & Vendor Information');
  drawCommercialKeyValueGrid(
    ctx,
    [
      ['Buyer', params.buyerName || 'RUN APPAREL Studio Client'],
      ['Vendor / Factory', draft.vendorName || 'TBD'],
      ['Style Reference', `${project.style.styleCode} — ${project.style.styleName}`],
      ['Vendor Address', draft.vendorAddress || '—'],
    ],
    2,
  );

  // PO Commercial Terms
  drawCommercialSectionHeading(ctx, 'Purchase Order Metadata & Terms');
  drawCommercialKeyValueGrid(
    ctx,
    [
      ['PO Number', poNumber],
      ['Incoterm', draft.incoterm || 'FOB'],
      ['Payment Terms', draft.paymentTerms || 'TBD'],
      ['Ex-Factory Date', draft.exFactoryDate || 'TBD'],
      ['Destination Port', draft.destinationPort || '—'],
      ['Currency', currency],
    ],
    2,
  );

  // Colourway x Size Quantity Breakdown
  drawCommercialSectionHeading(ctx, 'Order Quantity Breakdown (Colourway × Size)');
  drawSizeRunMatrix(ctx, project);

  // Commercial Line Total Summary
  drawCommercialSectionHeading(ctx, `Commercial Totals (${currency})`);
  drawCommercialTable(
    ctx,
    [
      { header: 'Style / Description', width: COMMERCIAL_CONTENT_W * 0.44, align: 'left' },
      { header: 'Total Qty', width: COMMERCIAL_CONTENT_W * 0.16, align: 'right', mono: true },
      { header: 'Unit Price', width: COMMERCIAL_CONTENT_W * 0.2, align: 'right', mono: true },
      { header: 'Extended Total', width: COMMERCIAL_CONTENT_W * 0.2, align: 'right', mono: true },
    ],
    [
      {
        cells: [
          `${project.style.styleCode} ${project.style.styleName}`.trim(),
          `${poSummary.grandTotal.toLocaleString()} pcs`,
          formatCommercialMoney(unitPrice, currency),
          formatCommercialMoney(extendedTotal, currency),
        ],
      },
      {
        bold: true,
        shaded: true,
        cells: [
          'GRAND TOTAL',
          `${poSummary.grandTotal.toLocaleString()} pcs`,
          formatCommercialMoney(unitPrice, currency),
          formatCommercialMoney(extendedTotal, currency),
        ],
      },
    ],
  );

  if (project.orderQuantities?.notes?.trim()) {
    drawCommercialSectionHeading(ctx, 'Delivery & Packaging Notes');
    ensureCommercialSpace(ctx, 22);
    drawPdfText(ctx.page, truncateToWidth(project.orderQuantities.notes, ctx.sans, 8.5, COMMERCIAL_CONTENT_W), {
      x: COMMERCIAL_MARGIN,
      y: ctx.y - 10,
      size: 8.5,
      font: ctx.sans,
      color: COMM_INK,
    });
    ctx.y -= 20;
  }

  // Approval Signature Lines
  drawCommercialSectionHeading(ctx, 'Approval & Acceptance');
  ensureCommercialSpace(ctx, 64);
  const sigW = (COMMERCIAL_CONTENT_W - 24) / 2;
  const sigTopY = ctx.y - 8;
  const sigLineY = sigTopY - 34;

  // Left: Buyer Approval
  drawPdfText(ctx.page, 'Buyer Authorized Approval', {
    x: COMMERCIAL_MARGIN,
    y: sigTopY,
    size: 8,
    font: ctx.sansBold,
    color: COMM_INK,
  });
  ctx.page.drawLine({
    start: { x: COMMERCIAL_MARGIN, y: sigLineY },
    end: { x: COMMERCIAL_MARGIN + sigW, y: sigLineY },
    thickness: 0.75,
    color: COMM_INK,
  });
  drawPdfText(ctx.page, 'Name / Signature / Date', {
    x: COMMERCIAL_MARGIN,
    y: sigLineY - 11,
    size: 7.5,
    font: ctx.sans,
    color: COMM_MUTED,
  });

  // Right: Vendor Acceptance
  const rightX = COMMERCIAL_MARGIN + sigW + 24;
  drawPdfText(ctx.page, 'Vendor Order Acceptance', {
    x: rightX,
    y: sigTopY,
    size: 8,
    font: ctx.sansBold,
    color: COMM_INK,
  });
  ctx.page.drawLine({
    start: { x: rightX, y: sigLineY },
    end: { x: rightX + sigW, y: sigLineY },
    thickness: 0.75,
    color: COMM_INK,
  });
  drawPdfText(ctx.page, 'Name / Stamp / Signature / Date', {
    x: rightX,
    y: sigLineY - 11,
    size: 7.5,
    font: ctx.sans,
    color: COMM_MUTED,
  });

  ctx.y = sigLineY - 24;
  return finalizeCommercialPdf(ctx);
}
