import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { colourApprovalFindings, createLabDipRound, evaluateLabDipOption } from '../domain/colourApprovalEngine';
import { ComplianceProfileSchema } from '../domain/complianceSchemas';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { bulkReleaseStatus, createSampleRound, signOffFindings } from '../domain/sampleEngine';
import type { ColourTolerance, LabDipRound, SampleRound } from '../domain/sampleSchemas';
import type { TechPackProject } from '../domain/schemas';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { must } from './testHelpers.ts';

const NOW = '2026-11-29T10:00:00.000Z';
let n = 0;
const ids = (prefix: string) => `${prefix}_${++n}`;
const tolerance: ColourTolerance = {
  formula: 'cmc_2_1',
  primaryLight: 'D65',
  primaryMax: 0.8,
  secondaryLight: 'TL84',
  secondaryMax: 1.2,
};

function jacket(): TechPackProject {
  return createFictionalDemoProjectFixture('technical_outerwear_jacket', 'usr_staff_01', 'org_customer_alpha', NOW);
}

function withDip(
  project: TechPackProject,
  round: Partial<LabDipRound>,
  colourTolerance: ColourTolerance | undefined = tolerance,
): TechPackProject {
  const colorway = project.colorways[0];
  const base = createLabDipRound(colorway, { millName: 'Dye house 1' }, 'usr_staff_01', NOW, ids);
  return {
    ...project,
    colorways: [{ ...colorway, colourTolerance, labDips: [{ ...base, ...round }] }, ...project.colorways.slice(1)],
  };
}

test('lab-dip options are judged against the buyer tolerance under each light', () => {
  assert.deepEqual(evaluateLabDipOption({ code: 'A', deltaEPrimary: 0.7, deltaESecondary: 1.1, note: '' }, tolerance), {
    primaryOk: true,
    secondaryOk: true,
    withinTolerance: true,
  });
  assert.equal(
    evaluateLabDipOption({ code: 'B', deltaEPrimary: 0.9, deltaESecondary: 1.0, note: '' }, tolerance).withinTolerance,
    false,
  );
  assert.equal(
    evaluateLabDipOption({ code: 'C', deltaEPrimary: 0.8, deltaESecondary: null, note: '' }, tolerance).withinTolerance,
    true,
    'the limit itself passes',
  );
  assert.equal(
    evaluateLabDipOption({ code: 'D', deltaEPrimary: 0.5, deltaESecondary: 0.5, note: '' }, undefined).withinTolerance,
    null,
  );
});

test('colour checks flag approvals without an option, outside tolerance, and active colours with no approval', () => {
  const pending = withDip(jacket(), {});
  assert.deepEqual(
    colourApprovalFindings(pending).map((f) => f.ruleId),
    ['COL-002'],
  );
  const noOption = withDip(jacket(), { decision: 'approved' });
  assert.deepEqual(
    colourApprovalFindings(noOption).map((f) => f.ruleId),
    ['COL-003'],
  );
  const outside = withDip(jacket(), {
    decision: 'approved',
    approvedOptionCode: 'A',
    options: [{ code: 'A', deltaEPrimary: 1.0, deltaESecondary: 1.0, note: '' }],
  });
  assert.deepEqual(
    colourApprovalFindings(outside).map((f) => f.ruleId),
    ['COL-001'],
  );
  const inside = withDip(jacket(), {
    decision: 'approved',
    approvedOptionCode: 'A',
    options: [{ code: 'A', deltaEPrimary: 0.6, deltaESecondary: 0.9, note: '' }],
  });
  assert.deepEqual(colourApprovalFindings(inside), []);
});

test('the server stamps lab-dip decisions, keeps decided rounds, and keeps them out of copies', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-labdips-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    const blank = await store.createProject(customer, {
      styleCode: 'RUN-DIP-1',
      styleName: 'Lab dips',
      categoryId: 'hoodies_sweatshirts',
    });
    const created = await store.updateProject(customer, { project: { ...blank, colorways: [jacket().colorways[0]] } });
    const colorway = created.colorways[0];
    const dip = createLabDipRound(colorway, {}, customer.userId, NOW, ids);
    const forged = {
      ...dip,
      decision: 'approved' as const,
      approvedOptionCode: 'A',
      decidedByName: 'Someone Else',
      decidedAt: '2020-01-01T00:00:00.000Z',
    };
    const saved = await store.updateProject(customer, {
      project: { ...created, colorways: [{ ...colorway, labDips: [forged] }, ...created.colorways.slice(1)] },
    });
    const round = must(saved.colorways[0].labDips)[0];
    assert.equal(round.decidedByName, customer.displayName);
    assert.notEqual(round.decidedAt, '2020-01-01T00:00:00.000Z');
    assert.deepEqual(
      round.decisionHistory.map((event) => event.decision),
      ['approved'],
    );

    const reverted = await store.updateProject(customer, {
      project: {
        ...saved,
        colorways: [
          { ...saved.colorways[0], labDips: [{ ...round, decision: 'pending' }] },
          ...saved.colorways.slice(1),
        ],
      },
    });
    assert.equal(must(reverted.colorways[0].labDips)[0].decision, 'approved');
    const emptied = await store.updateProject(customer, {
      project: { ...reverted, colorways: [{ ...reverted.colorways[0], labDips: [] }, ...reverted.colorways.slice(1)] },
    });
    assert.deepEqual(
      must(emptied.colorways[0].labDips).map((entry) => entry.id),
      [round.id],
    );

    // Changing the approved option is a new decision by whoever changed it; changed values are an edit.
    const staff = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const kept = must(emptied.colorways[0].labDips)[0];
    const switched = await store.updateProject(staff, {
      project: {
        ...emptied,
        colorways: [
          { ...emptied.colorways[0], labDips: [{ ...kept, approvedOptionCode: 'B' }] },
          ...emptied.colorways.slice(1),
        ],
      },
    });
    const switchedRound = must(switched.colorways[0].labDips)[0];
    assert.equal(switchedRound.approvedOptionCode, 'B');
    assert.match(switchedRound.decisionHistory.at(-1)?.note ?? '', /Approved option changed from A to B/);
    const edited = await store.updateProject(staff, {
      project: {
        ...switched,
        colorways: [
          {
            ...switched.colorways[0],
            labDips: [
              {
                ...switchedRound,
                options: switchedRound.options.map((o) => (o.code === 'B' ? { ...o, deltaEPrimary: 0.4 } : o)),
              },
            ],
          },
          ...switched.colorways.slice(1),
        ],
      },
    });
    assert.match(
      must(edited.colorways[0].labDips)[0].decisionHistory.at(-1)?.note ?? '',
      /Lab-dip options changed after the decision/,
    );

    // Removing the colour keeps it, marked as dropped, with its decided lab dips.
    const withoutColour = await store.updateProject(customer, {
      project: { ...edited, colorways: edited.colorways.slice(1) },
    });
    const dropped = withoutColour.colorways.find((entry) => entry.id === colorway.id);
    assert.equal(dropped?.status, 'dropped');
    assert.deepEqual(
      dropped?.labDips?.map((entry) => entry.id),
      [round.id],
    );

    // Restoring the first revision (saved before the colour existed) keeps the colour and its dips.
    const revisions = await store.listRevisions(customer, created.id);
    const first = revisions.reduce((a, b) => (a.revisionNumber < b.revisionNumber ? a : b));
    const restored = await store.restoreRevision(customer, created.id, first.id);
    assert.deepEqual(
      restored.colorways.find((entry) => entry.id === colorway.id)?.labDips?.map((entry) => entry.id),
      [round.id],
    );

    const copy = await store.duplicateProject(customer, created.id);
    assert.ok(copy.colorways.every((entry) => entry.labDips === undefined));
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bulk is released only by an approved pre-production sample with a clean sign-off', () => {
  let project: TechPackProject = {
    ...jacket(),
    compliance: ComplianceProfileSchema.parse({
      productionOrders: [{ id: 'o1', orderReference: 'PO-1', batchOrLotNumber: 'B-1' }],
    }),
  };
  assert.equal(bulkReleaseStatus(project).status, 'no_pp_sample');
  assert.deepEqual(
    signOffFindings(project).map((f) => f.ruleId),
    ['SGN-001'],
  );

  const pp = createSampleRound(project, { stage: 'pre_production', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  const withPp = (round: Partial<SampleRound>) => ({ ...project, sampleRounds: [{ ...pp, ...round }] });

  project = withPp({
    decision: 'approved_with_changes',
    measurements: pp.measurements.map((m, i) => (i === 0 ? { ...m, requestedSpecValue: 99 } : m)),
  });
  assert.equal(bulkReleaseStatus(project).status, 'pp_pending', 'changes not yet in the pack keep bulk on hold');

  project = withPp({
    decision: 'approved',
    signOff: { fabric: 'ok', colour: 'not_ok', trims: 'pending', labels: 'not_applicable' },
  });
  const open = bulkReleaseStatus(project);
  assert.equal(open.status, 'released_with_open_items');
  assert.deepEqual(open.openItems, ['colour (not OK)', 'trims (not checked)']);
  assert.deepEqual(
    signOffFindings(project).map((f) => f.ruleId),
    ['SGN-002'],
  );

  project = withPp({ decision: 'approved' });
  assert.deepEqual(
    signOffFindings(project).map((f) => f.ruleId),
    ['SGN-003'],
  );

  project = withPp({
    decision: 'approved',
    signOff: {
      fabric: 'ok',
      colour: 'ok',
      trims: 'ok',
      construction: 'ok',
      measurements: 'ok',
      artwork: 'not_applicable',
      labels: 'ok',
      packaging: 'ok',
    },
  });
  assert.equal(bulkReleaseStatus(project).status, 'released');
  assert.deepEqual(signOffFindings(project), []);
});

test('the factory PDF prints bulk release, the sign-off checklist and colour approvals', async () => {
  const { createDefaultPdfConfigurationForPreset } = await import('../domain/pdfPublishingSchemas');
  const { captureConsistentExportSource, renderTechPackPdfDocument } = await import('../domain/pdfPublishingEngine');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let project = withDip(jacket(), {
    decision: 'approved',
    approvedOptionCode: 'B',
    millName: 'Dye house 1',
    options: [
      { code: 'A', deltaEPrimary: 1.2, deltaESecondary: 1.5, note: '' },
      { code: 'B', deltaEPrimary: 0.6, deltaESecondary: 0.9, note: '' },
    ],
  });
  const pp = createSampleRound(project, { stage: 'pre_production', sizeCode: 'M' }, 'usr_staff_01', NOW, ids);
  project = {
    ...project,
    sampleRounds: [{ ...pp, decision: 'approved', signOff: { fabric: 'ok', colour: 'not_ok' } }],
  };
  const result = await renderTechPackPdfDocument(
    captureConsistentExportSource({ project, revisions: [], submissions: [] }),
    createDefaultPdfConfigurationForPreset('compact_sample_room'),
  );
  const job = getDocument({ data: Uint8Array.from(result.pdfBytes) });
  const document = await job.promise;
  const pages: string[] = [];
  for (let index = 1; index <= document.numPages; index++) {
    const { items } = await (await document.getPage(index)).getTextContent();
    pages.push(items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  await job.destroy();
  const text = pages.join(' ').replace(/\s+/g, ' ');
  for (const expected of [
    'Pre-production sample approved with open sign-off items',
    'Open sign-off item: colour (not OK)',
    'Sign-off, round 1',
    'NOT OK',
    'Colour approval (1 colour)',
    'Approved: round 1, option B (Dye house 1)',
    '0.6 / 0.9',
  ]) {
    assert.ok(text.includes(expected), `PDF should include "${expected}"`);
  }
});
