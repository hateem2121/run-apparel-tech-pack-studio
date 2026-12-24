import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { scrubDeletedAssetReferences } from '../domain/assetReferences';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import {
  captureConsistentExportSource,
  renderTechPackPdfDocument,
  verifyGeneratedPdfBuffer,
} from '../domain/pdfPublishingEngine';
import {
  completePdfSectionConfiguration,
  createDefaultPdfConfigurationForPreset,
} from '../domain/pdfPublishingSchemas';
import {
  applySampleRoundChanges,
  buildSampleProgressionMatrix,
  createSampleRound,
  evaluateSampleMeasurement,
  evaluateSampleMeasurementForSize,
  getSampleSizeMeasurement,
  latestSampleRound,
  roundSizeCodes,
  summarizeSampleRound,
} from '../domain/sampleEngine';
import type { SampleRound } from '../domain/sampleSchemas';
import { migrateProjectSchema, type TechPackProject } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { applySamplePasteEdits, planSamplePaste } from '../ui/editor/samples/sampleClipboard';
import { must } from './testHelpers';

const NOW = '2026-11-29T10:00:00.000Z';
let counter = 0;
const ids = (prefix: string) => `${prefix}_${++counter}`;

function jacket(): TechPackProject {
  return createFictionalDemoProjectFixture('technical_outerwear_jacket', 'usr_staff_01', 'org_customer_alpha', NOW);
}

function withRound(project: TechPackProject, round: SampleRound): TechPackProject {
  return { ...project, sampleRounds: [...(project.sampleRounds ?? []), round] };
}

function updateRound(
  project: TechPackProject,
  roundId: string,
  change: (round: SampleRound) => SampleRound,
): TechPackProject {
  return {
    ...project,
    sampleRounds: (project.sampleRounds ?? []).map((round) => (round.id === roundId ? change(round) : round)),
  };
}

test('a new round copies spec and tolerance for its size and records the pack version it was cut from', () => {
  const project = jacket();
  const round = createSampleRound(
    project,
    { stage: 'proto', sizeCode: 'L', factoryName: 'Line 3' },
    'usr_staff_01',
    NOW,
    ids,
  );
  assert.equal(round.roundNumber, 1);
  assert.equal(round.cutFromRevisionNumber, project.revisionNumber);
  assert.equal(round.label, 'Proto sample');
  assert.equal(round.measurements.length, project.pointsOfMeasure.length);
  const chest = round.measurements.find((m) => m.pomCode === 'POM-O01');
  assert.deepEqual(
    { spec: chest?.specValue, minus: chest?.toleranceMinus, plus: chest?.tolerancePlus, unit: chest?.unit },
    { spec: 54, minus: 0.5, plus: 0.5, unit: 'cm' },
  );
  assert.throws(
    () => createSampleRound(project, { stage: 'fit', sizeCode: 'XXL' }, 'usr_staff_01', NOW, ids),
    /not in this pack's size range/,
  );

  // The round survives a save and load unchanged.
  const reloaded = migrateProjectSchema(JSON.parse(JSON.stringify(withRound(project, round))));
  assert.deepEqual(reloaded.sampleRounds?.[0], round);
});

test('measurements are judged against the copied tolerance, with the limit itself counted as within', () => {
  const base = {
    pomId: 'p',
    pomCode: 'X',
    pomName: 'X',
    unit: 'cm' as const,
    specValue: 52,
    toleranceMinus: 0.5,
    tolerancePlus: 0.5,
    note: '',
    requestedSpecValue: null,
    photoAssetIds: [],
  };
  assert.deepEqual(evaluateSampleMeasurement({ ...base, measuredValue: 52.5 }), { deviation: 0.5, status: 'within' });
  assert.deepEqual(evaluateSampleMeasurement({ ...base, measuredValue: 51.5 }), { deviation: -0.5, status: 'within' });
  assert.deepEqual(evaluateSampleMeasurement({ ...base, measuredValue: 52.6 }), { deviation: 0.6, status: 'over' });
  assert.deepEqual(evaluateSampleMeasurement({ ...base, measuredValue: 51.3 }), { deviation: -0.7, status: 'under' });
  assert.equal(evaluateSampleMeasurement({ ...base, measuredValue: null }).status, 'not_measured');
  assert.equal(evaluateSampleMeasurement({ ...base, specValue: null, measuredValue: 50 }).status, 'no_spec');
  assert.equal(evaluateSampleMeasurement({ ...base, toleranceMinus: null, measuredValue: 50 }).status, 'no_tolerance');
  // 0.1 + 0.2 style float error must not push a value outside tolerance.
  assert.equal(
    evaluateSampleMeasurement({ ...base, specValue: 0.1, toleranceMinus: 0.2, tolerancePlus: 0.2, measuredValue: 0.3 })
      .status,
    'within',
  );
});

test('approved changes on the base size go into the pack, re-grade the other sizes and are applied once', () => {
  let project = jacket();
  project = {
    ...project,
    pointsOfMeasure: project.pointsOfMeasure.map((pom) =>
      pom.pomCode === 'POM-O01'
        ? { ...pom, baseSizeValue: { ...pom.baseSizeValue, verificationStatus: 'staff_reviewed' as const } }
        : pom,
    ),
  };
  const round = createSampleRound(project, { stage: 'fit', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, {
    ...round,
    measurements: round.measurements.map((m) =>
      m.pomCode === 'POM-O01' ? { ...m, measuredValue: 51, requestedSpecValue: 53 } : m,
    ),
  });

  assert.throws(() => applySampleRoundChanges(project, round.id, 'usr_staff_01', NOW), /approved with changes/);
  project = updateRound(project, round.id, (entry) => ({ ...entry, decision: 'approved_with_changes' }));
  assert.equal(summarizeSampleRound(must(project.sampleRounds)[0]).pendingChanges, 1);

  const result = applySampleRoundChanges(project, round.id, 'usr_staff_01', NOW);
  assert.deepEqual(
    result.applied.map((change) => [change.pomCode, change.fromValue, change.toValue]),
    [['POM-O01', 52, 53]],
  );
  const chest = must(result.project.pointsOfMeasure.find((pom) => pom.pomCode === 'POM-O01'));
  assert.equal(chest.baseSizeValue.value, 53);
  assert.equal(chest.baseSizeValue.verificationStatus, 'unverified', 'a changed value loses its earlier check');
  assert.match(chest.baseSizeValue.sourceNote ?? '', /Fit change from round 1/);
  assert.equal(chest.gradedValues.L.value, 55, 'L follows the new base with the +2 step');
  assert.equal(chest.gradedValues.S.value, 51);

  const applied = must(must(result.project.sampleRounds)[0].measurements.find((m) => m.pomCode === 'POM-O01'));
  assert.equal(applied.changeAppliedAt, NOW);
  assert.equal(applied.specValue, 52, 'the round keeps the spec it was judged against');
  assert.equal(summarizeSampleRound(must(result.project.sampleRounds)[0]).pendingChanges, 0);

  const again = applySampleRoundChanges(result.project, round.id, 'usr_staff_01', NOW);
  assert.equal(again.applied.length, 0, 'applying twice changes nothing');
  assert.equal(must(again.project.pointsOfMeasure.find((pom) => pom.pomCode === 'POM-O01')).baseSizeValue.value, 53);
});

test('a change on a graded size becomes a manual override that grading keeps', () => {
  let project = jacket();
  const round = createSampleRound(project, { stage: 'size_set', sizeCode: 'XL' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, {
    ...round,
    decision: 'rejected',
    measurements: round.measurements.map((m) =>
      m.pomCode === 'POM-O03' ? { ...m, measuredValue: 47, requestedSpecValue: 47.5 } : m,
    ),
  });
  const result = applySampleRoundChanges(project, round.id, 'usr_staff_01', NOW);
  const pom = must(result.project.pointsOfMeasure.find((entry) => entry.pomCode === 'POM-O03'));
  assert.equal(pom.gradedValues.XL.value, 47.5);
  assert.equal(pom.manualSizeOverrides?.XL, true);
  assert.equal(pom.baseSizeValue.value, 44, 'the base size is untouched');
});

test('a change recorded in another unit is converted to the measurement unit used by the pack', () => {
  let project = jacket();
  const round = createSampleRound(project, { stage: 'fit', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  // The round was recorded in centimetres; the pack has since switched this measurement to millimetres.
  project = withRound(project, {
    ...round,
    decision: 'approved_with_changes',
    measurements: round.measurements.map((m) => (m.pomCode === 'POM-O01' ? { ...m, requestedSpecValue: 53 } : m)),
  });
  project = {
    ...project,
    pointsOfMeasure: project.pointsOfMeasure.map((pom) =>
      pom.pomCode === 'POM-O01'
        ? {
            ...pom,
            unit: 'mm' as const,
            gradingMethod: 'manual' as const,
            baseSizeValue: { ...pom.baseSizeValue, value: 520 },
          }
        : pom,
    ),
  };
  const result = applySampleRoundChanges(project, round.id, 'usr_staff_01', NOW);
  assert.equal(must(result.project.pointsOfMeasure.find((pom) => pom.pomCode === 'POM-O01')).baseSizeValue.value, 530);
});

test('open comments carry forward to the next round, cancelled rounds are skipped, and removed measurements are reported', () => {
  let project = jacket();
  const first = createSampleRound(project, { stage: 'proto', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, {
    ...first,
    decision: 'rejected',
    comments: [
      {
        id: 'c1',
        section: 'Shoulder',
        issue: 'Seam sits 2 cm past the shoulder point',
        requestedChange: 'Reduce shoulder 1 cm per side',
        priority: 'high',
        category: 'fit',
        photoAssetIds: [],
        status: 'open',
      },
      {
        id: 'c2',
        section: 'Hem',
        issue: 'Uneven at side seams',
        requestedChange: '',
        priority: 'low',
        category: 'construction',
        photoAssetIds: [],
        status: 'resolved',
      },
    ],
    measurements: first.measurements.map((m) => (m.pomCode === 'POM-O02' ? { ...m, requestedSpecValue: 72 } : m)),
  });
  const cancelled = createSampleRound(project, { stage: 'fit', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, { ...cancelled, decision: 'cancelled', comments: [] });

  const second = createSampleRound(project, { stage: 'fit', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  assert.equal(second.roundNumber, 3);
  assert.deepEqual(
    second.comments.map((comment) => [comment.carriedFromCommentId, comment.status]),
    [['c1', 'open']],
  );
  assert.notEqual(second.comments[0].id, 'c1');

  project = withRound(project, second);
  assert.equal(latestSampleRound(project)?.id, second.id);

  project = { ...project, pointsOfMeasure: project.pointsOfMeasure.filter((pom) => pom.pomCode !== 'POM-O02') };
  const result = applySampleRoundChanges(project, first.id, 'usr_staff_01', NOW);
  assert.deepEqual(
    result.skipped.map((entry) => entry.pomCode),
    ['POM-O02'],
  );
  assert.equal(result.applied.length, 0);
});

test('the server stamps who decided, keeps the copied spec, and refuses to drop a decided round', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-sample-rounds-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    const created = await store.createProject(customer, {
      styleCode: 'RUN-SMP-01',
      styleName: 'Sample round guard',
      categoryId: 'jackets_outerwear',
    });
    const size = must(created.sizeSystem.sizes.find((entry) => entry.isBaseSize)).code;
    const draft = createSampleRound(created, { stage: 'proto', sizeCode: size }, customer.userId, NOW, ids);
    const forged: SampleRound = {
      ...draft,
      decision: 'approved',
      decidedByUserId: 'usr_someone_else',
      decidedByName: 'Forged Approver',
      decidedByRole: 'admin',
      decidedAt: '2020-01-01T00:00:00.000Z',
      createdByUserId: 'usr_someone_else',
    };
    const saved = await store.updateProject(customer, { project: { ...created, sampleRounds: [forged] } });
    const round = must(saved.sampleRounds)[0];
    assert.equal(round.decidedByUserId, customer.userId);
    assert.equal(round.decidedByName, customer.displayName);
    assert.equal(round.decidedByRole, 'customer');
    assert.notEqual(round.decidedAt, '2020-01-01T00:00:00.000Z');
    assert.equal(round.createdByUserId, customer.userId);

    // Rewriting the copied spec, the round number or the decider is ignored on the next save.
    const tampered: SampleRound = {
      ...round,
      roundNumber: 9,
      cutFromRevisionNumber: 99,
      decidedByName: 'Someone Else',
      measurements: round.measurements.map((m) => ({ ...m, specValue: 999, measuredValue: 1 })),
    };
    const resaved = await store.updateProject(customer, { project: { ...saved, sampleRounds: [tampered] } });
    const kept = must(resaved.sampleRounds)[0];
    assert.equal(kept.roundNumber, round.roundNumber);
    assert.equal(kept.cutFromRevisionNumber, round.cutFromRevisionNumber);
    assert.equal(kept.decidedByName, customer.displayName);
    assert.deepEqual(
      kept.measurements.map((m) => m.specValue),
      round.measurements.map((m) => m.specValue),
    );
    assert.ok(
      kept.measurements.every((m) => m.measuredValue === 1),
      'measured values stay editable',
    );

    assert.deepEqual(
      kept.decisionHistory.map((event) => [event.decision, event.byUserId, event.note ?? '']),
      [
        ['approved', customer.userId, ''],
        ['approved', customer.userId, 'Measurements changed after the decision'],
      ],
      'the measured values were edited after the decision, so the history records it',
    );

    // Moving a decided round back to "waiting" is ignored, so it cannot then be deleted.
    const reverted = await store.updateProject(customer, {
      project: { ...resaved, sampleRounds: [{ ...kept, decision: 'pending', decisionHistory: [] }] },
    });
    assert.equal(must(reverted.sampleRounds)[0].decision, 'approved');
    assert.equal(must(reverted.sampleRounds)[0].decisionHistory.length, 2, 'the browser cannot rewrite the history');
    const afterRevert = await store.updateProject(customer, { project: { ...reverted, sampleRounds: [] } });
    assert.deepEqual(
      must(afterRevert.sampleRounds).map((entry) => entry.id),
      [round.id],
    );

    // A changed decision is added to the history.
    const cancelledRound = await store.updateProject(customer, {
      project: { ...afterRevert, sampleRounds: [{ ...must(afterRevert.sampleRounds)[0], decision: 'cancelled' }] },
    });
    assert.deepEqual(
      must(cancelledRound.sampleRounds)[0].decisionHistory.map((event) => event.decision),
      ['approved', 'approved', 'cancelled'],
    );
    const backToApproved = await store.updateProject(customer, {
      project: { ...cancelledRound, sampleRounds: [{ ...must(cancelledRound.sampleRounds)[0], decision: 'approved' }] },
    });

    // A backup import re-records every decision as the importing person's, with a note.
    const imported = await store.importPortableProject(DEV_FIXTURE_IDENTITIES.customer_beta, {
      ...backToApproved,
      sampleRounds: [{ ...must(backToApproved.sampleRounds)[0], decidedByName: 'Forged', decisionHistory: [] }],
    });
    const importedRound = must(imported.sampleRounds)[0];
    assert.equal(importedRound.decidedByUserId, DEV_FIXTURE_IDENTITIES.customer_beta.userId);
    assert.deepEqual(
      importedRound.decisionHistory.map((event) => [event.decision, event.note]),
      [['approved', 'Imported from a backup file']],
    );

    // Sign-off areas and measurement edits after a decision are recorded against the person who made them.
    const signed = await store.updateProject(customer, {
      project: {
        ...backToApproved,
        sampleRounds: [
          {
            ...must(backToApproved.sampleRounds)[0],
            signOff: { fabric: 'ok' },
            signOffHistory: [],
            measurements: must(backToApproved.sampleRounds)[0].measurements.map((m, i) =>
              i === 0 ? { ...m, measuredValue: 42 } : m,
            ),
          },
        ],
      },
    });
    const signedRound = must(signed.sampleRounds)[0];
    assert.deepEqual(
      signedRound.signOffHistory.map((event) => [event.area, event.state, event.byUserId]),
      [['fabric', 'ok', customer.userId]],
    );
    const unsigned = await store.updateProject(customer, {
      project: { ...signed, sampleRounds: [{ ...signedRound, signOff: {} }] },
    });
    assert.equal(must(unsigned.sampleRounds)[0].signOff?.fabric, 'pending', 'a removed area is kept as not checked');
    assert.deepEqual(
      must(unsigned.sampleRounds)[0].signOffHistory.map((event) => [event.area, event.state]),
      [
        ['fabric', 'ok'],
        ['fabric', 'pending'],
      ],
    );
    assert.match(signedRound.decisionHistory.at(-1)?.note ?? '', /Measurements changed after the decision/);

    // A decided round cannot be deleted; a pending one can.
    const pending = createSampleRound(unsigned, { stage: 'fit', sizeCode: size }, customer.userId, NOW, ids);
    const withPending = await store.updateProject(customer, {
      project: { ...unsigned, sampleRounds: [...must(unsigned.sampleRounds), pending] },
    });
    assert.equal(must(withPending.sampleRounds).length, 2);
    const emptied = await store.updateProject(customer, { project: { ...withPending, sampleRounds: [] } });
    assert.deepEqual(
      must(emptied.sampleRounds).map((entry) => entry.id),
      [round.id],
    );

    // A round started and applied before its first save keeps the applied mark, stamped by the server.
    const fresh = createSampleRound(emptied, { stage: 'fit', sizeCode: size }, customer.userId, NOW, ids);
    const firstPom = fresh.measurements[0];
    const decidedFresh = {
      ...emptied,
      sampleRounds: [
        ...must(emptied.sampleRounds),
        {
          ...fresh,
          decision: 'approved_with_changes' as const,
          measurements: fresh.measurements.map((m) =>
            m.pomId === firstPom.pomId ? { ...m, requestedSpecValue: 61 } : m,
          ),
        },
      ],
    };
    const appliedBeforeSave = applySampleRoundChanges(
      decidedFresh,
      fresh.id,
      'usr_forged',
      '2020-01-01T00:00:00.000Z',
    ).project;
    const savedApplied = await store.updateProject(customer, { project: appliedBeforeSave });
    const savedMeasurement = must(
      must(must(savedApplied.sampleRounds).find((entry) => entry.id === fresh.id)).measurements.find(
        (m) => m.pomId === firstPom.pomId,
      ),
    );
    assert.ok(savedMeasurement.changeAppliedAt && savedMeasurement.changeAppliedAt !== '2020-01-01T00:00:00.000Z');
    assert.equal(savedMeasurement.changeAppliedByUserId, customer.userId);
    assert.equal(validateTechPackProject(savedApplied).findings.filter((f) => f.ruleId === 'SMP-001').length, 0);

    // Restoring an older revision keeps the sample history; a copy of the style starts without it.
    const withRevision = await store.updateProject(customer, {
      project: savedApplied,
      saveRevisionSnapshot: true,
      revisionNotes: 'with round',
    });
    const revisions = await store.listRevisions(customer, created.id);
    const oldest = revisions.reduce((a, b) => (a.revisionNumber < b.revisionNumber ? a : b));
    const restored = await store.restoreRevision(customer, created.id, oldest.id);
    assert.deepEqual(
      restored.sampleRounds?.map((entry) => entry.id),
      [round.id, fresh.id],
    );
    const copy = await store.duplicateProject(customer, withRevision.id);
    assert.equal(copy.sampleRounds, undefined);
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('checks flag approved fit changes that never reached the pack, and leave packs without samples alone', () => {
  let project = jacket();
  const before = validateTechPackProject(project);
  assert.equal(before.sectionReadiness.samples.status, 'not_applicable');
  assert.equal(before.findings.filter((f) => f.section === 'samples').length, 0);

  const round = createSampleRound(project, { stage: 'fit', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, {
    ...round,
    measurements: round.measurements.map((m) =>
      m.pomCode === 'POM-O01' ? { ...m, measuredValue: 54, requestedSpecValue: 53 } : m,
    ),
  });
  const pending = validateTechPackProject(project).findings.filter((f) => f.section === 'samples');
  assert.deepEqual(
    pending.map((f) => [f.ruleId, f.severity]),
    [['SMP-002', 'info']],
  );

  project = updateRound(project, round.id, (entry) => ({ ...entry, decision: 'approved_with_changes' }));
  const decided = validateTechPackProject(project);
  const warning = decided.findings.find((f) => f.ruleId === 'SMP-001');
  assert.equal(warning?.severity, 'warning');
  assert.match(warning?.detail ?? '', /POM-O01/);
  assert.equal(decided.sectionReadiness.samples.status, 'warnings');

  const applied = applySampleRoundChanges(project, round.id, 'usr_staff_01', NOW).project;
  assert.equal(validateTechPackProject(applied).findings.filter((f) => f.section === 'samples').length, 0);
});

async function pdfText(pdfBytes: Uint8Array): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const job = getDocument({ data: Uint8Array.from(pdfBytes) });
  try {
    const document = await job.promise;
    const pages: string[] = [];
    for (let index = 1; index <= document.numPages; index++) {
      const { items } = await (await document.getPage(index)).getTextContent();
      pages.push(items.map((item) => ('str' in item ? item.str : '')).join(' '));
    }
    return pages.join('\n');
  } finally {
    await job.destroy();
  }
}

test('the factory PDF prints the latest round, open comments and agreed changes not yet in the pack', async () => {
  let project = jacket();
  const first = createSampleRound(
    project,
    { stage: 'proto', sizeCode: 'M', factoryName: 'Line 3' },
    'usr_staff_01',
    NOW,
    ids,
  );
  project = withRound(project, { ...first, decision: 'rejected', receivedOn: '2026-11-20' });
  const second = createSampleRound(
    project,
    { stage: 'fit', sizeCode: 'M', factoryName: 'Line 3' },
    'usr_staff_01',
    NOW,
    ids,
  );
  project = withRound(project, {
    ...second,
    decision: 'approved_with_changes',
    decidedByName: 'QA Lead',
    decidedAt: NOW,
    measurements: second.measurements.map((m) =>
      m.pomCode === 'POM-O01'
        ? { ...m, measuredValue: 51.2, requestedSpecValue: 53 }
        : { ...m, measuredValue: m.specValue },
    ),
    comments: [
      {
        id: 'cx',
        section: 'Chest',
        issue: 'Tight across the back',
        requestedChange: 'Add 1 cm to chest width',
        priority: 'high',
        category: 'fit',
        photoAssetIds: [],
        status: 'open',
      },
    ],
  });

  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });
  for (const presetId of ['comprehensive_factory_tech_pack', 'compact_sample_room'] as const) {
    const result = await renderTechPackPdfDocument(snapshot, createDefaultPdfConfigurationForPreset(presetId));
    const report = await verifyGeneratedPdfBuffer(result.pdfBytes);
    assert.equal(report.isValidPdf, true, report.errors.join('; '));
    const text = (await pdfText(result.pdfBytes)).replace(/\s+/g, ' ');
    assert.match(text, /Samples & Fit History/, presetId);
    assert.match(text, /Agreed changes not yet in this pack/, presetId);
    assert.match(text, /POM-O01 .*size M: change to 53\.00 cm \(round 2\)/, presetId);
    assert.match(text, /OVER|UNDER/, presetId);
    assert.match(text, /Tight across the back/, presetId);
    assert.match(text, /Sample history \(2 rounds\)/, presetId);
  }

  // A pack with no sample rounds prints no samples section and lists none as missing.
  const plain = await renderTechPackPdfDocument(
    captureConsistentExportSource({ project: jacket(), revisions: [], submissions: [] }),
    createDefaultPdfConfigurationForPreset('compact_sample_room'),
  );
  const plainText = await pdfText(plain.pdfBytes);
  assert.doesNotMatch(plainText, /Samples & Fit History/);
  assert.equal(
    plain.layoutModel.sectionEvaluations.find((e) => e.sectionId === 'samples')?.listedInGapSummary,
    undefined,
  );

  // A configuration saved before the section existed prints it the way its preset would.
  const older = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
  const withoutSamples = { ...older, sections: older.sections.filter((section) => section.sectionId !== 'samples') };
  assert.equal(
    completePdfSectionConfiguration(withoutSamples).sections.find((section) => section.sectionId === 'samples')
      ?.included,
    true,
  );
  const condensed = createDefaultPdfConfigurationForPreset('condensed_factory_review');
  assert.equal(
    completePdfSectionConfiguration({
      ...condensed,
      sections: condensed.sections.filter((section) => section.sectionId !== 'samples'),
    }).sections.find((section) => section.sectionId === 'samples')?.included,
    false,
  );
});

test('multi-size size_set round snapshots every size, summarizes across all sizes, and applies base re-grade before graded overrides', () => {
  let project = jacket();
  const round = createSampleRound(
    project,
    { stage: 'size_set', sizeCodes: ['XL', 'S', 'L', 'M'], factoryName: 'Line 5' },
    'usr_staff_01',
    NOW,
    ids,
  );
  // Preserves pack size order: S, M, L, XL
  assert.deepEqual(roundSizeCodes(round), ['S', 'M', 'L', 'XL']);
  assert.equal(round.sizeCode, 'S');
  const chest = must(
    round.measurements.find((m) => m.pomCode === 'POM-O01'),
    'chest measurement',
  );
  assert.equal(chest.bySize?.S.specValue, 50);
  assert.equal(chest.bySize?.M.specValue, 52);
  assert.equal(chest.bySize?.L.specValue, 54);
  assert.equal(chest.bySize?.XL.specValue, 56);

  // Round-trip through schema migration preserves bySize and sizeCodes.
  const reloaded = migrateProjectSchema(JSON.parse(JSON.stringify(withRound(project, round))));
  assert.deepEqual(reloaded.sampleRounds?.[0], round);

  // Request both a base-size (M: 52 -> 53, which re-grades XL to 57) AND an explicit graded-size fix on XL (56 -> 58).
  const editedRound: SampleRound = {
    ...round,
    decision: 'approved_with_changes',
    measurements: round.measurements.map((m) => {
      if (m.pomCode !== 'POM-O01') return m;
      const bySize = must(m.bySize, 'POM-O01 bySize');
      return {
        ...m,
        measuredValue: 50.2,
        bySize: {
          ...bySize,
          S: { ...bySize.S, measuredValue: 50.2 },
          M: { ...bySize.M, measuredValue: 53.0, requestedSpecValue: 53 },
          L: { ...bySize.L, measuredValue: 54.0 },
          XL: { ...bySize.XL, measuredValue: 57.8, requestedSpecValue: 58 },
        },
      };
    }),
  };

  const summary = summarizeSampleRound(editedRound);
  assert.equal(summary.total, round.measurements.length * 4);
  assert.equal(summary.measured, 4);
  assert.equal(summary.within, 2); // S (50.2 vs 50 +/-0.5) and L (54 vs 54)
  assert.equal(summary.outOfTolerance, 2); // M (+1.0) and XL (+1.8)
  assert.equal(summary.pendingChanges, 2);

  project = withRound(project, editedRound);
  const result = applySampleRoundChanges(project, editedRound.id, 'usr_staff_01', NOW);
  assert.deepEqual(
    result.applied.map((c) => [c.pomCode, c.sizeCode, c.toValue]),
    [
      ['POM-O01', 'M', 53],
      ['POM-O01', 'XL', 58],
    ],
  );
  const updatedPom = must(
    result.project.pointsOfMeasure.find((p) => p.pomCode === 'POM-O01'),
    'updated POM-O01',
  );
  assert.equal(updatedPom.baseSizeValue.value, 53);
  assert.equal(updatedPom.gradedValues.S.value, 51, 'S re-grades from new base M=53');
  assert.equal(updatedPom.gradedValues.L.value, 55, 'L re-grades from new base M=53');
  assert.equal(updatedPom.gradedValues.XL.value, 58, 'XL manual override survives base re-grading');
  assert.equal(updatedPom.manualSizeOverrides?.XL, true);

  const afterSummary = summarizeSampleRound(must(result.project.sampleRounds, 'result sampleRounds')[0]);
  assert.equal(afterSummary.pendingChanges, 0);
  assert.equal(afterSummary.appliedChanges, 2);
});

test('TSV clipboard paste populates a 4-size grid, ignores out-of-bounds cells, and reports rejected cells without discarding valid ones', () => {
  const project = jacket();
  const round = createSampleRound(
    project,
    { stage: 'size_set', sizeCodes: ['S', 'M', 'L', 'XL'] },
    'usr_staff_01',
    NOW,
    ids,
  );
  // 2 rows x 5 cols (5th col is past the right edge of S, M, L, XL), with one non-numeric cell ("bad")
  const tsv = ['50.2\t52.8\t54.0\t56.1\t99.9', '68.0\tbad\t72.0\t74.5'].join('\r\n');

  const plan = planSamplePaste(tsv, round, 0, 0, 'measuredValue');
  assert.equal(plan.edits.length, 7, 'all 7 valid numeric cells are kept');
  assert.equal(plan.rejected.length, 1, 'only the single non-numeric cell is rejected');
  assert.equal(plan.rejected[0].sizeCode, 'M');
  assert.equal(plan.rejected[0].text, 'bad');
  assert.equal(plan.ignoredOutOfBounds, 1, 'the 5th column beyond XL is ignored');

  const updated = applySamplePasteEdits(round, plan.edits);
  const row0 = updated.measurements[0];
  assert.equal(getSampleSizeMeasurement(row0, 'S', updated.sizeCode).measuredValue, 50.2);
  assert.equal(row0.measuredValue, 50.2, 'primary size top-level measuredValue stays synced');
  assert.equal(getSampleSizeMeasurement(row0, 'M', updated.sizeCode).measuredValue, 52.8);
  assert.equal(getSampleSizeMeasurement(row0, 'L', updated.sizeCode).measuredValue, 54.0);
  assert.equal(getSampleSizeMeasurement(row0, 'XL', updated.sizeCode).measuredValue, 56.1);
  assert.equal(evaluateSampleMeasurementForSize(row0, 'M', updated.sizeCode).status, 'over');
  assert.equal(evaluateSampleMeasurementForSize(row0, 'S', updated.sizeCode).status, 'within');

  // Row 1 valid cells were applied while the rejected M cell remains null.
  const row1 = updated.measurements[1];
  assert.equal(getSampleSizeMeasurement(row1, 'S', updated.sizeCode).measuredValue, 68.0);
  assert.equal(getSampleSizeMeasurement(row1, 'M', updated.sizeCode).measuredValue, null);
  assert.equal(getSampleSizeMeasurement(row1, 'L', updated.sizeCode).measuredValue, 72.0);
  assert.equal(getSampleSizeMeasurement(row1, 'XL', updated.sizeCode).measuredValue, 74.5);
});

test('multi-size save guards keep per-size snapshots immutable, log post-decision edits, and persist photo annotations in SQLite', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-sample-multisize-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    const created = await store.createProject(customer, {
      styleCode: 'RUN-MS-01',
      styleName: 'Multi-size guard & photo markup',
      categoryId: 'jackets_outerwear',
    });
    const sizes = created.sizeSystem.sizes.map((s) => s.code);
    const draft = createSampleRound(created, { stage: 'size_set', sizeCodes: sizes }, customer.userId, NOW, ids);
    const withMarkup: SampleRound = {
      ...draft,
      decision: 'approved',
      photoAssetIds: ['ast_round_1'],
      photoAnnotations: {
        ast_round_1: [
          { id: 'ann_1', kind: 'pin', number: 1, x: 24.5, y: 31.25, note: 'Collar gaping 1 cm' },
          { id: 'ann_2', kind: 'arrow', number: 2, x: 60, y: 40, x2: 75, y2: 55, note: 'Sleeve twisting forward' },
        ],
      },
      comments: [
        {
          id: 'fitc_photo_1',
          section: 'Collar',
          issue: 'Collar stands away at center back',
          requestedChange: 'Tighten neckline 0.8 cm',
          priority: 'high',
          category: 'fit',
          photoAssetIds: ['ast_comment_1'],
          photoAnnotations: {
            ast_comment_1: [{ id: 'ann_c1', kind: 'pin', number: 1, x: 50, y: 20, note: 'Center back neck' }],
          },
          status: 'open',
        },
      ],
    };

    const saved = await store.updateProject(customer, { project: { ...created, sampleRounds: [withMarkup] } });
    const reloaded = await store.getProjectById(customer, created.id);
    const savedRound = must(reloaded.sampleRounds, 'reloaded sampleRounds')[0];
    assert.deepEqual(savedRound.sizeCodes, sizes);
    assert.deepEqual(
      savedRound.photoAnnotations?.ast_round_1,
      must(withMarkup.photoAnnotations, 'withMarkup photoAnnotations').ast_round_1,
    );
    assert.deepEqual(
      savedRound.comments[0].photoAnnotations?.ast_comment_1,
      must(withMarkup.comments[0].photoAnnotations, 'comment photoAnnotations').ast_comment_1,
    );

    // Tamper with per-size specValue and edit a non-primary size measuredValue after decision.
    const secondSize = sizes[1];
    const tampered: SampleRound = {
      ...savedRound,
      sizeCodes: [sizes[0]],
      measurements: savedRound.measurements.map((m, idx) => {
        if (idx !== 0) return m;
        const bySize = must(m.bySize, 'savedRound bySize');
        return {
          ...m,
          bySize: {
            ...bySize,
            [secondSize]: {
              ...bySize[secondSize],
              specValue: 999,
              measuredValue: 51.5,
            },
          },
        };
      }),
    };
    const resaved = await store.updateProject(customer, { project: { ...saved, sampleRounds: [tampered] } });
    const kept = must(resaved.sampleRounds, 'resaved sampleRounds')[0];
    assert.deepEqual(kept.sizeCodes, sizes, 'sizeCodes stay immutable');
    assert.equal(
      kept.measurements[0].bySize?.[secondSize].specValue,
      savedRound.measurements[0].bySize?.[secondSize].specValue,
      'per-size specValue snapshot stays immutable',
    );
    assert.equal(kept.measurements[0].bySize?.[secondSize].measuredValue, 51.5, 'measuredValue edit is saved');
    assert.match(
      kept.decisionHistory.at(-1)?.note ?? '',
      /Measurements changed after the decision/,
      'post-decision edit on a non-primary size is logged in decisionHistory',
    );

    // Deleting a photo asset cleans up its annotations too.
    const cleaned = scrubDeletedAssetReferences(resaved, 'ast_round_1', NOW);
    const cleanedRound = must(cleaned.sampleRounds, 'cleaned sampleRounds')[0];
    assert.equal(cleanedRound.photoAssetIds.includes('ast_round_1'), false);
    assert.equal(cleanedRound.photoAnnotations, undefined);
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('the factory PDF prints multi-size measurement matrices and numbered photo callout legends', async () => {
  let project = jacket();
  const round = createSampleRound(
    project,
    { stage: 'size_set', sizeCodes: ['S', 'M', 'L', 'XL'], factoryName: 'Line 8' },
    'usr_staff_01',
    NOW,
    ids,
  );
  const annotatedRound: SampleRound = {
    ...round,
    decision: 'approved_with_changes',
    decidedByName: 'QA Lead',
    decidedAt: NOW,
    photoAssetIds: ['ast_fit_1'],
    photoAnnotations: {
      ast_fit_1: [
        { id: 'ann_1', kind: 'pin', number: 1, x: 30, y: 25, note: 'Collar gaping' },
        { id: 'ann_2', kind: 'arrow', number: 2, x: 55, y: 40, x2: 70, y2: 50, note: 'Rotate sleeve pitch' },
      ],
    },
    measurements: round.measurements.map((m) => {
      if (m.pomCode !== 'POM-O01') return m;
      const bySize = must(m.bySize, 'annotatedRound bySize');
      return {
        ...m,
        measuredValue: 50.0,
        bySize: {
          ...bySize,
          S: { ...bySize.S, measuredValue: 50.0 },
          M: { ...bySize.M, measuredValue: 53.2, requestedSpecValue: 53 },
          L: { ...bySize.L, measuredValue: 54.0 },
          XL: { ...bySize.XL, measuredValue: 56.0 },
        },
      };
    }),
  };
  project = withRound(project, annotatedRound);

  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });
  const result = await renderTechPackPdfDocument(
    snapshot,
    createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack'),
  );
  const report = await verifyGeneratedPdfBuffer(result.pdfBytes);
  assert.equal(report.isValidPdf, true, report.errors.join('; '));
  const text = (await pdfText(result.pdfBytes)).replace(/\s+/g, ' ');
  assert.match(text, /Sizes measured/i);
  assert.match(text, /S, M, L, XL/);
  assert.match(text, /Measured against spec, sizes S, M, L, XL/);
  assert.match(text, /OVER/);
  assert.match(text, /Photo callout legend, round 1/);
  assert.match(text, /Collar gaping/);
  assert.match(text, /Rotate sleeve pitch/);
});

test('the factory PDF renders vector pin and arrow overlays on embedded sample photos while preserving PDF/UA structure', async () => {
  // Minimal valid 1x1 PNG raster image for embedding
  const samplePngBytes = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  let project = jacket();
  const round = createSampleRound(
    project,
    { stage: 'fit', sizeCode: 'M', factoryName: 'Line 2' },
    'usr_staff_01',
    NOW,
    ids,
  );
  const annotatedRound: SampleRound = {
    ...round,
    photoAssetIds: ['ast_fit_raster', 'ast_fit_vector'],
    photoAnnotations: {
      ast_fit_raster: [
        { id: 'ann_edge_pin', kind: 'pin', number: 1, x: 0, y: 100, note: 'Hem corner pucker' },
        { id: 'ann_arrow', kind: 'arrow', number: 2, x: 25, y: 30, x2: 75, y2: 65, note: 'Shift dart 1 cm' },
        // Arrow missing x2/y2 should fall back cleanly to a pin badge
        { id: 'ann_arrow_fallback', kind: 'arrow', number: 3, x: 98, y: 2, note: 'Check collar point' },
      ],
      // Non-raster production file should skip vector overlays without error
      ast_fit_vector: [{ id: 'ann_vec', kind: 'pin', number: 1, x: 50, y: 50, note: 'Vector file note' }],
    },
    comments: [
      {
        id: 'fc_markup_1',
        section: 'Sleeve',
        issue: 'Armhole pulling at front pitch',
        requestedChange: 'Scoop front armhole 0.5 cm',
        priority: 'high',
        category: 'fit',
        status: 'open',
        photoAssetIds: ['ast_comment_raster'],
        photoAnnotations: {
          ast_comment_raster: [
            { id: 'ann_c1', kind: 'arrow', number: 1, x: 40, y: 50, x2: 60, y2: 45, note: 'Release front armhole' },
          ],
        },
      },
    ],
  };
  project = withRound(project, annotatedRound);

  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });
  const result = await renderTechPackPdfDocument(
    snapshot,
    createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack'),
    'QA Lead',
    {
      embeddedAssets: {
        ast_fit_raster: {
          assetId: 'ast_fit_raster',
          fileName: 'fit-front.png',
          mimeType: 'image/png',
          bytes: samplePngBytes,
        },
        ast_fit_vector: {
          assetId: 'ast_fit_vector',
          fileName: 'pattern-notes.ai',
          mimeType: 'application/postscript',
          bytes: new Uint8Array(Buffer.from('%!PS-Adobe-3.0\n')),
        },
        ast_comment_raster: {
          assetId: 'ast_comment_raster',
          fileName: 'sleeve-pitch.png',
          mimeType: 'image/png',
          bytes: samplePngBytes,
        },
      },
    },
  );

  const report = await verifyGeneratedPdfBuffer(result.pdfBytes);
  assert.equal(report.isValidPdf, true, report.errors.join('; '));
  assert.equal(report.errors.length, 0, report.errors.join('; '));

  // Verify PDF/UA structure tree & Marked flag remain intact
  const loadedPdf = await PDFDocument.load(result.pdfBytes);
  assert.ok(loadedPdf.catalog.get(PDFName.of('StructTreeRoot')), 'PDF/UA StructTreeRoot must be preserved');
  const markInfo = loadedPdf.catalog.lookup(PDFName.of('MarkInfo'), PDFDict);
  assert.equal(
    markInfo.get(PDFName.of('Marked'))?.toString(),
    'true',
    'PDF/UA MarkInfo /Marked true must be preserved',
  );

  // Verify callout legend subtitle, badges, and notes are rendered in the PDF
  const text = (await pdfText(result.pdfBytes)).replace(/\s+/g, ' ');
  assert.match(text, /Photo callout legend, round 1 \(5\)/);
  assert.match(text, /Numbered markers match the callout pins and arrows drawn on each sample photo below/);
  assert.match(text, /Hem corner pucker/);
  assert.match(text, /Shift dart 1 cm/);
  assert.match(text, /Check collar point/);
  assert.match(text, /Release front armhole/);
  assert.match(text, /Sample & Fit Review Photos \(Round 1\)/);
});

test('the factory PDF builds sorted comment photo callout rows without mutating source annotations', async () => {
  let project = jacket();
  const round = createSampleRound(
    project,
    { stage: 'proto', sizeCodes: ['M'], factoryName: 'Line 2' },
    'usr_staff_01',
    NOW,
    ids,
  );
  const unsortedCommentAnnotations = [
    { id: 'c_ann_2', kind: 'arrow' as const, number: 2, x: 41.6, y: 22.2, note: '' },
    { id: 'c_ann_1', kind: 'arrow' as const, number: 1, x: 10.4, y: 15.6, x2: 25.4, y2: 30.8, note: 'Relax cuff ease' },
  ];
  const fallbackSectionAnnotations = [
    { id: 'c_ann_3', kind: 'pin' as const, number: 1, x: 80.2, y: 60.7, note: 'Check label alignment' },
  ];
  const annotatedRound: SampleRound = {
    ...round,
    photoAssetIds: ['ast_round_1'],
    photoAnnotations: {
      ast_round_1: [{ id: 'r_ann_1', kind: 'pin', number: 1, x: 12, y: 18, note: 'Front hem twist' }],
    },
    comments: [
      {
        id: 'cmt_sleeve',
        section: 'Sleeve',
        issue: 'Cuff tight',
        requestedChange: 'Add 1cm',
        priority: 'high',
        category: 'fit',
        photoAssetIds: ['ast_cmt_1'],
        photoAnnotations: { ast_cmt_1: unsortedCommentAnnotations },
        status: 'open',
      },
      {
        id: 'cmt_general',
        section: '',
        issue: 'Label crooked',
        requestedChange: 'Center label',
        priority: 'low',
        category: 'construction',
        photoAssetIds: ['ast_cmt_2'],
        photoAnnotations: { ast_cmt_2: fallbackSectionAnnotations },
        status: 'open',
      },
    ],
  };
  project = withRound(project, annotatedRound);

  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });
  const result = await renderTechPackPdfDocument(
    snapshot,
    createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack'),
  );

  // Verify input annotation arrays were not mutated in place
  assert.deepEqual(
    unsortedCommentAnnotations.map((ann) => ann.number),
    [2, 1],
  );

  const sampleSection = result.layoutModel.sections.find((sec) => sec.sectionId === 'samples');
  assert.ok(sampleSection, 'Sample evaluation section must be rendered');
  const photoCalloutTable = sampleSection.blocks.find(
    (block) => block.kind === 'table' && block.tableTitle.startsWith('Photo callout legend, round 1'),
  );
  assert.ok(photoCalloutTable && photoCalloutTable.kind === 'table', 'Photo callout legend table must be present');
  assert.deepEqual(photoCalloutTable.rows, [
    {
      photo: 'Round 1 photo 1',
      num: '#1',
      kind: 'Pin',
      position: '12%,18%',
      note: 'Front hem twist',
    },
    {
      photo: 'Comment (Sleeve) photo 1',
      num: '#1',
      kind: 'Arrow',
      position: '10%,16% -> 25%,31%',
      note: 'Relax cuff ease',
    },
    {
      photo: 'Comment (Sleeve) photo 1',
      num: '#2',
      kind: 'Arrow',
      position: '42%,22%',
      note: '-',
    },
    {
      photo: 'Comment (General) photo 1',
      num: '#1',
      kind: 'Pin',
      position: '80%,61%',
      note: 'Check label alignment',
    },
  ]);
});

test('buildSampleProgressionMatrix pivots single-size and multi-size rounds and excludes cancelled rounds', () => {
  let project = jacket();
  const chestPom = must(project.pointsOfMeasure.find((p) => p.pomCode === 'POM-O01'));
  const secondPom = must(project.pointsOfMeasure[1]);

  // Round 1: single-size Fit on M (chest over tolerance, second POM within tolerance)
  const r1 = createSampleRound(project, { stage: 'fit', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, {
    ...r1,
    decision: 'approved_with_changes',
    measurements: r1.measurements.map((m) =>
      m.pomId === chestPom.id
        ? { ...m, measuredValue: (m.specValue ?? 52) + 1.2, requestedSpecValue: (m.specValue ?? 52) + 0.5 }
        : m.pomId === secondPom.id
          ? { ...m, measuredValue: m.specValue }
          : m,
    ),
  });

  // Round 2: multi-size size_set on S, M, L, XL
  const r2 = createSampleRound(
    project,
    { stage: 'size_set', sizeCodes: ['S', 'M', 'L', 'XL'] },
    'usr_staff_01',
    NOW,
    ids,
  );
  project = withRound(project, {
    ...r2,
    decision: 'rejected',
    measurements: r2.measurements.map((m) => {
      if (m.pomId === chestPom.id && m.bySize) {
        return {
          ...m,
          bySize: {
            ...m.bySize,
            M: { ...m.bySize.M, measuredValue: (m.bySize.M.specValue ?? 52) + 0.8 },
            L: { ...m.bySize.L, measuredValue: (m.bySize.L.specValue ?? 54) - 0.9 },
          },
        };
      }
      if (m.pomId === secondPom.id && m.bySize) {
        return {
          ...m,
          bySize: {
            ...m.bySize,
            M: { ...m.bySize.M, measuredValue: m.bySize.M.specValue },
            L: { ...m.bySize.L, measuredValue: m.bySize.L.specValue },
          },
        };
      }
      return m;
    }),
  });

  // Round 3: cancelled round (must be excluded)
  const r3Cancelled = createSampleRound(project, { stage: 'fit', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, { ...r3Cancelled, decision: 'cancelled' });

  // Round 4: single-size PP on M (chest converged within tolerance)
  const r4 = createSampleRound(project, { stage: 'pre_production', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = withRound(project, {
    ...r4,
    decision: 'approved',
    measurements: r4.measurements.map((m) =>
      m.pomId === chestPom.id
        ? { ...m, measuredValue: (m.specValue ?? 52) + 0.2 }
        : m.pomId === secondPom.id
          ? { ...m, measuredValue: m.specValue }
          : m,
    ),
  });

  // Default size resolves to base size M with continuous 3-round progression
  const matrixM = buildSampleProgressionMatrix(project);
  assert.equal(matrixM.sizeCode, 'M');
  assert.deepEqual(matrixM.availableSizes, ['S', 'M', 'L', 'XL']);
  assert.deepEqual(
    matrixM.rounds.map((r) => r.round.roundNumber),
    [1, 2, 4],
  );

  const chestRowM = must(matrixM.rows.find((row) => row.pomId === chestPom.id));
  assert.equal(chestRowM.hasOutOfTolerance, true);
  assert.deepEqual(
    chestRowM.cells.map((c) => ({
      round: c.roundNumber,
      measuredInRound: c.sizeMeasuredInRound,
      deviation: c.deviation,
      status: c.status,
    })),
    [
      { round: 1, measuredInRound: true, deviation: 1.2, status: 'over' },
      { round: 2, measuredInRound: true, deviation: 0.8, status: 'over' },
      { round: 4, measuredInRound: true, deviation: 0.2, status: 'within' },
    ],
  );
  assert.equal(chestRowM.cells[0]?.requestedSpecValue, (chestPom.baseSizeValue.value ?? 52) + 0.5);

  const secondRowM = must(matrixM.rows.find((row) => row.pomId === secondPom.id));
  assert.equal(secondRowM.hasOutOfTolerance, false);

  // Size L shows blanks for single-size M rounds and reads bySize.L for the size_set round
  const matrixL = buildSampleProgressionMatrix(project, 'L');
  assert.equal(matrixL.sizeCode, 'L');
  const chestRowL = must(matrixL.rows.find((row) => row.pomId === chestPom.id));
  assert.equal(chestRowL.hasOutOfTolerance, true);
  assert.deepEqual(
    chestRowL.cells.map((c) => ({
      round: c.roundNumber,
      measuredInRound: c.sizeMeasuredInRound,
      deviation: c.deviation,
      status: c.status,
    })),
    [
      { round: 1, measuredInRound: false, deviation: null, status: 'not_measured' },
      { round: 2, measuredInRound: true, deviation: -0.9, status: 'under' },
      { round: 4, measuredInRound: false, deviation: null, status: 'not_measured' },
    ],
  );
});

test('factory PDF appends chunked Measurement progression across rounds tables when 2+ non-cancelled rounds exist', async () => {
  let project = jacket();
  const chestPom = must(project.pointsOfMeasure.find((p) => p.pomCode === 'POM-O01'));

  // Create 5 non-cancelled rounds (mix of single-size M and multi-size size_set) to verify 4-round chunking
  for (let i = 1; i <= 5; i++) {
    const isSizeSet = i === 2;
    const round = createSampleRound(
      project,
      isSizeSet ? { stage: 'size_set', sizeCodes: ['S', 'M', 'L', 'XL'] } : { stage: 'fit', sizeCode: 'M' },
      'usr_staff_01',
      NOW,
      ids,
    );
    project = withRound(project, {
      ...round,
      measurements: round.measurements.map((m) => {
        if (m.pomId !== chestPom.id) return m;
        if (m.bySize) {
          return {
            ...m,
            bySize: {
              ...m.bySize,
              M: { ...m.bySize.M, measuredValue: (m.bySize.M.specValue ?? 52) + 0.8 },
            },
          };
        }
        return { ...m, measuredValue: (m.specValue ?? 52) + (i === 1 ? 1.1 : 0.1) };
      }),
    });
  }

  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });
  const result = await renderTechPackPdfDocument(
    snapshot,
    createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack'),
  );
  const verification = await verifyGeneratedPdfBuffer(result.pdfBytes);
  assert.equal(verification.isValidPdf, true);

  const sampleSection = result.layoutModel.sections.find((sec) => sec.sectionId === 'samples');
  assert.ok(sampleSection, 'Sample evaluation section must exist');
  // Existing latest-round and Sample history tables remain intact
  assert.ok(
    sampleSection.blocks.some((b) => b.kind === 'table' && b.tableTitle.startsWith('Sample history (5 rounds)')),
    'Sample history summary table must remain intact',
  );
  const progressionTables = sampleSection.blocks.filter(
    (b) => b.kind === 'table' && b.tableTitle.startsWith('Measurement progression across rounds, size M'),
  );
  assert.equal(progressionTables.length, 2, '5 rounds must chunk into 2 tables (4 + 1)');
  if (progressionTables[0].kind === 'table' && progressionTables[1].kind === 'table') {
    assert.equal(progressionTables[0].columns.length, 3 + 4, 'First chunk has 3 fixed + 4 round columns');
    assert.equal(progressionTables[1].columns.length, 3 + 1, 'Second chunk has 3 fixed + 1 round column');
    const firstChunkChest = must(progressionTables[0].rows.find((r) => r.code === chestPom.pomCode));
    // Verify continuous size M values across single-size R1 and multi-size R2
    const r1Col = must(progressionTables[0].columns[3]);
    const r2Col = must(progressionTables[0].columns[4]);
    assert.match(firstChunkChest[r1Col.key] ?? '', /OVER/);
    assert.match(firstChunkChest[r2Col.key] ?? '', /OVER/);
  }
});
