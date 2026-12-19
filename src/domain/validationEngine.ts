import { invalidProjectDimensions } from './measurementBounds';
import { getApplicablePartSizes, isPartSizeAmount } from './bomUnits';
import { getDuplicateMaterialCodes, normalizeMaterialCode } from './materialReferences';
import { groupMeasurementCodes } from './measurementCodes';
import {
  inspectCrossModuleRelationships,
  validateMaterialFiberComposition,
} from './manufacturingEngine';
import { findOutdatedCalculatedSizes, MAX_DIMENSION_MAGNITUDE, recalculateAllProjectPoms } from './measurementEngine';
import { sampleRoundFindings, signOffFindings } from './sampleEngine';
import { colourApprovalFindings } from './colourApprovalEngine';
import { factoryCommentFindings } from './factoryCommentEngine';
import { complianceFindings, hasComplianceRecords } from './complianceEngine';
import { threeDFindings } from './threeDEngine';
import { sharedStepName } from './stepNames';
import { TechPackProject } from './schemas';

export type ValidationSeverity = 'error' | 'warning' | 'info';

type ValidationCategory =
  | 'invalid_measurement'
  | 'missing_field'
  | 'unit_contradiction'
  | 'missing_grading'
  | 'invalid_formula'
  | 'circular_dependency'
  | 'unlinked_annotation'
  | 'broken_cross_reference'
  | 'material_composition_error'
  | 'bom_inconsistency'
  | 'colorway_discrepancy'
  | 'incomplete_construction'
  | 'artwork_placement_issue'
  | 'label_packaging_gap'
  | 'quality_verification_gap'
  | 'unverified_critical'
  | 'sample_follow_up'
  | 'compliance_gap';

export type ValidationSection =
  | 'style'
  | 'measurements'
  | 'materials'
  | 'bom'
  | 'construction'
  | 'colorways'
  | 'artwork'
  | 'labels_packaging'
  | 'quality'
  | 'drawings'
  | 'custom_sections'
  | 'samples'
  | 'compliance';

export interface ValidationFinding {
  id: string;
  ruleId: string;
  severity: ValidationSeverity;
  category: ValidationCategory;
  section: ValidationSection;
  entityId?: string;
  field?: string;
  title: string;
  detail: string;
  remediationHint: string;
}

interface SectionReadinessSummary {
  section: ValidationSection;
  status: 'ready' | 'warnings' | 'critical_incomplete' | 'not_applicable';
  errorCount: number;
  warningCount: number;
  infoCount: number;
}

export interface ValidationReadinessReport {
  projectId: string;
  revisionNumber: number;
  evaluatedAt: string;
  overallStatus: 'ready_for_submission' | 'draft_with_warnings' | 'incomplete_critical';
  canExportDraftPdfOrArchive: true; // Prompt 01 §5.10 & Prompt 05 §18: Never block draft saving/export due to warnings
  complianceDisclaimer: string;
  counts: {
    errors: number;
    warnings: number;
    info: number;
    verifiedMeasurements: number;
    totalMeasurements: number;
  };
  sectionReadiness: Record<ValidationSection, SectionReadinessSummary>;
  findings: ValidationFinding[];
}

const ALL_VALIDATION_SECTIONS: ValidationSection[] = [
  'style',
  'measurements',
  'materials',
  'bom',
  'construction',
  'colorways',
  'artwork',
  'labels_packaging',
  'quality',
  'drawings',
  'custom_sections',
  'samples',
  'compliance',
];

/**
 * Deterministic Specification Validation Engine (Prompt 01 §5.10, §6 & Prompt 05 §18).
 * Evaluates a TechPackProject across all manufacturing modules for missing critical fields,
 * unit contradictions, grading & formula errors, circular dependencies, material fiber composition
 * sums, BOM duplicates/quantities, colorway discrepancies, construction gaps, artwork approval states,
 * quality test evidence, broken cross-module links, and provenance readiness.
 */
export function validateTechPackProject(
  project: TechPackProject,
  evaluatedAt = new Date().toISOString()
): ValidationReadinessReport {
  const findings: ValidationFinding[] = [];
  let findingSeq = 1;

  const pushFinding = (
    finding: Omit<ValidationFinding, 'id' | 'ruleId'> & { ruleId?: string }
  ) => {
    findings.push({
      id: `val_${findingSeq}`,
      ruleId: finding.ruleId ?? `VAL-GEN-${String(findingSeq).padStart(3, '0')}`,
      ...finding,
    });
    findingSeq++;
  };

  // ============================================================================
  // 1. Style & Product Identity Checks (Prompt 05 §4 & §18)
  // ============================================================================
  if (!project.style.productSummary.trim()) {
    pushFinding({
      ruleId: 'VAL-ID-001',
      severity: 'warning',
      category: 'missing_field',
      section: 'style',
      field: 'productSummary',
      title: 'Missing Product Technical Summary',
      detail: `Style "${project.style.styleCode}" does not yet have a product construction summary.`,
      remediationHint:
        'Provide a concise technical description of silhouette, intended end-use, and fabric hand.',
    });
  }

  if (
    project.style.categoryId === 'custom_category' &&
    !project.style.customCategoryName?.trim()
  ) {
    pushFinding({
      ruleId: 'VAL-ID-002',
      severity: 'error',
      category: 'missing_field',
      section: 'style',
      field: 'customCategoryName',
      title: 'Custom Category Name Required',
      detail:
        'Project uses "User-Defined Custom Product Category" without specifying a custom category label.',
      remediationHint:
        `Specify a descriptive custom product category name in ${sharedStepName('style')}.`,
    });
  }

  // ============================================================================
  // 2. Size System Base Size Checks (Prompt 05 §5)
  // ============================================================================
  const applicableSizes = project.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const baseSizes = applicableSizes.filter((s) => s.isBaseSize);
  if (baseSizes.length !== 1) {
    pushFinding({
      ruleId: 'VAL-SZ-001',
      severity: 'error',
      category: 'missing_grading',
      section: 'measurements',
      field: 'baseSize',
      title: 'Exactly One Base Size Required',
      detail: `Size scale currently designates ${baseSizes.length} active base sizes.`,
      remediationHint:
        'Designate exactly one applicable size in the size scale as the Base Size.',
    });
  }

  // ============================================================================
  // 3. Points of Measure (POM), Units, Grading, Formulas & Provenance (Prompt 05 §§5, 6, 17, 18)
  // ============================================================================
  let verifiedMeasurements = 0;
  const validPomIds = new Set(project.pointsOfMeasure.map((p) => p.id));
  const validBomIds = new Set(project.bomEntries.map((b) => b.id));
  const validConstructionIds = new Set(project.constructionSpecs.map((c) => c.id));

  for (const rows of groupMeasurementCodes(project.pointsOfMeasure).values()) {
    if (rows.length < 2) continue;
    const labels = rows.map(row => `${row.pomCode} · ${row.name}`).join(', ');
    pushFinding({
      ruleId: 'VAL-POM-004',
      severity: 'error',
      category: 'invalid_measurement',
      section: 'measurements',
      entityId: rows[0].id,
      field: 'pomCode',
      title: 'Measurements share a code',
      detail: `These measurements need distinct codes: ${labels}.`,
      remediationHint: `Open ${sharedStepName('measurements')}. Select a measurement code to change it, then check any formulas using the old code.`,
    });
  }

  // Detect circular dependencies in POM formulas first
  const { poms: recalculatedPoms, circularCycles: circularPomCycles, issues: gradingIssues } = recalculateAllProjectPoms(
    project.pointsOfMeasure,
    applicableSizes,
    project.lastSavedByUserId,
    project.revisionNumber,
    project.updatedAt
  );
  const cyclicPomIdSet = new Set(circularPomCycles.map((c) => c.pomId));
  for (const cycle of circularPomCycles) {
    pushFinding({
      ruleId: 'VAL-GRD-004',
      severity: 'error',
      category: 'circular_dependency',
      section: 'measurements',
      entityId: cycle.pomId,
      field: 'gradingFormula',
      title: `Circular Grading Formula Dependency on ${cycle.pomCode}`,
      detail: `POM "${cycle.pomCode}" participates in a circular formula reference chain: ${cycle.cyclePath.join(' -> ')}.`,
      remediationHint:
        'Break the circular reference so each formula depends only on independent POMs or BASE/INDEX/STEP.',
    });
  }

  for (const { measurement, size } of invalidProjectDimensions(project)) {
    pushFinding({
      ruleId: 'VAL-POM-POSITIVE',
      severity: 'error',
      category: 'invalid_measurement',
      section: 'measurements',
      entityId: measurement.id,
      field: size === 'base size' ? 'baseSizeValue' : `gradedSize:${size}`,
      title: `${measurement.name}: ${size} must be greater than zero`,
      detail: 'Physical dimensions must be greater than zero.',
      remediationHint: 'Enter a positive dimension or clear the field if the value is unknown.',
    });
  }

  for (const [index, pom] of project.pointsOfMeasure.entries()) {
    const outdatedSizes = findOutdatedCalculatedSizes(pom, recalculatedPoms[index], applicableSizes);
    if (outdatedSizes.length) {
      pushFinding({
        ruleId: 'VAL-GRD-006',
        severity: 'error',
        category: 'missing_grading',
        section: 'measurements',
        entityId: pom.id,
        field: 'gradedValues',
        title: `Saved sizes for ${pom.pomCode} need recalculating`,
        detail: `Sizes ${outdatedSizes.join(', ')} for ${pom.pomCode} no longer match the grading rule.`,
        remediationHint: `Open ${sharedStepName('measurements')}, choose Recalculate sizes, review the numbers, then save the pack.`,
      });
    }
    const isVerifiedOrApproved =
      (pom.baseSizeValue.verificationStatus === 'verified' ||
        pom.baseSizeValue.verificationStatus === 'factory_approved' ||
        pom.baseSizeValue.verificationStatus === 'staff_reviewed') &&
      pom.baseSizeValue.value !== null;

    if (isVerifiedOrApproved) {
      verifiedMeasurements++;
    }

    if (!pom.measurementMethod.trim()) {
      pushFinding({
        ruleId: 'VAL-POM-001',
        severity: 'warning',
        category: 'missing_field',
        section: 'measurements',
        entityId: pom.id,
        field: 'measurementMethod',
        title: `Missing Measurement Method on ${pom.pomCode}`,
        detail: `POM "${pom.pomCode} (${pom.name})" does not describe how the measurement is taken.`,
        remediationHint:
          'Describe the exact landmark-to-landmark measurement method and garment tension state.',
      });
    }

  // Check unit contradiction against project baseMeasurementUnit
    if (pom.unit !== project.baseMeasurementUnit) {
      pushFinding({
        ruleId: 'VAL-UNT-001',
        severity: 'warning',
        category: 'unit_contradiction',
        section: 'measurements',
        entityId: pom.id,
        field: 'unit',
        title: `Mixed Measurement Unit on ${pom.pomCode}`,
        detail: `POM "${pom.pomCode} (${pom.name})" uses "${pom.unit}" while project base unit is "${project.baseMeasurementUnit}".`,
        remediationHint: `Convert ${pom.pomCode} to ${project.baseMeasurementUnit} so factory spec sheets remain uniform.`,
      });
    }

    // Check missing base size value
    if (pom.baseSizeValue.value === null || pom.baseSizeValue.origin === 'missing') {
      pushFinding({
        ruleId: 'VAL-POM-002',
        severity: 'error',
        category: 'missing_field',
        section: 'measurements',
        entityId: pom.id,
        field: 'baseSizeValue',
        title: `Missing Base-Size Measurement for ${pom.pomCode}`,
        detail: `${pom.pomCode} (${pom.name}) has no base-size dimension value entered.`,
        remediationHint: 'Enter a measured or specification base-size dimension.',
      });
    } else if (!isVerifiedOrApproved) {
      pushFinding({
        ruleId: 'VAL-PRV-001',
        severity: 'info',
        category: 'unverified_critical',
        section: 'measurements',
        entityId: pom.id,
        field: 'verificationStatus',
        title: `Unverified Base Dimension for ${pom.pomCode}`,
        detail: `${pom.pomCode} has value ${pom.baseSizeValue.value} ${pom.unit} (${pom.baseSizeValue.origin}, status: ${pom.baseSizeValue.verificationStatus}) and awaits staff/sample verification.`,
        remediationHint:
          'Verify physical sample or pattern spec and record verification provenance.',
      });
    }

    // Check tolerances
    if (pom.toleranceMinus.value === null || pom.tolerancePlus.value === null) {
      pushFinding({
        ruleId: 'VAL-POM-003',
        severity: 'warning',
        category: 'missing_field',
        section: 'measurements',
        entityId: pom.id,
        field: pom.toleranceMinus.value === null ? 'toleranceMinus' : 'tolerancePlus',
        title: `Missing Tolerance Bounds on ${pom.pomCode}`,
        detail: `${pom.pomCode} is missing minus or plus manufacturing tolerance values.`,
        remediationHint:
          'Specify explicit +/- tolerances (e.g., -0.5 / +0.5 cm) for quality control inspection.',
      });
    }

    const rowIssues = gradingIssues.get(pom.id);
    if (rowIssues?.size && !cyclicPomIdSet.has(pom.id) && pom.baseSizeValue.value !== null) {
      const isFormula = pom.gradingMethod === 'formula';
      const missingIncrement = pom.gradingMethod === 'incremental' && pom.stepIncrement === null;
      if (!missingIncrement) {
        const errorsByMessage = new Map<string, string[]>();
        for (const [size, message] of rowIssues) {
          const sizes = errorsByMessage.get(message) ?? [];
          sizes.push(size);
          errorsByMessage.set(message, sizes);
        }
        pushFinding({
          ruleId: isFormula ? 'VAL-GRD-002' : 'VAL-GRD-005',
          severity: 'error',
          category: isFormula ? 'invalid_formula' : 'missing_grading',
          section: 'measurements',
          entityId: pom.id,
          field: isFormula ? 'gradingFormula' : 'stepIncrement',
          title: `Check the ${isFormula ? 'formula' : 'size steps'} for ${pom.pomCode}`,
          detail: [...errorsByMessage].map(([message, sizes]) => `Sizes ${sizes.join(', ')}. ${message}`).join(' '),
          remediationHint: isFormula
            ? 'Use BASE for the base measurement, INDEX for the number of size steps, STEP for your step, or the code of another measurement.'
            : 'Check the step and base measurement for each listed size.',
        });
      }
    }

    if (pom.gradingMethod === 'incremental' && pom.stepIncrement === null) {
      pushFinding({
        ruleId: 'VAL-GRD-003',
        severity: 'error',
        category: 'missing_grading',
        section: 'measurements',
        entityId: pom.id,
        field: 'stepIncrement',
        title: `Missing Step Increment on ${pom.pomCode}`,
        detail: `${pom.pomCode} is set to Incremental Grading but has no step increment value.`,
        remediationHint:
          'Provide a numeric grading step increment or switch to Manual grading.',
      });
    }

    // Check missing graded values across sizes when base value exists and grading is applicable
    const isMultiSizeScale =
      applicableSizes.length > 1 &&
      pom.gradingMethod !== 'not_applicable' &&
      project.sizeSystem.sizeType !== 'one_size';

    if (pom.baseSizeValue.value !== null && isMultiSizeScale) {
      const missingSizes = applicableSizes.filter((sz) => {
        if (sz.isBaseSize) return false;
        const cell = pom.gradedValues[sz.code];
        return !cell || cell.value === null || cell.origin === 'missing';
      });
      if (missingSizes.length > 0) {
        pushFinding({
          ruleId: 'VAL-GRD-001',
          severity: 'warning',
          category: 'missing_grading',
          section: 'measurements',
          entityId: pom.id,
          field: `gradedSize:${missingSizes[0].code}`,
          title: `Incomplete Size Grading on ${pom.pomCode}`,
          detail: `${pom.pomCode} is missing graded values for size(s): ${missingSizes
            .map((s) => s.code)
            .join(', ')}.`,
          remediationHint:
            'Enter graded values manually or run Grading Recalculation.',
        });
      }
    }
  }

  // ============================================================================
  // 4. Material Specification Checks (Prompt 05 §7 & Prompt 06 §20)
  // ============================================================================
  const materials = project.materials ?? [];
  const materialIdMap = new Map(materials.map(m => [m.id, m]));
  const duplicateMaterialCodes = getDuplicateMaterialCodes(materials);
  for (const mat of materials) {
    const code = normalizeMaterialCode(mat.materialCode);
    if (!code || duplicateMaterialCodes.has(code)) {
      pushFinding({
        ruleId: 'VAL-MAT-004',
        severity: 'error',
        category: 'bom_inconsistency',
        section: 'materials',
        entityId: mat.id,
        field: 'materialCode',
        title: code ? `Repeated material code “${mat.materialCode.trim()}”` : 'Material code missing',
        detail: 'Each material needs its own code so the parts list and the factory file can show the right material.',
        remediationHint: 'Give this material a code that is different from every other material in the pack.',
      });
    }
    const fiberCheck = validateMaterialFiberComposition(mat);
    if (
      fiberCheck.status === 'invalid_exceeds_100' ||
      fiberCheck.status === 'invalid_negative_fiber'
    ) {
      pushFinding({
        ruleId: 'VAL-MAT-001',
        severity: 'error',
        category: 'material_composition_error',
        section: 'materials',
        entityId: mat.id,
        field: 'compositionFibers',
        title: `Invalid Fiber Composition Total on ${mat.materialCode}`,
        detail: fiberCheck.message,
        remediationHint:
          'Adjust fiber percentages so all components are positive and sum to 100% (±0.05%).',
      });
    } else if (fiberCheck.status === 'invalid_marked_complete_total') {
      pushFinding({
        ruleId: 'VAL-MAT-003',
        severity: 'error',
        category: 'material_composition_error',
        section: 'materials',
        entityId: mat.id,
        field: 'compositionFibers',
        title: `Material "${mat.materialCode}" Marked Complete With Invalid Fiber Sum`,
        detail: fiberCheck.message,
        remediationHint:
          'Make sure the fibre percentages add up to 100% (within 0.05%), or uncheck "Mark fibre mix complete" while drafting.',
      });
    } else if (fiberCheck.status === 'incomplete_partial_draft') {
      pushFinding({
        ruleId: 'VAL-MAT-002',
        severity: 'warning',
        category: 'material_composition_error',
        section: 'materials',
        entityId: mat.id,
        field: 'compositionFibers',
        title: `Incomplete Fiber Composition on ${mat.materialCode}`,
        detail: fiberCheck.message,
        remediationHint:
          'Complete the fiber composition breakdown so percentages sum to 100% (±0.05%).',
      });
    }
  }

  // ============================================================================
  // 5. Colorways & BOM Consistency Checks (Prompt 05 §§8 & 10)
  // ============================================================================
  if (project.colorways.length === 0) {
    pushFinding({
      ruleId: 'VAL-CW-001',
      severity: 'warning',
      category: 'colorway_discrepancy',
      section: 'colorways',
      field: 'colorways',
      title: 'No Colorways Defined',
      detail: 'Project does not specify any production colorways.',
      remediationHint:
        'Add at least one colorway variant with colour reference code.',
    });
  }

  const seenBomPartCodes = new Set<string>();
  for (const bom of project.bomEntries) {
    const normalizedPartCode = bom.partCode.trim().toUpperCase();
    if (seenBomPartCodes.has(normalizedPartCode)) {
      pushFinding({
        ruleId: 'VAL-BOM-003',
        severity: 'error',
        category: 'bom_inconsistency',
        section: 'bom',
        entityId: bom.id,
        field: 'partCode',
        title: `Duplicate BOM Part Code "${bom.partCode}"`,
        detail: `Multiple BOM entries use part code "${bom.partCode}", causing ambiguous purchasing and construction references.`,
        remediationHint:
          'Assign a unique part code to each BOM component (e.g., FAB-01, FAB-02, ZIP-01).',
      });
    }
    seenBomPartCodes.add(normalizedPartCode);

    const linkedMat = bom.materialId ? materialIdMap.get(bom.materialId) : undefined;
    const hasLinkedMatComp = Boolean(
      linkedMat &&
        (linkedMat.compositionFibers.length > 0 ||
          (linkedMat.compositionSummary.value && linkedMat.compositionSummary.origin !== 'missing')),
    );

    if ((!bom.composition.value || bom.composition.origin === 'missing') && !hasLinkedMatComp) {
      pushFinding({
        ruleId: 'VAL-BOM-001',
        severity: 'warning',
        category: 'bom_inconsistency',
        section: 'bom',
        entityId: bom.id,
        field: 'composition',
        title: `Missing Material Composition on ${bom.partCode}`,
        detail: `BOM item "${bom.partCode} (${bom.componentName})" has no fiber or material composition specified.`,
        remediationHint:
          'Specify material composition (e.g., 100% Combed Organic Cotton, 88% Recycled Poly / 12% Elastane) or link to a Material Specification.',
      });
    }

    const usualAmount = bom.consumptionPerUnit.value ?? bom.quantityPerUnit?.value ?? null;
    if (usualAmount === null) {
      pushFinding({
        ruleId: 'VAL-BOM-002',
        severity: 'info',
        category: 'bom_inconsistency',
        section: 'bom',
        entityId: bom.id,
        field: 'consumptionPerUnit',
        title: `Unestimated Material Consumption on ${bom.partCode}`,
        detail: `BOM item "${bom.partCode}" does not yet have a unit consumption estimate.`,
        remediationHint:
          'Record estimated consumption per unit for costing and marker planning.',
      });
    } else if (!isPartSizeAmount(usualAmount) || usualAmount === 0) {
      pushFinding({
        ruleId: 'VAL-BOM-004',
        severity: 'error',
        category: 'bom_inconsistency',
        section: 'bom',
        entityId: bom.id,
        field: 'consumptionPerUnit',
        title: `Check the usual amount for ${bom.partCode}`,
        detail: `The saved amount is ${usualAmount} ${bom.consumptionUnit}.`,
        remediationHint: `Enter an amount greater than zero and no more than ${MAX_DIMENSION_MAGNITUDE.toLocaleString('en')}.`,
      });
    }

    const wasteAllowance = bom.wasteAllowancePct?.value;
    if (bom.sizeVariants) {
      for (const size of getApplicablePartSizes(bom, project.sizeSystem.sizes)) {
        const amount = bom.sizeVariants[size.code]?.quantityOverride;
        if (amount == null || isPartSizeAmount(amount)) continue;
        pushFinding({
          ruleId: 'VAL-BOM-006',
          severity: 'error',
          category: 'bom_inconsistency',
          section: 'bom',
          entityId: bom.id,
          field: 'sizeVariants',
          title: `Check the amount for ${bom.partCode} in size ${size.code}`,
          detail: `The saved amount is ${amount} ${bom.consumptionUnit}.`,
          remediationHint: `Enter an amount from 0 to ${MAX_DIMENSION_MAGNITUDE.toLocaleString('en')}, or leave the size blank to use the usual amount.`,
        });
      }
    }
    if (wasteAllowance != null && (wasteAllowance < 0 || wasteAllowance > 100)) {
      pushFinding({
        ruleId: 'VAL-BOM-005',
        severity: 'error',
        category: 'bom_inconsistency',
        section: 'bom',
        entityId: bom.id,
        field: 'wasteAllowancePct',
        title: `Waste allowance outside 0–100% on ${bom.partCode}`,
        detail: `The saved waste allowance is ${wasteAllowance}%.`,
        remediationHint: 'Enter a percentage from 0 to 100, or leave it blank until known.',
      });
    }

    // Check if active colorways are mapped on BOM item
    for (const cw of project.colorways.filter((c) => c.status === 'active')) {
      if (!bom.colorwayMappings[cw.id]?.trim()) {
        pushFinding({
          ruleId: 'VAL-CW-002',
          severity: 'info',
          category: 'colorway_discrepancy',
          section: 'bom',
          entityId: bom.id,
          field: 'colorwayMappings',
          title: `Missing Colorway Mapping on ${bom.partCode} for ${cw.name}`,
          detail: `BOM component "${bom.partCode}" does not specify the dye/trim shade for active colorway "${cw.code} - ${cw.name}".`,
          remediationHint:
            'Assign the specific component shade or Pantone code per colorway.',
        });
      }
    }
  }

  // ============================================================================
  // 6. Construction & Workmanship Checks (Prompt 05 §9)
  // ============================================================================
  if (project.constructionSpecs.length === 0) {
    pushFinding({
      ruleId: 'VAL-CON-001',
      severity: 'warning',
      category: 'incomplete_construction',
      section: 'construction',
      field: 'constructionSpecs',
      title: 'No Seam or Stitch Construction Specifications',
      detail: 'Project has no construction or seam assembly instructions recorded.',
      remediationHint:
        'Add stitch types (ISO 4915), seam types (ISO 4916), and SPI / seam allowance details.',
    });
  } else {
    for (const con of project.constructionSpecs) {
      if (!con.stitchTypeIsoCode.trim() || !con.seamType.trim()) {
        pushFinding({
          ruleId: 'VAL-CON-002',
          severity: 'warning',
          category: 'incomplete_construction',
          section: 'construction',
          entityId: con.id,
          field: !con.stitchTypeIsoCode.trim() ? 'stitchTypeIsoCode' : 'seamType',
          title: `Incomplete Stitch/Seam Spec on ${con.operationCode}`,
          detail: `Operation "${con.operationCode} (${con.areaOrSeam})" is missing stitch type or seam structure.`,
          remediationHint: 'Provide stitch class and seam construction detail.',
        });
      }
    }
  }

  // ============================================================================
  // 7. Artwork, Labeling, Packaging & Quality Checks (Prompt 05 §§11–14)
  // ============================================================================
  for (const dec of project.decorationSpecs) {
    if (!dec.dimensionsSpec.value || dec.dimensionsSpec.origin === 'missing') {
      pushFinding({
        ruleId: 'VAL-ART-001',
        severity: 'warning',
        category: 'artwork_placement_issue',
        section: 'artwork',
        entityId: dec.id,
        field: 'dimensionsSpec',
        title: `Missing Artwork Dimensions on ${dec.code}`,
        detail: `Artwork "${dec.code} (${dec.name})" is missing explicit width/height dimensions.`,
        remediationHint:
          'Specify exact width and height artwork dimensions and placement reference landmarks.',
      });
    }
    if (
      (dec.verificationStatus === 'verified' ||
        dec.verificationStatus === 'factory_approved') &&
      !dec.isPositionManufacturingApproved
    ) {
      pushFinding({
        ruleId: 'VAL-ART-002',
        severity: 'warning',
        category: 'artwork_placement_issue',
        section: 'artwork',
        entityId: dec.id,
        field: 'isPositionManufacturingApproved',
        title: `Artwork "${dec.code}" Verified Without Manufacturing Position Approval`,
        detail: `Artwork "${dec.code}" is marked ${dec.verificationStatus}, but its placement position is still flagged as visual preview only.`,
        remediationHint:
          'Confirm placement reference landmarks and mark positioning as manufacturing-approved.',
      });
    }
  }

  for (const lbl of project.labelPackagingSpecs) {
    if (!lbl.dimensionsSpec.value || lbl.dimensionsSpec.origin === 'missing') {
      pushFinding({
        ruleId: 'VAL-LBL-001',
        severity: 'info',
        category: 'label_packaging_gap',
        section: 'labels_packaging',
        entityId: lbl.id,
        field: 'dimensionsSpec',
        title: `Missing Dimensions on Label/Packaging Spec (${lbl.type})`,
        detail: `Label/packaging record "${lbl.type}" at "${lbl.placement}" has no dimensions entered.`,
        remediationHint:
          'Specify label/packaging dimensions (e.g., 40 mm x 25 mm) and attachment method.',
      });
    }
  }

  for (const qa of project.qualityRequirements ?? []) {
    if (
      qa.reviewDecision === 'accepted_verified' &&
      (!qa.actualResult.value || !qa.supportingEvidenceNote.trim())
    ) {
      pushFinding({
        ruleId: 'VAL-QA-001',
        severity: 'error',
        category: 'quality_verification_gap',
        section: 'quality',
        entityId: qa.id,
        field: !qa.actualResult.value ? 'actualResult' : 'supportingEvidenceNote',
        title: `Verified Quality Requirement "${qa.code}" Missing Test Result or Evidence`,
        detail: `Quality requirement "${qa.code} (${qa.requiredSpecification})" is marked accepted_verified without recorded actual test results and supporting evidence.`,
        remediationHint:
          'Record the actual inspection/laboratory result and supporting evidence reference before marking accepted_verified.',
      });
    }
  }

  // ============================================================================
  // 8. Custom Section Required Field Checks (Prompt 05 §15)
  // ============================================================================
  for (const sec of project.customSections ?? []) {
    for (const fld of sec.fields) {
      if (fld.required && (!fld.value.value || fld.value.origin === 'missing')) {
        pushFinding({
          ruleId: 'VAL-CST-001',
          severity: 'error',
          category: 'missing_field',
          section: 'custom_sections',
          entityId: fld.id,
          title: `Missing Required Custom Field "${fld.label}"`,
          detail: `Custom section "${sec.title}" requires field "${fld.label}", which currently has no value.`,
          remediationHint: `Enter a value for "${fld.label}" in custom section "${sec.title}".`,
        });
      }
    }
  }

  // ============================================================================
  // 9. Cross-Module Relationship Integrity Checks (Prompt 05 §16)
  // ============================================================================
  const brokenCrossLinks = inspectCrossModuleRelationships(project);
  for (const link of brokenCrossLinks) {
    const mappedSection: ValidationSection =
      link.sourceSection === 'bom'
        ? 'bom'
        : link.sourceSection === 'construction'
          ? 'construction'
          : link.sourceSection === 'artwork'
            ? 'artwork'
            : link.sourceSection === 'labels_packaging'
              ? 'labels_packaging'
              : link.sourceSection === 'quality'
                ? 'quality'
                : 'custom_sections';

    pushFinding({
      ruleId: 'VAL-XREF-001',
      severity: 'error',
      category: 'broken_cross_reference',
      section: mappedSection,
      entityId: link.sourceId,
      title: `Broken Cross-Module Reference on ${link.sourceLabel}`,
      detail: link.description,
      remediationHint: link.remediationHint,
    });
  }

  // ============================================================================
  // 10. Drawing Annotation Link Integrity Checks
  // ============================================================================
  const seenAnnotationIds = new Set<string>();
  for (const drw of project.drawings) {
    const objectIdSet = new Set((drw.vectorObjects ?? []).map((o) => o.id));
    for (const ann of drw.annotations) {
      if (seenAnnotationIds.has(ann.id)) {
        pushFinding({
          ruleId: 'VAL-DRW-001',
          severity: 'error',
          category: 'unlinked_annotation',
          section: 'drawings',
          entityId: ann.id,
          title: `Duplicate Callout ID "${ann.id}" on ${drw.title}`,
          detail: `Multiple annotations share ID "${ann.id}", which causes ambiguous specification linking.`,
          remediationHint: 'Remove or regenerate the duplicate callout annotation.',
        });
      }
      seenAnnotationIds.add(ann.id);

      const hasAnyLink = Boolean(
        ann.linkedPomId || ann.linkedBomId || ann.linkedConstructionId
      );
      if (!hasAnyLink && ann.annotationKind !== 'text_note') {
        pushFinding({
          ruleId: 'VAL-DRW-002',
          severity: 'warning',
          category: 'unlinked_annotation',
          section: 'drawings',
          entityId: ann.id,
          title: `Unlinked Callout "${ann.label}" on ${drw.title}`,
          detail:
            'Drawing annotation callout is not linked to any POM, BOM component, or Construction operation.',
          remediationHint:
            'Link the callout to a stable POM ID, BOM Part ID, or Construction Operation ID.',
        });
      }
      if (ann.linkedPomId && !validPomIds.has(ann.linkedPomId)) {
        pushFinding({
          ruleId: 'VAL-DRW-003',
          severity: 'error',
          category: 'unlinked_annotation',
          section: 'drawings',
          entityId: ann.id,
          title: `Orphaned POM Reference on Callout "${ann.label}"`,
          detail: `Annotation references non-existent POM ID "${ann.linkedPomId}".`,
          remediationHint: 'Relink the annotation to an active Point of Measure.',
        });
      }
      if (ann.linkedBomId && !validBomIds.has(ann.linkedBomId)) {
        pushFinding({
          ruleId: 'VAL-DRW-004',
          severity: 'error',
          category: 'unlinked_annotation',
          section: 'drawings',
          entityId: ann.id,
          title: `Orphaned BOM Reference on Callout "${ann.label}"`,
          detail: `Annotation references non-existent BOM ID "${ann.linkedBomId}".`,
          remediationHint: 'Relink the annotation to an active BOM entry.',
        });
      }
      if (
        ann.linkedConstructionId &&
        !validConstructionIds.has(ann.linkedConstructionId)
      ) {
        pushFinding({
          ruleId: 'VAL-DRW-005',
          severity: 'error',
          category: 'unlinked_annotation',
          section: 'drawings',
          entityId: ann.id,
          title: `Orphaned Construction Reference on Callout "${ann.label}"`,
          detail: `Annotation references non-existent Construction ID "${ann.linkedConstructionId}".`,
          remediationHint:
            'Relink the annotation to an active Construction operation.',
        });
      }
      if (
        ann.attachedObjectId &&
        objectIdSet.size > 0 &&
        !objectIdSet.has(ann.attachedObjectId)
      ) {
        pushFinding({
          ruleId: 'VAL-DRW-006',
          severity: 'warning',
          category: 'unlinked_annotation',
          section: 'drawings',
          entityId: ann.id,
          title: `Detached Vector Element on Callout "${ann.label}"`,
          detail: `Callout was attached to vector element "${ann.attachedObjectId}", which was removed from ${drw.title}.`,
          remediationHint:
            'Attach the callout to an existing seam/shape or clear its detached element reference.',
        });
      }
    }
  }

  findings.push(...sampleRoundFindings(project));
  findings.push(...signOffFindings(project));
  findings.push(...colourApprovalFindings(project));
  findings.push(...factoryCommentFindings(project));
  findings.push(...complianceFindings(project, evaluatedAt));
  findings.push(...threeDFindings(project));

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const info = findings.filter((f) => f.severity === 'info').length;

  let overallStatus: ValidationReadinessReport['overallStatus'] = 'ready_for_submission';
  if (errors > 0) {
    overallStatus = 'incomplete_critical';
  } else if (warnings > 0) {
    overallStatus = 'draft_with_warnings';
  }

  // Compute per-section readiness (respecting template/project sectionApplicability)
  const sectionReadiness = {} as Record<ValidationSection, SectionReadinessSummary>;
  for (const sec of ALL_VALIDATION_SECTIONS) {
    const explicitApplicability = project.sectionApplicability?.[sec];
    const explicitlyExcluded =
      explicitApplicability === 'not_applicable' ||
      (project.sourceTemplate?.excludedSectionIds ?? []).includes(sec);

    const secFindings = findings.filter((f) => f.section === sec);
    const secErrors = secFindings.filter((f) => f.severity === 'error').length;
    const secWarnings = secFindings.filter((f) => f.severity === 'warning').length;
    const secInfo = secFindings.filter((f) => f.severity === 'info').length;

    let isNotApplicable = explicitlyExcluded;
    if (
      sec === 'artwork' &&
      project.decorationSpecs.length === 0 &&
      explicitApplicability !== 'required'
    ) {
      isNotApplicable = true;
    } else if (sec === 'samples' && (project.sampleRounds ?? []).length === 0 && secFindings.length === 0) {
      isNotApplicable = true;
    } else if (sec === 'compliance' && !hasComplianceRecords(project) && secFindings.length === 0) {
      isNotApplicable = true;
    } else if (
      sec === 'custom_sections' &&
      (project.customSections ?? []).length === 0 &&
      explicitApplicability !== 'required'
    ) {
      isNotApplicable = true;
    } else if (
      sec === 'labels_packaging' &&
      project.labelPackagingSpecs.length === 0 &&
      project.packagingConfig?.applicabilityMode === 'not_applicable'
    ) {
      isNotApplicable = true;
    }

    let status: SectionReadinessSummary['status'] = 'ready';
    if (isNotApplicable && secErrors === 0) {
      status = 'not_applicable';
    } else if (secErrors > 0) {
      status = 'critical_incomplete';
    } else if (secWarnings > 0) {
      status = 'warnings';
    }

    sectionReadiness[sec] = {
      section: sec,
      status,
      errorCount: secErrors,
      warningCount: secWarnings,
      infoCount: secInfo,
    };
  }

  return {
    projectId: project.id,
    revisionNumber: project.revisionNumber,
    evaluatedAt,
    overallStatus,
    canExportDraftPdfOrArchive: true,
    complianceDisclaimer:
      'Validation evaluates technical specification completeness and internal consistency only; it does not certify legal, customs, or regulatory compliance.',
    counts: {
      errors,
      warnings,
      info,
      verifiedMeasurements,
      totalMeasurements: project.pointsOfMeasure.length,
    },
    sectionReadiness,
    findings,
  };
}
