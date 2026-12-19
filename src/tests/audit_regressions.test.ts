import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preparePortableArchiveClone } from '../domain/importEngine';
import { createFictionalDemoProjectFixture, inspectCrossModuleRelationships } from '../domain/manufacturingEngine';
import { requireValidProjectDimensions } from '../domain/measurementBounds';
import {
  groupMeasurementCodes,
  measurementCodeKey,
  nextUnusedMeasurementCode,
  planMeasurementCodeChange,
} from '../domain/measurementCodes';
import { normalizePomFormulaToken, recalculateAllProjectPoms } from '../domain/measurementEngine';
import { planMeasurementRemoval, removeMeasurementFromDraft } from '../domain/measurementRemoval';
import { mergeProjectDraft } from '../domain/mergeProjectDraft';
import { listPartReferences, removePartAndClearReferences } from '../domain/partReferences';
import { resolveDrawingForPdf } from '../domain/pdfPublishingEngine';
import { applyTraceableNumberVerification, createUserTraceableNumber } from '../domain/schemas';
import { BUILTIN_PRODUCT_TEMPLATE_CATALOG } from '../domain/templateCatalog';
import { instantiateProjectFromTemplate } from '../domain/templateEngine';
import { validateTechPackProject } from '../domain/validationEngine';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { backupRestoreService } from '../services/backupService';
import { changeAnnotationSpecificationLink } from '../services/drawingAdapter';
import { must } from './testHelpers.ts';

const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;

test('measurement code changes update exact formula references and show ambiguous code choices', () => {
  const pack = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [source, dependent, independent] = pack.pointsOfMeasure;
  const inactive = { ...independent, id: 'inactive-formula', pomCode: 'INACTIVE-CODE' };
  pack.pointsOfMeasure.push(inactive);
  const previous = normalizePomFormulaToken(source.pomCode);
  dependent.gradingMethod = 'formula';
  dependent.gradingFormula = `${previous.toLowerCase()} + ${previous} + ${previous}_OTHER + BASE`;
  inactive.gradingMethod = 'manual';
  inactive.gradingFormula = `${previous} + STEP`;
  independent.gradingFormula = 'NEW_CODE + 3';

  const valid = planMeasurementCodeChange(pack.pointsOfMeasure, source, '  NEW-CODE ');
  assert.equal(valid.error, '');
  assert.equal(valid.code, 'NEW-CODE');
  assert.deepEqual(
    valid.updatedRows.map((row) => row.id),
    [dependent.id, inactive.id],
  );
  assert.equal(valid.changedFormulas.get(dependent.id), `NEW_CODE + NEW_CODE + ${previous}_OTHER + BASE`);
  assert.equal(valid.changedFormulas.get(inactive.id), 'NEW_CODE + STEP');
  assert.deepEqual(
    valid.newUsers.map((row) => row.id),
    [independent.id],
  );
  assert.match(planMeasurementCodeChange(pack.pointsOfMeasure, source, ' ').error, /Enter a measurement code/);
  assert.match(
    planMeasurementCodeChange(pack.pointsOfMeasure, source, independent.pomCode.replace(/-/g, '_')).error,
    /already used/,
  );
  assert.match(planMeasurementCodeChange(pack.pointsOfMeasure, source, 'INDEX').error, /Formulas use this measurement/);
  assert.match(planMeasurementCodeChange(pack.pointsOfMeasure, source, '2026').error, /Start the code with a letter/);

  const shared = planMeasurementCodeChange(
    [...pack.pointsOfMeasure, { ...source, id: 'other-same-code' }],
    source,
    'NEW-CODE',
  );
  assert.deepEqual(
    shared.sharedCode.map((row) => row.id),
    ['other-same-code'],
  );
  assert.equal(shared.changedFormulas.size, 0);
  const maxFormula = { ...dependent, gradingFormula: `${previous} + 1`.padEnd(240, ' ') };
  assert.match(
    planMeasurementCodeChange([source, maxFormula], source, 'A_REALLY_LONG_CODE').error,
    /formula.*too long/,
  );
  assert.equal(planMeasurementCodeChange([source], source, '2026').error, '');
});

test('a new or edited size formula follows a concurrent code change for the same measurement', () => {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [source, dependent] = base.pointsOfMeasure;
  const earlier = normalizePomFormulaToken(source.pomCode);
  const formula = (project: typeof base, value: string) => ({
    ...project,
    pointsOfMeasure: project.pointsOfMeasure.map((row) =>
      row.id === dependent.id
        ? {
            ...row,
            gradingMethod: 'formula' as const,
            gradingFormula: value,
          }
        : row,
    ),
  });
  const rename = (project: typeof base, code: string) => {
    const plan = planMeasurementCodeChange(project.pointsOfMeasure, source, code);
    assert.equal(plan.error, '');
    return {
      ...project,
      pointsOfMeasure: project.pointsOfMeasure.map((row) =>
        row.id === source.id
          ? { ...row, pomCode: code }
          : plan.changedFormulas.has(row.id)
            ? { ...row, gradingFormula: plan.changedFormulas.get(row.id) }
            : row,
      ),
    };
  };
  const withOldFormula = formula(base, `${earlier} + 2`);
  const savedEdit = formula(withOldFormula, `${earlier} + 3`);
  const draftCode = rename(withOldFormula, 'NEW-SOURCE');
  const independent = mergeProjectDraft(withOldFormula, draftCode, savedEdit);
  assert.deepEqual(independent.conflicts, []);
  assert.equal(
    independent.project.pointsOfMeasure.find((row) => row.id === dependent.id)?.gradingFormula,
    'NEW_SOURCE + 3',
  );

  const savedCode = rename(savedEdit, 'OTHER-CODE');
  const keepSaved = mergeProjectDraft(withOldFormula, draftCode, savedCode);
  assert.deepEqual(
    keepSaved.conflicts.map((conflict) => conflict.field),
    [`pointsOfMeasure.${source.id}.pomCode`],
  );
  assert.equal(
    keepSaved.project.pointsOfMeasure.find((row) => row.id === dependent.id)?.gradingFormula,
    'OTHER_CODE + 3',
  );
  const keepDraft = mergeProjectDraft(withOldFormula, draftCode, savedCode, true);
  assert.equal(
    keepDraft.project.pointsOfMeasure.find((row) => row.id === dependent.id)?.gradingFormula,
    'NEW_SOURCE + 3',
  );

  const removed = must(removeMeasurementFromDraft(base, source.id));
  const newAndRenamed = formula(rename(base, 'NEW-SOURCE'), 'NEW_SOURCE + 2');
  const combined = mergeProjectDraft(base, removed, newAndRenamed, true);
  assert.ok(combined.conflicts.some((conflict) => conflict.linkedRemoval?.kind === 'measurement'));
  assert.ok(combined.project.pointsOfMeasure.some((row) => row.id === source.id));
  assert.equal(
    combined.project.pointsOfMeasure.find((row) => row.id === dependent.id)?.gradingFormula,
    'NEW_SOURCE + 2',
  );
});

test('merging keeps a usable measurement code when a second draft adds a formula', () => {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [source, dependent, independent] = base.pointsOfMeasure;
  const reference = normalizePomFormulaToken(source.pomCode);
  for (const [requested, longFormula] of [
    ['109', false],
    ['STEP', false],
    ['MUCH-LONGER-MEASUREMENT-CODE', true],
  ] as const) {
    const text = `${reference} + 2`;
    const formula = longFormula ? text.padEnd(239, ' ') : text;
    const renamed = {
      ...base,
      style: { ...base.style, seasonOrCollection: 'Kept edit' },
      pointsOfMeasure: base.pointsOfMeasure.map((row) => (row.id === source.id ? { ...row, pomCode: requested } : row)),
    };
    const withFormula = {
      ...base,
      pointsOfMeasure: base.pointsOfMeasure.map((row) =>
        row.id === dependent.id
          ? {
              ...row,
              gradingMethod: 'formula' as const,
              gradingFormula: formula,
            }
          : row,
      ),
    };
    for (const [draft, saved, preferDraft] of [
      [renamed, withFormula, false],
      [withFormula, renamed, true],
    ] as const) {
      const merged = mergeProjectDraft(base, draft, saved, preferDraft);
      const guard = merged.conflicts.find((conflict) => conflict.formulaCodeProtection)?.formulaCodeProtection;
      assert.deepEqual(guard, {
        label: source.name,
        requested,
        kept: source.pomCode,
        lengthLimit: longFormula,
        users: [`${dependent.pomCode} · ${dependent.name}`],
      });
      assert.equal(merged.project.pointsOfMeasure[0].pomCode, source.pomCode);
      assert.equal(merged.project.pointsOfMeasure[1].gradingFormula, formula);
      assert.equal(merged.project.pointsOfMeasure[2].id, independent.id);
      assert.equal(merged.project.style.seasonOrCollection, 'Kept edit');
      assert.ok(
        !recalculateAllProjectPoms(
          merged.project.pointsOfMeasure,
          base.sizeSystem.sizes,
          base.ownerUserId,
          base.revisionNumber,
        ).issues.has(dependent.id),
      );
    }
  }
});

test('a protected formula keeps its original measurement if that code was assigned elsewhere', () => {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [source, dependent, reusesCode] = base.pointsOfMeasure;
  const formula = `${normalizePomFormulaToken(source.pomCode)} + 2`;
  const draft = {
    ...base,
    pointsOfMeasure: base.pointsOfMeasure.map((row) =>
      row.id === source.id
        ? { ...row, pomCode: '109' }
        : row.id === reusesCode.id
          ? { ...row, pomCode: source.pomCode }
          : row,
    ),
  };
  const saved = {
    ...base,
    pointsOfMeasure: base.pointsOfMeasure.map((row) =>
      row.id === dependent.id
        ? {
            ...row,
            gradingMethod: 'formula' as const,
            gradingFormula: formula,
          }
        : row,
    ),
  };
  const merged = mergeProjectDraft(base, draft, saved);
  const guard = merged.conflicts.find((conflict) => conflict.formulaCodeProtection)?.formulaCodeProtection;
  assert.ok(guard);
  assert.equal(guard.requested, '109');
  assert.notEqual(guard.kept, source.pomCode);
  assert.equal(merged.project.pointsOfMeasure[0].pomCode, guard.kept);
  assert.equal(merged.project.pointsOfMeasure[1].gradingFormula, `${normalizePomFormulaToken(guard.kept)} + 2`);
  assert.equal(merged.project.pointsOfMeasure[2].pomCode, source.pomCode);
  assert.ok(
    !recalculateAllProjectPoms(
      merged.project.pointsOfMeasure,
      base.sizeSystem.sizes,
      base.ownerUserId,
      base.revisionNumber,
    ).issues.has(dependent.id),
  );
});

test('a shared measurement code is resolved with either tab’s codes while both values are kept', () => {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [first, second, dependent] = base.pointsOfMeasure;
  const oldFirst = normalizePomFormulaToken(first.pomCode);
  const oldSecond = normalizePomFormulaToken(second.pomCode);
  dependent.gradingMethod = 'formula';
  dependent.gradingFormula = `${oldFirst} + ${oldSecond}`;
  base.pointsOfMeasure = recalculateAllProjectPoms(
    base.pointsOfMeasure,
    base.sizeSystem.sizes,
    base.ownerUserId,
    base.revisionNumber,
  ).poms;

  const rename = (project: typeof base, id: string, code: string) => {
    const row = must(project.pointsOfMeasure.find((entry) => entry.id === id));
    const plan = planMeasurementCodeChange(project.pointsOfMeasure, row, code);
    assert.equal(plan.error, '');
    return {
      ...project,
      pointsOfMeasure: project.pointsOfMeasure.map((entry) => ({
        ...entry,
        pomCode: entry.id === id ? plan.code : entry.pomCode,
        gradingFormula: plan.changedFormulas.get(entry.id) ?? entry.gradingFormula,
      })),
    };
  };
  const draft = rename(
    { ...base, style: { ...base.style, seasonOrCollection: 'Unrelated draft change' } },
    first.id,
    'SHARED-CODE',
  );
  const saved = rename(base, second.id, 'shared_code');

  for (const preferDraft of [false, true]) {
    const merged = mergeProjectDraft(base, draft, saved, preferDraft);
    const conflict = merged.conflicts.find((entry) => entry.measurementCodeConflict);
    assert.ok(conflict);
    assert.match(String(conflict.saved), /shared_code/);
    assert.match(String(conflict.draft), /SHARED-CODE/);
    const [one, two, calculated] = merged.project.pointsOfMeasure;
    assert.equal(one.pomCode, preferDraft ? 'SHARED-CODE' : first.pomCode);
    assert.equal(two.pomCode, preferDraft ? second.pomCode : 'shared_code');
    assert.equal(calculated.gradingFormula, preferDraft ? `SHARED_CODE + ${oldSecond}` : `${oldFirst} + SHARED_CODE`);
    assert.deepEqual(calculated.gradedValues, base.pointsOfMeasure[2].gradedValues);
    assert.equal(merged.project.style.seasonOrCollection, 'Unrelated draft change');
    assert.ok(!validateTechPackProject(merged.project).findings.some((finding) => finding.ruleId === 'VAL-POM-004'));
  }

  // The saved choice can be valid on its own while the other choice creates a shared code.
  const savedMoved = rename(saved, first.id, 'SAVED-FIRST');
  const review = mergeProjectDraft(base, draft, savedMoved);
  assert.ok(review.conflicts.some((entry) => entry.measurementCodeConflict));
  assert.ok(!review.conflicts.some((entry) => entry.field === `pointsOfMeasure.${first.id}.pomCode`));
  const keepMyCodes = mergeProjectDraft(base, draft, savedMoved, true).project;
  assert.equal(keepMyCodes.pointsOfMeasure[0].pomCode, 'SHARED-CODE');
  assert.equal(keepMyCodes.pointsOfMeasure[1].pomCode, second.pomCode);
});

test('two new rows with the same proposed measurement code keep both rows and their references', () => {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [source, dependent] = base.pointsOfMeasure;
  const add = (id: string, name: string) => ({
    ...source,
    id,
    pomCode: 'POM-04',
    name,
    linkedDrawingAnnotationIds: [],
  });
  const savedRow = add('added-saved', 'New saved measurement');
  const draftRow = add('added-draft', 'New draft measurement');
  const saved = { ...base, pointsOfMeasure: [...base.pointsOfMeasure, savedRow] };
  const draft = {
    ...base,
    pointsOfMeasure: [
      ...base.pointsOfMeasure.map((row) =>
        row.id === dependent.id
          ? {
              ...row,
              gradingMethod: 'formula' as const,
              gradingFormula: 'POM_04 + 1',
            }
          : row,
      ),
      draftRow,
    ],
  };

  const merged = mergeProjectDraft(base, draft, saved);
  assert.ok(merged.conflicts[0]?.measurementCodeConflict);
  const keptSaved = merged.project.pointsOfMeasure.find((row) => row.id === savedRow.id);
  const keptDraft = merged.project.pointsOfMeasure.find((row) => row.id === draftRow.id);
  assert.equal(keptSaved?.pomCode, 'POM-04');
  assert.ok(keptDraft);
  assert.notEqual(keptDraft.pomCode, keptSaved.pomCode);
  assert.equal(
    merged.project.pointsOfMeasure.find((row) => row.id === dependent.id)?.gradingFormula,
    `${normalizePomFormulaToken(keptDraft.pomCode)} + 1`,
  );
  assert.ok([...groupMeasurementCodes(merged.project.pointsOfMeasure).values()].every((rows) => rows.length === 1));
  const occupied = new Set(
    [...base.pointsOfMeasure, { ...savedRow, pomCode: 'pom_04' }].map((row) => measurementCodeKey(row.pomCode)),
  );
  assert.equal(nextUnusedMeasurementCode(occupied, 4), 'POM-05');
  assert.ok(
    validateTechPackProject({ ...base, pointsOfMeasure: [...base.pointsOfMeasure, savedRow, draftRow] }).findings.some(
      (finding) => finding.ruleId === 'VAL-POM-004',
    ),
  );
});

test('measurement removal protects size formulas and clears links without changing older drawing artwork', () => {
  const pack = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [source, dependent, independent] = pack.pointsOfMeasure;
  const [part] = pack.bomEntries;
  const drawing = pack.drawings[0];
  const note = {
    ...drawing.annotations[0],
    annotationKind: 'callout_pom' as const,
    linkedPomId: source.id,
    linkedBomId: part.id,
    notes: 'Keep the note on the actual artwork.',
  };
  const artwork =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620"><rect x="127" y="181" width="291" height="131" fill="#ffffff" stroke="#000000"/></svg>';
  drawing.svgPayload = artwork;
  drawing.vectorObjects = [];
  drawing.annotations = [note];
  const check = must(pack.qualityRequirements)[0];
  check.linkedEntitySection = 'measurements';
  check.linkedEntityId = source.id;
  check.reviewDecision = 'accepted_verified';
  pack.customSections = [
    {
      id: 'measurement-extra',
      title: 'Measurement notes',
      fields: [
        {
          id: 'extra-measure-ref',
          key: 'measurement-ref',
          label: 'Measured size',
          fieldType: 'entity_ref',
          referencedEntityType: 'pom',
          referencedEntityId: source.id,
          required: false,
          value: check.actualResult,
        },
      ],
    },
  ];
  dependent.gradingMethod = 'formula';
  dependent.gradingFormula = `${normalizePomFormulaToken(source.pomCode).toLowerCase()} + 2`;
  independent.gradingMethod = 'manual';

  const plan = planMeasurementRemoval(pack, source.id);
  assert.deepEqual(
    plan?.formulaUsers.map((row) => row.id),
    [dependent.id],
  );
  assert.deepEqual(
    plan?.references.map((item) => item.kind),
    ['Drawing note', 'Quality check', 'Extra field'],
  );
  assert.equal(removeMeasurementFromDraft(pack, source.id), null);
  assert.equal(drawing.annotations[0].linkedPomId, source.id);

  dependent.gradingFormula = 'BASE + INDEX';
  const next = removeMeasurementFromDraft(pack, source.id);
  assert.ok(next);
  assert.ok(!next.pointsOfMeasure.some((row) => row.id === source.id));
  assert.equal(
    next.pointsOfMeasure.find((row) => row.id === independent.id),
    independent,
  );
  assert.equal(
    next.pointsOfMeasure.find((row) => row.id === dependent.id),
    dependent,
  );
  const nextDrawing = next.drawings[0];
  assert.equal(nextDrawing.svgPayload, artwork);
  assert.deepEqual(nextDrawing.vectorObjects, []);
  assert.deepEqual(
    resolveDrawingForPdf(nextDrawing, next).vectorPrimitives,
    resolveDrawingForPdf(drawing, pack).vectorPrimitives,
  );
  assert.deepEqual(nextDrawing.annotations[0], { ...note, linkedPomId: undefined, annotationKind: 'callout_bom' });
  assert.equal(must(next.qualityRequirements)[0].linkedEntityId, undefined);
  assert.equal(must(next.qualityRequirements)[0].reviewDecision, 'pending');
  assert.equal(must(next.qualityRequirements)[0].actualResult, check.actualResult);
  assert.equal(next.customSections[0].fields[0].referencedEntityId, undefined);
  assert.equal(next.customSections[0].fields[0].value, pack.customSections[0].fields[0].value);
});

test('combining drafts defers a measurement removal when either side still uses it', () => {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [source, dependent, independent] = base.pointsOfMeasure;
  const drawing = base.drawings[0];
  const note = { ...drawing.annotations[0], linkedPomId: source.id };
  drawing.annotations = [note];
  const check = must(base.qualityRequirements)[0];
  check.linkedEntitySection = 'measurements';
  check.linkedEntityId = source.id;
  check.reviewDecision = 'accepted_verified';

  const removed = removeMeasurementFromDraft(base, source.id);
  assert.ok(removed);
  const removalWithEdits = {
    ...removed,
    style: { ...removed.style, seasonOrCollection: 'Local season' },
    drawings: removed.drawings.map((entry) =>
      entry.id === drawing.id
        ? {
            ...entry,
            annotations: entry.annotations.map((ann) => ({ ...ann, notes: 'Kept the written instruction' })),
          }
        : entry,
    ),
    qualityRequirements: must(removed.qualityRequirements).map((entry) =>
      entry.id === check.id
        ? {
            ...entry,
            actualResult: { ...entry.actualResult, value: 'Changed result after removal' },
          }
        : entry,
    ),
  };
  const formula = `${normalizePomFormulaToken(source.pomCode)} + 2`;
  const formulaVersion = {
    ...base,
    style: { ...base.style, seasonOrCollection: 'Saved season' },
    pointsOfMeasure: base.pointsOfMeasure.map((row) =>
      row.id === dependent.id
        ? {
            ...row,
            gradingMethod: 'formula' as const,
            gradingFormula: formula,
          }
        : row,
    ),
  };
  for (const [draft, saved, preferDraft, season] of [
    [removalWithEdits, formulaVersion, false, 'Saved season'],
    [removalWithEdits, formulaVersion, true, 'Local season'],
    [formulaVersion, removalWithEdits, false, 'Local season'],
    [formulaVersion, removalWithEdits, true, 'Saved season'],
  ] as const) {
    const merged = mergeProjectDraft(base, draft, saved, preferDraft);
    assert.deepEqual(merged.conflicts.find((conflict) => conflict.linkedRemoval)?.linkedRemoval, {
      kind: 'measurement',
      label: `${source.pomCode} · ${source.name}`,
      uses: [`Size formula for ${dependent.pomCode} · ${dependent.name}`],
    });
    assert.equal(merged.project.style.seasonOrCollection, season);
    assert.equal(
      merged.project.pointsOfMeasure.find((row) => row.id === source.id)?.baseSizeValue.value,
      source.baseSizeValue.value,
    );
    assert.equal(merged.project.pointsOfMeasure.find((row) => row.id === dependent.id)?.gradingFormula, formula);
    assert.equal(
      merged.project.pointsOfMeasure.find((row) => row.id === independent.id)?.baseSizeValue.value,
      independent.baseSizeValue.value,
    );
    assert.equal(
      recalculateAllProjectPoms(
        merged.project.pointsOfMeasure,
        base.sizeSystem.sizes,
        base.ownerUserId,
        base.revisionNumber,
      ).issues.get(dependent.id),
      undefined,
    );
    const retainedNote = merged.project.drawings[0].annotations[0];
    assert.equal(retainedNote.linkedPomId, source.id);
    assert.equal(retainedNote.notes, 'Kept the written instruction');
    const retainedCheck = must(merged.project.qualityRequirements)[0];
    assert.equal(retainedCheck.linkedEntityId, source.id);
    assert.equal(retainedCheck.actualResult.value, 'Changed result after removal');
    assert.equal(retainedCheck.reviewDecision, 'pending');
  }

  const addedLinkVersion = {
    ...base,
    drawings: base.drawings.map((entry) =>
      entry.id === drawing.id
        ? {
            ...entry,
            annotations: [...entry.annotations, { ...note, id: 'new-in-other-tab', label: 'New linked note' }],
          }
        : entry,
    ),
  };
  const withAddedLink = mergeProjectDraft(base, removed, addedLinkVersion);
  assert.match(withAddedLink.conflicts[0].linkedRemoval?.uses[0] ?? '', /New linked note/);
  assert.equal(withAddedLink.project.drawings[0].annotations.length, 2);
  const compatible = mergeProjectDraft(base, removed, {
    ...base,
    organization: { ...base.organization, folder: 'Samples' },
  });
  assert.deepEqual(compatible.conflicts, []);
  assert.ok(!compatible.project.pointsOfMeasure.some((row) => row.id === source.id));
  assert.equal(compatible.project.drawings[0].annotations[0].linkedPomId, undefined);
  assert.equal(compatible.project.organization.folder, 'Samples');
});

test('combining drafts keeps a removed part when new drawing and sewing links use it', () => {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const part = base.bomEntries[0];
  const drawing = base.drawings[0];
  drawing.annotations = [{ ...drawing.annotations[0], linkedBomId: part.id }];
  const operation = base.constructionSpecs[0];
  operation.componentRefs = [part.id];
  operation.verificationStatus = 'customer_checked';

  const removed = removePartAndClearReferences(base, part.id);
  const removalWithEdits = {
    ...removed,
    constructionSpecs: removed.constructionSpecs.map((row) =>
      row.id === operation.id
        ? {
            ...row,
            workmanshipNote: 'Changed sewing instruction in the removal draft.',
          }
        : row,
    ),
  };
  const newNote = { ...drawing.annotations[0], id: 'new-part-note', label: 'New trim position' };
  const newOperation = {
    ...operation,
    id: 'new-sewing-operation',
    operationCode: 'NEW-SEAM',
    componentRefs: [part.partCode],
  };
  const moreLinks = {
    ...base,
    drawings: base.drawings.map((entry) =>
      entry.id === drawing.id ? { ...entry, annotations: [...entry.annotations, newNote] } : entry,
    ),
    constructionSpecs: [...base.constructionSpecs, newOperation],
  };
  for (const [draft, saved] of [
    [removalWithEdits, moreLinks],
    [moreLinks, removalWithEdits],
  ]) {
    const merged = mergeProjectDraft(base, draft, saved, true);
    const warning = merged.conflicts.find((conflict) => conflict.linkedRemoval?.kind === 'part')?.linkedRemoval;
    assert.equal(warning?.label, `${part.partCode} · ${part.componentName}`);
    assert.ok(warning?.uses.some((use) => use.includes(newNote.label)));
    assert.ok(warning.uses.some((use) => use.includes(newOperation.operationCode)));
    const keptPart = merged.project.bomEntries.find((entry) => entry.id === part.id);
    assert.ok(keptPart?.linkedDrawingAnnotationIds?.includes(newNote.id));
    assert.deepEqual(
      merged.project.drawings.find((entry) => entry.id === drawing.id)?.annotations.map((note) => note.linkedBomId),
      [part.id, part.id],
    );
    const keptOperation = merged.project.constructionSpecs.find((row) => row.id === operation.id);
    assert.equal(keptOperation?.workmanshipNote, 'Changed sewing instruction in the removal draft.');
    assert.deepEqual(keptOperation.componentRefs, [part.id]);
    assert.equal(keptOperation.verificationStatus, 'unverified');
    assert.ok(
      !inspectCrossModuleRelationships(merged.project).some((link) => link.relationshipType === 'construction_to_bom'),
    );
  }
});

test('removing a part detaches its references and preserves shared drawing notes and recorded checks', () => {
  const pack = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [part, otherPart] = pack.bomEntries;
  const measurement = pack.pointsOfMeasure[0];
  const drawing = pack.drawings[0];
  const shape = { ...drawing.vectorObjects[0], linkedBomId: part.id };
  const sharedNote = {
    ...drawing.annotations[0],
    annotationKind: 'callout_bom' as const,
    linkedBomId: part.id,
    linkedPomId: measurement.id,
    notes: 'Keep the original instruction.',
  };
  const partNote = { ...sharedNote, id: 'part-only-note', linkedPomId: undefined };
  drawing.annotations = [sharedNote, partNote];
  drawing.vectorObjects = [shape];
  const sewing = pack.constructionSpecs[0];
  sewing.componentRefs = [part.id, part.partCode, otherPart.id];
  sewing.verificationStatus = 'customer_checked';
  const quality = must(pack.qualityRequirements)[0];
  quality.linkedEntitySection = 'bom';
  quality.linkedEntityId = part.id;
  quality.reviewDecision = 'accepted_verified';
  pack.customSections = [
    {
      id: 'parts-extra',
      title: 'Parts notes',
      fields: [
        {
          id: 'extra-part-ref',
          key: 'part-ref',
          label: 'Required part',
          fieldType: 'entity_ref',
          referencedEntityType: 'bom',
          referencedEntityId: part.id,
          required: false,
          value: quality.actualResult,
        },
      ],
    },
  ];

  assert.deepEqual(
    listPartReferences(pack, part.id).map((entry) => entry.split(' “')[0]),
    ['Drawing note', 'Drawing note', 'Drawing shape', 'Sewing operation', 'Quality check', 'Extra field'],
  );
  const replaced = changeAnnotationSpecificationLink(sharedNote, 'bom', otherPart.id);
  assert.deepEqual(replaced, { ...sharedNote, linkedBomId: otherPart.id });

  const next = removePartAndClearReferences(pack, part.id);
  assert.deepEqual(
    next.bomEntries.map((entry) => entry.id),
    pack.bomEntries.slice(1).map((entry) => entry.id),
  );
  const [keptSharedNote, keptPartNote] = next.drawings[0].annotations;
  assert.equal(keptSharedNote.linkedPomId, measurement.id);
  assert.equal(keptSharedNote.linkedBomId, undefined);
  assert.equal(keptSharedNote.annotationKind, 'callout_pom');
  assert.equal(keptSharedNote.notes, sharedNote.notes);
  assert.equal(keptPartNote.annotationKind, 'text_note');
  assert.equal(keptPartNote.anchorX, partNote.anchorX);
  assert.deepEqual(next.drawings[0].vectorObjects[0], { ...shape, linkedBomId: undefined });
  assert.deepEqual(next.constructionSpecs[0].componentRefs, [otherPart.id]);
  assert.equal(next.constructionSpecs[0].verificationStatus, 'unverified');
  assert.equal(must(next.qualityRequirements)[0].linkedEntitySection, 'none');
  assert.equal(must(next.qualityRequirements)[0].linkedEntityId, undefined);
  assert.equal(must(next.qualityRequirements)[0].actualResult, quality.actualResult);
  assert.equal(must(next.qualityRequirements)[0].reviewDecision, 'pending');
  assert.equal(next.customSections[0].fields[0].referencedEntityId, undefined);
  assert.equal(next.customSections[0].fields[0].value, pack.customSections[0].fields[0].value);
  assert.equal(
    inspectCrossModuleRelationships(next).some((link) => link.missingTargetId === part.id),
    false,
  );
  assert.deepEqual(listPartReferences(next, part.id), []);
  assert.equal(pack.drawings[0].annotations[0].linkedBomId, part.id);

  const ambiguous = { ...pack, bomEntries: [part, { ...otherPart, partCode: part.partCode }] };
  assert.deepEqual(removePartAndClearReferences(ambiguous, part.id).constructionSpecs[0].componentRefs, [
    part.partCode,
    otherPart.id,
  ]);
});

test('template sewing links find the right part in new, older, and imported packs', () => {
  const template = BUILTIN_PRODUCT_TEMPLATE_CATALOG[0];
  const pack = instantiateProjectFromTemplate({ template, styleCode: 'SEWING-AUDIT', styleName: 'Fictional T-shirt' });
  const [part] = pack.bomEntries;
  const sewing = must(pack.constructionSpecs.find((operation) => operation.componentRefs?.includes(part.id)));
  assert.ok(sewing);
  const brokenPartReferences = (project: typeof pack) =>
    inspectCrossModuleRelationships(project).filter((link) => link.relationshipType === 'construction_to_bom');
  assert.deepEqual(brokenPartReferences(pack), []);

  const olderPack = {
    ...pack,
    constructionSpecs: [
      {
        ...sewing,
        componentRefs: [part.partCode],
      },
    ],
  };
  assert.deepEqual(brokenPartReferences(olderPack), []);
  const ambiguousPack = { ...olderPack, bomEntries: [...olderPack.bomEntries, { ...part, id: 'ambiguous-part' }] };
  assert.equal(brokenPartReferences(ambiguousPack)[0].missingTargetId, part.partCode);

  const archive = backupRestoreService.createPortableArchive(customer, pack, []);
  const { clonedProject } = preparePortableArchiveClone({ actor: customer, rawArchiveJson: JSON.stringify(archive) });
  assert.deepEqual(brokenPartReferences(clonedProject), []);
  const clonedPart = must(clonedProject.bomEntries.find((entry) => entry.partCode === part.partCode));
  assert.notEqual(clonedPart.id, part.id);
  assert.ok(clonedProject.constructionSpecs.some((operation) => operation.componentRefs?.includes(clonedPart.id)));
});

test('a freshly built fictional pack can be opened by the backup reader', () => {
  const pack = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    customer.userId,
    customer.organizationId,
  );
  const archive = backupRestoreService.createPortableArchive(customer, pack, []);
  const serialized = JSON.stringify(archive);
  assert.deepEqual(backupRestoreService.parseAndVerifyArchive(serialized).project, JSON.parse(serialized).project);
});

test('same-revision saves detect a stale editor and preserve the first update', async () => {
  const store = new SqliteTechPackStore(':memory:');
  const base = await store.createProject(customer, {
    styleCode: 'SAVE-CHECK',
    styleName: 'Audit sample',
    categoryId: 'training_apparel',
  });
  const first = { ...base, style: { ...base.style, seasonOrCollection: 'Spring' } };
  const second = { ...base, organization: { ...base.organization, folder: 'Samples' } };
  const result = await Promise.allSettled([
    store.updateProject(customer, { project: first, expectedUpdatedAt: base.updatedAt }),
    store.updateProject(customer, { project: second, expectedUpdatedAt: base.updatedAt }),
  ]);
  assert.equal(result[0].status, 'fulfilled');
  assert.equal(result[1].status, 'rejected');
  if (result[1].status === 'rejected') assert.ok(result[1].reason instanceof OptimisticConcurrencyError);
  const saved = await store.getProjectById(customer, base.id);
  assert.equal(saved.revisionNumber, base.revisionNumber);
  assert.equal(saved.style.seasonOrCollection, 'Spring');
  const merged = mergeProjectDraft(base, second, saved);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.project.organization.folder, 'Samples');
  assert.equal(merged.project.style.seasonOrCollection, 'Spring');
  const conflicting = mergeProjectDraft(base, { ...base, style: { ...base.style, seasonOrCollection: 'Fall' } }, saved);
  assert.equal(conflicting.conflicts[0]?.field, 'style.seasonOrCollection');
  assert.equal(conflicting.project.style.seasonOrCollection, 'Spring');
});

test('a nonpositive physical measurement cannot be saved, but a negative grade step can', async () => {
  const store = new SqliteTechPackStore(':memory:');
  const base = await store.createProject(customer, {
    styleCode: 'MEASURE-CHECK',
    styleName: 'Audit sample',
    categoryId: 'training_apparel',
  });
  const row = base.pointsOfMeasure[0];
  assert.ok(row);
  for (const value of [0, -54.2]) {
    const project = {
      ...base,
      pointsOfMeasure: [{ ...row, baseSizeValue: { ...row.baseSizeValue, value } }, ...base.pointsOfMeasure.slice(1)],
    };
    assert.throws(() => requireValidProjectDimensions(project), /greater than zero/);
    await assert.rejects(store.updateProject(customer, { project }), /greater than zero/);
  }
  const project = {
    ...base,
    pointsOfMeasure: [{ ...row, stepIncrement: -0.3 }, ...base.pointsOfMeasure.slice(1)],
  };
  const saved = await store.updateProject(customer, { project });
  assert.equal(saved.pointsOfMeasure[0].stepIncrement, -0.3);
});

test('adding an imported row preserves edits in other measurements and keeps checks with their own value', () => {
  const base = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    customer.userId,
    customer.organizationId,
  );
  const [first, ...others] = base.pointsOfMeasure;
  const local = { ...first, baseSizeValue: createUserTraceableNumber(68.2, customer.userId) };
  const imported = { ...first, id: 'new-import', pomCode: 'NEW-IMPORT' };
  const draft = { ...base, pointsOfMeasure: [local, ...others] };
  const saved = {
    ...base,
    revisionNumber: base.revisionNumber + 1,
    pointsOfMeasure: [first, ...others, imported],
  };
  const independent = mergeProjectDraft(base, draft, saved);
  assert.deepEqual(independent.conflicts, []);
  assert.equal(independent.project.pointsOfMeasure[0].baseSizeValue.value, 68.2);
  assert.equal(independent.project.pointsOfMeasure.at(-1)?.id, imported.id);
  assert.equal(independent.project.revisionNumber, saved.revisionNumber);

  const checked = applyTraceableNumberVerification(createUserTraceableNumber(64.5, customer.userId), customer, {
    method: 'sample_garment_measure',
    basis: 'Fictional sample',
    revisionNumber: base.revisionNumber + 1,
  });
  const conflictingImport = { ...saved, pointsOfMeasure: [{ ...first, baseSizeValue: checked }, ...others, imported] };
  const conflict = mergeProjectDraft(base, draft, conflictingImport);
  assert.deepEqual(conflict.conflicts, [
    {
      field: `pointsOfMeasure.${first.id}.baseSizeValue`,
      saved: 64.5,
      draft: 68.2,
    },
  ]);
  assert.equal(conflict.project.pointsOfMeasure[0].baseSizeValue.verificationStatus, 'customer_checked');
  const keepDraft = mergeProjectDraft(base, draft, conflictingImport, true).project;
  assert.equal(keepDraft.pointsOfMeasure[0].baseSizeValue.value, 68.2);
  assert.equal(keepDraft.pointsOfMeasure[0].baseSizeValue.verificationStatus, 'unverified');
  assert.equal(keepDraft.pointsOfMeasure.at(-1)?.id, imported.id);
});
