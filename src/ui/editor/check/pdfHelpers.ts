import {
  PDF_SECTION_CATALOG,
  type PdfBrandingMode,
  type PdfDocumentConfiguration,
  type PdfDrawingViewFilter,
  type PdfEastAsianLocale,
  type PdfExportSourceType,
  type PdfPageOrientation,
  type PdfPageOrientationMode,
  type PdfPaperSize,
  type PdfSectionId,
  type PdfTableDensity,
} from '../../../domain/pdfPublishingSchemas';
import type { ProjectRevisionSummary, SubmissionSnapshotSummary } from '../../../domain/schemas';
import { groupByStep, STEP_OF_PDF_SECTION } from '../steps';
import { formatRevisionLabel } from './compareHelpers';

const PDF_SECTION_TITLE_MAP = Object.fromEntries(PDF_SECTION_CATALOG.map((meta) => [meta.id, meta.title])) as Record<
  PdfSectionId,
  string
>;

/** PDF sections grouped under the seven shared STEPS names (plus Whole pack). */
export const PDF_SECTION_GROUPS = groupByStep(PDF_SECTION_TITLE_MAP, STEP_OF_PDF_SECTION);

export const PDF_SOURCE_LABELS: Record<PdfExportSourceType, { label: string; help: string }> = {
  live_draft: {
    label: 'Working draft',
    help: 'Uses your latest saved edits.',
  },
  revision_snapshot: {
    label: 'Saved version',
    help: 'Uses an older saved snapshot.',
  },
  submitted_snapshot: {
    label: 'Submitted round',
    help: 'Uses a locked round sent for review.',
  },
};

export const PDF_PAPER_LABELS: Record<PdfPaperSize, string> = {
  A4: 'A4 (210 × 297 mm)',
  LETTER: 'US Letter (8.5 × 11 in)',
};

export const PDF_ORIENTATION_MODE_LABELS: Record<PdfPageOrientationMode, string> = {
  mixed_auto_landscape_matrices: 'Auto landscape for wide charts',
  portrait: 'All upright (portrait)',
  landscape: 'All wide (landscape)',
};

export const PDF_DENSITY_LABELS: Record<PdfTableDensity, string> = {
  compact: 'Compact (more rows per page)',
  standard: 'Standard',
  comfortable: 'Roomy (extra space)',
};

export const PDF_EAST_ASIAN_LABELS: Record<PdfEastAsianLocale, string> = {
  auto: 'Automatic',
  ja: 'Japanese',
  ko: 'Korean',
  'zh-Hans': 'Chinese (Simplified)',
};

export const PDF_DRAWING_VIEW_LABELS: Record<PdfDrawingViewFilter, string> = {
  front: 'Front',
  back: 'Back',
  side: 'Side',
  detail: 'Detail',
  interior: 'Inside',
};

export const PDF_BRANDING_LABELS: Record<PdfBrandingMode, string> = {
  run_apparel: 'RUN APPAREL header',
  customer_brand: 'Your brand header',
  neutral_factory: 'Plain factory sheet (no logo)',
};

export const PDF_HEADER_FOOTER_FIELDS = [
  { key: 'showStyleCodeInHeader', label: 'Style code in top bar' },
  { key: 'showRevisionInHeader', label: 'Version and round in top bar' },
  { key: 'showStatusInHeader', label: 'Status in top bar' },
  { key: 'showPageNumbersInFooter', label: 'Page numbers at bottom' },
  { key: 'showExportTimestampInFooter', label: 'Date and time at bottom' },
] as const;

export function toggleDrawingView(
  config: PdfDocumentConfiguration,
  view: PdfDrawingViewFilter,
): PdfDocumentConfiguration {
  const exists = config.includedDrawingViews.includes(view);
  return {
    ...config,
    includedDrawingViews: exists
      ? config.includedDrawingViews.filter((v) => v !== view)
      : [...config.includedDrawingViews, view],
  };
}

export function togglePdfSection(config: PdfDocumentConfiguration, sectionId: PdfSectionId): PdfDocumentConfiguration {
  return {
    ...config,
    presetId: 'custom_configuration',
    sections: config.sections.map((s) => (s.sectionId === sectionId ? { ...s, included: !s.included } : s)),
  };
}

export function movePdfSection(
  config: PdfDocumentConfiguration,
  index: number,
  direction: -1 | 1,
): PdfDocumentConfiguration {
  const sorted = config.sections.toSorted((a, b) => a.order - b.order);
  const targetIdx = index + direction;
  if (targetIdx < 0 || targetIdx >= sorted.length) return config;
  const copy = [...sorted];
  const temp = copy[index];
  copy[index] = copy[targetIdx];
  copy[targetIdx] = temp;
  return {
    ...config,
    presetId: 'custom_configuration',
    sections: copy.map((s, idx) => ({ ...s, order: idx })),
  };
}

export function setPdfSectionOrientation(
  config: PdfDocumentConfiguration,
  sectionId: PdfSectionId,
  value: 'auto' | PdfPageOrientation,
): PdfDocumentConfiguration {
  return {
    ...config,
    presetId: 'custom_configuration',
    sections: config.sections.map((s) =>
      s.sectionId === sectionId ? { ...s, pageOrientationOverride: value === 'auto' ? undefined : value } : s,
    ),
  };
}

export function togglePdfSectionEmpty(
  config: PdfDocumentConfiguration,
  sectionId: PdfSectionId,
): PdfDocumentConfiguration {
  return {
    ...config,
    presetId: 'custom_configuration',
    sections: config.sections.map((s) =>
      s.sectionId === sectionId ? { ...s, forceIncludeIfEmpty: !s.forceIncludeIfEmpty } : s,
    ),
  };
}

export interface ChangelogBaselineOption {
  ref: string;
  label: string;
}

/**
 * Returns valid automated changelog baselines for the active PDF export source,
 * excluding `currentSourceRef` so a snapshot or submission is never diffed against itself.
 */
export function getAvailableChangelogBaselines(params: {
  sourceType: PdfExportSourceType;
  sourceReferenceId?: string;
  revisions: ReadonlyArray<Pick<ProjectRevisionSummary, 'id' | 'revisionLabel' | 'revisionNumber'>>;
  submissions: ReadonlyArray<Pick<SubmissionSnapshotSummary, 'id' | 'submittedRevision'>>;
  isExternalStaffSnapshotReader: boolean;
}): {
  allOptionsCount: number;
  currentSourceRef: string | null;
  baselineOptions: ChangelogBaselineOption[];
  defaultBaseline: string | undefined;
} {
  const { sourceType, sourceReferenceId, revisions, submissions, isExternalStaffSnapshotReader } = params;
  const allOptions: ChangelogBaselineOption[] = [];
  if (!isExternalStaffSnapshotReader) {
    for (const rev of revisions) {
      allOptions.push({
        ref: `revision:${rev.id}`,
        label: formatRevisionLabel(rev.revisionLabel, rev.revisionNumber),
      });
    }
  }
  submissions.forEach((sub, idx) => {
    allOptions.push({
      ref: `submission:${sub.id}`,
      label: `Round #${submissions.length - idx} · Rev ${sub.submittedRevision}`,
    });
  });

  const effectiveRevisionId = sourceReferenceId || revisions[0]?.id;
  const effectiveSubmissionId = sourceReferenceId || submissions[0]?.id;
  const currentSourceRef =
    sourceType === 'revision_snapshot' && effectiveRevisionId
      ? `revision:${effectiveRevisionId}`
      : sourceType === 'submitted_snapshot' && effectiveSubmissionId
        ? `submission:${effectiveSubmissionId}`
        : null;

  const baselineOptions = currentSourceRef ? allOptions.filter((opt) => opt.ref !== currentSourceRef) : allOptions;

  return {
    allOptionsCount: allOptions.length,
    currentSourceRef,
    baselineOptions,
    defaultBaseline: baselineOptions[0]?.ref,
  };
}
