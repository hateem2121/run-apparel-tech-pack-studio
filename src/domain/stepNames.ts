import type { PdfSectionId } from './pdfPublishingSchemas';

/**
 * Single source of truth for the seven step names shared across Simple view,
 * Expert view, the factory PDF Table of Contents, and the review/comparison
 * screens (programme rule "one name per place", Hateem 4 Dec 2026).
 */
export const SHARED_STEPS = [
  { key: 'style', name: 'Style and sizes', line: 'What it is, and its sizes.' },
  { key: 'measurements', name: 'Measurements (POM)', line: 'Each place you measure, and how sizes grow (grading).' },
  { key: 'materials', name: 'Materials (BOM) and colours', line: 'Fabrics, trims, colours and lab dips.' },
  { key: 'sewing', name: 'Sewing, artwork and labels', line: 'How it is sewn, prints, labels and packing.' },
  { key: 'drawings', name: 'Drawings', line: 'Flat drawings with numbered pins.' },
  { key: 'markets', name: 'Markets and rules', line: 'Where it is sold, and the rules there (compliance).' },
  { key: 'samples', name: 'Samples and fit', line: 'Sample rounds, notes from the factory, and 3D.' },
] as const;

export type SharedStepKey = (typeof SHARED_STEPS)[number]['key'];
export type SharedStepOrWholePack = SharedStepKey | 'whole_pack';

export const SHARED_WHOLE_PACK = 'Whole pack';

export const PDF_SECTION_STEP_KEY: Record<PdfSectionId, SharedStepOrWholePack> = {
  cover: 'whole_pack',
  overview: 'style',
  drawings: 'drawings',
  measurements: 'measurements',
  grading: 'measurements',
  materials: 'materials',
  bom: 'materials',
  construction: 'sewing',
  artwork: 'sewing',
  labels_care: 'sewing',
  label_sheets: 'sewing',
  packaging: 'sewing',
  quality: 'sewing',
  compliance: 'markets',
  samples: 'samples',
  revisions: 'whole_pack',
  custom_sections: 'drawings',
};

export function sharedStepName(key: SharedStepOrWholePack): string {
  return key === 'whole_pack' ? SHARED_WHOLE_PACK : (SHARED_STEPS.find((step) => step.key === key)?.name ?? key);
}

export function pdfSectionStepName(sectionId: PdfSectionId): string {
  return sharedStepName(PDF_SECTION_STEP_KEY[sectionId]);
}
