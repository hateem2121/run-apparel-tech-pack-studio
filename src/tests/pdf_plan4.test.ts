import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComplianceProfileSchema } from '../domain/complianceSchemas.ts';
import { createSampleRound } from '../domain/sampleEngine.ts';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine.ts';
import {
  buildTypedDocumentLayoutModel,
  captureConsistentExportSource,
  renderTechPackPdfDocument,
} from '../domain/pdfPublishingEngine.ts';
import { validateTechPackProject } from '../domain/validationEngine.ts';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas.ts';
import { buildPdfReadingCopy } from '../services/pdfReadingCopy.ts';
import { STEPS } from '../ui/copy/terms.ts';
import { SqliteTechPackStore } from '../server/sqliteRepository.ts';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService.ts';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction.ts';
import { AccountSessionService } from '../server/securityService.ts';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService.ts';

async function extractPdfPageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items
      .map(item => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ');
    pages.push(text);
  }
  await (doc as { destroy?: () => Promise<void> }).destroy?.();
  return pages;
}

test('Plan 4: submitted factory PDF prints SUB #N beside Rev on every page, cover, and reading copy', async () => {
  const project = createFictionalDemoProjectFixture(
    'basic_knit_tshirt',
    'usr_cust_alpha_01',
    'org_customer_alpha',
    '2026-12-11T10:00:00.000Z',
  );
  const subRecord = {
    id: 'sub_plan4_test_02',
    projectId: project.id,
    submittedRevision: project.revisionNumber,
    submittedByUserId: 'usr_cust_alpha_01',
    submittedByName: 'Elena Vance',
    submittedAt: '2026-12-11T10:05:00.000Z',
    customerNotes: 'Round 2 fit check',
    reviewStatus: 'pending_staff_review' as const,
    immutablePayloadJson: JSON.stringify(project),
    feedbackEntries: [],
  };

  const captured = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [subRecord],
    sourceType: 'submitted_snapshot',
    sourceReferenceId: subRecord.id,
    explicitSubmissionState: 'submitted_awaiting_review',
    submissionSequence: 2,
  });

  const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
  const rendered = await renderTechPackPdfDocument(captured, config, 'Elena Vance');
  assert.equal(rendered.layoutModel.submissionSequence, 2);
  assert.ok(rendered.pageCount >= 3, `expected multi-page PDF, got ${rendered.pageCount}`);

  const pageTexts = await extractPdfPageTexts(rendered.pdfBytes);
  assert.equal(pageTexts.length, rendered.pageCount);
  for (const [idx, text] of pageTexts.entries()) {
    assert.match(text, /REV:\s*Rev 1\.0.*?\(#1\)\s*·\s*SUB #2/, `page ${idx + 1} missing SUB #2 beside Rev`);
  }

  const readingHtml = buildPdfReadingCopy(rendered.layoutModel, true, 'auto', false, false);
  assert.match(readingHtml, /Submission #2/);
});

test('Plan 4: unsubmitted live draft PDF never prints a submission number', async () => {
  const project = createFictionalDemoProjectFixture(
    'basic_knit_tshirt',
    'usr_cust_alpha_01',
    'org_customer_alpha',
    '2026-12-11T10:00:00.000Z',
  );
  const captured = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [],
    sourceType: 'live_draft',
  });
  const config = createDefaultPdfConfigurationForPreset('compact_sample_room');
  const rendered = await renderTechPackPdfDocument(captured, config, 'Elena Vance');
  assert.equal(rendered.layoutModel.submissionSequence, null);
  const pageTexts = await extractPdfPageTexts(rendered.pdfBytes);
  for (const [idx, text] of pageTexts.entries()) {
    assert.doesNotMatch(text, /SUB #\d+/, `live draft page ${idx + 1} must not invent a submission number`);
  }
});

test('Plan 4: PDF Table of Contents visibly prints all seven shared STEPS names', async () => {
  const project = createFictionalDemoProjectFixture(
    'basic_knit_tshirt',
    'usr_cust_alpha_01',
    'org_customer_alpha',
    '2026-12-11T10:00:00.000Z',
  );
  // Enable compliance & samples so every single one of the 7 steps appears in the full PDF TOC
  project.compliance = ComplianceProfileSchema.parse({ targetMarkets: ['EU'] });
  project.sampleRounds = [
    createSampleRound(
      project,
      { stage: 'proto', sizeCode: 'M' },
      'usr_cust_alpha_01',
      '2026-12-11T10:00:00.000Z',
    ),
  ];
  const captured = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [],
    sourceType: 'live_draft',
  });
  const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
  config.includeTableOfContents = true;
  const layout = buildTypedDocumentLayoutModel(captured, config, 'Elena Vance');
  const rendered = await renderTechPackPdfDocument(captured, config, 'Elena Vance');
  const pageTexts = await extractPdfPageTexts(rendered.pdfBytes);
  const tocPagesCount = rendered.pageSummaries.filter(ps => ps.sectionIds.includes('cover')).length;
  const tocText = pageTexts.slice(0, Math.max(1, tocPagesCount)).join(' ');

  for (const step of STEPS) {
    assert.ok(
      layout.sections.some(sec => sec.stepName === step.name),
      `layoutModel missing stepName "${step.name}"`,
    );
    assert.ok(
      tocText.includes(step.name),
      `PDF Table of Contents missing shared step name "${step.name}"`,
    );
  }
});

test('Plan 4: submitted PDF from SubmissionWorkflowService and publishProjectPdf both stamp SUB #2 on every page', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'techpack-pdf-plan4-'));
  const store = new SqliteTechPackStore(path.join(dataDir, 'p4.sqlite'));
  const r2 = new EphemeralFilesystemR2Driver(path.join(dataDir, 'r2'));
  const accountService = new AccountSessionService(store.driver, {
    env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
  });
  const workflow = new SubmissionWorkflowService(store, r2, accountService);
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const created = await store.createProject(actor, {
      styleCode: 'P4-SUB-01',
      styleName: 'Plan 4 Submission Hoodie',
      categoryId: 'hoodies_sweatshirts',
    });
    const project = 'project' in created ? (created as { project: typeof created }).project : created;

    // Submission #1 (fast, no PDF needed)
    await workflow.createSubmission(actor, project.id, {
      expectedRevision: project.revisionNumber,
      confirmedByUser: true,
      includeSubmissionPdf: false,
      idempotencyKey: 'p4-sub-1',
    });

    // Submission #2 WITH immutable PDF
    const res2 = await workflow.createSubmission(actor, project.id, {
      expectedRevision: project.revisionNumber,
      confirmedByUser: true,
      includeSubmissionPdf: true,
      idempotencyKey: 'p4-sub-2',
    });
    assert.equal(res2.submission.submissionSequence, 2);

    const downloaded = await workflow.downloadSubmittedPdf(actor, res2.submission.id);
    const immutablePages = await extractPdfPageTexts(downloaded.pdfBytes);
    assert.ok(immutablePages.length >= 2);
    for (const [idx, text] of immutablePages.entries()) {
      assert.match(text, /SUB #2/, `immutable submitted PDF page ${idx + 1} missing SUB #2`);
    }

    // Re-exporting that submitted snapshot via publishProjectTechPackPdf also stamps SUB #2
    const published = await store.publishProjectTechPackPdf(actor, project.id, {
      sourceType: 'submitted_snapshot',
      sourceReferenceId: res2.submission.id,
      configuration: createDefaultPdfConfigurationForPreset('compact_sample_room'),
      recordAuditEvent: false,
    });
    const pubPages = await extractPdfPageTexts(published.rendered.pdfBytes);
    assert.ok(pubPages.length >= 2);
    for (const [idx, text] of pubPages.entries()) {
      assert.match(text, /SUB #2/, `re-exported submitted PDF page ${idx + 1} missing SUB #2`);
    }
  } finally {
    (store.driver as { close?: () => void }).close?.();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Plan 4: layoutModel categorizes warnings and reconciles warningSummary with validateTechPackProject', () => {
  const project = createFictionalDemoProjectFixture(
    'basic_knit_tshirt',
    'usr_cust_alpha_01',
    'org_customer_alpha',
    '2026-12-11T10:00:00.000Z',
  );
  const validationReport = validateTechPackProject(project);
  const captured = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [],
    sourceType: 'live_draft',
  });
  const config = createDefaultPdfConfigurationForPreset('compact_sample_room');
  const layout = buildTypedDocumentLayoutModel(captured, config, 'Elena Vance');

  assert.equal(layout.warningSummary.validationErrors, validationReport.counts.errors);
  assert.equal(layout.warningSummary.validationWarnings, validationReport.counts.warnings);
  assert.equal(
    layout.warningSummary.pdfGaps,
    layout.warningSummary.missingSections + layout.warningSummary.brokenLinks,
  );
  assert.equal(
    layout.warningSummary.total,
    layout.warningSummary.validationErrors +
      layout.warningSummary.validationWarnings +
      layout.warningSummary.pdfGaps,
  );
  assert.equal(layout.warningSummary.total, layout.warnings.length);

  for (const warning of layout.warnings) {
    assert.ok(
      ['validation_error', 'validation_warning', 'missing_section', 'broken_link'].includes(
        warning.category,
      ),
      `unexpected warning category: ${warning.category}`,
    );
  }
});
