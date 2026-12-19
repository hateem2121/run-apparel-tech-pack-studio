import {
  BomEntry,
  ColorwayVariant,
  ConstructionSpec,
  createMissingTraceableNumber,
  createMissingTraceableString,
  CURRENT_SCHEMA_VERSION,
  DecorationSpec,
  DrawingAnnotationSchema,
  LabelPackagingSpec,
  MaterialSpec,
  PointOfMeasure,
  QualityTestRequirement,
  TechnicalDrawingDoc,
  TechPackProject,
  TechPackProjectSchema,
  TraceableNumber,
} from './schemas';
import {
  BomSlotTemplate,
  PomTemplateDefinition,
  ProductTemplateBlueprint,
  ProductTemplateBlueprintSchema,
  ReusableComponentBlock,
  SpecificationSectionKey,
  TemplateQualityStatusMatrix,
} from './templateSchemas';
import {
  POM_TEMPLATE_LIBRARY,
  REUSABLE_COMPONENT_BLOCK_LIBRARY,
} from './templateComponentsAndPoms';
import {
  drawingDocumentService,
  ensureHydratedDrawingDoc,
} from '../services/drawingAdapter';
import { indexPartsByReference } from './materialReferences';

let uniqueSeq = 1;
function makeUniqueEntityId(prefix: string, projectId: string): string {
  const rand = Math.random().toString(36).slice(2, 7);
  uniqueSeq = (uniqueSeq + 1) % 999999;
  return `${prefix}_${projectId.slice(-6)}_${uniqueSeq}_${rand}`;
}

function createTemplateBomEntry(
  id: string,
  slot: BomSlotTemplate,
  actorId: string,
  nowIso: string
): BomEntry {
  return {
    id,
    partCode: slot.partCode,
    componentCategory: slot.componentCategory,
    componentName: slot.componentName,
    placement: slot.placement,
    composition: createMissingTraceableString(actorId, nowIso),
    constructionType: '',
    weightSpec: createMissingTraceableString(actorId, nowIso),
    widthSpec: createMissingTraceableString(actorId, nowIso),
    finishAndPerformance: '',
    supplierRef: '',
    materialCode: slot.linkedMaterialSlotCode || '',
    quantityPerUnit: createMissingTraceableNumber(actorId, nowIso),
    consumptionPerUnit: createMissingTraceableNumber(actorId, nowIso),
    wasteAllowancePct: createMissingTraceableNumber(actorId, nowIso),
    consumptionUnit: slot.consumptionUnit,
    colorwayMappings: {},
    linkedDrawingAnnotationIds: [],
    verificationStatus: 'unverified',
    notes: slot.guidanceNote,
  };
}

// ============================================================================
// 1. COMPONENT BLOCK COMPOSITION & CONFLICT DETECTION (Prompt 06 §§5–6)
// ============================================================================

export interface ComponentCompositionDiagnostic {
  severity: 'conflict_error' | 'dependency_error' | 'family_warning';
  code: string;
  blockId: string;
  relatedBlockId?: string;
  message: string;
}

export interface ComponentCompositionResult {
  isValid: boolean;
  resolvedComponentBlockIds: string[];
  diagnostics: ComponentCompositionDiagnostic[];
  resolvedBlocks: ReusableComponentBlock[];
}

export function detectComponentCompositionConflicts(
  template: ProductTemplateBlueprint,
  requestedComponentIds: string[]
): ComponentCompositionResult {
  const uniqueIds = Array.from(new Set(requestedComponentIds));
  const diagnostics: ComponentCompositionDiagnostic[] = [];
  const resolvedBlocks: ReusableComponentBlock[] = [];

  for (const id of uniqueIds) {
    const block = REUSABLE_COMPONENT_BLOCK_LIBRARY[id];
    if (!block) {
      diagnostics.push({
        severity: 'conflict_error',
        code: 'CMP-NOT-FOUND',
        blockId: id,
        message: `Component block "${id}" does not exist in REUSABLE_COMPONENT_BLOCK_LIBRARY.`,
      });
      continue;
    }
    resolvedBlocks.push(block);

    // Check product family compatibility
    if (
      template.productClassification !== 'custom_user_defined' &&
      !block.applicableFamilies.includes(template.productFamily)
    ) {
      diagnostics.push({
        severity: 'family_warning',
        code: 'CMP-FAMILY-MISMATCH',
        blockId: id,
        message: `Component "${block.name}" (${id}) is outside standard applicability for family "${template.productFamily}".`,
      });
    }

    // Check mutual exclusions
    for (const excludedId of block.mutuallyExclusiveWith) {
      if (uniqueIds.includes(excludedId)) {
        const excludedBlock = REUSABLE_COMPONENT_BLOCK_LIBRARY[excludedId];
        const alreadyRecorded = diagnostics.some(
          (d) =>
            d.code === 'CMP-MUTUAL-EXCLUSION' &&
            ((d.blockId === id && d.relatedBlockId === excludedId) ||
              (d.blockId === excludedId && d.relatedBlockId === id))
        );
        if (!alreadyRecorded) {
          diagnostics.push({
            severity: 'conflict_error',
            code: 'CMP-MUTUAL-EXCLUSION',
            blockId: id,
            relatedBlockId: excludedId,
            message: `Component "${block.name}" (${id}) is mutually exclusive with "${excludedBlock?.name ?? excludedId}" (${excludedId}).`,
          });
        }
      }
    }

    // Check required dependencies
    for (const reqId of block.requiresComponents) {
      if (!uniqueIds.includes(reqId)) {
        const reqBlock = REUSABLE_COMPONENT_BLOCK_LIBRARY[reqId];
        diagnostics.push({
          severity: 'dependency_error',
          code: 'CMP-MISSING-DEPENDENCY',
          blockId: id,
          relatedBlockId: reqId,
          message: `Component "${block.name}" (${id}) requires companion component "${reqBlock?.name ?? reqId}" (${reqId}).`,
        });
      }
    }
  }

  const hasBlockingErrors = diagnostics.some(
    (d) => d.severity === 'conflict_error' || d.severity === 'dependency_error'
  );

  return {
    isValid: !hasBlockingErrors,
    resolvedComponentBlockIds: uniqueIds,
    diagnostics,
    resolvedBlocks,
  };
}

/**
 * Composes a base ProductTemplateBlueprint with selected ReusableComponentBlocks,
 * merging POM definitions, BOM slots, Construction blocks, and Decoration slots
 * without mutating the source template or component definitions.
 */
export interface ComponentConflictReport {
  hasBlockingConflicts: boolean;
  issues: Array<{
    severity: 'error' | 'warning';
    code: string;
    message: string;
    blockId: string;
    relatedBlockId?: string;
  }>;
}

export function composeTemplateBlueprint(
  baseTemplate: ProductTemplateBlueprint,
  selectedComponentIds?: string[]
): {
  composedTemplate: ProductTemplateBlueprint;
  compositionResult: ComponentCompositionResult;
  conflictReport: ComponentConflictReport;
} {
  const cloned: ProductTemplateBlueprint = JSON.parse(JSON.stringify(baseTemplate));
  const activeIds =
    selectedComponentIds !== undefined
      ? selectedComponentIds
      : cloned.defaultComponentBlockIds;

  const compositionResult = detectComponentCompositionConflicts(cloned, activeIds);

  // Exclude POMs that belong exclusively to removed default component blocks
  const removedDefaultComponentIds = cloned.defaultComponentBlockIds.filter(
    (id) => !activeIds.includes(id)
  );
  const removedComponentPomIds = new Set<string>();
  for (const remId of removedDefaultComponentIds) {
    const remBlock = REUSABLE_COMPONENT_BLOCK_LIBRARY[remId];
    if (remBlock) {
      for (const pId of remBlock.pomDefinitionIds) {
        removedComponentPomIds.add(pId);
      }
    }
  }

  const mergedPomIds = new Set<string>(
    cloned.pomDefinitionIds.filter((pId) => !removedComponentPomIds.has(pId))
  );
  const existingBomCodes = new Set<string>(cloned.bomSlots.map((b) => b.partCode));
  const existingConCodes = new Set<string>(
    cloned.constructionBlocks.map((c) => c.operationCode)
  );
  const existingDecCodes = new Set<string>(cloned.decorationSlots.map((d) => d.code));

  for (const block of compositionResult.resolvedBlocks) {
    for (const pomId of block.pomDefinitionIds) {
      if (POM_TEMPLATE_LIBRARY[pomId]) {
        mergedPomIds.add(pomId);
      }
    }
    for (const bomSlot of block.bomSlots) {
      if (!existingBomCodes.has(bomSlot.partCode)) {
        cloned.bomSlots.push(JSON.parse(JSON.stringify(bomSlot)));
        existingBomCodes.add(bomSlot.partCode);
      }
    }
    for (const conBlock of block.constructionBlocks) {
      if (!existingConCodes.has(conBlock.operationCode)) {
        cloned.constructionBlocks.push(JSON.parse(JSON.stringify(conBlock)));
        existingConCodes.add(conBlock.operationCode);
      }
    }
    for (const decSlot of block.decorationSlots) {
      if (!existingDecCodes.has(decSlot.code)) {
        cloned.decorationSlots.push(JSON.parse(JSON.stringify(decSlot)));
        existingDecCodes.add(decSlot.code);
      }
    }
  }

  // Ensure at least one POM remains if all component-specific POMs were stripped
  if (mergedPomIds.size === 0 && baseTemplate.pomDefinitionIds.length > 0) {
    mergedPomIds.add(baseTemplate.pomDefinitionIds[0]);
  }

  cloned.pomDefinitionIds = Array.from(mergedPomIds);
  cloned.defaultComponentBlockIds = [...compositionResult.resolvedComponentBlockIds];

  const conflictReport: ComponentConflictReport = {
    hasBlockingConflicts: !compositionResult.isValid,
    issues: compositionResult.diagnostics.map((d) => ({
      severity: d.severity === 'family_warning' ? 'warning' : 'error',
      code: d.code,
      message: d.message,
      blockId: d.blockId,
      relatedBlockId: d.relatedBlockId,
    })),
  };

  return {
    composedTemplate: cloned,
    compositionResult,
    conflictReport,
  };
}

export function generateTemplateDrawingSvg(
  template: ProductTemplateBlueprint,
  viewType: 'front' | 'back' | 'side' | 'interior' | 'detail' = 'front'
): string {
  return drawingDocumentService.generateCategorySchematicSvg(
    template.canonicalCategoryId,
    viewType
  );
}

// ============================================================================
// 2. 5-PILLAR TEMPLATE QUALITY & VALIDATION ENGINE (Prompt 06 §19)
// ============================================================================

export interface TemplateValidationReport {
  templateId: string;
  isValidForPublish: boolean;
  pillars: TemplateQualityStatusMatrix;
  errors: string[];
  warnings: string[];
}

export function validateTemplateBlueprint(
  candidate: unknown
): TemplateValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const parsed = ProductTemplateBlueprintSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      templateId:
        typeof (candidate as Record<string, unknown>)?.id === 'string'
          ? ((candidate as Record<string, unknown>).id as string)
          : 'invalid_template',
      isValidForPublish: false,
      pillars: {
        schemaValidity: 'invalid',
        structuralCompleteness: 'incomplete',
        implementationCorrectness: 'broken_references',
        manufacturingContentVerification: 'unreviewed_system_blueprint',
        factoryValidationStatus: 'not_factory_validated',
      },
      errors: parsed.error.issues.map(
        (iss) => `${iss.path.join('.')}: ${iss.message}`
      ),
      warnings: [],
    };
  }

  const tpl = parsed.data;

  // Check base size in size scale
  const baseSizes = tpl.defaultSizeScale.filter((s) => s.isBaseSize);
  if (baseSizes.length !== 1) {
    errors.push(
      `Template "${tpl.id}" must designate exactly 1 base size in defaultSizeScale (found ${baseSizes.length}).`
    );
  }

  // Check all POM references exist in POM_TEMPLATE_LIBRARY
  let hasBrokenRefs = false;
  if (tpl.pomDefinitionIds.length === 0) {
    errors.push(`Template "${tpl.id}" has zero POM definitions.`);
  }
  for (const pomId of tpl.pomDefinitionIds) {
    if (!POM_TEMPLATE_LIBRARY[pomId]) {
      hasBrokenRefs = true;
      errors.push(
        `Template "${tpl.id}" references unknown POM definition "${pomId}".`
      );
    }
  }

  // Check default and compatible component block references
  for (const cmpId of [
    ...tpl.defaultComponentBlockIds,
    ...tpl.compatibleComponentBlockIds,
  ]) {
    if (!REUSABLE_COMPONENT_BLOCK_LIBRARY[cmpId]) {
      hasBrokenRefs = true;
      errors.push(
        `Template "${tpl.id}" references unknown component block "${cmpId}".`
      );
    }
  }

  // Check default component composition has no conflicts
  const compCheck = detectComponentCompositionConflicts(
    tpl,
    tpl.defaultComponentBlockIds
  );
  if (!compCheck.isValid) {
    hasBrokenRefs = true;
    for (const diag of compCheck.diagnostics) {
      errors.push(`Default component conflict in "${tpl.id}": ${diag.message}`);
    }
  }

  // Check structural slots
  const hasCoreSlots =
    tpl.materialSlots.length >= 1 &&
    tpl.bomSlots.length >= 1 &&
    tpl.constructionBlocks.length >= 1 &&
    tpl.whatMustStillBeSupplied.length >= 1;

  if (!hasCoreSlots) {
    warnings.push(
      `Template "${tpl.id}" is missing one or more core Material, BOM, Construction, or Missing-Requirements guidance lists.`
    );
  }

  // Check section applicability keys
  const requiredKeys: SpecificationSectionKey[] = [
    'identity',
    'size_system',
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
  ];
  for (const key of requiredKeys) {
    if (!tpl.sectionApplicability[key]) {
      errors.push(`Template "${tpl.id}" is missing sectionApplicability for "${key}".`);
    }
  }

  const structuralCompleteness: TemplateQualityStatusMatrix['structuralCompleteness'] =
    errors.length === 0 && hasCoreSlots
      ? 'complete'
      : errors.length === 0
      ? 'partial_draft'
      : 'incomplete';

  const implementationCorrectness: TemplateQualityStatusMatrix['implementationCorrectness'] =
    hasBrokenRefs ? 'broken_references' : 'verified_instantiable';

  return {
    templateId: tpl.id,
    isValidForPublish: errors.length === 0 && !hasBrokenRefs && hasCoreSlots,
    pillars: {
      schemaValidity: 'valid',
      structuralCompleteness,
      implementationCorrectness,
      manufacturingContentVerification:
        tpl.qualityStatus.manufacturingContentVerification,
      factoryValidationStatus: tpl.qualityStatus.factoryValidationStatus,
    },
    errors,
    warnings,
  };
}

// ============================================================================
// 3. DETERMINISTIC TEMPLATE-TO-PROJECT INSTANTIATION (Prompt 06 §§3, 7, 12)
// ============================================================================

export interface InstantiateProjectFromTemplateParams {
  template: ProductTemplateBlueprint;
  selectedComponentBlockIds?: string[];
  activeComponentBlockIds?: string[];
  excludedSectionIds?: string[];
  projectId?: string;
  styleCode: string;
  styleName: string;
  seasonOrCollection?: string;
  customerReference?: string;
  baseMeasurementUnit?: 'cm' | 'mm' | 'in';
  editingMode?: 'guided' | 'professional';
  folder?: string;
  organizationId?: string;
  ownerUserId?: string;
  nowIso?: string;
}

export function instantiateProjectFromTemplate(
  params: InstantiateProjectFromTemplateParams
): TechPackProject {
  const nowIso = params.nowIso || new Date().toISOString();
  const actorId = params.ownerUserId || 'usr_cust_alpha_01';
  const orgId = params.organizationId || 'org_customer_alpha';
  const projectId =
    params.projectId ||
    `prj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const requestedComponentIds =
    params.selectedComponentBlockIds ?? params.activeComponentBlockIds;

  const { composedTemplate, compositionResult } = composeTemplateBlueprint(
    params.template,
    requestedComponentIds
  );

  if (!compositionResult.isValid) {
    const msg = compositionResult.diagnostics
      .filter(
        (d) => d.severity === 'conflict_error' || d.severity === 'dependency_error'
      )
      .map((d) => d.message)
      .join(' | ');
    throw new Error(`Invalid component composition: ${msg}`);
  }

  const baseUnit =
    params.baseMeasurementUnit || composedTemplate.recommendedBaseUnit || 'cm';
  const seasonOrCollection = params.seasonOrCollection?.trim() ?? '';

  const sizes = composedTemplate.defaultSizeScale.map((s, idx) => ({
    id: makeUniqueEntityId(`sz_${idx + 1}`, projectId),
    code: s.code,
    label: s.label,
    sortOrder: idx,
    isBaseSize: s.isBaseSize,
    applicable: true,
  }));

  // 1. Instantiate Points of Measure (POMs) with unique IDs & zero invented measurements
  const pointsOfMeasure: PointOfMeasure[] = composedTemplate.pomDefinitionIds.map(
    (pomDefId, idx) => {
      const def: PomTemplateDefinition | undefined = POM_TEMPLATE_LIBRARY[pomDefId];
      if (!def) {
        throw new Error(
          `Unknown POM definition "${pomDefId}" in template "${composedTemplate.id}".`
        );
      }
      const newPomId = makeUniqueEntityId(`pom_${idx + 1}`, projectId);
      const gradedValues: Record<string, TraceableNumber> = {};
      for (const sz of sizes) {
        gradedValues[sz.code] = createMissingTraceableNumber(actorId, nowIso);
      }

      return {
        id: newPomId,
        pomCode: def.pomCode,
        name: def.name,
        definition: def.measurementInstructions,
        measurementMethod: def.measurementInstructions,
        dimensionType: def.dimensionType,
        unit: baseUnit,
        sortOrder: idx,
        toleranceMinus: createMissingTraceableNumber(actorId, nowIso),
        tolerancePlus: createMissingTraceableNumber(actorId, nowIso),
        gradingMethod:
          composedTemplate.sizeScaleType === 'one_size' ? 'not_applicable' : 'manual',
        stepIncrement: null,
        baseSizeValue: createMissingTraceableNumber(actorId, nowIso),
        gradedValues,
        linkedDrawingAnnotationIds: [],
        notes: def.verificationRequirementNote,
      };
    }
  );

  // 2. Instantiate Materials with unique IDs & zero invented weights/compositions
  const materialIdByCode = new Map<string, string>();
  const materials: MaterialSpec[] = composedTemplate.materialSlots.map(
    (slot, idx) => {
      const matId = makeUniqueEntityId(`mat_${idx + 1}`, projectId);
      materialIdByCode.set(slot.materialCode, matId);
      return {
        id: matId,
        materialCode: slot.materialCode,
        materialName: slot.slotName,
        materialType: slot.materialType,
        knitOrWoven: slot.knitOrWoven,
        structureDescription: '',
        compositionFibers: [],
        compositionMarkedComplete: false,
        compositionSummary: createMissingTraceableString(actorId, nowIso),
        weightSpec: createMissingTraceableNumber(actorId, nowIso),
        weightUnit: 'gsm',
        fullWidth: createMissingTraceableNumber(actorId, nowIso),
        usableWidth: createMissingTraceableNumber(actorId, nowIso),
        widthUnit: 'cm',
        colorOrShadeNote: '',
        finishTreatment: '',
        coatingOrLamination: '',
        stretchProperties: '',
        shrinkageRequirement: createMissingTraceableString(actorId, nowIso),
        performanceProperties: '',
        placementUsage: slot.placementUsage,
        supplierRef: '',
        supplierMaterialCode: '',
        approvedAlternatives: [],
        testingRequirements: '',
        supportingAssetIds: [],
        verificationStatus: 'unverified',
        notes: slot.guidanceNote,
      };
    }
  );

  // 3. Instantiate Default Colorway Slot (unverified, zero assumed lab-dip approval)
  const primaryColorwayId = makeUniqueEntityId('cw_1', projectId);
  const colorways: ColorwayVariant[] = [
    {
      id: primaryColorwayId,
      code: 'CW-01',
      name: 'Primary Colorway Slot (Supply Colorway Name & Standards)',
      pantoneOrColorRef: createMissingTraceableString(actorId, nowIso),
      hexPreview: null,
      physicalSwatchApproved: false,
      status: 'active',
      notes: 'Template starter colorway slot — supply physical swatch or colour standard reference.',
    },
  ];

  // 4. Instantiate BOM Entries with unique IDs & linked Material IDs
  const bomEntries: BomEntry[] = composedTemplate.bomSlots.map((slot, idx) => {
    const bomId = makeUniqueEntityId(`bom_${idx + 1}`, projectId);
    const linkedMatId = slot.linkedMaterialSlotCode
      ? materialIdByCode.get(slot.linkedMaterialSlotCode)
      : undefined;

    return { ...createTemplateBomEntry(bomId, slot, actorId, nowIso), materialId: linkedMatId };
  });

  // 5. Instantiate Construction Specs with unique IDs & zero invented seam allowances/SPI
  const partsByReference = indexPartsByReference(bomEntries);
  const constructionSpecs: ConstructionSpec[] =
    composedTemplate.constructionBlocks.map((block, idx) => {
      const conId = makeUniqueEntityId(`con_${idx + 1}`, projectId);
      return {
        id: conId,
        sequenceNumber: idx + 1,
        operationCode: block.operationCode,
        areaOrSeam: block.areaOrSeam,
        description: block.descriptionGuidance,
        componentRefs: block.relevantBomPartCodes.map(code => partsByReference.get(code) ?? code),
        stitchTypeIsoCode: block.suggestedStitchTypeIso,
        seamType: block.suggestedSeamTypeIso,
        iso4915Verified: false,
        iso4916Verified: false,
        stitchesPerInchOrCm: createMissingTraceableString(actorId, nowIso),
        seamAllowance: createMissingTraceableString(actorId, nowIso),
        edgeFinish: block.edgeFinishGuidance,
        reinforcementDetail: '',
        qualityCheckpoints: block.qualityCheckpointGuidance,
        workmanshipNote: block.descriptionGuidance,
        standardReferenceNote:
          'Guidance ISO 4915/4916 reference — confirm stitch density and seam allowance with factory.',
        customOperationFields: {},
        linkedDrawingIds: [],
        linkedAnnotationIds: [],
        verificationStatus: 'unverified',
      };
    });

  // 6. Instantiate Decoration Specs, Labels & Quality Requirements
  const decorationSpecs: DecorationSpec[] =
    composedTemplate.decorationSlots.map((slot, idx) => ({
      id: makeUniqueEntityId(`dec_${idx + 1}`, projectId),
      code: slot.code,
      name: slot.name,
      method: slot.suggestedMethod,
      placement: slot.placementGuidance,
      dimensionsSpec: createMissingTraceableString(actorId, nowIso),
      placementReferencePoint: slot.referenceLandmarkGuidance,
      positioningMeasurements: createMissingTraceableString(actorId, nowIso),
      isPositionManufacturingApproved: false,
      colorwayNote: '',
      productionNotes:
        'Template decoration slot — supply artwork file, exact dimensions, and distance from seam landmark.',
      linkedDrawingAnnotationIds: [],
      verificationStatus: 'unverified',
    }));

  const labelPackagingSpecs: LabelPackagingSpec[] =
    composedTemplate.labelSlots.map((slot, idx) => ({
      id: makeUniqueEntityId(`lbl_${idx + 1}`, projectId),
      type: slot.type,
      placement: slot.placementGuidance,
      attachmentMethod: slot.attachmentGuidance,
      careOrContentText: '',
      iso3758ReferenceNote: slot.iso3758GuidanceNote,
      legalComplianceVerifiedByExpert: false,
      dimensionsSpec: createMissingTraceableString(actorId, nowIso),
      verificationStatus: 'unverified',
      notes: slot.iso3758GuidanceNote,
    }));

  const qualityRequirements: QualityTestRequirement[] =
    composedTemplate.qualitySlots.map((slot, idx) => ({
      id: makeUniqueEntityId(`qc_${idx + 1}`, projectId),
      code: slot.code,
      category: slot.category,
      requiredSpecification: slot.requiredSpecificationGuidance,
      plannedTest: slot.plannedTestGuidance,
      testMethodStandard: slot.suggestedStandardRef,
      standardApplicabilityJustification: slot.standardJustificationNote,
      acceptanceCriteria: createMissingTraceableString(actorId, nowIso),
      actualResult: createMissingTraceableString(actorId, nowIso),
      supportingEvidenceNote: '',
      supportingEvidenceAssetIds: [],
      reviewDecision: 'pending',
      linkedEntitySection:
        slot.category === 'dimensional_inspection'
          ? 'measurements'
          : slot.category === 'seam_strength'
          ? 'construction'
          : 'none',
      notes:
        'Template quality checkpoint — no physical laboratory test or factory inspection has been performed.',
    }));

  // 7. Instantiate Editable 2D Vector Technical Drawings & Bidirectional Callouts
  const drawings: TechnicalDrawingDoc[] = [];
  const supportedViews =
    composedTemplate.drawingPreset.supportedViews.length > 0
      ? composedTemplate.drawingPreset.supportedViews
      : (['front', 'back'] as const);

  for (const viewType of supportedViews) {
    const rawDoc = drawingDocumentService.createBlankDrawing(
      viewType,
      `${params.styleCode} — ${composedTemplate.name} (${viewType.toUpperCase()} Technical Flat)`,
      composedTemplate.canonicalCategoryId
    );
    const uniqueDrawingId = makeUniqueEntityId(`drw_${viewType}`, projectId);
    const remappedObjects = rawDoc.vectorObjects.map((obj, oIdx) => ({
      ...JSON.parse(JSON.stringify(obj)),
      id: makeUniqueEntityId(`vec_${viewType}_${oIdx + 1}`, projectId),
    }));

    const hydratedDoc = ensureHydratedDrawingDoc(
      {
        ...rawDoc,
        id: uniqueDrawingId,
        vectorObjects: remappedObjects,
        annotations: [],
        updatedAt: nowIso,
      },
      composedTemplate.canonicalCategoryId
    );
    drawings.push(hydratedDoc);
  }

  const frontDrawing = drawings.find((d) => d.viewType === 'front') || drawings[0];
  const backDrawing = drawings.find((d) => d.viewType === 'back') || frontDrawing;

  // Bidirectionally link up to 6 POMs + 1 Construction + 1 BOM callout on the drawings
  if (frontDrawing) {
    for (let i = 0; i < Math.min(pointsOfMeasure.length, 6); i++) {
      const pom = pointsOfMeasure[i];
      const pomDefId = composedTemplate.pomDefinitionIds[i];
      const pomDef = pomDefId ? POM_TEMPLATE_LIBRARY[pomDefId] : undefined;
      const targetDrawing =
        pomDef?.suggestedView === 'back' && backDrawing ? backDrawing : frontDrawing;

      const coords = pomDef?.suggestedAnnotationCoords || {
        anchorX: 330,
        anchorY: 160 + i * 52,
        targetX: 670,
        targetY: 160 + i * 52,
      };

      const annId = makeUniqueEntityId(`ann_pom_${i + 1}`, projectId);
      const validAnn = DrawingAnnotationSchema.parse({
        id: annId,
        viewType: targetDrawing.viewType,
        label: `${pom.pomCode} · ${pom.name}`,
        annotationKind: 'callout_pom',
        badgeNumber: i + 1,
        leaderStyle: 'double_dimension_arrow',
        anchorX: coords.anchorX,
        anchorY: coords.anchorY,
        targetX: coords.targetX,
        targetY: coords.targetY,
        visualCanvasDistancePx: Math.round(
          Math.hypot(coords.targetX - coords.anchorX, coords.targetY - coords.anchorY)
        ),
        linkedPomId: pom.id,
        notes:
          'Template starter POM callout — visual canvas arrow only; base measurement must be supplied by user.',
      });

      targetDrawing.annotations.push(validAnn);
      pom.linkedDrawingAnnotationIds.push(annId);
    }

    if (constructionSpecs.length > 0) {
      const firstCon = constructionSpecs[0];
      const conAnnId = makeUniqueEntityId('ann_con_1', projectId);
      const validConAnn = DrawingAnnotationSchema.parse({
        id: conAnnId,
        viewType: frontDrawing.viewType,
        label: `${firstCon.operationCode} · ${firstCon.areaOrSeam}`,
        annotationKind: 'callout_construction',
        leaderStyle: 'elbow_arrow',
        anchorX: 380,
        anchorY: 135,
        targetX: 250,
        targetY: 95,
        visualCanvasDistancePx: 136,
        linkedConstructionId: firstCon.id,
        notes: 'Template starter construction leader callout.',
      });
      frontDrawing.annotations.push(validConAnn);
      firstCon.linkedDrawingIds = [frontDrawing.id];
      firstCon.linkedAnnotationIds = [conAnnId];
    }

    if (bomEntries.length > 0) {
      const firstBom = bomEntries[0];
      const bomAnnId = makeUniqueEntityId('ann_bom_1', projectId);
      const validBomAnn = DrawingAnnotationSchema.parse({
        id: bomAnnId,
        viewType: frontDrawing.viewType,
        label: `${firstBom.partCode} · ${firstBom.componentName}`,
        annotationKind: 'callout_bom',
        leaderStyle: 'straight_arrow',
        anchorX: 540,
        anchorY: 290,
        targetX: 735,
        targetY: 250,
        visualCanvasDistancePx: 199,
        linkedBomId: firstBom.id,
        notes: 'Template starter BOM material callout.',
      });
      frontDrawing.annotations.push(validBomAnn);
      firstBom.linkedDrawingAnnotationIds = [bomAnnId];
    }

    for (let dIdx = 0; dIdx < drawings.length; dIdx++) {
      drawings[dIdx] = ensureHydratedDrawingDoc(
        drawings[dIdx],
        composedTemplate.canonicalCategoryId
      );
    }
  }

  // Deep clone custom sections with unique project IDs
  const customSections = composedTemplate.customSections.map((sec, sIdx) => ({
    ...JSON.parse(JSON.stringify(sec)),
    id: makeUniqueEntityId(`csec_${sIdx + 1}`, projectId),
    fields: sec.fields.map((fld, fIdx) => ({
      ...JSON.parse(JSON.stringify(fld)),
      id: makeUniqueEntityId(`cfld_${sIdx + 1}_${fIdx + 1}`, projectId),
      value: createMissingTraceableString(actorId, nowIso),
    })),
  }));

  const excludedSectionIds = Object.entries(composedTemplate.sectionApplicability)
    .filter(([, level]) => level === 'not_applicable')
    .map(([secKey]) => secKey);

  const project: TechPackProject = TechPackProjectSchema.parse({
    id: projectId,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: orgId,
    ownerUserId: actorId,
    lifecycleState: 'draft',
    editingMode: params.editingMode || 'guided',
    revisionNumber: 1,
    revisionLabel: 'Rev 1.0',
    revisionNotes: `Initialized from template ${composedTemplate.name} (v${composedTemplate.versionLabel}). Zero manufacturing values assumed.`,
    style: {
      styleCode: params.styleCode.trim(),
      styleName: params.styleName.trim(),
      seasonOrCollection,
      customerReference: params.customerReference?.trim() || '',
      categoryId: composedTemplate.canonicalCategoryId,
      productSubcategory: `${composedTemplate.productType} — ${composedTemplate.productSubtype}`,
      productSummary: composedTemplate.description,
      intendedUse: composedTemplate.intendedUse,
      targetGenderOrFit: composedTemplate.defaultTargetFit,
      countryOfOriginTarget: '',
    },
    organization: {
      folder: params.folder?.trim() || 'General Development',
      collectionName: seasonOrCollection,
      tags: composedTemplate.tags.slice(0, 12),
      isFavorite: false,
    },
    baseMeasurementUnit: baseUnit,
    sizeSystem: {
      systemName: `${composedTemplate.productType} (${composedTemplate.sizeScaleType.toUpperCase()})`,
      sizeType:
        composedTemplate.sizeScaleType === 'not_applicable'
          ? 'one_size'
          : composedTemplate.sizeScaleType,
      regionReference: 'Universal Custom',
      authoritativeDisclaimer:
        'Display size labels only; never assume automatic regional conversion is factory-validated.',
      sizes,
    },
    colorways,
    materials,
    pointsOfMeasure,
    bomEntries,
    constructionSpecs,
    decorationSpecs,
    labelPackagingSpecs,
    packagingConfig: {
      applicabilityMode: composedTemplate.packagingMode,
      foldingInstructions: createMissingTraceableString(actorId, nowIso),
      individualPackagingMaterial: createMissingTraceableString(actorId, nowIso),
      polybagDimensionsAndWarning: createMissingTraceableString(actorId, nowIso),
      insertsAndTissueSpec: '',
      hangtagAndStickerSpec: '',
      sizeIdentificationStickerSpec: '',
      barcodeOrCustomerRefFormat: '',
      masterCartonDimensionsSpec: createMissingTraceableString(actorId, nowIso),
      unitsPerCarton: createMissingTraceableNumber(actorId, nowIso),
      assortmentRatioSpec: '',
      handlingAndMoistureInstructions: '',
      packingNotes: composedTemplate.packagingGuidance,
      variantPackagingOverrides: {},
      supportingAssetIds: [],
      linkedDrawingIds: [],
      verificationStatus: 'unverified',
    },
    qualityRequirements,
    drawings,
    customSections,
    sourceTemplate: {
      templateId: composedTemplate.id,
      templateName: composedTemplate.name,
      templateVersion: composedTemplate.version,
      templateVersionLabel: composedTemplate.versionLabel,
      productFamily: composedTemplate.productFamily,
      productType: composedTemplate.productType,
      productSubtype: composedTemplate.productSubtype,
      includedComponentBlockIds: composedTemplate.defaultComponentBlockIds,
      excludedSectionIds,
      instantiatedAt: nowIso,
      instantiatedByUserId: actorId,
      templateOriginType:
        composedTemplate.productClassification === 'custom_user_defined'
          ? 'custom_product_blank'
          : composedTemplate.originKind === 'staff_master'
          ? 'staff_master_template'
          : 'builtin_system_template',
    },
    sectionApplicability: { ...composedTemplate.sectionApplicability },
    activeComponentBlockIds: [...composedTemplate.defaultComponentBlockIds],
    createdAt: nowIso,
    updatedAt: nowIso,
    lastSavedByUserId: actorId,
  });

  return project;
}

// ============================================================================
// 4. NON-DESTRUCTIVE TEMPLATE VERSION COMPARISON & MIGRATION (Prompt 06 §13)
// ============================================================================

export interface ProjectTemplateMigrationPreview {
  projectId: string;
  currentTemplateId: string;
  currentTemplateVersion: number;
  targetTemplateVersion: number;
  targetTemplateVersionLabel: string;
  fromVersionNumber: number;
  toVersionNumber: number;
  fromVersionLabel: string;
  toVersionLabel: string;
  hasStructuralAdditions: boolean;
  addedPomDefinitions: Array<{ pomDefinitionId: string; pomCode: string; name: string }>;
  addedBomSlots: Array<{ partCode: string; componentName: string }>;
  addedConstructionBlocks: Array<{ operationCode: string; areaOrSeam: string }>;
  preservedUserEnteredValueCount: number;
  requiresExplicitUserConfirmation: true;
}

export type TemplateMigrationDiffReport = ProjectTemplateMigrationPreview;

export function compareProjectWithTemplateVersion(
  project: TechPackProject,
  targetTemplate: ProductTemplateBlueprint
): ProjectTemplateMigrationPreview {
  const existingPomCodes = new Set(project.pointsOfMeasure.map((p) => p.pomCode));
  const existingBomCodes = new Set(project.bomEntries.map((b) => b.partCode));
  const existingConCodes = new Set(
    project.constructionSpecs.map((c) => c.operationCode)
  );

  const addedPomDefinitions: ProjectTemplateMigrationPreview['addedPomDefinitions'] = [];
  for (const pomDefId of targetTemplate.pomDefinitionIds) {
    const def = POM_TEMPLATE_LIBRARY[pomDefId];
    if (def && !existingPomCodes.has(def.pomCode)) {
      addedPomDefinitions.push({
        pomDefinitionId: pomDefId,
        pomCode: def.pomCode,
        name: def.name,
      });
    }
  }

  const addedBomSlots = targetTemplate.bomSlots
    .filter((b) => !existingBomCodes.has(b.partCode))
    .map((b) => ({ partCode: b.partCode, componentName: b.componentName }));

  const addedConstructionBlocks = targetTemplate.constructionBlocks
    .filter((c) => !existingConCodes.has(c.operationCode))
    .map((c) => ({ operationCode: c.operationCode, areaOrSeam: c.areaOrSeam }));

  let preservedUserEnteredValueCount = 0;
  for (const pom of project.pointsOfMeasure) {
    if (pom.baseSizeValue.origin !== 'missing') preservedUserEnteredValueCount++;
    if (pom.tolerancePlus.origin !== 'missing') preservedUserEnteredValueCount++;
  }
  for (const mat of project.materials || []) {
    if (mat.weightSpec.origin !== 'missing') preservedUserEnteredValueCount++;
  }
  for (const b of project.bomEntries) {
    if (b.consumptionPerUnit.origin !== 'missing') preservedUserEnteredValueCount++;
  }
  for (const c of project.constructionSpecs) {
    if (c.seamAllowance.origin !== 'missing') preservedUserEnteredValueCount++;
  }

  const curVer = project.sourceTemplate?.templateVersion || 1;
  const curVerLabel = project.sourceTemplate?.templateVersionLabel || `${curVer}.0.0`;
  const hasStructuralAdditions =
    addedPomDefinitions.length > 0 ||
    addedBomSlots.length > 0 ||
    addedConstructionBlocks.length > 0 ||
    targetTemplate.version > curVer;

  return {
    projectId: project.id,
    currentTemplateId: project.sourceTemplate?.templateId || targetTemplate.id,
    currentTemplateVersion: curVer,
    targetTemplateVersion: targetTemplate.version,
    targetTemplateVersionLabel: targetTemplate.versionLabel,
    fromVersionNumber: curVer,
    toVersionNumber: targetTemplate.version,
    fromVersionLabel: curVerLabel,
    toVersionLabel: targetTemplate.versionLabel,
    hasStructuralAdditions,
    addedPomDefinitions,
    addedBomSlots,
    addedConstructionBlocks,
    preservedUserEnteredValueCount,
    requiresExplicitUserConfirmation: true,
  };
}

/**
 * Non-destructively merges new POMs, BOM slots, and Construction blocks from a newer
 * template version into an existing project without overwriting any user-entered values
 * or removing existing rows.
 */
export function migrateProjectToTemplateVersion(
  project: TechPackProject,
  targetTemplate: ProductTemplateBlueprint,
  options: { userConfirmedMigration: boolean; actorUserId?: string; nowIso?: string }
): TechPackProject {
  if (!options.userConfirmedMigration) {
    throw new Error(
      'Template version migration requires explicit user confirmation (userConfirmedMigration: true).'
    );
  }

  const next: TechPackProject = JSON.parse(JSON.stringify(project));
  const nowIso = options.nowIso || new Date().toISOString();
  const actorId = options.actorUserId || next.ownerUserId;
  const diff = compareProjectWithTemplateVersion(next, targetTemplate);

  // Add only missing POMs
  for (const addedPom of diff.addedPomDefinitions) {
    const def = POM_TEMPLATE_LIBRARY[addedPom.pomDefinitionId];
    if (!def) continue;
    const gradedValues: Record<string, TraceableNumber> = {};
    for (const sz of next.sizeSystem.sizes) {
      gradedValues[sz.code] = createMissingTraceableNumber(actorId, nowIso);
    }
    next.pointsOfMeasure.push({
      id: makeUniqueEntityId('pom_mig', next.id),
      pomCode: def.pomCode,
      name: def.name,
      definition: def.measurementInstructions,
      measurementMethod: def.measurementInstructions,
      dimensionType: def.dimensionType,
      unit: next.baseMeasurementUnit,
      sortOrder: next.pointsOfMeasure.length,
      toleranceMinus: createMissingTraceableNumber(actorId, nowIso),
      tolerancePlus: createMissingTraceableNumber(actorId, nowIso),
      gradingMethod: 'manual',
      stepIncrement: null,
      baseSizeValue: createMissingTraceableNumber(actorId, nowIso),
      gradedValues,
      linkedDrawingAnnotationIds: [],
      notes: def.verificationRequirementNote,
    });
  }

  // Add only missing BOM slots
  for (const addedBom of diff.addedBomSlots) {
    const slot = targetTemplate.bomSlots.find((s) => s.partCode === addedBom.partCode);
    if (!slot) continue;
    next.bomEntries.push(createTemplateBomEntry(makeUniqueEntityId('bom_mig', next.id), slot, actorId, nowIso));
  }

  // Add only missing Construction blocks
  const partsByReference = indexPartsByReference(next.bomEntries);
  for (const addedCon of diff.addedConstructionBlocks) {
    const block = targetTemplate.constructionBlocks.find(
      (c) => c.operationCode === addedCon.operationCode
    );
    if (!block) continue;
    next.constructionSpecs.push({
      id: makeUniqueEntityId('con_mig', next.id),
      sequenceNumber: next.constructionSpecs.length + 1,
      operationCode: block.operationCode,
      areaOrSeam: block.areaOrSeam,
      description: block.descriptionGuidance,
      componentRefs: block.relevantBomPartCodes.map(code => partsByReference.get(code) ?? code),
      stitchTypeIsoCode: block.suggestedStitchTypeIso,
      seamType: block.suggestedSeamTypeIso,
      iso4915Verified: false,
      iso4916Verified: false,
      stitchesPerInchOrCm: createMissingTraceableString(actorId, nowIso),
      seamAllowance: createMissingTraceableString(actorId, nowIso),
      edgeFinish: block.edgeFinishGuidance,
      reinforcementDetail: '',
      qualityCheckpoints: block.qualityCheckpointGuidance,
      workmanshipNote: block.descriptionGuidance,
      standardReferenceNote: 'Added via non-destructive template version migration.',
      customOperationFields: {},
      linkedDrawingIds: [],
      linkedAnnotationIds: [],
      verificationStatus: 'unverified',
    });
  }

  next.sourceTemplate = {
    templateId: targetTemplate.id,
    templateName: targetTemplate.name,
    templateVersion: targetTemplate.version,
    templateVersionLabel: targetTemplate.versionLabel,
    productFamily: targetTemplate.productFamily,
    productType: targetTemplate.productType,
    productSubtype: targetTemplate.productSubtype,
    includedComponentBlockIds:
      next.activeComponentBlockIds?.length
        ? next.activeComponentBlockIds
        : targetTemplate.defaultComponentBlockIds,
    excludedSectionIds: next.sourceTemplate?.excludedSectionIds || [],
    instantiatedAt: next.sourceTemplate?.instantiatedAt || nowIso,
    instantiatedByUserId: actorId,
    templateOriginType:
      next.sourceTemplate?.templateOriginType || 'builtin_system_template',
  };

  next.revisionNumber += 1;
  next.revisionLabel = `Rev ${next.revisionNumber}.0`;
  next.revisionNotes = `Non-destructive migration to ${targetTemplate.id} v${targetTemplate.versionLabel}: added ${diff.addedPomDefinitions.length} POMs, ${diff.addedBomSlots.length} BOM slots, ${diff.addedConstructionBlocks.length} construction blocks while preserving ${diff.preservedUserEnteredValueCount} user-supplied fields.`;
  next.updatedAt = nowIso;
  next.lastSavedByUserId = actorId;

  return TechPackProjectSchema.parse(next);
}

export function applyNonDestructiveTemplateMigration(params: {
  project: TechPackProject;
  targetTemplate: ProductTemplateBlueprint;
  actorUserId?: string;
  nowIso?: string;
}): {
  updatedProject: TechPackProject;
  diffReport: TemplateMigrationDiffReport;
} {
  const diffReport = compareProjectWithTemplateVersion(
    params.project,
    params.targetTemplate
  );
  const updatedProject = migrateProjectToTemplateVersion(
    params.project,
    params.targetTemplate,
    {
      userConfirmedMigration: true,
      actorUserId: params.actorUserId,
      nowIso: params.nowIso,
    }
  );
  return { updatedProject, diffReport };
}
