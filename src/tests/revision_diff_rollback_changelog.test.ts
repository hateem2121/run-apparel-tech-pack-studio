import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine.ts';
import {
  createDefaultPdfConfigurationForPreset,
  PdfDocumentConfigurationSchema,
} from '../domain/pdfPublishingSchemas.ts';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction.ts';
import { AccountSessionService } from '../server/securityService.ts';
import { SqliteTechPackStore } from '../server/sqliteRepository.ts';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService.ts';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService.ts';
import { fleschKincaidGrade } from '../ui/copy/readingLevel.ts';
import { CHECK_SEND, COMPARE_VIEW, PDF_STUDIO } from '../ui/copy/terms.ts';

async function extractPdfPageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ');
    pages.push(text);
  }
  await (doc as { destroy?: () => Promise<void> }).destroy?.();
  return pages;
}

function createHarness() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'techpack-rev-diff-'));
  const store = new SqliteTechPackStore(path.join(dataDir, 'test.sqlite'));
  const r2 = new EphemeralFilesystemR2Driver(path.join(dataDir, 'r2'));
  const accountService = new AccountSessionService(store.driver, {
    env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
  });
  const workflow = new SubmissionWorkflowService(store, r2, accountService);
  return {
    store,
    workflow,
    cleanup: () => {
      (store.driver as { close?: () => void }).close?.();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

test('PdfDocumentConfigurationSchema defaults includeAutomatedChangelog to false so existing presets do not regress', () => {
  const compact = createDefaultPdfConfigurationForPreset('compact_sample_room');
  assert.equal(compact.includeAutomatedChangelog, false);
  assert.equal(compact.changelogBaselineRef, undefined);

  const parsed = PdfDocumentConfigurationSchema.parse({
    sections: compact.sections,
  });
  assert.equal(parsed.includeAutomatedChangelog, false);
  assert.equal(parsed.changelogBaselineRef, undefined);
});

test('compareProjectVersions diffs draft vs saved revision, revision vs submission, and enforces actor authorization', async () => {
  const h = createHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custB = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.staff_engineer;

    const fixture = createFictionalDemoProjectFixture(
      'basic_knit_tshirt',
      custA.userId,
      custA.organizationId,
      '2026-12-20T08:00:00.000Z',
    );
    const created = await h.store.createProject(custA, {
      styleCode: 'REVDIFF-01',
      styleName: 'Trail Hoodie V1',
      categoryId: 'hoodies_sweatshirts',
    });
    const baseProj = 'project' in created ? (created as { project: typeof fixture }).project : created;

    // Save Revision #2 with initial POM value in cm
    const pom = fixture.pointsOfMeasure[0];
    assert.ok(pom, 'fixture must include a POM');
    const rev1Project = await h.store.updateProject(custA, {
      project: {
        ...baseProj,
        pointsOfMeasure: [
          {
            ...pom,
            pomCode: 'A1',
            name: 'Chest width',
            unit: 'cm',
            gradingMethod: 'not_applicable',
            gradedValues: {},
            manualSizeOverrides: {},
            baseSizeValue: { ...pom.baseSizeValue, value: 54 },
          },
        ],
      },
      expectedUpdatedAt: baseProj.updatedAt,
      saveRevisionSnapshot: true,
      changeSummary: 'Proto 1 baseline',
    });
    const revisions = await h.store.listRevisionSummaries(custA, baseProj.id);
    const baselineRev = revisions.find((r) => r.revisionNumber === rev1Project.revisionNumber) ?? revisions[0];
    assert.ok(baselineRev, 'expected saved revision snapshot');

    // Update working draft without saving a new revision or submission (edit POM + unit mismatch)
    const draftUpdated = await h.store.updateProject(custA, {
      project: {
        ...rev1Project,
        style: { ...rev1Project.style, styleName: 'Trail Hoodie V2' },
        pointsOfMeasure: [
          {
            ...rev1Project.pointsOfMeasure[0],
            unit: 'in',
            baseSizeValue: { ...rev1Project.pointsOfMeasure[0].baseSizeValue, value: 22 },
          },
        ],
      },
      expectedUpdatedAt: rev1Project.updatedAt,
      saveRevisionSnapshot: false,
    });

    // 1. Compare saved revision against working draft (0 submissions!)
    const diff = await h.workflow.compareProjectVersions(custA, baseProj.id, `revision:${baselineRev.id}`, 'draft');
    assert.equal(diff.isIdenticalTechnicalContent, false);
    assert.ok(diff.summaryCounts.totalChanges >= 2);
    assert.equal(
      diff.changes.some((c) => Boolean(c.unitMismatchWarning)),
      true,
      'expected unit mismatch warning between cm and in',
    );

    // 2. Rollback preview direction: draft -> revision:<id>
    const rollbackDiff = await h.workflow.compareProjectVersions(
      custA,
      baseProj.id,
      'draft',
      `revision:${baselineRev.id}`,
    );
    const styleNameChange = rollbackDiff.changes.find((c) => c.fieldPath === 'style.styleName');
    assert.equal(styleNameChange?.previousValue, 'Trail Hoodie V2');
    assert.equal(styleNameChange?.currentValue, 'Trail Hoodie V1');

    // 3. Cross-tenant customer B is rejected
    await assert.rejects(
      () => h.workflow.compareProjectVersions(custB, baseProj.id, `revision:${baselineRev.id}`, 'draft'),
      AuthorizationError,
    );

    // 4. External staff is rejected from comparing private working draft or private revisions
    await assert.rejects(
      () => h.workflow.compareProjectVersions(staff, baseProj.id, `revision:${baselineRev.id}`, 'draft'),
      AuthorizationError,
    );

    // 5. After creating a submission, customer can compare revision vs submission, and identical draft vs submission reports 0 changes
    const sub1 = await h.workflow.createSubmission(custA, baseProj.id, {
      expectedRevision: draftUpdated.revisionNumber,
      confirmedByUser: true,
      includeSubmissionPdf: false,
      idempotencyKey: 'revdiff-sub-1',
    });
    const revVsSub = await h.workflow.compareProjectVersions(
      custA,
      baseProj.id,
      `revision:${baselineRev.id}`,
      `submission:${sub1.submission.id}`,
    );
    assert.ok(revVsSub.summaryCounts.totalChanges >= 2);

    const draftVsSub = await h.workflow.compareProjectVersions(
      custA,
      baseProj.id,
      'draft',
      `submission:${sub1.submission.id}`,
    );
    assert.equal(draftVsSub.isIdenticalTechnicalContent, true);
    assert.equal(draftVsSub.summaryCounts.totalChanges, 0);
  } finally {
    h.cleanup();
  }
});

test('publishProjectTechPackPdf renders structured automated changelog in SEC-M with unit warnings and identical-state message', async () => {
  const h = createHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const fixture = createFictionalDemoProjectFixture(
      'basic_knit_tshirt',
      custA.userId,
      custA.organizationId,
      '2026-12-20T08:00:00.000Z',
    );
    const created = await h.store.createProject(custA, {
      styleCode: 'PDFCHG-01',
      styleName: 'Changelog Hoodie V1',
      categoryId: 'hoodies_sweatshirts',
    });
    const baseProj = 'project' in created ? (created as { project: typeof fixture }).project : created;

    const pom = fixture.pointsOfMeasure[0];
    const savedRevProject = await h.store.updateProject(custA, {
      project: {
        ...baseProj,
        pointsOfMeasure: [
          {
            ...pom,
            pomCode: 'A1',
            name: 'Chest width',
            unit: 'cm',
            gradingMethod: 'not_applicable',
            gradedValues: {},
            manualSizeOverrides: {},
            baseSizeValue: { ...pom.baseSizeValue, value: 54 },
          },
        ],
      },
      expectedUpdatedAt: baseProj.updatedAt,
      saveRevisionSnapshot: true,
      changeSummary: 'Initial factory pack',
    });
    const revisions = await h.store.listRevisionSummaries(custA, baseProj.id);
    const revId = (revisions.find((r) => r.revisionNumber === savedRevProject.revisionNumber) ?? revisions[0]).id;

    // Case 1: Identical baseline and working draft -> SEC-M states no technical fields changed
    const configIdentical = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack', {
      includeAutomatedChangelog: true,
      changelogBaselineRef: `revision:${revId}`,
    });
    const identicalPdf = await h.store.publishProjectTechPackPdf(custA, baseProj.id, {
      sourceType: 'live_draft',
      configuration: configIdentical,
      recordAuditEvent: false,
    });
    const identicalText = (await extractPdfPageTexts(identicalPdf.rendered.pdfBytes)).join('\n');
    assert.match(identicalText, /Automated Technical Changelog/);
    assert.match(identicalText, /No technical fields changed/);

    // Case 2: Modify POM value and unit -> SEC-M renders structured changelog table + unit mismatch warning
    await h.store.updateProject(custA, {
      project: {
        ...savedRevProject,
        style: { ...savedRevProject.style, styleName: 'Changelog Hoodie V2' },
        pointsOfMeasure: [
          {
            ...savedRevProject.pointsOfMeasure[0],
            unit: 'in',
            baseSizeValue: { ...savedRevProject.pointsOfMeasure[0].baseSizeValue, value: 21.5 },
          },
        ],
      },
      expectedUpdatedAt: savedRevProject.updatedAt,
      saveRevisionSnapshot: false,
    });

    const changedPdf = await h.store.publishProjectTechPackPdf(custA, baseProj.id, {
      sourceType: 'live_draft',
      configuration: configIdentical,
      recordAuditEvent: false,
    });
    const changedText = (await extractPdfPageTexts(changedPdf.rendered.pdfBytes)).join('\n');
    assert.match(changedText, /Automated Technical Changelog/);
    assert.match(changedText, /Unit Mismatch Warning/);
    assert.match(changedText, /54 cm/);
    assert.match(changedText, /21\.5 in/);
    assert.match(changedText, /Changelog Hoodie V1/);
    assert.match(changedText, /Changelog Hoodie V2/);
  } finally {
    h.cleanup();
  }
});

test('new plain-English copy in COMPARE_VIEW, CHECK_SEND, and PDF_STUDIO meets readability guardrails', () => {
  const helpTexts = [
    COMPARE_VIEW.help,
    COMPARE_VIEW.chooseTwo,
    COMPARE_VIEW.noChanges,
    PDF_STUDIO.changelogHelp,
    PDF_STUDIO.changelogNoBaselines,
    CHECK_SEND.restorePreviewFailed,
    CHECK_SEND.restorePreviewNoChanges,
  ];
  for (const text of helpTexts) {
    assert.ok(
      fleschKincaidGrade(text) <= 6.5,
      `Help text too complex (grade ${fleschKincaidGrade(text).toFixed(1)}): "${text}"`,
    );
  }
});
