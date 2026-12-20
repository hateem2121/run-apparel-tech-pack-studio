import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { migrateProjectSchema, type TechPackProject } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import {
  EphemeralFilesystemR2Driver,
  type ID1CompatibleSqlDriver,
  type ID1PreparedStatement,
} from '../server/cloudStorageAbstraction';
import { AccountSessionService, SESSION_COOKIE_NAME } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES, identityAccessService } from '../services/authService';
import type { ActorIdentity, ProjectListEntry, ProjectListFilter } from '../services/contracts';

interface RecordedQuery {
  sql: string;
  boundValues: unknown[];
}

function instrumentDriver(driver: ID1CompatibleSqlDriver) {
  const queries: RecordedQuery[] = [];
  const originalPrepare = driver.prepare.bind(driver);

  const wrapStatement = (stmt: ID1PreparedStatement): ID1PreparedStatement => ({
    get sql() {
      return stmt.sql;
    },
    get boundValues() {
      return stmt.boundValues;
    },
    bind(...values) {
      return wrapStatement(stmt.bind(...values));
    },
    async all<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.all<T>();
    },
    async first<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.first<T>();
    },
    async run() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.run();
    },
    allSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.allSync<T>();
    },
    firstSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.firstSync<T>();
    },
    runSync() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.runSync();
    },
  });

  driver.prepare = (sql: string) => wrapStatement(originalPrepare(sql));

  return {
    queries,
    reset() {
      queries.length = 0;
    },
  };
}

function createHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-proj-list-perf-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const store = new SqliteTechPackStore(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
    ADMIN_BOOTSTRAP_TOKEN: 'perf-bootstrap-secret-2026',
  };
  const accountService = new AccountSessionService(store.driver, { env });
  const assetService = new ProjectAssetStorageService(store.driver, r2Driver, store);
  const workflowService = new SubmissionWorkflowService(store, r2Driver, accountService);
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService,
    assetService,
    workflowService,
    env,
  });

  return {
    tmpDir,
    store,
    r2Driver,
    accountService,
    assetService,
    workflowService,
    app,
    cleanup() {
      store.driver.close?.();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function startServer(app: ReturnType<typeof createTechPackExpressApp>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

/**
 * Reference implementation matching the pre-optimization behavior:
 * full scan of `projects`, per-project latest submission lookup, and per-project `listProjectSubmissions`.
 */
async function legacyListSummaryReference(
  store: SqliteTechPackStore,
  workflowService: SubmissionWorkflowService,
  actor: ActorIdentity,
  filter?: ProjectListFilter,
): Promise<ProjectListEntry[]> {
  const rows = await store.driver
    .prepare('SELECT id, payload_json FROM projects ORDER BY updated_at DESC')
    .all<{ id: string; payload_json: string }>();

  const accessibleProjects: TechPackProject[] = [];
  for (const row of rows) {
    let project = migrateProjectSchema(JSON.parse(row.payload_json));
    const canReadDraft = identityAccessService.canReadWorkingDraft(actor, project);
    const latestSub =
      !canReadDraft && identityAccessService.canReadProject(actor, project, true)
        ? ((await store.driver
            .prepare(
              `SELECT id, submitted_revision, review_status, immutable_payload_json
               FROM submissions
               WHERE project_id = ?
               ORDER BY submitted_at DESC
               LIMIT 1`,
            )
            .bind(project.id)
            .first<{
              id: string;
              submitted_revision: number;
              review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
              immutable_payload_json: string;
            }>()) ?? null)
        : null;

    if (!identityAccessService.canReadProject(actor, project, latestSub !== null)) {
      continue;
    }

    if (!canReadDraft) {
      if (!latestSub) continue;
      const submittedSnapshot = migrateProjectSchema(JSON.parse(latestSub.immutable_payload_json));
      const workingComments = project.factoryComments ?? [];
      project = {
        ...submittedSnapshot,
        lifecycleState: latestSub.review_status === 'pending_staff_review' ? 'submitted' : 'reviewed',
      };
      if (actor.role === 'factory') {
        project = {
          ...project,
          factoryComments: workingComments.filter((comment) => comment.factoryOrganizationId === actor.organizationId),
          sharedWithFactoryOrganizationIds: undefined,
        };
      }
    }

    if (filter) {
      if (filter.lifecycleState === 'all_active' && project.lifecycleState === 'archived') continue;
      if (
        filter.lifecycleState &&
        filter.lifecycleState !== 'all' &&
        filter.lifecycleState !== 'all_active' &&
        project.lifecycleState !== filter.lifecycleState
      ) {
        continue;
      }
      if (filter.categoryId && filter.categoryId !== 'all' && project.style.categoryId !== filter.categoryId) {
        continue;
      }
      if (filter.folder && filter.folder !== 'all' && project.organization.folder !== filter.folder) {
        continue;
      }
      if (filter.onlyFavorites && !project.organization.isFavorite) {
        continue;
      }
      if (filter.searchQuery && filter.searchQuery.trim().length > 0) {
        const q = filter.searchQuery.trim().toLowerCase();
        const hay = [
          project.style.styleCode,
          project.style.styleName,
          project.style.seasonOrCollection,
          project.style.customerReference,
          project.organization.folder,
          ...project.organization.tags,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
    }

    accessibleProjects.push(project);
  }

  const sortBy = filter?.sortBy ?? 'updated_desc';
  accessibleProjects.sort((a, b) => {
    if (sortBy === 'updated_asc') return a.updatedAt.localeCompare(b.updatedAt);
    if (sortBy === 'name_asc') return a.style.styleName.localeCompare(b.style.styleName);
    if (sortBy === 'code_asc') return a.style.styleCode.localeCompare(b.style.styleCode);
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  const entries: ProjectListEntry[] = [];
  for (const project of accessibleProjects) {
    const { id, organizationId, lifecycleState, revisionLabel, updatedAt } = project;
    const { styleCode, styleName, categoryId, customCategoryName, seasonOrCollection, productSummary } = project.style;
    const { folder, tags, isFavorite } = project.organization;
    const { errors, verifiedMeasurements, totalMeasurements } = validateTechPackProject(project).counts;
    const [latest] = await workflowService.listProjectSubmissions(actor, id);
    entries.push({
      id,
      organizationId,
      lifecycleState,
      revisionLabel,
      updatedAt,
      style: { styleCode, styleName, categoryId, customCategoryName, seasonOrCollection, productSummary },
      organization: { folder, tags, isFavorite },
      counts: { errors, verifiedMeasurements, totalMeasurements },
      ...(latest ? { latestSubmission: { state: latest.submissionState, submittedAt: latest.submittedAt } } : {}),
    });
  }

  return entries;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

test('1. Migration 0013 creates composite indexes on projects and submissions', () => {
  const h = createHarness();
  try {
    const indexRows = h.store.driver
      .prepare(
        `SELECT name, tbl_name, sql
         FROM sqlite_master
         WHERE type = 'index'
           AND name IN ('idx_projects_org_updated', 'idx_submissions_project_submitted')
         ORDER BY name ASC`,
      )
      .allSync<{ name: string; tbl_name: string; sql: string }>();

    assert.equal(indexRows.length, 2, 'Both composite indexes from migration 0013 must exist');
    assert.equal(indexRows[0].name, 'idx_projects_org_updated');
    assert.equal(indexRows[0].tbl_name, 'projects');
    assert.match(indexRows[0].sql, /organization_id\s*,\s*updated_at\s+DESC/i);

    assert.equal(indexRows[1].name, 'idx_submissions_project_submitted');
    assert.equal(indexRows[1].tbl_name, 'submissions');
    assert.match(indexRows[1].sql, /project_id\s*,\s*submitted_at\s+DESC/i);

    // Verify customer query uses the composite org+updated index in SQLite query plan
    const plan = h.store.driver
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT p.id, p.organization_id, p.payload_json
         FROM projects p
         WHERE p.organization_id = ?
         ORDER BY p.updated_at DESC`,
      )
      .bind('org_customer_alpha')
      .allSync<{ detail: string }>();
    assert.ok(
      plan.some((row) => row.detail.includes('idx_projects_org_updated')),
      `Expected query plan to use idx_projects_org_updated, got: ${plan.map((r) => r.detail).join(' | ')}`,
    );
  } finally {
    h.cleanup();
  }
});

test('2. Bounded SQL query counts across customer, staff, admin, and factory roles with 25+ projects', async () => {
  const h = createHarness();
  const srv = await startServer(h.app);
  try {
    const custAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custBeta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const now = new Date().toISOString();

    h.store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_perf', 'Perf Factory', 'org-factory-perf', 'factory', 'active', '${now}', '${now}')`,
    );

    const factoryActor: ActorIdentity = {
      userId: 'usr_factory_perf',
      displayName: 'Factory Perf QA',
      email: 'factory-perf@example.test',
      role: 'factory',
      organizationId: 'org_factory_perf',
      organizationName: 'Perf Factory',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };

    // Seed 25 projects for customer_alpha (20 submitted with 2 submissions each, 5 unsubmitted drafts)
    // plus 10 projects for customer_beta (5 submitted, 5 unsubmitted)
    // plus 3 internal staff projects
    const sharedProjectIds: string[] = [];
    for (let i = 0; i < 25; i++) {
      const p = await h.store.createProject(custAlpha, {
        styleCode: `ALPHA-${String(i).padStart(3, '0')}`,
        styleName: `Alpha Style ${i}`,
        categoryId: i % 2 === 0 ? 'tshirts_polos' : 'jackets_outerwear',
        folder: i % 3 === 0 ? 'AW26' : 'SS26',
      });
      if (i < 20) {
        if (i < 2) {
          await h.workflowService.createSubmission(custAlpha, p.id, {
            confirmedByUser: true,
            title: `Sub 1 for ${i}`,
            customerNotes: 'Initial',
          });
          await h.workflowService.createSubmission(custAlpha, p.id, {
            confirmedByUser: true,
            title: `Sub 2 for ${i}`,
            customerNotes: 'Revised',
          });
        } else {
          await h.workflowService.createSubmission(custAlpha, p.id, {
            confirmedByUser: true,
            title: `Initial ${i}`,
            customerNotes: `Initial ${i}`,
            includeSubmissionPdf: false,
          });
          await h.workflowService.createSubmission(custAlpha, p.id, {
            confirmedByUser: true,
            title: `Revised ${i}`,
            customerNotes: `Revised ${i}`,
            includeSubmissionPdf: false,
          });
        }
        if (i < 10) {
          await h.store.setFactorySharing(staff, p.id, ['org_factory_perf']);
          sharedProjectIds.push(p.id);
        }
      }
    }

    for (let i = 0; i < 10; i++) {
      const p = await h.store.createProject(custBeta, {
        styleCode: `BETA-${String(i).padStart(3, '0')}`,
        styleName: `Beta Style ${i}`,
        categoryId: 'shorts_trousers_leggings',
        folder: 'Beta Collection',
      });
      if (i < 5) {
        await h.workflowService.createSubmission(custBeta, p.id, {
          confirmedByUser: true,
          title: `Beta review ${i}`,
          customerNotes: `Beta review ${i}`,
          includeSubmissionPdf: false,
        });
      }
    }

    for (let i = 0; i < 3; i++) {
      await h.store.createProject(staff, {
        styleCode: `INT-${String(i).padStart(3, '0')}`,
        styleName: `Internal Staff Style ${i}`,
        categoryId: 'hoodies_sweatshirts',
      });
    }

    const recorder = instrumentDriver(h.store.driver);

    // 1. Customer actor: MUST execute exactly 2 SQL statements (1 projects + 1 batched submissions)
    recorder.reset();
    const custRes = await fetch(`${srv.baseUrl}/api/v1/projects?view=summary`, {
      headers: { 'x-dev-actor-fixture': 'customer_alpha' },
    });
    assert.equal(custRes.status, 200);
    const custBody = (await custRes.json()) as { projects: ProjectListEntry[] };
    assert.equal(custBody.projects.length, 25);
    assert.equal(
      recorder.queries.length,
      2,
      `Customer GET /api/v1/projects?view=summary must execute exactly 2 SQL statements, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );
    assert.ok(
      recorder.queries[0].sql.includes('p.organization_id = ?'),
      'Customer query must scope projects by organization_id in SQL',
    );
    assert.ok(
      custBody.projects.every((p) => p.organizationId === custAlpha.organizationId),
      'Customer must only see projects in their own organization',
    );
    assert.equal(
      custBody.projects.filter((p) => p.latestSubmission !== undefined).length,
      20,
      'All 20 submitted customer projects must include latestSubmission',
    );

    // 2. Staff actor: MUST execute at most 3 SQL statements regardless of 25 external submitted projects
    recorder.reset();
    const staffRes = await fetch(`${srv.baseUrl}/api/v1/projects?view=summary`, {
      headers: { 'x-dev-actor-fixture': 'run_staff' },
    });
    assert.equal(staffRes.status, 200);
    const staffBody = (await staffRes.json()) as { projects: ProjectListEntry[] };
    // 3 internal + 20 alpha submitted + 5 beta submitted = 28 (zero unsubmitted external drafts!)
    assert.equal(staffBody.projects.length, 28);
    assert.ok(
      recorder.queries.length <= 3,
      `Staff GET /api/v1/projects?view=summary must execute at most 3 SQL statements, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );

    // 3. Admin actor: MUST execute at most 3 SQL statements
    recorder.reset();
    const adminRes = await fetch(`${srv.baseUrl}/api/v1/projects?view=summary`, {
      headers: { 'x-dev-actor-fixture': 'run_admin' },
    });
    assert.equal(adminRes.status, 200);
    const adminBody = (await adminRes.json()) as { projects: ProjectListEntry[] };
    assert.equal(adminBody.projects.length, 28);
    assert.ok(
      recorder.queries.length <= 3,
      `Admin GET /api/v1/projects?view=summary must execute at most 3 SQL statements, got ${recorder.queries.length}`,
    );

    // 4. Factory actor: zero submission-summary queries, latestSubmission omitted from every entry
    recorder.reset();
    const factorySummaryMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(
      factoryActor,
      sharedProjectIds,
    );
    assert.equal(factorySummaryMap.size, 0);
    assert.equal(recorder.queries.length, 0, 'Factory summary lookup must execute 0 SQL queries');

    // Empty projectIds also executes 0 SQL queries
    const emptyMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(custAlpha, []);
    assert.equal(emptyMap.size, 0);
    assert.equal(recorder.queries.length, 0, 'Empty projectIds summary lookup must execute 0 SQL queries');

    // Full factory listProjects executes only 2 SQL queries (projects + batched immutable snapshots)
    recorder.reset();
    const factoryProjects = await h.store.listProjects(factoryActor);
    assert.equal(factoryProjects.length, 10);
    assert.equal(recorder.queries.length, 2, 'Factory listProjects must execute 2 SQL queries');

    // Also verify factory over HTTP via session cookie has no submission_records_meta query and omits latestSubmission
    const invite = await h.accountService.createInvitation(DEV_FIXTURE_IDENTITIES.run_admin, {
      email: 'factory-http@example.test',
      role: 'factory',
      organizationId: 'org_factory_perf',
      organizationName: 'Perf Factory',
    });
    const login = await h.accountService.acceptInvitation({
      rawToken: invite.rawToken,
      displayName: 'Factory HTTP User',
      password: 'FactoryPassword!2026',
    });
    recorder.reset();
    const factoryHttpRes = await fetch(`${srv.baseUrl}/api/v1/projects?view=summary`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${login.rawSessionToken}` },
    });
    assert.equal(factoryHttpRes.status, 200);
    const factoryHttpBody = (await factoryHttpRes.json()) as { projects: ProjectListEntry[] };
    assert.equal(factoryHttpBody.projects.length, 10);
    assert.ok(
      factoryHttpBody.projects.every((p) => p.latestSubmission === undefined),
      'Factory summary entries must omit latestSubmission',
    );
    assert.ok(
      !recorder.queries.some((q) => q.sql.includes('submission_records_meta')),
      'Factory summary request must not run submission_records_meta summary query',
    );
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('3. Exact field-for-field parity across roles, filters, sorts, snapshot divergence, legacy submissions, and >500 chunking', async () => {
  const h = createHarness();
  try {
    const custAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custBeta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const admin = DEV_FIXTURE_IDENTITIES.run_admin;
    const now = new Date().toISOString();

    h.store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_parity', 'Parity Factory', 'org-factory-parity', 'factory', 'active', '${now}', '${now}')`,
    );
    const factory: ActorIdentity = {
      userId: 'usr_factory_parity',
      displayName: 'Parity Factory QA',
      email: 'parity-factory@example.test',
      role: 'factory',
      organizationId: 'org_factory_parity',
      organizationName: 'Parity Factory',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };

    // Project 1: Alpha active favorite, submitted via workflow, then working draft modified (divergent from snapshot)
    const p1 = await h.store.createProject(custAlpha, {
      styleCode: 'PAR-001',
      styleName: 'Zebra Windbreaker',
      categoryId: 'jackets_outerwear',
      folder: 'Outerwear FW26',
    });
    await h.store.setProjectFavorite(custAlpha, p1.id, true);
    await h.workflowService.createSubmission(custAlpha, p1.id, {
      confirmedByUser: true,
      title: 'Initial Snapshot',
      customerNotes: 'Original snapshot',
    });
    // Diverge working draft after submission: change folder, unfavorite, rename style
    const p1Current = await h.store.getProjectById(custAlpha, p1.id);
    await h.store.updateProject(custAlpha, {
      project: {
        ...p1Current,
        style: { ...p1Current.style, styleName: 'Zebra Windbreaker EDITED DRAFT' },
        organization: { ...p1Current.organization, folder: 'Edited Draft Folder', isFavorite: false },
      },
    });
    await h.store.setFactorySharing(staff, p1.id, ['org_factory_parity']);
    await h.store.addFactoryAccountComment(factory, p1.id, { about: 'General', text: 'Factory note 1' });

    // Project 2: Alpha archived project
    const p2 = await h.store.createProject(custAlpha, {
      styleCode: 'PAR-002',
      styleName: 'Alpha Tee Archived',
      categoryId: 'tshirts_polos',
      folder: 'Basics',
    });
    await h.store.archiveProject(custAlpha, p2.id);

    // Project 3: Alpha legacy submission WITHOUT submission_records_meta row (review_status = 'accepted')
    const p3 = await h.store.createProject(custAlpha, {
      styleCode: 'PAR-003',
      styleName: 'Legacy Accepted Polo',
      categoryId: 'tshirts_polos',
      folder: 'Legacy',
    });
    await h.workflowService.createSubmission(custAlpha, p3.id, {
      confirmedByUser: true,
      title: 'Legacy submission',
      customerNotes: 'Legacy submission',
      includeSubmissionPdf: false,
    });
    h.store.driver.prepare(`DELETE FROM submission_records_meta WHERE project_id = ?`).bind(p3.id).runSync();
    h.store.driver
      .prepare(`UPDATE submissions SET review_status = 'accepted' WHERE project_id = ?`)
      .bind(p3.id)
      .runSync();

    // Project 4: Beta legacy submission WITHOUT submission_records_meta row (review_status = 'revision_requested')
    const p4 = await h.store.createProject(custBeta, {
      styleCode: 'PAR-004',
      styleName: 'Beta Legacy Revision Trouser',
      categoryId: 'shorts_trousers_leggings',
      folder: 'Beta Legacy',
    });
    await h.workflowService.createSubmission(custBeta, p4.id, {
      confirmedByUser: true,
      title: 'Legacy beta submission',
      customerNotes: 'Legacy beta submission',
      includeSubmissionPdf: false,
    });
    h.store.driver.prepare(`DELETE FROM submission_records_meta WHERE project_id = ?`).bind(p4.id).runSync();
    h.store.driver
      .prepare(`UPDATE submissions SET review_status = 'revision_requested' WHERE project_id = ?`)
      .bind(p4.id)
      .runSync();

    // Project 5: Beta unsubmitted draft (must never appear for staff/admin/factory/alpha)
    await h.store.createProject(custBeta, {
      styleCode: 'PAR-005',
      styleName: 'Beta Secret Unsubmitted Draft',
      categoryId: 'tshirts_polos',
    });

    // Project 6: Internal staff project
    await h.store.createProject(staff, {
      styleCode: 'INT-001',
      styleName: 'Internal Block Hoodie',
      categoryId: 'hoodies_sweatshirts',
      folder: 'Internal Blocks',
    });

    const actors: ActorIdentity[] = [custAlpha, custBeta, staff, admin, factory];
    const filters: Array<ProjectListFilter | undefined> = [
      undefined,
      { lifecycleState: 'all_active', sortBy: 'updated_desc' },
      { lifecycleState: 'all', sortBy: 'updated_asc' },
      { lifecycleState: 'archived', sortBy: 'name_asc' },
      { lifecycleState: 'submitted', sortBy: 'code_asc' },
      { lifecycleState: 'reviewed', sortBy: 'updated_desc' },
      { categoryId: 'jackets_outerwear', folder: 'Outerwear FW26', onlyFavorites: true },
      { categoryId: 'tshirts_polos', searchQuery: 'legacy' },
      { folder: 'Edited Draft Folder' },
      { searchQuery: 'zebra' },
    ];

    for (const actor of actors) {
      for (const filter of filters) {
        const expected = await legacyListSummaryReference(h.store, h.workflowService, actor, filter);

        const actualProjects = await h.store.listProjects(actor, filter);
        const latestMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(
          actor,
          actualProjects.map((p) => p.id),
        );
        const actual: ProjectListEntry[] = actualProjects.map((project) => {
          const { id, organizationId, lifecycleState, revisionLabel, updatedAt } = project;
          const { styleCode, styleName, categoryId, customCategoryName, seasonOrCollection, productSummary } =
            project.style;
          const { folder, tags, isFavorite } = project.organization;
          const { errors, verifiedMeasurements, totalMeasurements } = validateTechPackProject(project).counts;
          const latest = latestMap.get(id);
          return {
            id,
            organizationId,
            lifecycleState,
            revisionLabel,
            updatedAt,
            style: { styleCode, styleName, categoryId, customCategoryName, seasonOrCollection, productSummary },
            organization: { folder, tags, isFavorite },
            counts: { errors, verifiedMeasurements, totalMeasurements },
            ...(latest ? { latestSubmission: latest } : {}),
          };
        });

        assert.deepEqual(actual, expected, `Mismatch for role=${actor.role} filter=${JSON.stringify(filter)}`);
      }
    }

    // Verify legacy fallback states specifically
    const alphaSummaryMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(custAlpha, [p3.id, p4.id]);
    assert.equal(alphaSummaryMap.get(p3.id)?.state, 'staff_accepted');
    assert.equal(alphaSummaryMap.get(p4.id), undefined, 'Customer must not see other org submission summaries');

    const staffSummaryMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(staff, [p3.id, p4.id]);
    assert.equal(staffSummaryMap.get(p3.id)?.state, 'staff_accepted');
    assert.equal(staffSummaryMap.get(p4.id)?.state, 'revision_requested');

    // Verify >500 project IDs chunking works cleanly without hitting bind limits
    const syntheticIds = Array.from({ length: 525 }, (_, i) => `proj_nonexistent_${i}`);
    syntheticIds[10] = p3.id;
    syntheticIds[515] = p4.id;
    const chunkedMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(staff, syntheticIds);
    assert.equal(chunkedMap.get(p3.id)?.state, 'staff_accepted');
    assert.equal(chunkedMap.get(p4.id)?.state, 'revision_requested');
    assert.equal(chunkedMap.size, 2);
  } finally {
    h.cleanup();
  }
});

test('4. Benchmark: 100 projects with 5 submissions each confirms lower p95 latency and zero N+1 query scaling', async () => {
  const h = createHarness();
  try {
    const custAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custBeta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    // Seed 100 projects (50 customer_alpha, 50 customer_beta), each with 5 submissions (500 total submissions)
    const templateProject = await h.store.createProject(custAlpha, {
      styleCode: 'BENCH-BASE',
      styleName: 'Benchmark Base Garment',
      categoryId: 'tshirts_polos',
    });
    const basePayload = JSON.stringify(templateProject);
    h.store.driver.prepare('DELETE FROM projects WHERE id = ?').bind(templateProject.id).runSync();

    h.store.driver.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      const insertProject = h.store.driver.prepare(
        `INSERT INTO projects (
          id, organization_id, owner_user_id, style_code, style_name, category_id,
          lifecycle_state, folder, is_favorite, revision_number, updated_at, created_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertSubmission = h.store.driver.prepare(
        `INSERT INTO submissions (
          id, project_id, organization_id, submitted_revision, submitted_by_user_id, submitted_by_name,
          submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')`,
      );
      const insertMeta = h.store.driver.prepare(
        `INSERT INTO submission_records_meta (
          submission_id, project_id, organization_id, submission_sequence, submission_state,
          factory_approval_status, title, development_questions, requested_review_areas_json,
          snapshot_sha256_hex, drawings_sha256_hex, pdf_config_json,
          validation_warnings_count, validation_errors_count, validation_snapshot_json,
          state_version, commit_stage, retention_policy_state, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'not_approved', '', '', '[]', 'sha', 'dsha', '{}', 0, 0, '{}', 1, 'committed', 'retained_immutable', ?)`,
      );

      const baseMs = Date.parse('2026-06-01T00:00:00.000Z');
      for (let i = 0; i < 100; i++) {
        const owner = i < 50 ? custAlpha : custBeta;
        const projId = `proj_bench_${String(i).padStart(3, '0')}`;
        const updatedAt = new Date(baseMs + i * 60_000).toISOString();
        const projObj: TechPackProject = {
          ...JSON.parse(basePayload),
          id: projId,
          organizationId: owner.organizationId,
          ownerUserId: owner.userId,
          lifecycleState: 'submitted',
          updatedAt,
          createdAt: updatedAt,
          style: {
            ...JSON.parse(basePayload).style,
            styleCode: `BENCH-${String(i).padStart(3, '0')}`,
            styleName: `Benchmark Style ${i}`,
          },
        };
        const payloadJson = JSON.stringify(projObj);

        insertProject
          .bind(
            projId,
            owner.organizationId,
            owner.userId,
            projObj.style.styleCode,
            projObj.style.styleName,
            projObj.style.categoryId,
            projObj.lifecycleState,
            projObj.organization.folder,
            0,
            1,
            updatedAt,
            updatedAt,
            payloadJson,
          )
          .runSync();

        for (let s = 1; s <= 5; s++) {
          const subId = `sub_${projId}_${s}`;
          const subAt = new Date(baseMs + i * 60_000 + s * 1000).toISOString();
          insertSubmission
            .bind(
              subId,
              projId,
              owner.organizationId,
              s,
              owner.userId,
              owner.displayName,
              subAt,
              `Notes ${s}`,
              'pending_staff_review',
              payloadJson,
            )
            .runSync();
          insertMeta
            .bind(subId, projId, owner.organizationId, s, s === 5 ? 'under_staff_review' : 'superseded', subAt)
            .runSync();
        }
      }
      h.store.driver.exec('COMMIT;');
    } catch (err) {
      h.store.driver.exec('ROLLBACK;');
      throw err;
    }

    const recorder = instrumentDriver(h.store.driver);
    const iterations = 5;

    // Measure BEFORE (legacy full scan + N+1 per-project listProjectSubmissions)
    const beforeTimes: number[] = [];
    let beforeCustomerQueries = 0;
    for (let run = 0; run < iterations; run++) {
      recorder.reset();
      const t0 = performance.now();
      const res = await legacyListSummaryReference(h.store, h.workflowService, custAlpha, {
        lifecycleState: 'all_active',
        sortBy: 'updated_desc',
      });
      const dt = performance.now() - t0;
      assert.equal(res.length, 50);
      beforeTimes.push(dt);
      beforeCustomerQueries = recorder.queries.length;
    }

    // Measure AFTER (SQL-filtered listProjects + batched getLatestSubmissionSummariesByProjectIds)
    const afterTimes: number[] = [];
    let afterCustomerQueries = 0;
    for (let run = 0; run < iterations; run++) {
      recorder.reset();
      const t0 = performance.now();
      const projects = await h.store.listProjects(custAlpha, {
        lifecycleState: 'all_active',
        sortBy: 'updated_desc',
      });
      const latestMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(
        custAlpha,
        projects.map((p) => p.id),
      );
      const dt = performance.now() - t0;
      assert.equal(projects.length, 50);
      assert.equal(latestMap.size, 50);
      afterTimes.push(dt);
      afterCustomerQueries = recorder.queries.length;
    }

    // Also verify staff query count on all 100 external submitted projects
    recorder.reset();
    const staffProjects = await h.store.listProjects(staff, {
      lifecycleState: 'all_active',
      sortBy: 'updated_desc',
    });
    const staffLatestMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(
      staff,
      staffProjects.map((p) => p.id),
    );
    const afterStaffQueries = recorder.queries.length;
    assert.equal(staffProjects.length, 100);
    assert.equal(staffLatestMap.size, 100);

    const beforeP95 = percentile(beforeTimes, 95);
    const afterP95 = percentile(afterTimes, 95);
    const speedup = beforeP95 / Math.max(afterP95, 0.001);

    console.log(
      `[Benchmark 100 projects x 5 submissions] Customer queries: ${beforeCustomerQueries} -> ${afterCustomerQueries} | Staff queries (100 external): ${afterStaffQueries} | Customer p95: ${beforeP95.toFixed(2)}ms -> ${afterP95.toFixed(2)}ms (${speedup.toFixed(1)}x faster)`,
    );

    assert.ok(beforeCustomerQueries > 100, `Expected legacy N+1 query count > 100, got ${beforeCustomerQueries}`);
    assert.equal(afterCustomerQueries, 2, 'Optimized customer summary path must execute exactly 2 SQL queries');
    assert.ok(
      afterStaffQueries <= 3,
      `Optimized staff summary path must execute <= 3 SQL queries, got ${afterStaffQueries}`,
    );
    assert.ok(
      afterP95 < beforeP95,
      `Expected optimized p95 (${afterP95.toFixed(2)}ms) to be faster than baseline p95 (${beforeP95.toFixed(2)}ms)`,
    );
  } finally {
    h.cleanup();
  }
});

test('5. Materialized summary_json avoids payload_json reads on populated rows, preserves parity, and backfills legacy NULL rows', async () => {
  const h = createHarness();
  const srv = await startServer(h.app);
  try {
    const custAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custBeta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const admin = DEV_FIXTURE_IDENTITIES.run_admin;
    const now = new Date().toISOString();

    h.store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_mat', 'Materialized Factory', 'org-factory-mat', 'factory', 'active', '${now}', '${now}')`,
    );

    const invite = await h.accountService.createInvitation(admin, {
      email: 'factory-mat@example.test',
      role: 'factory',
      organizationId: 'org_factory_mat',
      organizationName: 'Materialized Factory',
    });
    const factoryLogin = await h.accountService.acceptInvitation({
      rawToken: invite.rawToken,
      displayName: 'Materialized Factory QA',
      password: 'FactoryPassword!2026',
    });
    const factoryActor: ActorIdentity = {
      userId: factoryLogin.user.id,
      displayName: factoryLogin.user.displayName,
      email: factoryLogin.user.email,
      role: 'factory',
      organizationId: 'org_factory_mat',
      organizationName: 'Materialized Factory',
      isDevelopmentFixture: false,
      accountStatus: 'active',
    };

    // 1. Alpha submitted project with divergent working draft + factory sharing
    const p1 = await h.store.createProject(custAlpha, {
      styleCode: 'MAT-001',
      styleName: 'Alpine Shell Jacket',
      categoryId: 'jackets_outerwear',
      seasonOrCollection: 'FW26 Alpine',
      customerReference: 'REF-ALP-01',
      folder: 'Outerwear',
    });
    await h.store.setProjectFavorite(custAlpha, p1.id, true);
    await h.workflowService.createSubmission(custAlpha, p1.id, {
      confirmedByUser: true,
      title: 'Alpine Sub 1',
      customerNotes: 'Initial snapshot',
      includeSubmissionPdf: false,
    });
    const p1Loaded = await h.store.getProjectById(custAlpha, p1.id);
    await h.store.updateProject(custAlpha, {
      project: {
        ...p1Loaded,
        style: { ...p1Loaded.style, styleName: 'Alpine Shell Jacket UNSUBMITTED DRAFT' },
        organization: { ...p1Loaded.organization, folder: 'Draft Only Folder', isFavorite: false, tags: ['draft-tag'] },
      },
    });
    await h.store.setFactorySharing(staff, p1.id, ['org_factory_mat']);

    // 2. Beta submitted project (NOT shared with factory) + review_status updated to accepted
    const p2 = await h.store.createProject(custBeta, {
      styleCode: 'MAT-002',
      styleName: 'Merino Base Tee',
      categoryId: 'tshirts_polos',
      seasonOrCollection: 'SS26 Core',
      customerReference: 'REF-MER-02',
      folder: 'Core Basics',
    });
    await h.workflowService.createSubmission(custBeta, p2.id, {
      confirmedByUser: true,
      title: 'Merino Sub 1',
      customerNotes: 'Ready for review',
      includeSubmissionPdf: false,
    });
    h.store.driver
      .prepare(`UPDATE submissions SET review_status = 'accepted' WHERE project_id = ?`)
      .bind(p2.id)
      .runSync();

    // 3. Alpha archived project
    const p3 = await h.store.createProject(custAlpha, {
      styleCode: 'MAT-003',
      styleName: 'Archived Fleece',
      categoryId: 'hoodies_sweatshirts',
      folder: 'Archive',
    });
    await h.store.archiveProject(custAlpha, p3.id);

    // 4. Internal staff project
    await h.store.createProject(staff, {
      styleCode: 'MAT-INT-01',
      styleName: 'Internal Block Pant',
      categoryId: 'shorts_trousers_leggings',
      folder: 'Internal',
    });

    const recorder = instrumentDriver(h.store.driver);
    const hasPayloadRead = (queries: RecordedQuery[]) =>
      queries.some((q) => /\b(payload_json|immutable_payload_json)\b/i.test(q.sql));

    // A. Verify populated summary_json queries execute ZERO payload_json / immutable_payload_json reads across all roles
    const roleHeaders: Array<{ label: string; headers: Record<string, string>; actor: ActorIdentity }> = [
      { label: 'customer_alpha', headers: { 'x-dev-actor-fixture': 'customer_alpha' }, actor: custAlpha },
      { label: 'customer_beta', headers: { 'x-dev-actor-fixture': 'customer_beta' }, actor: custBeta },
      { label: 'run_staff', headers: { 'x-dev-actor-fixture': 'run_staff' }, actor: staff },
      { label: 'run_admin', headers: { 'x-dev-actor-fixture': 'run_admin' }, actor: admin },
      {
        label: 'factory',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${factoryLogin.rawSessionToken}` },
        actor: factoryActor,
      },
    ];

    for (const { label, headers, actor } of roleHeaders) {
      recorder.reset();
      const res = await fetch(`${srv.baseUrl}/api/v1/projects?view=summary`, { headers });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { projects: ProjectListEntry[] };
      assert.equal(
        hasPayloadRead(recorder.queries),
        false,
        `Populated summary query for ${label} must not read payload_json or immutable_payload_json:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
      );

      // Verify exact field-for-field parity with legacyListSummaryReference (default filter: all_active, updated_desc)
      const expected = await legacyListSummaryReference(h.store, h.workflowService, actor, {
        lifecycleState: 'all_active',
        sortBy: 'updated_desc',
      });
      // Compare JSON-normalized shapes (HTTP JSON omits undefined optional properties)
      assert.deepEqual(
        body.projects,
        JSON.parse(JSON.stringify(expected)),
        `HTTP summary parity mismatch for ${label}`,
      );
    }

    // B. Verify exact in-process parity across all filters and sort orders
    const filterMatrix: Array<ProjectListFilter | undefined> = [
      undefined,
      { lifecycleState: 'all_active', sortBy: 'updated_desc' },
      { lifecycleState: 'all', sortBy: 'updated_asc' },
      { lifecycleState: 'archived', sortBy: 'name_asc' },
      { lifecycleState: 'submitted', sortBy: 'code_asc' },
      { lifecycleState: 'reviewed', sortBy: 'updated_desc' },
      { categoryId: 'jackets_outerwear', folder: 'Outerwear', onlyFavorites: true },
      { searchQuery: 'REF-ALP-01' },
      { searchQuery: 'draft-tag' },
    ];
    for (const { label, actor } of roleHeaders) {
      for (const filter of filterMatrix) {
        const expected = await legacyListSummaryReference(h.store, h.workflowService, actor, filter);
        recorder.reset();
        const summaryEntries = await h.store.listProjectSummaries(actor, filter);
        assert.equal(
          hasPayloadRead(recorder.queries),
          false,
          `listProjectSummaries for ${label} filter=${JSON.stringify(filter)} must not read payload columns`,
        );
        const latestMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(
          actor,
          summaryEntries.map((e) => e.id),
        );
        const actual = summaryEntries.map((entry) => {
          const latest = latestMap.get(entry.id);
          return latest ? { ...entry, latestSubmission: latest } : entry;
        });
        assert.deepEqual(actual, expected, `Parity mismatch for ${label} filter=${JSON.stringify(filter)}`);
      }
    }

    // C. Verify external staff/factory immediately reflect setFactorySharing and never leak unsubmitted drafts
    const staffBeforeUnshare = await h.store.listProjectSummaries(staff);
    const staffP1 = staffBeforeUnshare.find((e) => e.id === p1.id);
    assert.equal(staffP1?.style.styleName, 'Alpine Shell Jacket', 'Staff must see submitted snapshot, not draft edit');
    assert.equal(staffP1?.organization.folder, 'Outerwear');

    const factoryBeforeUnshare = await h.store.listProjectSummaries(factoryActor);
    assert.deepEqual(
      factoryBeforeUnshare.map((e) => e.id),
      [p1.id],
    );
    await h.store.setFactorySharing(staff, p1.id, []);
    const factoryAfterUnshare = await h.store.listProjectSummaries(factoryActor);
    assert.equal(factoryAfterUnshare.length, 0, 'Revoking factory sharing must immediately hide pack from factory');
    await h.store.setFactorySharing(staff, p1.id, ['org_factory_mat']);

    // D. Verify lazy fallback and transparent backfill when summary_json is NULL (legacy database rows)
    h.store.driver.exec('UPDATE projects SET summary_json = NULL; UPDATE submissions SET summary_json = NULL;');

    for (const { label, actor } of [
      { label: 'customer_alpha', actor: custAlpha },
      { label: 'run_staff', actor: staff },
      { label: 'factory', actor: factoryActor },
    ]) {
      const expected = await legacyListSummaryReference(h.store, h.workflowService, actor, {
        lifecycleState: 'all',
        sortBy: 'updated_desc',
      });
      const fallbackEntries = await h.store.listProjectSummaries(actor, {
        lifecycleState: 'all',
        sortBy: 'updated_desc',
      });
      const latestMap = await h.workflowService.getLatestSubmissionSummariesByProjectIds(
        actor,
        fallbackEntries.map((e) => e.id),
      );
      const actual = fallbackEntries.map((entry) => {
        const latest = latestMap.get(entry.id);
        return latest ? { ...entry, latestSubmission: latest } : entry;
      });
      assert.deepEqual(actual, expected, `Legacy NULL summary_json fallback parity mismatch for ${label}`);
    }

    // Verify all accessed summary_json columns were backfilled and subsequent calls do zero payload reads
    const nullCounts = h.store.driver
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM projects WHERE summary_json IS NULL) AS null_projects,
          (SELECT COUNT(*) FROM submissions WHERE summary_json IS NULL) AS null_submissions`,
      )
      .firstSync<{ null_projects: number; null_submissions: number }>();
    assert.equal(nullCounts?.null_projects, 0, 'All accessed projects.summary_json rows must be backfilled');
    assert.equal(nullCounts?.null_submissions, 0, 'All accessed submissions.summary_json rows must be backfilled');

    for (const { label, headers } of roleHeaders) {
      recorder.reset();
      const res = await fetch(`${srv.baseUrl}/api/v1/projects?view=summary`, { headers });
      assert.equal(res.status, 200);
      assert.equal(
        hasPayloadRead(recorder.queries),
        false,
        `Post-backfill summary query for ${label} must execute zero payload_json/immutable_payload_json reads`,
      );
    }
  } finally {
    await srv.close();
    h.cleanup();
  }
});
