import {
  type ChildSafety,
  ChildSafetySchema,
  type ComplianceProfile,
  ComplianceProfileSchema,
  type Drawstring,
  type EndOfLife,
  EndOfLifeSchema,
  type PackagingComponent,
  PackagingComponentSchema,
  type SizeLabel,
  SizeLabelSchema,
} from '../../../domain/complianceSchemas';
import {
  type ConstructionSpec,
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  type DecorationMethod,
  type DecorationSpec,
  type LabelPackagingSpec,
  type PackagingConfiguration,
  type QualityRequirementCategory,
  type QualityReviewDecision,
  type QualityTestRequirement,
  type TechPackProject,
  updateTraceableStringWithInvalidation,
} from '../../../domain/schemas';

export const STITCH_PRESETS: ReadonlyArray<{ code: string; label: string }> = [
  { code: '301', label: 'Lockstitch, straight (ISO 301)' },
  { code: '304', label: 'Zigzag lockstitch (ISO 304)' },
  { code: '401', label: 'Chain stitch, 2 threads (ISO 401)' },
  { code: '406', label: 'Coverstitch, bottom, 2 needles (ISO 406)' },
  { code: '407', label: 'Coverstitch, bottom, 3 needles (ISO 407)' },
  { code: '504', label: 'Overlock, 3 threads (ISO 504)' },
  { code: '514', label: 'Overlock, 4 threads (ISO 514)' },
  { code: '516', label: 'Safety stitch, 5 threads (ISO 516)' },
  { code: '602', label: 'Flatlock coverstitch, 4 threads (ISO 602)' },
  { code: '605', label: 'Flatlock coverstitch, 5 threads (ISO 605)' },
  { code: '607', label: 'Flatlock, 6 threads (ISO 607)' },
];

const STITCH_BY_CODE = new Map(STITCH_PRESETS.map((item) => [item.code, item.label]));

/** Extracts a 3-digit ISO 4915 stitch code from inputs like "514", "ISO 514" or "ISO 4915-607". */
export function extractStitchCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const direct = trimmed.match(/^(?:ISO\s*(?:4915[\s:-]*)?)?(\d{3})$/i);
  if (direct) return direct[1];
  const trailing = trimmed.match(/\bISO\s*(?:4915[\s:-]*)?(\d{3})\b/i);
  if (trailing) return trailing[1];
  return null;
}

/** Shows the plain-English stitch name first with its ISO code after, preserving any composite instructions (e.g. "+ Heat-Sealed Seam Tape"). */
export function formatStitchLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Stitch not set';
  const plusIndex = trimmed.indexOf('+');
  const primary = plusIndex >= 0 ? trimmed.slice(0, plusIndex).trim() : trimmed;
  const compositeSuffix = plusIndex >= 0 ? trimmed.slice(plusIndex + 1).trim() : '';
  const code = extractStitchCode(primary);
  if (code) {
    const known = STITCH_BY_CODE.get(code) ?? `ISO ${code}`;
    return compositeSuffix ? `${known} + ${compositeSuffix}` : known;
  }
  return trimmed;
}

export const DECORATION_METHOD_NAMES: Record<DecorationMethod, string> = {
  screen_print: 'Screen print',
  heat_transfer: 'Heat transfer',
  embroidery: 'Embroidery',
  sublimation: 'Sublimation',
  silicon_print: 'Silicone print',
  woven_patch: 'Woven patch',
  patch: 'Patch',
  applique: 'Appliqué',
  reflective_transfer: 'Reflective transfer',
  deboss_emboss: 'Deboss or emboss',
  other: 'Other',
};

export const LABEL_TYPE_NAMES: Record<LabelPackagingSpec['type'], string> = {
  main_brand_label: 'Main brand label',
  size_label: 'Size label',
  care_content_label: 'Care and fibre label (ISO 3758)',
  composition_label: 'Fibre content label',
  country_of_origin_label: 'Country of origin label',
  hangtag: 'Swing hang tag',
  polybag: 'Polybag label',
  carton_packing: 'Carton label',
  regional_compliance: 'Market rule label',
  custom_label: 'Custom label',
};

export const PACKAGING_MODE_NAMES: Record<PackagingConfiguration['applicabilityMode'], string> = {
  apparel_folded: 'Folded flat in polybag',
  apparel_hanging: 'Hanging garment (GOH)',
  headwear_structured: 'Structured cap box',
  bag_accessory: 'Uncrushed bag pack',
  custom: 'Custom packing',
  not_applicable: 'Does not apply',
};

export const QUALITY_CATEGORY_NAMES: Record<QualityRequirementCategory, string> = {
  dimensional_inspection: 'Measurements check',
  tolerance_checks: 'Allowed difference check',
  seam_strength: 'Seam strength (ISO 13935-2)',
  stitch_quality: 'Stitch quality',
  fabric_performance: 'Fabric performance',
  colorfastness: 'Colour fastness',
  shrinkage: 'Shrinkage',
  print_durability: 'Print durability',
  artwork_placement: 'Artwork placement',
  label_accuracy: 'Label accuracy',
  component_attachment: 'Trim attachment',
  packaging_inspection: 'Packing check',
  visual_workmanship: 'Visual finish check',
};

export const QUALITY_DECISION_NAMES: Record<QualityReviewDecision, string> = {
  pending: 'Waiting for check',
  accepted_verified: 'Passed and checked',
  conditional_waiver: 'Passed with note',
  rejected: 'Failed',
  not_applicable: 'Does not apply',
};

export const PACKAGING_PART_KIND_NAMES: Record<PackagingComponent['kind'], string> = {
  polybag: 'Polybag',
  carton: 'Carton',
  hangtag: 'Hang tag',
  tissue: 'Tissue',
  sticker: 'Sticker',
  hanger: 'Hanger',
  clip: 'Clip',
  insert: 'Insert',
  other: 'Other',
};

export const PACKAGING_PART_MATERIAL_NAMES: Record<PackagingComponent['material'], string> = {
  ldpe: 'LDPE plastic',
  hdpe: 'HDPE plastic',
  pp: 'PP plastic',
  pet: 'PET plastic',
  other_plastic: 'Other plastic',
  paper: 'Paper',
  cardboard: 'Cardboard',
  textile: 'Textile',
  metal: 'Metal',
  wood: 'Wood',
  mixed: 'Mixed materials',
  unknown: 'Not known',
};

function newId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// ---------------------------------------------------------------------------
// Sewing (Construction specs)
// ---------------------------------------------------------------------------

export function addSewingStep(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: ConstructionSpec } {
  const used = new Set(project.constructionSpecs.map((s) => s.operationCode.trim().toUpperCase()));
  let seq = project.constructionSpecs.length + 1;
  while (used.has(`OP-${String(seq).padStart(2, '0')}`)) seq += 1;
  const created: ConstructionSpec = {
    id: `con_${Date.now()}_${seq}`,
    operationCode: `OP-${String(seq).padStart(2, '0')}`,
    areaOrSeam: 'Main seam',
    stitchTypeIsoCode: '',
    seamType: '',
    stitchesPerInchOrCm: createMissingTraceableString(actorId, now),
    seamAllowance: createMissingTraceableString(actorId, now),
    edgeFinish: '',
    reinforcementDetail: '',
    workmanshipNote: '',
    standardReferenceNote: '',
  };
  return {
    created,
    project: {
      ...project,
      constructionSpecs: [...project.constructionSpecs, created],
      updatedAt: now,
    },
  };
}

export function updateSewingStep(
  project: TechPackProject,
  specId: string,
  changes: Partial<ConstructionSpec>,
  now = new Date().toISOString(),
): TechPackProject {
  const current = project.constructionSpecs.find((s) => s.id === specId);
  if (!current) return project;
  const next: ConstructionSpec = {
    ...current,
    ...changes,
    verificationStatus: 'unverified',
  };
  if (next.stitchTypeIsoCode !== current.stitchTypeIsoCode) next.iso4915Verified = false;
  if (next.seamType !== current.seamType) next.iso4916Verified = false;
  return {
    ...project,
    constructionSpecs: project.constructionSpecs.map((s) => (s.id === specId ? next : s)),
    updatedAt: now,
  };
}

export function setSewingMeasure(
  project: TechPackProject,
  specId: string,
  field: 'stitchesPerInchOrCm' | 'seamAllowance',
  value: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const current = project.constructionSpecs.find((s) => s.id === specId);
  if (!current) return project;
  const nextField = updateTraceableStringWithInvalidation(current[field], value, actorId, now);
  if (nextField === current[field]) return project;
  return updateSewingStep(project, specId, { [field]: nextField }, now);
}

export function removeSewingStep(
  project: TechPackProject,
  specId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    constructionSpecs: project.constructionSpecs.filter((s) => s.id !== specId),
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Artwork & embellishments
// ---------------------------------------------------------------------------

export function addArtwork(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: DecorationSpec } {
  const used = new Set(project.decorationSpecs.map((d) => d.code.trim().toUpperCase()));
  let seq = project.decorationSpecs.length + 1;
  while (used.has(`ART-${String(seq).padStart(2, '0')}`)) seq += 1;
  const created: DecorationSpec = {
    id: `dec_${Date.now()}_${seq}`,
    code: `ART-${String(seq).padStart(2, '0')}`,
    name: 'New artwork',
    method: 'screen_print',
    placement: '',
    widthSpec: createMissingTraceableNumber(actorId, now),
    heightSpec: createMissingTraceableNumber(actorId, now),
    dimensionUnit: project.baseMeasurementUnit,
    dimensionsSpec: createMissingTraceableString(actorId, now),
    isPositionManufacturingApproved: false,
    artworkColors: [],
    colorwayNote: '',
    productionNotes: '',
    supportingAssetIds: [],
    linkedDrawingAnnotationIds: [],
    verificationStatus: 'unverified',
  };
  return {
    created,
    project: {
      ...project,
      decorationSpecs: [...project.decorationSpecs, created],
      updatedAt: now,
    },
  };
}

export function updateArtwork(
  project: TechPackProject,
  artworkId: string,
  updater: (d: DecorationSpec) => DecorationSpec,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    decorationSpecs: project.decorationSpecs.map((d) => (d.id === artworkId ? updater(d) : d)),
    updatedAt: now,
  };
}

export function setArtworkDimensions(
  project: TechPackProject,
  artworkId: string,
  value: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateArtwork(
    project,
    artworkId,
    (d) => ({
      ...d,
      dimensionsSpec: updateTraceableStringWithInvalidation(d.dimensionsSpec, value, actorId, now),
    }),
    now,
  );
}

export function removeArtwork(
  project: TechPackProject,
  artworkId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    decorationSpecs: project.decorationSpecs.filter((d) => d.id !== artworkId),
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Labels on the garment
// ---------------------------------------------------------------------------

export function addLabelSpec(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: LabelPackagingSpec } {
  const seq = project.labelPackagingSpecs.length + 1;
  const created: LabelPackagingSpec = {
    id: `lbl_${Date.now()}_${seq}`,
    type: 'care_content_label',
    placement: '',
    attachmentMethod: '',
    careOrContentText: '',
    regionalRequirements: [],
    legalComplianceVerifiedByExpert: false,
    dimensionsSpec: createMissingTraceableString(actorId, now),
    supportingAssetIds: [],
    verificationStatus: 'unverified',
    notes: '',
  };
  return {
    created,
    project: {
      ...project,
      labelPackagingSpecs: [...project.labelPackagingSpecs, created],
      updatedAt: now,
    },
  };
}

export function updateLabelSpec(
  project: TechPackProject,
  labelId: string,
  updater: (l: LabelPackagingSpec) => LabelPackagingSpec,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    labelPackagingSpecs: project.labelPackagingSpecs.map((l) => (l.id === labelId ? updater(l) : l)),
    updatedAt: now,
  };
}

export function setLabelDimensions(
  project: TechPackProject,
  labelId: string,
  value: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateLabelSpec(
    project,
    labelId,
    (l) => ({
      ...l,
      dimensionsSpec: createUserTraceableString(value, actorId, now),
    }),
    now,
  );
}

export function removeLabelSpec(
  project: TechPackProject,
  labelId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    labelPackagingSpecs: project.labelPackagingSpecs.filter((l) => l.id !== labelId),
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Packing configuration
// ---------------------------------------------------------------------------

export function ensurePackagingConfig(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
): PackagingConfiguration {
  if (project.packagingConfig) return project.packagingConfig;
  return {
    applicabilityMode:
      project.style.categoryId === 'caps_headwear'
        ? 'headwear_structured'
        : project.style.categoryId === 'bags_packs'
          ? 'bag_accessory'
          : 'apparel_folded',
    foldingInstructions: createMissingTraceableString(actorId, now),
    individualPackagingMaterial: createMissingTraceableString(actorId, now),
    polybagDimensionsAndWarning: createMissingTraceableString(actorId, now),
    insertsAndTissueSpec: '',
    hangtagAndStickerSpec: '',
    sizeIdentificationStickerSpec: '',
    barcodeOrCustomerRefFormat: '',
    masterCartonDimensionsSpec: createMissingTraceableString(actorId, now),
    unitsPerCarton: createMissingTraceableNumber(actorId, now),
    assortmentRatioSpec: '',
    handlingAndMoistureInstructions: '',
    packingNotes: '',
    variantPackagingOverrides: {},
    supportingAssetIds: [],
    linkedDrawingIds: [],
    verificationStatus: 'unverified',
  };
}

export function updatePackagingConfig(
  project: TechPackProject,
  actorId: string,
  patch: Partial<PackagingConfiguration>,
  now = new Date().toISOString(),
): TechPackProject {
  const current = ensurePackagingConfig(project, actorId, now);
  return {
    ...project,
    packagingConfig: { ...current, ...patch },
    updatedAt: now,
  };
}

export function setUnitsPerCarton(
  project: TechPackProject,
  value: number | null,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updatePackagingConfig(
    project,
    actorId,
    { unitsPerCarton: createUserTraceableNumber(value, actorId, now) },
    now,
  );
}

// ---------------------------------------------------------------------------
// Quality & lab checks
// ---------------------------------------------------------------------------

export function addQualityCheck(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: QualityTestRequirement } {
  const list = project.qualityRequirements ?? [];
  const used = new Set(list.map((q) => q.code.trim().toUpperCase()));
  let seq = list.length + 1;
  while (used.has(`QA-${String(seq).padStart(2, '0')}`)) seq += 1;
  const created: QualityTestRequirement = {
    id: `qa_${Date.now()}_${seq}`,
    code: `QA-${String(seq).padStart(2, '0')}`,
    category: 'dimensional_inspection',
    requiredSpecification: '',
    plannedTest: '',
    testMethodStandard: '',
    standardApplicabilityJustification: '',
    acceptanceCriteria: createMissingTraceableString(actorId, now),
    actualResult: createMissingTraceableString(actorId, now),
    supportingEvidenceNote: '',
    supportingEvidenceAssetIds: [],
    reviewDecision: 'pending',
    linkedEntitySection: 'none',
    notes: '',
  };
  return {
    created,
    project: {
      ...project,
      qualityRequirements: [...list, created],
      updatedAt: now,
    },
  };
}

export function updateQualityCheck(
  project: TechPackProject,
  qaId: string,
  updater: (q: QualityTestRequirement) => QualityTestRequirement,
  now = new Date().toISOString(),
): TechPackProject {
  const list = project.qualityRequirements ?? [];
  return {
    ...project,
    qualityRequirements: list.map((q) => (q.id === qaId ? updater(q) : q)),
    updatedAt: now,
  };
}

export function removeQualityCheck(
  project: TechPackProject,
  qaId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const list = project.qualityRequirements ?? [];
  return {
    ...project,
    qualityRequirements: list.filter((q) => q.id !== qaId),
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Compliance-backed sections shown inside Step 4 (Care, Label Sheets, Size Labels,
// Packaging parts, End of life, Children's wear & Flammability)
// ---------------------------------------------------------------------------

export function readComplianceProfile(project: TechPackProject): ComplianceProfile {
  return project.compliance ?? ComplianceProfileSchema.parse({});
}

export function updateComplianceProfile(
  project: TechPackProject,
  updater: (profile: ComplianceProfile) => ComplianceProfile,
  now = new Date().toISOString(),
): TechPackProject {
  const current = readComplianceProfile(project);
  return {
    ...project,
    compliance: updater(current),
    updatedAt: now,
  };
}

export function addPackagingPart(
  project: TechPackProject,
  now = new Date().toISOString(),
): { project: TechPackProject; created: PackagingComponent } {
  const created = PackagingComponentSchema.parse({ id: newId('pkg'), kind: 'polybag' });
  return {
    created,
    project: updateComplianceProfile(
      project,
      (profile) => ({ ...profile, packagingComponents: [...profile.packagingComponents, created] }),
      now,
    ),
  };
}

export function updatePackagingPart(
  project: TechPackProject,
  partId: string,
  patch: Partial<PackagingComponent>,
  now = new Date().toISOString(),
): TechPackProject {
  return updateComplianceProfile(
    project,
    (profile) => ({
      ...profile,
      packagingComponents: profile.packagingComponents.map((p) => (p.id === partId ? { ...p, ...patch } : p)),
    }),
    now,
  );
}

export function removePackagingPart(
  project: TechPackProject,
  partId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateComplianceProfile(
    project,
    (profile) => ({
      ...profile,
      packagingComponents: profile.packagingComponents.filter((p) => p.id !== partId),
    }),
    now,
  );
}

export function updateSizeLabel(
  project: TechPackProject,
  updater: (label: SizeLabel) => SizeLabel,
  now = new Date().toISOString(),
): TechPackProject {
  return updateComplianceProfile(
    project,
    (profile) => ({
      ...profile,
      sizeLabel: updater(profile.sizeLabel ?? SizeLabelSchema.parse({})),
    }),
    now,
  );
}

export function updateEndOfLife(
  project: TechPackProject,
  patch: Partial<EndOfLife>,
  now = new Date().toISOString(),
): TechPackProject {
  return updateComplianceProfile(
    project,
    (profile) => ({
      ...profile,
      endOfLife: { ...(profile.endOfLife ?? EndOfLifeSchema.parse({})), ...patch },
    }),
    now,
  );
}

export function updateChildSafety(
  project: TechPackProject,
  patch: Partial<ChildSafety>,
  now = new Date().toISOString(),
): TechPackProject {
  return updateComplianceProfile(
    project,
    (profile) => ({
      ...profile,
      childSafety: { ...(profile.childSafety ?? ChildSafetySchema.parse({})), ...patch },
    }),
    now,
  );
}

export function addDrawstring(project: TechPackProject, now = new Date().toISOString()): TechPackProject {
  const created: Drawstring = {
    id: newId('drw'),
    location: 'waist',
    lengthOutsideChannelMm: null,
    hasToggleOrKnot: false,
    isContinuous: false,
    bartacked: false,
    notes: '',
  };
  return updateComplianceProfile(
    project,
    (profile) => {
      const child = profile.childSafety ?? ChildSafetySchema.parse({});
      return {
        ...profile,
        childSafety: { ...child, drawstrings: [...child.drawstrings, created] },
      };
    },
    now,
  );
}
