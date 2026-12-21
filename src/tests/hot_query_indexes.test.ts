import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runSynchronousMigrations } from '../server/migrations';
import { SqliteTechPackStore } from '../server/sqliteRepository';

function createTempStore() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-hot-query-indexes-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const store = new SqliteTechPackStore(dbPath);
  return {
    tmpDir,
    dbPath,
    store,
    cleanup() {
      store.driver.close?.();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function explainPlanDetails(store: SqliteTechPackStore, sql: string, params: Array<string | number>): string[] {
  const rows = store.driver
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...params)
    .allSync<{ detail: string }>();
  return rows.map((row) => row.detail);
}

function assertUsesIndexWithoutScanOrTempSort(details: string[], expectedIndex: string, label: string) {
  const joined = details.join(' | ');
  assert.ok(
    details.some((detail) => detail.includes(expectedIndex)),
    `${label}: expected query plan to use ${expectedIndex}, got: ${joined}`,
  );
  assert.ok(
    !details.some((detail) => /\bSCAN\b/i.test(detail)),
    `${label}: expected query plan without table/index SCAN, got: ${joined}`,
  );
  assert.ok(
    !details.some((detail) => /USE TEMP B-TREE FOR ORDER BY/i.test(detail)),
    `${label}: expected query plan without USE TEMP B-TREE FOR ORDER BY, got: ${joined}`,
  );
}

function seedRepresentativeDataset(store: SqliteTechPackStore) {
  const baseMs = Date.parse('2026-06-01T00:00:00.000Z');
  const nowIso = new Date(baseMs).toISOString();

  store.driver.exec('BEGIN IMMEDIATE TRANSACTION;');
  try {
    const insertOrg = store.driver.prepare(
      `INSERT OR IGNORE INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES (?, ?, ?, 'customer', 'active', ?, ?)`,
    );
    const insertProject = store.driver.prepare(
      `INSERT INTO projects (
        id, organization_id, owner_user_id, style_code, style_name, category_id,
        lifecycle_state, folder, is_favorite, revision_number, updated_at, created_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, 'tshirts_polos', 'draft', 'General', 0, 1, ?, ?, '{}')`,
    );
    const insertAudit = store.driver.prepare(
      `INSERT INTO audit_events (
        id, timestamp, actor_user_id, actor_role, organization_id, action, target_project_id, summary, metadata_json
      ) VALUES (?, ?, ?, 'customer', ?, 'project.updated', ?, ?, '{}')`,
    );
    const insertAsset = store.driver.prepare(
      `INSERT INTO project_assets (
        id, project_id, organization_id, uploaded_by_user_id, uploaded_by_name,
        file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
        r2_object_key, asset_category, is_submission_shared, sanitized_svg_applied, created_at, deleted_at
      ) VALUES (?, ?, ?, ?, 'Test User', ?, ?, 'image/png', 1024, ?, ?, 'other_attachment', 1, 0, ?, ?)`,
    );
    const insertImportJob = store.driver.prepare(
      `INSERT INTO import_jobs (
        id, project_id, organization_id, actor_user_id, actor_display_name,
        source_asset_id, file_name, file_sha256_hex, detected_format, target_domain,
        parser_version, status, based_on_revision, created_at, committed_at, sheet_names_json
      ) VALUES (?, ?, ?, ?, 'Test User', ?, 'spec.xlsx', ?, 'xlsx', 'bom', '1.0.0', ?, 1, ?, ?, ?)`,
    );
    const insertInvitation = store.driver.prepare(
      `INSERT INTO invitations (
        id, token_hash, email, role, organization_id, organization_name,
        invited_by_user_id, status, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'usr_admin', 'pending', ?, ?)`,
    );

    // 4 organizations, 8 projects per org (32 projects total)
    for (let o = 0; o < 4; o++) {
      const orgId = `org_idx_${o}`;
      insertOrg.bind(orgId, `Org ${o}`, `org-idx-${o}`, nowIso, nowIso).runSync();

      for (let p = 0; p < 8; p++) {
        const projId = `proj_idx_${o}_${p}`;
        const ts = new Date(baseMs + (o * 8 + p) * 60_000).toISOString();
        insertProject.bind(projId, orgId, `usr_${o}`, `CODE-${o}-${p}`, `Style ${o}-${p}`, ts, ts).runSync();

        // 25 audit events per project (800 total)
        for (let e = 0; e < 25; e++) {
          const eventTs = new Date(baseMs + (o * 200 + p * 25 + e) * 1000).toISOString();
          insertAudit
            .bind(`evt_${o}_${p}_${String(e).padStart(2, '0')}`, eventTs, `usr_${o}`, orgId, projId, `Event ${e}`)
            .runSync();
        }

        // 15 project_assets per project (mix of active and soft-deleted; 480 total)
        for (let a = 0; a < 15; a++) {
          const assetTs = new Date(baseMs + (o * 200 + p * 15 + a) * 1000).toISOString();
          const deletedAt = a % 5 === 0 ? new Date(baseMs + 9_000_000 + a * 1000).toISOString() : null;
          insertAsset
            .bind(
              `ast_${o}_${p}_${String(a).padStart(2, '0')}`,
              projId,
              orgId,
              `usr_${o}`,
              `file_${a}.png`,
              `file_${a}.png`,
              `sha_${o}_${p}_${a}`,
              `r2/${projId}/file_${a}.png`,
              assetTs,
              deletedAt,
            )
            .runSync();
        }

        // 12 import_jobs per project (mix of hashes and statuses; 384 total)
        for (let j = 0; j < 12; j++) {
          const jobTs = new Date(baseMs + (o * 200 + p * 12 + j) * 1000).toISOString();
          const sha = j % 3 === 0 ? 'sha_target_file' : `sha_other_${j % 4}`;
          const status = j % 2 === 0 ? 'committed' : 'previewed';
          const sheetNames = JSON.stringify([`Sheet_${j}`]);
          insertImportJob
            .bind(
              `job_${o}_${p}_${String(j).padStart(2, '0')}`,
              projId,
              orgId,
              `usr_${o}`,
              `ast_${o}_${p}_00`,
              sha,
              status,
              jobTs,
              status === 'committed' ? jobTs : null,
              sheetNames,
            )
            .runSync();
        }
      }

      // 30 invitations per org (mix of customer, staff, factory; 120 total)
      const roles = ['customer', 'customer', 'staff', 'factory'] as const;
      for (let i = 0; i < 30; i++) {
        const invTs = new Date(baseMs + (o * 100 + i) * 1000).toISOString();
        const expTs = new Date(baseMs + 7 * 86_400_000 + i * 1000).toISOString();
        const role = roles[i % roles.length];
        insertInvitation
          .bind(
            `inv_${o}_${String(i).padStart(2, '0')}`,
            `tok_${o}_${i}`,
            `user${i}@org${o}.test`,
            role,
            orgId,
            `Org ${o}`,
            expTs,
            invTs,
          )
          .runSync();
      }
    }

    store.driver.exec('COMMIT;');
  } catch (err) {
    store.driver.exec('ROLLBACK;');
    throw err;
  }

  store.driver.exec('ANALYZE;');
}

test('1. Migration 0016 is auto-discovered, idempotent, creates the four composite indexes, and preserves existing schema', () => {
  const h = createTempStore();
  try {
    // First run already happened in SqliteTechPackStore constructor; run again to verify idempotency
    const appliedFirst = runSynchronousMigrations(h.store.driver);
    const appliedSecond = runSynchronousMigrations(h.store.driver);

    assert.ok(
      appliedFirst.includes('0016_hot_query_composite_indexes'),
      'Expected 0016_hot_query_composite_indexes in schema_migrations',
    );
    assert.deepEqual(appliedSecond, appliedFirst, 'Re-running runSynchronousMigrations must be idempotent');

    const migrationCount = h.store.driver
      .prepare(`SELECT COUNT(*) AS count FROM schema_migrations WHERE version = '0016_hot_query_composite_indexes'`)
      .firstSync<{ count: number }>();
    assert.equal(migrationCount?.count, 1);

    const indexRows = h.store.driver
      .prepare(
        `SELECT name, tbl_name, sql
         FROM sqlite_master
         WHERE type = 'index'
           AND name IN (
             'idx_audit_target_project_history',
             'idx_assets_project_active_created',
             'idx_import_jobs_project_sha_status',
             'idx_invitations_org_role_created',
             'idx_assets_project'
           )
         ORDER BY name ASC`,
      )
      .allSync<{ name: string; tbl_name: string; sql: string }>();

    const byName = new Map(indexRows.map((row) => [row.name, row]));

    assert.equal(byName.size, 5, 'Expected all four new indexes plus existing idx_assets_project');

    assert.equal(byName.get('idx_audit_target_project_history')?.tbl_name, 'audit_events');
    assert.match(
      byName.get('idx_audit_target_project_history')?.sql ?? '',
      /target_project_id\s*,\s*timestamp\s+DESC\s*,\s*id\s+DESC/i,
    );

    assert.equal(byName.get('idx_assets_project_active_created')?.tbl_name, 'project_assets');
    assert.match(
      byName.get('idx_assets_project_active_created')?.sql ?? '',
      /project_id\s*,\s*deleted_at\s*,\s*created_at\s+DESC/i,
    );

    assert.equal(byName.get('idx_import_jobs_project_sha_status')?.tbl_name, 'import_jobs');
    assert.match(
      byName.get('idx_import_jobs_project_sha_status')?.sql ?? '',
      /project_id\s*,\s*file_sha256_hex\s*,\s*status/i,
    );

    assert.equal(byName.get('idx_invitations_org_role_created')?.tbl_name, 'invitations');
    assert.match(
      byName.get('idx_invitations_org_role_created')?.sql ?? '',
      /organization_id\s*,\s*role\s*,\s*created_at\s+DESC/i,
    );

    // Ensure projects(updated_at DESC) was NOT added
    const projectIndexes = h.store.driver
      .prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'projects' AND sql IS NOT NULL`)
      .allSync<{ name: string; sql: string }>();
    assert.ok(
      !projectIndexes.some((idx) => /ON\s+projects\s*\(\s*updated_at(\s+DESC)?\s*\)/i.test(idx.sql)),
      'Must not add a standalone index on projects(updated_at DESC)',
    );
  } finally {
    h.cleanup();
  }
});

test('2. EXPLAIN QUERY PLAN uses all four composite indexes without SCAN or USE TEMP B-TREE FOR ORDER BY', () => {
  const h = createTempStore();
  try {
    seedRepresentativeDataset(h.store);

    // 1a. audit_events admin per-project query (sqliteRepository.ts listEventPage)
    const auditAdminPlan = explainPlanDetails(
      h.store,
      `SELECT id, timestamp, actor_user_id, actor_role, organization_id, action,
              target_project_id, summary, metadata_json
       FROM audit_events
       WHERE target_project_id = ?
       ORDER BY timestamp DESC, id DESC LIMIT ?`,
      ['proj_idx_1_3', 51],
    );
    assertUsesIndexWithoutScanOrTempSort(auditAdminPlan, 'idx_audit_target_project_history', 'audit_events (admin)');

    // 1b. audit_events non-admin per-project query (sqliteRepository.ts listEventPage)
    const auditNonAdminPlan = explainPlanDetails(
      h.store,
      `SELECT id, timestamp, actor_user_id, actor_role, organization_id, action,
              target_project_id, summary, metadata_json
       FROM audit_events
       WHERE organization_id = ? AND target_project_id = ?
       ORDER BY timestamp DESC, id DESC LIMIT ?`,
      ['org_idx_1', 'proj_idx_1_3', 51],
    );
    assertUsesIndexWithoutScanOrTempSort(
      auditNonAdminPlan,
      'idx_audit_target_project_history',
      'audit_events (non-admin)',
    );

    // 2a. project_assets DESC listing (assetStorageService.ts listProjectAssets)
    const assetsDescPlan = explainPlanDetails(
      h.store,
      `SELECT id, project_id, organization_id, uploaded_by_user_id, uploaded_by_name,
              file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
              r2_object_key, asset_category, is_submission_shared, sanitized_svg_applied, created_at
       FROM project_assets
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`,
      ['proj_idx_1_3'],
    );
    assertUsesIndexWithoutScanOrTempSort(assetsDescPlan, 'idx_assets_project_active_created', 'project_assets (DESC)');

    // 2b. project_assets ASC staging (submissionWorkflowService.ts)
    const assetsAscPlan = explainPlanDetails(
      h.store,
      `SELECT id, project_id, organization_id, file_name, sanitized_name,
              mime_type, size_bytes, sha256_hex, r2_object_key,
              asset_category, is_submission_shared, deleted_at
       FROM project_assets
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC`,
      ['proj_idx_1_3'],
    );
    assertUsesIndexWithoutScanOrTempSort(assetsAscPlan, 'idx_assets_project_active_created', 'project_assets (ASC)');

    // 3. import_jobs committed sheet hash lookup (sqliteRepository.ts listPreviouslyImportedSheetsForFile)
    const importJobsPlan = explainPlanDetails(
      h.store,
      `SELECT sheet_names_json
       FROM import_jobs
       WHERE project_id = ? AND file_sha256_hex = ? AND status = 'committed'`,
      ['proj_idx_1_3', 'sha_target_file'],
    );
    assertUsesIndexWithoutScanOrTempSort(
      importJobsPlan,
      'idx_import_jobs_project_sha_status',
      'import_jobs (committed hash)',
    );

    // 4. invitations org + role listing (securityService.ts listOrganizationInvitations)
    const invitationsPlan = explainPlanDetails(
      h.store,
      `SELECT id, token_hash, email, role, organization_id, organization_name,
              invited_by_user_id, status, expires_at, accepted_at, accepted_by_user_id, created_at
       FROM invitations
       WHERE organization_id = ? AND role = 'customer'
       ORDER BY created_at DESC`,
      ['org_idx_1'],
    );
    assertUsesIndexWithoutScanOrTempSort(
      invitationsPlan,
      'idx_invitations_org_role_created',
      'invitations (org+role+created)',
    );
  } finally {
    h.cleanup();
  }
});

test('3. Exact query result parity with and without migration 0016 composite indexes', () => {
  const h = createTempStore();
  try {
    seedRepresentativeDataset(h.store);

    const runAllQueries = () => ({
      auditAdmin: h.store.driver
        .prepare(
          `SELECT id, timestamp, organization_id, target_project_id, summary
           FROM audit_events
           WHERE target_project_id = ?
           ORDER BY timestamp DESC, id DESC LIMIT ?`,
        )
        .bind('proj_idx_2_4', 15)
        .allSync(),
      auditNonAdmin: h.store.driver
        .prepare(
          `SELECT id, timestamp, organization_id, target_project_id, summary
           FROM audit_events
           WHERE organization_id = ? AND target_project_id = ?
           ORDER BY timestamp DESC, id DESC LIMIT ?`,
        )
        .bind('org_idx_2', 'proj_idx_2_4', 15)
        .allSync(),
      assetsDesc: h.store.driver
        .prepare(
          `SELECT id, file_name, created_at
           FROM project_assets
           WHERE project_id = ? AND deleted_at IS NULL
           ORDER BY created_at DESC`,
        )
        .bind('proj_idx_2_4')
        .allSync(),
      assetsAsc: h.store.driver
        .prepare(
          `SELECT id, file_name, created_at
           FROM project_assets
           WHERE project_id = ? AND deleted_at IS NULL
           ORDER BY created_at ASC`,
        )
        .bind('proj_idx_2_4')
        .allSync(),
      importJobs: h.store.driver
        .prepare(
          `SELECT sheet_names_json
           FROM import_jobs
           WHERE project_id = ? AND file_sha256_hex = ? AND status = 'committed'
           ORDER BY id ASC`,
        )
        .bind('proj_idx_2_4', 'sha_target_file')
        .allSync(),
      invitations: h.store.driver
        .prepare(
          `SELECT id, email, role, created_at
           FROM invitations
           WHERE organization_id = ? AND role = 'customer'
           ORDER BY created_at DESC`,
        )
        .bind('org_idx_2')
        .allSync(),
    });

    const withIndexes = runAllQueries();
    assert.equal(withIndexes.auditAdmin.length, 15);
    assert.equal(withIndexes.auditNonAdmin.length, 15);
    assert.equal(withIndexes.assetsDesc.length, 12);
    assert.equal(withIndexes.assetsAsc.length, 12);
    assert.ok(withIndexes.importJobs.length > 0);
    assert.equal(withIndexes.invitations.length, 16);

    // Drop the four new indexes and confirm identical results
    h.store.driver.exec(`
      DROP INDEX idx_audit_target_project_history;
      DROP INDEX idx_assets_project_active_created;
      DROP INDEX idx_import_jobs_project_sha_status;
      DROP INDEX idx_invitations_org_role_created;
      ANALYZE;
    `);

    const withoutIndexes = runAllQueries();
    assert.deepEqual(withIndexes, withoutIndexes, 'Indexed queries must return identical rows and ordering');
  } finally {
    h.cleanup();
  }
});
