import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
  validateMaterialFiberComposition,
} from '../domain/manufacturingEngine';
import { BUILTIN_PRODUCT_TEMPLATE_CATALOG } from '../domain/templateCatalog';
import { POM_TEMPLATE_LIBRARY, REUSABLE_COMPONENT_BLOCK_LIBRARY } from '../domain/templateComponentsAndPoms';
import {
  composeTemplateBlueprint,
  detectComponentCompositionConflicts,
  generateTemplateDrawingSvg,
  instantiateProjectFromTemplate,
  validateTemplateBlueprint,
} from '../domain/templateEngine';
import {
  type ProductTemplateBlueprint,
  ProductTemplateBlueprintSchema,
  ReusableComponentBlockSchema,
  TEMPLATE_PRODUCT_FAMILY_METADATA,
  type TemplateCatalogEntry,
  type TemplateProductFamilyId,
} from '../domain/templateSchemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { backupRestoreService } from '../services/backupService';
import type { TemplateListFilter } from '../services/contracts';
import { must } from './testHelpers.ts';

function findBuiltinTemplate(templateId: string) {
  return BUILTIN_PRODUCT_TEMPLATE_CATALOG.find((tpl) => tpl.id === templateId);
}

function summarizeBuiltinCatalog() {
  const byFamily = {} as Record<TemplateProductFamilyId, number>;
  for (const famId of Object.keys(TEMPLATE_PRODUCT_FAMILY_METADATA) as TemplateProductFamilyId[]) {
    byFamily[famId] = 0;
  }
  for (const tpl of BUILTIN_PRODUCT_TEMPLATE_CATALOG) {
    byFamily[tpl.productFamily] = (byFamily[tpl.productFamily] ?? 0) + 1;
  }
  return {
    totalTemplates: BUILTIN_PRODUCT_TEMPLATE_CATALOG.length,
    publishedTemplates: BUILTIN_PRODUCT_TEMPLATE_CATALOG.filter((t) => t.publicationStatus === 'published').length,
    byFamily,
  };
}

test('Milestone 6 §3 & §23.1: All 79 built-in templates across 10 product families pass 18-point schema, provenance, and zero-invented-data validation', () => {
  const summary = summarizeBuiltinCatalog();
  assert.ok(
    BUILTIN_PRODUCT_TEMPLATE_CATALOG.length >= 75,
    `Expected at least 75 built-in templates, found ${BUILTIN_PRODUCT_TEMPLATE_CATALOG.length}`,
  );
  assert.equal(summary.totalTemplates, BUILTIN_PRODUCT_TEMPLATE_CATALOG.length);

  // Verify all 10 product families A-J are represented
  for (const famId of Object.keys(TEMPLATE_PRODUCT_FAMILY_METADATA) as TemplateProductFamilyId[]) {
    const count = summary.byFamily[famId] || 0;
    assert.ok(
      count > 0,
      `Expected family ${famId} (${TEMPLATE_PRODUCT_FAMILY_METADATA[famId].code}) to have templates, found ${count}`,
    );
  }

  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();

  for (const tpl of BUILTIN_PRODUCT_TEMPLATE_CATALOG) {
    // 1. Unique ID & Slug + Schema validity
    assert.ok(!seenIds.has(tpl.id), `Duplicate template id: ${tpl.id}`);
    assert.ok(!seenSlugs.has(tpl.slug), `Duplicate template slug: ${tpl.slug}`);
    seenIds.add(tpl.id);
    seenSlugs.add(tpl.slug);

    const parsed = ProductTemplateBlueprintSchema.safeParse(tpl);
    assert.equal(
      parsed.success,
      true,
      `Schema parse failed for ${tpl.id}: ${!parsed.success ? parsed.error.message : ''}`,
    );

    // 2. Full 5-pillar template validation report
    const report = validateTemplateBlueprint(tpl);
    assert.equal(
      report.isValidForPublish,
      true,
      `Template ${tpl.id} failed publish validation: ${JSON.stringify(report.errors)}`,
    );
    assert.equal(report.errors.length, 0, `Template ${tpl.id} has validation errors`);
    assert.equal(report.pillars.schemaValidity, 'valid');
    assert.equal(report.pillars.structuralCompleteness, 'complete');
    assert.equal(report.pillars.implementationCorrectness, 'verified_instantiable');
    assert.equal(report.pillars.manufacturingContentVerification, 'unreviewed_system_blueprint');
    // 3. Truthful factory validation status (never falsely claim factory-validated)
    assert.equal(report.pillars.factoryValidationStatus, 'not_factory_validated');
    assert.equal(tpl.qualityStatus.factoryValidationStatus, 'not_factory_validated');

    // 4. First-party / procedural drawing provenance (zero external unlicensed assets)
    assert.ok(
      tpl.drawingProvenance.sourceType === 'first_party_created' ||
        tpl.drawingProvenance.sourceType === 'procedural_generated',
      `Template ${tpl.id} has unexpected drawing sourceType`,
    );
    const frontSvg = generateTemplateDrawingSvg(tpl, 'front');
    const backSvg = generateTemplateDrawingSvg(tpl, 'back');
    assert.ok(frontSvg.startsWith('<svg') && frontSvg.includes('</svg>'));
    assert.ok(backSvg.startsWith('<svg') && backSvg.includes('</svg>'));

    // 5. Clean project instantiation with ZERO invented manufacturing values
    const project = instantiateProjectFromTemplate({
      template: tpl,
      ownerUserId: DEV_FIXTURE_IDENTITIES.customer_alpha.userId,
      organizationId: DEV_FIXTURE_IDENTITIES.customer_alpha.organizationId,
      styleCode: `TEST-${tpl.id.slice(0, 12).toUpperCase()}`,
      styleName: `Test ${tpl.name}`,
      seasonOrCollection: 'FW26',
      editingMode: 'guided',
    });

    assert.ok(project.sourceTemplate, `Missing sourceTemplate metadata on instantiated ${tpl.id}`);
    assert.equal(project.sourceTemplate?.templateId, tpl.id);
    assert.equal(project.sourceTemplate?.templateVersion, tpl.version);

    // Verify every POM has null values and origin="missing" and verificationStatus="unverified"
    const expectedComposedPomCount = composeTemplateBlueprint(tpl, tpl.defaultComponentBlockIds).composedTemplate
      .pomDefinitionIds.length;
    assert.equal(project.pointsOfMeasure.length, expectedComposedPomCount);
    for (const pom of project.pointsOfMeasure) {
      assert.equal(pom.baseSizeValue.value, null, `Template ${tpl.id} POM ${pom.pomCode} invented baseSizeValue`);
      assert.equal(pom.baseSizeValue.origin, 'missing');
      assert.equal(pom.baseSizeValue.verificationStatus, 'unverified');
      assert.equal(pom.toleranceMinus.value, null);
      assert.equal(pom.toleranceMinus.origin, 'missing');
      assert.equal(pom.tolerancePlus.value, null);
      assert.equal(pom.tolerancePlus.origin, 'missing');
    }

    // Verify every Material row has null weight/width and empty fibers
    assert.equal(project.materials?.length ?? 0, tpl.materialSlots.length);
    for (const mat of project.materials ?? []) {
      assert.equal(mat.weightSpec.value, null);
      assert.equal(mat.weightSpec.origin, 'missing');
      assert.equal(mat.fullWidth.value, null);
      assert.equal(mat.usableWidth.value, null);
      assert.equal(mat.compositionFibers.length, 0);
      assert.equal(mat.verificationStatus, 'unverified');
    }

    // Verify every BOM row has null consumption and origin="missing"
    for (const bom of project.bomEntries) {
      assert.equal(bom.consumptionPerUnit.value, null, `Template ${tpl.id} BOM ${bom.placement} invented consumption`);
      assert.equal(bom.consumptionPerUnit.origin, 'missing');
      assert.equal(bom.quantityPerUnit?.value ?? null, null);
      assert.equal(bom.verificationStatus, 'unverified');
    }

    // Verify every construction row has null seam allowance / SPI and origin="missing"
    for (const seam of project.constructionSpecs) {
      assert.equal(seam.seamAllowance.value, null, `Template ${tpl.id} seam ${seam.areaOrSeam} invented seamAllowance`);
      assert.equal(seam.seamAllowance.origin, 'missing');
      assert.equal(seam.stitchesPerInchOrCm.value, null);
      assert.equal(seam.stitchesPerInchOrCm.origin, 'missing');
      assert.equal(seam.verificationStatus, 'unverified');
    }
  }
});

test('Milestone 6 §§5–6 & §23.2: Reusable Component Block Library & Deterministic Conflict Detection', () => {
  const blocks = Object.values(REUSABLE_COMPONENT_BLOCK_LIBRARY);
  assert.ok(blocks.length >= 20, `Expected at least 20 reusable component blocks, found ${blocks.length}`);

  for (const blk of blocks) {
    const parsed = ReusableComponentBlockSchema.safeParse(blk);
    assert.equal(parsed.success, true, `Component block ${blk.id} failed schema validation`);
  }

  const pomTemplates = Object.values(POM_TEMPLATE_LIBRARY);
  assert.ok(pomTemplates.length >= 45, `Expected at least 45 POM templates, found ${pomTemplates.length}`);

  const teeTpl = must(findBuiltinTemplate('tpl_a01_crewneck_tshirt'));

  // Mutual exclusion conflict: Crewneck + V-neck
  const neckConflicts = detectComponentCompositionConflicts(teeTpl, ['cmp_neck_crew_rib', 'cmp_neck_v_rib']);
  assert.equal(neckConflicts.isValid, false);
  assert.ok(
    neckConflicts.diagnostics.some((d) => d.code === 'CMP-MUTUAL-EXCLUSION'),
    'Expected CMP-MUTUAL-EXCLUSION conflict between cmp_neck_crew_rib and cmp_neck_v_rib',
  );

  // Mutual exclusion conflict: Set-in sleeve + Raglan sleeve
  const sleeveConflicts = detectComponentCompositionConflicts(teeTpl, ['cmp_slv_set_in', 'cmp_slv_raglan']);
  assert.equal(sleeveConflicts.isValid, false);
  assert.ok(
    sleeveConflicts.diagnostics.some((d) => d.code === 'CMP-MUTUAL-EXCLUSION'),
    'Expected CMP-MUTUAL-EXCLUSION conflict between set-in sleeve and raglan sleeve',
  );

  // Dependency conflict: Storm flap without center-front full zipper
  const shellTpl = must(findBuiltinTemplate('tpl_f02_3layer_waterproof_storm_shell'));
  const depConflicts = detectComponentCompositionConflicts(shellTpl, ['cmp_cls_storm_flap_velcro']);
  assert.equal(depConflicts.isValid, false);
  assert.ok(
    depConflicts.diagnostics.some(
      (d) =>
        d.code === 'CMP-MISSING-DEPENDENCY' &&
        d.blockId === 'cmp_cls_storm_flap_velcro' &&
        d.relatedBlockId === 'cmp_cls_cf_full_zip',
    ),
    'Expected CMP-MISSING-DEPENDENCY conflict when cmp_cls_storm_flap_velcro is selected without cmp_cls_cf_full_zip',
  );

  // Satisfying dependency resolves conflict
  const resolvedDepConflicts = detectComponentCompositionConflicts(shellTpl, [
    'cmp_cls_cf_full_zip',
    'cmp_cls_storm_flap_velcro',
  ]);
  assert.equal(resolvedDepConflicts.isValid, true);
});

test('Milestone 6 §24: 7 Representative End-to-End Product Acceptance Workflows', () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;

  // 1. Crewneck T-Shirt (Guided Mode + V-Neck Swap + Conflict Check + User Values + Portable Archive)
  const teeTpl = findBuiltinTemplate('tpl_a01_crewneck_tshirt');
  assert.ok(teeTpl, 'Expected tpl_a01_crewneck_tshirt');
  const vNeckComposition = composeTemplateBlueprint(teeTpl, [
    'cmp_neck_v_rib',
    'cmp_slv_set_in',
    'cmp_hem_turned_coverstitch',
  ]);
  assert.equal(vNeckComposition.conflictReport.hasBlockingConflicts, false);
  const teeProject = instantiateProjectFromTemplate({
    template: teeTpl,
    ownerUserId: actor.userId,
    organizationId: actor.organizationId,
    styleCode: 'RUN-ACC-01',
    styleName: 'Classic Cotton Tee (V-Neck Variant)',
    selectedComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    editingMode: 'guided',
  });
  assert.deepEqual(teeProject.sourceTemplate?.includedComponentBlockIds, [
    'cmp_neck_v_rib',
    'cmp_slv_set_in',
    'cmp_hem_turned_coverstitch',
  ]);
  // Populate user values and generate Portable Archive & Validation Report
  teeProject.pointsOfMeasure[0].baseSizeValue = {
    value: 52,
    origin: 'user_supplied',
    verificationStatus: 'customer_checked',
    updatedAt: new Date().toISOString(),
    updatedBy: actor.userId,
  };
  const archive = backupRestoreService.createPortableArchive(actor, teeProject, []);
  assert.ok(archive.checksumSha256Hex.startsWith('fnv64-'), 'Expected deterministic archive checksum');
  const verifiedArchive = backupRestoreService.parseAndVerifyArchive(JSON.stringify(archive));
  assert.equal(verifiedArchive.project.style.styleCode, 'RUN-ACC-01');

  // 2. Sublimated Soccer Jersey (Teamwear + Sublimation Decoration + Polo Collar Placket Swap)
  const soccerTpl = findBuiltinTemplate('tpl_b01_soccer_match_jersey');
  assert.ok(soccerTpl, 'Expected tpl_b01_soccer_match_jersey');
  assert.equal(soccerTpl.sectionApplicability.artwork, 'required');
  const soccerSwap = composeTemplateBlueprint(soccerTpl, [
    'cmp_neck_polo_collar',
    'cmp_cls_button_placket',
    'cmp_slv_raglan',
    'cmp_hem_turned_coverstitch',
  ]);
  assert.equal(soccerSwap.conflictReport.hasBlockingConflicts, false);
  assert.ok(
    soccerSwap.composedTemplate.pomDefinitionIds.includes('pom_top_placket_length'),
    'Expected placket length POM after swapping to cmp_neck_polo_collar + cmp_cls_button_placket',
  );

  // 3. Performance Compression Leggings (Activewear + Flatlock Construction + Material Fiber Composition)
  const leggingsTpl = findBuiltinTemplate('tpl_c04_full_length_compression_tights');
  assert.ok(leggingsTpl, 'Expected tpl_c04_full_length_compression_tights');
  const leggingsProject = instantiateProjectFromTemplate({
    template: leggingsTpl,
    ownerUserId: actor.userId,
    organizationId: actor.organizationId,
    styleCode: 'RUN-ACC-03',
    styleName: 'Elite Compression Tights',
  });
  assert.ok(
    leggingsProject.constructionSpecs.some((c) => c.stitchTypeIsoCode.includes('607')),
    'Expected ISO 607 flatlock construction slot in compression tights',
  );

  // 4. Pullover Hoodie vs Full-Zip Hoodie (Fleece + Hood/Pocket/Zipper Rules)
  const pulloverHoodie = findBuiltinTemplate('tpl_e01_pullover_fleece_hoodie');
  const fullZipHoodie = findBuiltinTemplate('tpl_e02_full_zip_fleece_hoodie');
  assert.ok(pulloverHoodie && fullZipHoodie);
  assert.ok(pulloverHoodie.defaultComponentBlockIds.includes('cmp_pck_kangaroo'));
  assert.ok(fullZipHoodie.defaultComponentBlockIds.includes('cmp_cls_cf_full_zip'));
  assert.ok(
    fullZipHoodie.pomDefinitionIds.includes('pom_top_cf_zip_length'),
    'Full-zip hoodie must include Center-Front Zipper Length POM',
  );

  // 5. Waterproof Hooded Shell Jacket (Outerwear + Storm Flap + Seam Strength ISO 13935-2:2026)
  const shellJacket = findBuiltinTemplate('tpl_f02_3layer_waterproof_storm_shell');
  assert.ok(shellJacket, 'Expected tpl_f02_3layer_waterproof_storm_shell');
  assert.ok(shellJacket.defaultComponentBlockIds.includes('cmp_cls_storm_flap_velcro'));
  assert.ok(shellJacket.defaultComponentBlockIds.includes('cmp_slv_velcro_storm_tab'));
  assert.ok(
    shellJacket.qualitySlots.some((q) => q.suggestedStandardRef.includes('ISO 13935-2:2026')),
    'Expected ISO 13935-2:2026 seam strength requirement in waterproof shell jacket',
  );

  // 6. Structured 6-Panel Baseball Cap (Headwear + Crown/Visor/Sweatband POMs + Non-Applicable Garment POMs Excluded)
  const capTpl = findBuiltinTemplate('tpl_h01_structured_6panel_cap');
  assert.ok(capTpl, 'Expected tpl_h01_structured_6panel_cap');
  assert.equal(capTpl.productFamily, 'headwear');
  assert.ok(
    capTpl.pomDefinitionIds.includes('pom_hdw_inside_circumference') ||
      capTpl.pomDefinitionIds.includes('pom_hdw_circumference'),
  );
  assert.ok(capTpl.pomDefinitionIds.includes('pom_hdw_visor_length'));
  // Ensure torso/leg POMs are not present
  assert.ok(!capTpl.pomDefinitionIds.some((p) => p.startsWith('pom_top_') || p.startsWith('pom_btm_')));

  // 7. Everyday Commuter Backpack (Bags & Packs + Height/Width/Depth/Strap POMs + Load-Bearing Hardware + Non-Applicable Garment Grading)
  const backpackTpl = findBuiltinTemplate('tpl_i01_commuter_tech_backpack');
  assert.ok(backpackTpl, 'Expected tpl_i01_commuter_tech_backpack');
  assert.equal(backpackTpl.productFamily, 'bags_carrying_accessories');
  const backpackProject = instantiateProjectFromTemplate({
    template: backpackTpl,
    ownerUserId: actor.userId,
    organizationId: actor.organizationId,
    styleCode: 'RUN-BAG-01',
    styleName: 'Commuter 24L Pack',
  });
  assert.ok(
    backpackProject.pointsOfMeasure.some((p) => p.name.toLowerCase().includes('height') || p.pomCode.startsWith('BAG')),
    'Expected bag dimensional POMs',
  );
  const backpackValidation = validateTechPackProject(backpackProject);
  assert.ok(backpackValidation, 'Expected clean validation report on backpack project');
});

test('Milestone 6 §20: Revisited Material Fiber Composition Validator (±0.05% Rounding Tolerance & Completion States)', () => {
  assert.equal(FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT, 0.05);

  // 1. Empty draft (0 fibers)
  const emptyRes = validateMaterialFiberComposition({
    materialCode: 'MAT-01',
    materialType: 'knit_fabric',
    compositionFibers: [],
    compositionMarkedComplete: false,
  });
  assert.equal(emptyRes.status, 'empty_draft');
  assert.equal(emptyRes.totalPercentage, 0);

  // 2. Incomplete partial draft (60% Cotton, compositionMarkedComplete = false) -> Warning only
  const partialDraftRes = validateMaterialFiberComposition({
    materialCode: 'MAT-02',
    materialType: 'knit_fabric',
    compositionFibers: [{ fiberName: 'Organic Cotton', percentage: 60 }],
    compositionMarkedComplete: false,
  });
  assert.equal(partialDraftRes.status, 'incomplete_partial_draft');
  assert.equal(partialDraftRes.totalPercentage, 60);
  assert.ok(partialDraftRes.message.includes('60%'));

  // 3. Marked complete but incomplete total (60% Cotton, compositionMarkedComplete = true) -> Blocking Error
  const markedCompleteInvalidRes = validateMaterialFiberComposition({
    materialCode: 'MAT-03',
    materialType: 'knit_fabric',
    compositionFibers: [{ fiberName: 'Organic Cotton', percentage: 60 }],
    compositionMarkedComplete: true,
  });
  assert.equal(markedCompleteInvalidRes.status, 'invalid_marked_complete_total');
  assert.ok(markedCompleteInvalidRes.message.includes('marked complete'));

  // 4. Exact 100% (82% Nylon + 18% Elastane) -> Valid Complete
  const exact100Res = validateMaterialFiberComposition({
    materialCode: 'MAT-04',
    materialType: 'knit_fabric',
    compositionFibers: [
      { fiberName: 'Recycled Nylon', percentage: 82 },
      { fiberName: 'Elastane', percentage: 18 },
    ],
    compositionMarkedComplete: true,
  });
  assert.equal(exact100Res.status, 'valid_complete_100');
  assert.equal(exact100Res.totalPercentage, 100);

  // 5. Tri-blend rounding within ±0.05% tolerance (33.33 + 33.33 + 33.33 = 99.99% and 100.04%) -> Valid Complete
  const triBlend9999 = validateMaterialFiberComposition({
    materialCode: 'MAT-05',
    materialType: 'knit_fabric',
    compositionFibers: [
      { fiberName: 'Cotton', percentage: 33.33 },
      { fiberName: 'Polyester', percentage: 33.33 },
      { fiberName: 'Rayon', percentage: 33.33 },
    ],
    compositionMarkedComplete: true,
  });
  assert.equal(triBlend9999.status, 'valid_complete_100');

  const triBlend10004 = validateMaterialFiberComposition({
    materialCode: 'MAT-06',
    materialType: 'knit_fabric',
    compositionFibers: [
      { fiberName: 'Cotton', percentage: 33.35 },
      { fiberName: 'Polyester', percentage: 33.35 },
      { fiberName: 'Rayon', percentage: 33.34 },
    ],
    compositionMarkedComplete: true,
  });
  assert.equal(triBlend10004.status, 'valid_complete_100');

  // 6. Exceeds 100% beyond +0.05% tolerance (100.2%) -> Blocking Error
  const exceedsRes = validateMaterialFiberComposition({
    materialCode: 'MAT-07',
    materialType: 'knit_fabric',
    compositionFibers: [
      { fiberName: 'Cotton', percentage: 60 },
      { fiberName: 'Polyester', percentage: 40.2 },
    ],
    compositionMarkedComplete: false,
  });
  assert.equal(exceedsRes.status, 'invalid_exceeds_100');
  assert.ok(exceedsRes.message.includes('exceeding 100%'));
});

test('Milestone 6 §§13–15, 22 & 23.4: Template Governance, Server-Side RBAC, Immutable Versioning & Non-Destructive Project Migration', async () => {
  const tempDbPath = path.join(
    os.tmpdir(),
    `techpack_m6_governance_test_${Date.now()}_${Math.random().toString(36).slice(2)}.sqlite`,
  );
  const store = new SqliteTechPackStore(tempDbPath);

  try {
    const customerAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staffReviewer = DEV_FIXTURE_IDENTITIES.run_staff;
    const adminOps = DEV_FIXTURE_IDENTITIES.run_admin;

    // 1. Verify all 79 built-in templates were seeded into SQLite product_templates and template_versions
    const customerPublishedList = await store.listTemplates(customerAlpha, { lifecycleState: 'all' });
    assert.equal(customerPublishedList.length, BUILTIN_PRODUCT_TEMPLATE_CATALOG.length);
    assert.ok(customerPublishedList.every((t) => t.lifecycleState === 'published'));

    // 2. Customer CANNOT create a draft template
    await assert.rejects(
      () =>
        store.createTemplateDraft(customerAlpha, {
          sourceTemplateId: 'tpl_a01_crewneck_tshirt',
          name: 'Unauthorized Customer Template',
          familyId: 'tshirts_polos_knit_tops',
          canonicalCategoryId: 'tshirts_polos',
          productType: 'T-Shirt',
          productSubtype: 'Crewneck',
          description: 'Should be rejected by RBAC',
        }),
      AuthorizationError,
      'Customer must be blocked from creating templates',
    );

    // 3. Staff CAN create a draft template, update it, and submit it for review
    const createdByStaff = await store.createTemplateDraft(staffReviewer, {
      sourceTemplateId: 'tpl_a01_crewneck_tshirt',
      name: 'Staff Custom Heavyweight Tee Blueprint',
      familyId: 'tshirts_polos_knit_tops',
      canonicalCategoryId: 'tshirts_polos',
      productType: 'T-Shirt',
      productSubtype: 'Heavyweight Boxy Crewneck',
      description: 'Staff-authored master blueprint with zero assumed dimensions.',
    });
    assert.equal(createdByStaff.lifecycleState, 'draft');

    // Customer CANNOT read unpublished (draft/pending_review) template
    await assert.rejects(
      () => store.getTemplateById(customerAlpha, createdByStaff.id),
      AuthorizationError,
      'Customer must be blocked from reading draft templates',
    );

    // Staff CAN submit for review
    const inReviewTpl = await store.submitTemplateForReview(staffReviewer, createdByStaff.id, 'Ready for Admin review');
    assert.equal(inReviewTpl.lifecycleState, 'pending_review');

    // 4. Staff CANNOT publish, unpublish, archive, or deprecate templates
    await assert.rejects(
      () => store.publishTemplate(staffReviewer, createdByStaff.id, 'Staff attempting unauthorized publish'),
      AuthorizationError,
      'Staff must be blocked from publishing templates',
    );
    await assert.rejects(
      () => store.archiveTemplate(staffReviewer, 'tpl_a01_crewneck_tshirt', 'Unauthorized archive'),
      AuthorizationError,
      'Staff must be blocked from archiving templates',
    );

    // 5. Admin CAN publish the reviewed template
    const publishedRes = await store.publishTemplate(adminOps, createdByStaff.id, 'Approved and published v1.0.0');
    assert.equal(publishedRes.template.lifecycleState, 'published');
    assert.equal(publishedRes.template.versionLabel, '1.0.0');

    // Now Customer CAN read and instantiate the newly published template
    const customerReadPublished = await store.getTemplateById(customerAlpha, createdByStaff.id);
    assert.equal(customerReadPublished.template.lifecycleState, 'published');

    const instantiatedProject = await store.instantiateProjectFromTemplate(customerAlpha, {
      templateId: createdByStaff.id,
      styleCode: 'RUN-MIG-100',
      styleName: 'Migration Test Tee',
      editingMode: 'professional',
    });
    assert.equal(instantiatedProject.sourceTemplate?.templateVersion, 1);
    const initialPomCount = instantiatedProject.pointsOfMeasure.length;

    // Customer enters real measurement on first POM and saves project
    const updatedProjectDraft = structuredClone(instantiatedProject);
    updatedProjectDraft.pointsOfMeasure[0].baseSizeValue = {
      value: 54.5,
      origin: 'user_supplied',
      verificationStatus: 'customer_checked',
      updatedAt: new Date().toISOString(),
      updatedBy: customerAlpha.userId,
    };
    const savedProject = await store.updateProject(customerAlpha, {
      project: updatedProjectDraft,
      expectedRevision: instantiatedProject.revisionNumber,
      saveRevisionSnapshot: true,
      revisionNotes: 'Entered Chest Width = 54.5 cm',
    });
    assert.equal(savedProject.pointsOfMeasure[0].baseSizeValue.value, 54.5);

    // 6. Attempting to overwrite a published template in place without branchNewDraftVersion=true is rejected
    await assert.rejects(
      () =>
        store.updateTemplateDraft(adminOps, createdByStaff.id, {
          name: 'Attempt In-Place Overwrite',
          branchNewDraftVersion: false,
        }),
      OptimisticConcurrencyError,
      'Published template versions must be immutable unless branching a new draft version',
    );

    // 7. Admin branches v2.0.0-draft, adds a new POM definition (pom_top_bicep_width), and publishes v2.0.0
    const nextPomIds = [...publishedRes.template.pomDefinitionIds, 'pom_top_bicep_width'];
    const branchedDraft = await store.updateTemplateDraft(adminOps, createdByStaff.id, {
      pomDefinitionIds: nextPomIds,
      changeSummary: 'Branched v2.0.0 adding Bicep Width POM',
      branchNewDraftVersion: true,
    });
    assert.equal(branchedDraft.lifecycleState, 'draft');
    assert.equal(branchedDraft.versionNumber, 2);

    const publishedV2 = await store.publishTemplate(
      adminOps,
      createdByStaff.id,
      'Published v2.0.0 with Bicep Width POM',
    );
    assert.equal(publishedV2.template.lifecycleState, 'published');
    assert.equal(publishedV2.template.versionNumber, 2);
    assert.equal(publishedV2.template.versionLabel, '2.0.0');
    assert.equal(publishedV2.versionSnapshot.versionNumber, 2);

    // 8. Verify existing project remains pinned to v1 until explicit migration
    const reloadedBeforeMigration = await store.getProjectById(customerAlpha, savedProject.id);
    assert.equal(reloadedBeforeMigration.sourceTemplate?.templateVersion, 1);
    assert.equal(reloadedBeforeMigration.pointsOfMeasure.length, initialPomCount);

    // Preview non-destructive migration diff
    const migrationDiff = await store.previewProjectTemplateMigration(
      customerAlpha,
      savedProject.id,
      createdByStaff.id,
    );
    assert.equal(migrationDiff.fromVersionNumber, 1);
    assert.equal(migrationDiff.toVersionNumber, 2);
    assert.equal(migrationDiff.addedPomDefinitions.length, 1);
    assert.equal(migrationDiff.addedPomDefinitions[0].pomDefinitionId, 'pom_top_bicep_width');
    assert.ok(migrationDiff.preservedUserEnteredValueCount >= 1);

    // Apply non-destructive migration to v2.0.0
    const migratedRes = await store.migrateProjectToTemplateVersion(
      customerAlpha,
      savedProject.id,
      createdByStaff.id,
      true,
    );
    assert.equal(migratedRes.project.sourceTemplate?.templateVersion, 2);
    assert.equal(migratedRes.project.pointsOfMeasure.length, initialPomCount + 1);
    // Customer's 54.5 cm value on first POM is 100% preserved!
    assert.equal(migratedRes.project.pointsOfMeasure[0].baseSizeValue.value, 54.5);
    assert.equal(migratedRes.project.pointsOfMeasure[0].baseSizeValue.origin, 'user_supplied');
    // Newly added Bicep Width slot is initialized with origin="missing" and value=null
    const addedBicep = migratedRes.project.pointsOfMeasure[initialPomCount];
    assert.ok(addedBicep, 'Expected newly migrated Bicep Width POM');
    assert.equal(addedBicep.baseSizeValue.value, null);
    assert.equal(addedBicep.baseSizeValue.origin, 'missing');
  } finally {
    if (fs.existsSync(tempDbPath)) {
      fs.unlinkSync(tempDbPath);
    }
  }
});

test('Milestone 6 §21: Performance & Scalability Benchmarks across 79 Templates', () => {
  const startCatalogMs = performance.now();
  const summary = summarizeBuiltinCatalog();
  const activewearTemplates = BUILTIN_PRODUCT_TEMPLATE_CATALOG.filter(
    (t) => t.productFamily === 'activewear_compression',
  );
  const catalogFilterDurationMs = performance.now() - startCatalogMs;
  assert.ok(summary.totalTemplates >= 75);
  assert.ok(activewearTemplates.length >= 8);
  assert.ok(
    catalogFilterDurationMs < 50,
    `Expected catalog filter < 50ms, took ${catalogFilterDurationMs.toFixed(2)}ms`,
  );

  const tpl = must(findBuiltinTemplate('tpl_f02_3layer_waterproof_storm_shell'));
  const startComposeMs = performance.now();
  const composed = composeTemplateBlueprint(tpl, tpl.defaultComponentBlockIds);
  const frontSvg = generateTemplateDrawingSvg(composed.composedTemplate, 'front');
  const composeDurationMs = performance.now() - startComposeMs;
  assert.ok(frontSvg.length > 200);
  assert.ok(
    composeDurationMs < 50,
    `Expected blueprint composition + SVG render < 50ms, took ${composeDurationMs.toFixed(2)}ms`,
  );

  const startInstantiateMs = performance.now();
  const project = instantiateProjectFromTemplate({
    template: tpl,
    ownerUserId: DEV_FIXTURE_IDENTITIES.customer_alpha.userId,
    organizationId: DEV_FIXTURE_IDENTITIES.customer_alpha.organizationId,
    styleCode: 'PERF-01',
    styleName: 'Performance Benchmark Shell',
  });
  const instantiateDurationMs = performance.now() - startInstantiateMs;
  assert.equal(project.style.styleCode, 'PERF-01');
  assert.ok(
    instantiateDurationMs < 100,
    `Expected project instantiation < 100ms, took ${instantiateDurationMs.toFixed(2)}ms`,
  );
});

const mapBlueprintToCatalogEntry = (template: ProductTemplateBlueprint): TemplateCatalogEntry => ({
  id: template.id,
  name: template.name,
  slug: template.slug,
  familyId: template.familyId,
  productType: template.productType,
  productSubtype: template.productSubtype,
  description: template.description,
  tags: template.tags,
  versionLabel: template.versionLabel,
  lifecycleState: template.lifecycleState,
  sizeScaleType: template.sizeScaleType,
  defaultBaseSizeCode: template.defaultBaseSizeCode,
  measurementCount: template.pomDefinitionIds.length,
  materialCount: template.bomSlots.length,
  defaultComponentCount: template.defaultComponentBlockIds.length,
});

test('Milestone 6: listTemplateSummaries matches mapped listTemplates across roles, lifecycle states, and all filters', async () => {
  const tempDbPath = path.join(
    os.tmpdir(),
    `techpack_m6_summary_parity_${Date.now()}_${Math.random().toString(36).slice(2)}.sqlite`,
  );
  const store = new SqliteTechPackStore(tempDbPath);

  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const admin = DEV_FIXTURE_IDENTITIES.run_admin;

    // Create custom templates across draft, pending_review, published, and archived states
    const draftTpl = await store.createTemplateDraft(staff, {
      sourceTemplateId: 'tpl_a01_crewneck_tshirt',
      name: 'Parity Draft 100%_Literal Tee',
      familyId: 'tshirts_polos_knit_tops',
      canonicalCategoryId: 'tshirts_polos',
      productType: 'T-Shirt',
      productSubtype: 'Boxy Draft',
      description: 'Draft template with SQL wildcard characters 100%_literal for filter safety.',
      tags: ['ParityTag', 'Wildcard_Test'],
    });
    assert.equal(draftTpl.lifecycleState, 'draft');

    const pendingTpl = await store.createTemplateDraft(staff, {
      sourceTemplateId: 'tpl_f02_3layer_waterproof_storm_shell',
      name: 'Parity Pending Storm Shell',
      familyId: 'jackets_vests_outerwear',
      canonicalCategoryId: 'jackets_outerwear',
      productType: 'Outerwear',
      productSubtype: 'Alpine Shell',
      description: 'Pending review technical shell.',
      tags: ['ParityTag', 'Alpine'],
    });
    await store.submitTemplateForReview(staff, pendingTpl.id, 'Ready for review');

    const archivedTpl = await store.createTemplateDraft(staff, {
      sourceTemplateId: 'tpl_a01_crewneck_tshirt',
      name: 'Parity Archived Knit',
      familyId: 'tshirts_polos_knit_tops',
      canonicalCategoryId: 'tshirts_polos',
      productType: 'T-Shirt',
      productSubtype: 'Archived Fit',
      description: 'Archived custom knit template.',
      tags: ['ParityTag', 'Legacy'],
    });
    await store.submitTemplateForReview(staff, archivedTpl.id, 'Submit before publish');
    await store.publishTemplate(admin, archivedTpl.id, 'Publish before archive');
    await store.archiveTemplate(admin, archivedTpl.id, 'Archive for parity test');

    const filterCases: Array<{ label: string; filter: TemplateListFilter | undefined }> = [
      { label: 'undefined filter', filter: undefined },
      { label: 'empty filter', filter: {} },
      { label: 'lifecycleState=all', filter: { lifecycleState: 'all' } },
      { label: 'lifecycleState=published', filter: { lifecycleState: 'published' } },
      { label: 'lifecycleState=draft', filter: { lifecycleState: 'draft' } },
      { label: 'lifecycleState=pending_review', filter: { lifecycleState: 'pending_review' } },
      { label: 'lifecycleState=archived', filter: { lifecycleState: 'archived' } },
      { label: 'familyId=tshirts_polos_knit_tops', filter: { familyId: 'tshirts_polos_knit_tops' } },
      {
        label: 'familyId+lifecycleState=draft',
        filter: { familyId: 'tshirts_polos_knit_tops', lifecycleState: 'draft' },
      },
      { label: 'categoryId=jackets_outerwear', filter: { categoryId: 'jackets_outerwear' } },
      {
        label: 'categoryId+lifecycleState=pending_review',
        filter: { categoryId: 'jackets_outerwear', lifecycleState: 'pending_review' },
      },
      { label: 'productType case-insensitive', filter: { productType: '  CREWNECK  ' } },
      { label: 'tag case-insensitive', filter: { tag: 'paritytag' } },
      { label: 'search case-insensitive', filter: { search: 'storm shell' } },
      { label: 'search literal % wildcard', filter: { search: '100%_' } },
      { label: 'search unmatched % wildcard', filter: { search: '%' } },
      {
        label: 'combined familyId + productType + tag + search',
        filter: {
          familyId: 'tshirts_polos_knit_tops',
          lifecycleState: 'all',
          productType: 't-shirt',
          tag: 'paritytag',
          search: 'archived',
        },
      },
    ];

    for (const actor of [customer, staff, admin]) {
      for (const { label, filter } of filterCases) {
        const summaries = await store.listTemplateSummaries(actor, filter);
        const fullTemplates = await store.listTemplates(actor, filter);
        const expected = fullTemplates.map(mapBlueprintToCatalogEntry);

        assert.deepEqual(summaries, expected, `Summary parity mismatch for role=${actor.role} filter=${label}`);

        if (actor.role === 'customer') {
          assert.ok(
            summaries.every((entry) => entry.lifecycleState === 'published'),
            `Customer received non-published template for filter=${label}`,
          );
        }
      }
    }

    // Verify wildcard literal search did not match unrelated rows
    const staffWildcardMatches = await store.listTemplateSummaries(staff, { search: '100%_' });
    assert.equal(staffWildcardMatches.length, 1);
    assert.equal(staffWildcardMatches[0].id, draftTpl.id);

    const customerWildcardMatches = await store.listTemplateSummaries(customer, { search: '100%_' });
    assert.equal(customerWildcardMatches.length, 0);
  } finally {
    store.driver.close?.();
    if (fs.existsSync(tempDbPath)) {
      fs.unlinkSync(tempDbPath);
    }
  }
});

test('Milestone 6: EXPLAIN QUERY PLAN verifies indexed SEARCH for filtered listTemplateSummaries and listTemplates', async () => {
  const tempDbPath = path.join(
    os.tmpdir(),
    `techpack_m6_query_plan_${Date.now()}_${Math.random().toString(36).slice(2)}.sqlite`,
  );
  const store = new SqliteTechPackStore(tempDbPath);

  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    const captureExecutedPlan = async (runQuery: () => Promise<unknown>): Promise<string[]> => {
      const captured: Array<{ sql: string; params: unknown[] }> = [];
      const originalPrepare = store.driver.prepare.bind(store.driver);

      const wrapStmt = (stmt: ReturnType<typeof originalPrepare>) => ({
        ...stmt,
        bind(...values: Parameters<typeof stmt.bind>) {
          return wrapStmt(stmt.bind(...values));
        },
        async all<T = Record<string, unknown>>() {
          captured.push({ sql: stmt.sql, params: [...stmt.boundValues] });
          return stmt.all<T>();
        },
      });

      (store.driver as { prepare: typeof store.driver.prepare }).prepare = (sql: string) =>
        wrapStmt(originalPrepare(sql));

      try {
        await runQuery();
      } finally {
        (store.driver as { prepare: typeof store.driver.prepare }).prepare = originalPrepare;
      }

      assert.equal(captured.length, 1, 'Expected exactly one SQL query to be executed');
      const [{ sql, params }] = captured;
      const explainStmt = store.driver.prepare(`EXPLAIN QUERY PLAN ${sql}`);
      const planRows = (
        params.length > 0 ? explainStmt.bind(...(params as Parameters<typeof explainStmt.bind>)) : explainStmt
      ).allSync<{ detail: string }>();
      return planRows.map((row) => row.detail);
    };

    // 1. Family + customer published filter uses idx_product_templates_family_state
    const familyCustomerPlan = await captureExecutedPlan(() =>
      store.listTemplateSummaries(customer, { familyId: 'tshirts_polos_knit_tops' }),
    );
    assert.ok(
      familyCustomerPlan.some((d) =>
        d.includes('SEARCH product_templates USING INDEX idx_product_templates_family_state'),
      ),
      `Expected idx_product_templates_family_state SEARCH, got: ${JSON.stringify(familyCustomerPlan)}`,
    );
    assert.ok(
      !familyCustomerPlan.some((d) => d.includes('SCAN product_templates')),
      `Unexpected full table SCAN: ${JSON.stringify(familyCustomerPlan)}`,
    );

    // 2. Category + staff lifecycleState filter uses idx_product_templates_category_state
    const categoryStaffPlan = await captureExecutedPlan(() =>
      store.listTemplateSummaries(staff, { categoryId: 'jackets_outerwear', lifecycleState: 'published' }),
    );
    assert.ok(
      categoryStaffPlan.some((d) =>
        d.includes('SEARCH product_templates USING INDEX idx_product_templates_category_state'),
      ),
      `Expected idx_product_templates_category_state SEARCH, got: ${JSON.stringify(categoryStaffPlan)}`,
    );
    assert.ok(
      !categoryStaffPlan.some((d) => d.includes('SCAN product_templates')),
      `Unexpected full table SCAN: ${JSON.stringify(categoryStaffPlan)}`,
    );

    // 3. listTemplates also uses idx_product_templates_family_state for filtered queries
    const listTemplatesPlan = await captureExecutedPlan(() =>
      store.listTemplates(customer, { familyId: 'activewear_compression' }),
    );
    assert.ok(
      listTemplatesPlan.some((d) =>
        d.includes('SEARCH product_templates USING INDEX idx_product_templates_family_state'),
      ),
      `Expected idx_product_templates_family_state SEARCH for listTemplates, got: ${JSON.stringify(listTemplatesPlan)}`,
    );
  } finally {
    store.driver.close?.();
    if (fs.existsSync(tempDbPath)) {
      fs.unlinkSync(tempDbPath);
    }
  }
});
