import { inferMaterialClass } from '../../domain/bomSyncEngine';
import type { TechPackProject } from '../../domain/schemas';
import type { FeedbackSection } from '../../domain/submissionWorkflowSchemas';
import type { ValidationSection } from '../../domain/validationEngine';

export interface PendingFocusTarget {
  section: ValidationSection | FeedbackSection;
  entityId?: string;
  field?: string;
  ruleId?: string;
  nonce: number;
}

export type ConsumeFocusTarget = (nonce: number, fallbackToHeading?: boolean) => void;

export const VALIDATION_HIGHLIGHT_RING =
  'ring-3 ring-focus ring-offset-2 ring-offset-surface transition-shadow duration-(--ui)';

export const VALIDATION_HIGHLIGHT_MS = 2400;

const RULE_TO_FIELD: Record<string, string> = {
  'VAL-ID-001': 'productSummary',
  'VAL-ID-002': 'customCategoryName',
  'VAL-SZ-001': 'baseSize',
  'VAL-POM-001': 'measurementMethod',
  'VAL-POM-002': 'baseSizeValue',
  'VAL-POM-003': 'toleranceMinus',
  'VAL-POM-004': 'pomCode',
  'VAL-POM-POSITIVE': 'baseSizeValue',
  'VAL-UNT-001': 'unit',
  'VAL-PRV-001': 'verificationStatus',
  'VAL-GRD-001': 'gradedValues',
  'VAL-GRD-002': 'gradingFormula',
  'VAL-GRD-003': 'stepIncrement',
  'VAL-GRD-004': 'gradingFormula',
  'VAL-GRD-005': 'stepIncrement',
  'VAL-GRD-006': 'gradedValues',
  'VAL-MAT-001': 'compositionFibers',
  'VAL-MAT-002': 'compositionFibers',
  'VAL-MAT-003': 'compositionFibers',
  'VAL-MAT-004': 'materialCode',
  'VAL-CW-001': 'colorways',
  'VAL-CW-002': 'colorwayMappings',
  'VAL-BOM-001': 'composition',
  'VAL-BOM-002': 'consumptionPerUnit',
  'VAL-BOM-003': 'partCode',
  'VAL-BOM-004': 'consumptionPerUnit',
  'VAL-BOM-005': 'wasteAllowancePct',
  'VAL-BOM-006': 'sizeVariants',
  'VAL-CON-001': 'constructionSpecs',
  'VAL-CON-002': 'stitchTypeIsoCode',
  'VAL-ART-001': 'dimensionsSpec',
  'VAL-ART-002': 'isPositionManufacturingApproved',
  'VAL-LBL-001': 'dimensionsSpec',
  'VAL-QA-001': 'actualResult',
};

export function resolveValidationField(
  target: Pick<PendingFocusTarget, 'field' | 'ruleId'>,
): string | undefined {
  if (target.field) return target.field;
  if (target.ruleId && target.ruleId in RULE_TO_FIELD) return RULE_TO_FIELD[target.ruleId];
  return undefined;
}

export type StyleFocusField = 'productSummary' | 'customCategoryName';

export function resolveStyleFocusField(
  target: Pick<PendingFocusTarget, 'field' | 'ruleId'>,
  categoryId: string,
): StyleFocusField | null {
  const field = resolveValidationField(target);
  if (field === 'customCategoryName') {
    return categoryId === 'custom_category' ? 'customCategoryName' : null;
  }
  if (field === 'productSummary') {
    return 'productSummary';
  }
  return null;
}

export type MeasurementCardFocusField =
  | 'measurementMethod'
  | 'tolerance'
  | 'stepIncrement'
  | 'baseSizeValue';

export function resolveMeasurementCardField(
  target: Pick<PendingFocusTarget, 'field' | 'ruleId'>,
): MeasurementCardFocusField {
  const field = resolveValidationField(target);
  if (field === 'measurementMethod') return 'measurementMethod';
  if (field === 'toleranceMinus' || field === 'tolerancePlus' || field === 'tolerance') return 'tolerance';
  if (field === 'stepIncrement') return 'stepIncrement';
  return 'baseSizeValue';
}

export type MeasurementSettingsFocusField = 'gradingFormula' | 'stepIncrement' | 'measurementMethod';

export type MeasurementTableFocusAction =
  | { type: 'settings'; focusField: MeasurementSettingsFocusField }
  | { type: 'cell'; columnIndex: number };

/**
 * Resolves whether a table-view finding should open MeasurementSettingsSheet
 * (for formula, increment, or method rules) or focus a specific grid column:
 * 0 = rowheader, 1 = toleranceMinus, 2 = tolerancePlus, 3 = base, 4+ = non-base sizes.
 */
export function resolveMeasurementTableAction(
  target: Pick<PendingFocusTarget, 'field' | 'ruleId'>,
  nonBaseSizeCodes: string[],
): MeasurementTableFocusAction {
  const field = resolveValidationField(target);
  if (field === 'gradingFormula') {
    return { type: 'settings', focusField: 'gradingFormula' };
  }
  if (field === 'stepIncrement') {
    return { type: 'settings', focusField: 'stepIncrement' };
  }
  if (field === 'measurementMethod') {
    return { type: 'settings', focusField: 'measurementMethod' };
  }
  if (field === 'toleranceMinus' || field === 'tolerance') {
    return { type: 'cell', columnIndex: 1 };
  }
  if (field === 'tolerancePlus') {
    return { type: 'cell', columnIndex: 2 };
  }
  if (field === 'baseSizeValue') {
    return { type: 'cell', columnIndex: 3 };
  }
  if (field?.startsWith('gradedSize:')) {
    const sizeCode = field.slice('gradedSize:'.length);
    const sizeIndex = nonBaseSizeCodes.indexOf(sizeCode);
    return { type: 'cell', columnIndex: sizeIndex >= 0 ? 4 + sizeIndex : 3 };
  }
  if (field === 'gradedValues') {
    return { type: 'cell', columnIndex: nonBaseSizeCodes.length > 0 ? 4 : 3 };
  }
  return { type: 'cell', columnIndex: 0 };
}

export type MaterialsTabKey = 'fabrics' | 'trims' | 'colours';

export interface MaterialsFocusPlan {
  tab: MaterialsTabKey;
  highlightEntityId?: string;
  openSheet?: 'material' | 'trim' | 'part' | 'colour';
  sheetEntityId?: string;
  scrollToSectionId?: string;
  found: boolean;
}

export function resolveMaterialsFocusPlan(
  target: Pick<PendingFocusTarget, 'section' | 'entityId' | 'field' | 'ruleId'>,
  project: Pick<TechPackProject, 'materials' | 'bomEntries' | 'colorways'>,
): MaterialsFocusPlan {
  const allMaterials = project.materials ?? [];
  const field = resolveValidationField(target);

  if (target.section === 'colorways') {
    if (!target.entityId) {
      return { tab: 'colours', scrollToSectionId: 'materials-colours-title', found: true };
    }
    const colour = project.colorways.find(c => c.id === target.entityId);
    if (!colour) return { tab: 'colours', found: false };
    return { tab: 'colours', highlightEntityId: colour.id, found: true };
  }

  if (target.section === 'materials') {
    if (!target.entityId) {
      return { tab: 'fabrics', scrollToSectionId: 'fabrics-layers-title', found: true };
    }
    const mat = allMaterials.find(m => m.id === target.entityId);
    if (!mat) return { tab: 'fabrics', found: false };
    const tab: MaterialsTabKey = inferMaterialClass(mat) === 'trim' ? 'trims' : 'fabrics';
    return { tab, highlightEntityId: mat.id, found: true };
  }

  if (target.section === 'bom') {
    if (!target.entityId) {
      return { tab: 'fabrics', found: false };
    }
    const part = project.bomEntries.find(p => p.id === target.entityId);
    if (!part) return { tab: 'fabrics', found: false };

    if (field === 'colorwayMappings') {
      return { tab: 'colours', scrollToSectionId: 'materials-colours-title', found: true };
    }

    const linkedMat = part.materialId ? allMaterials.find(m => m.id === part.materialId) : undefined;
    const bomOnlyFields = new Set(['partCode', 'consumptionPerUnit', 'wasteAllowancePct', 'sizeVariants']);
    if (linkedMat && (!field || !bomOnlyFields.has(field))) {
      const tab: MaterialsTabKey = inferMaterialClass(linkedMat) === 'trim' ? 'trims' : 'fabrics';
      return { tab, highlightEntityId: linkedMat.id, found: true };
    }

    const tab: MaterialsTabKey =
      linkedMat && inferMaterialClass(linkedMat) === 'trim' ? 'trims' : 'fabrics';
    return {
      tab,
      highlightEntityId: linkedMat?.id,
      openSheet: 'part',
      sheetEntityId: part.id,
      found: true,
    };
  }

  return { tab: 'fabrics', found: false };
}

export type SewingTabKey = 'sewing' | 'artwork' | 'labels' | 'packing' | 'quality';

export interface SewingFocusPlan {
  tab: SewingTabKey;
  highlightEntityId?: string;
  found: boolean;
}

export function resolveSewingFocusPlan(
  target: Pick<PendingFocusTarget, 'section' | 'entityId'>,
  project: Pick<
    TechPackProject,
    'constructionSpecs' | 'decorationSpecs' | 'labelPackagingSpecs' | 'qualityRequirements'
  >,
): SewingFocusPlan | null {
  if (target.section === 'construction') {
    if (!target.entityId) return { tab: 'sewing', found: true };
    const match = project.constructionSpecs.find(s => s.id === target.entityId);
    return match ? { tab: 'sewing', highlightEntityId: match.id, found: true } : { tab: 'sewing', found: false };
  }
  if (target.section === 'artwork') {
    if (!target.entityId) return { tab: 'artwork', found: true };
    const match = project.decorationSpecs.find(d => d.id === target.entityId);
    return match ? { tab: 'artwork', highlightEntityId: match.id, found: true } : { tab: 'artwork', found: false };
  }
  if (target.section === 'labels_packaging') {
    if (!target.entityId) return { tab: 'labels', found: true };
    const match = project.labelPackagingSpecs.find(l => l.id === target.entityId);
    return match ? { tab: 'labels', highlightEntityId: match.id, found: true } : { tab: 'labels', found: false };
  }
  if (target.section === 'quality') {
    if (!target.entityId) return { tab: 'quality', found: true };
    const match = (project.qualityRequirements ?? []).find(q => q.id === target.entityId);
    return match ? { tab: 'quality', highlightEntityId: match.id, found: true } : { tab: 'quality', found: false };
  }
  return null;
}

function isEditableInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  return (
    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
    !el.disabled &&
    !el.readOnly
  );
}

/**
 * Scrolls an element into view and moves keyboard focus safely:
 * - Editable mode: focuses the editable input/textarea if present, otherwise the element itself.
 * - Read-only mode: focuses the provided fallback container/heading (or the element container),
 *   never a disabled or read-only input.
 */
export function focusElementSafely(
  element: HTMLElement | null,
  options: { isReadOnly: boolean; fallbackEl?: HTMLElement | null },
): boolean {
  const { isReadOnly, fallbackEl } = options;
  if (!element) {
    if (fallbackEl) {
      fallbackEl.scrollIntoView({ block: 'center' });
      fallbackEl.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  element.scrollIntoView({ block: 'center', inline: 'center' });

  if (isReadOnly) {
    const target = fallbackEl ?? element;
    if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
      target.tabIndex = -1;
    }
    target.focus({ preventScroll: true });
    return true;
  }

  if (isEditableInput(element)) {
    element.focus({ preventScroll: true });
    return true;
  }

  const innerInput = element.querySelector('input:not(:disabled):not([readonly]), textarea:not(:disabled):not([readonly])');
  if (isEditableInput(innerInput)) {
    innerInput.focus({ preventScroll: true });
    return true;
  }

  if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) {
    element.tabIndex = -1;
  }
  element.focus({ preventScroll: true });
  return true;
}
