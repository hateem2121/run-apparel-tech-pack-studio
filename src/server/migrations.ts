import { readdirSync, readFileSync } from 'node:fs';
import type { ID1CompatibleSqlDriver } from './cloudStorageAbstraction';

const migrationDirectory = new URL('../../migrations/', import.meta.url);
const migrations = readdirSync(migrationDirectory)
  .filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file))
  .sort()
  .map((file) => {
    const version = file.slice(0, -4);
    return {
      version,
      description: version.slice(5).replaceAll('_', ' '),
      upSql: readFileSync(new URL(file, migrationDirectory), 'utf8'),
    };
  });

/**
 * Applies all unapplied versioned SQL migrations non-destructively.
 * Preserves all existing rows in `projects`, `project_revisions`, `submissions`, and `audit_events`.
 */
export function runSynchronousMigrations(driver: ID1CompatibleSqlDriver): string[] {
  driver.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = driver
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .allSync<{ version: string }>();
  const appliedSet = new Set(appliedRows.map((r) => r.version));

  for (const migration of migrations) {
    if (appliedSet.has(migration.version)) {
      continue;
    }
    driver.exec(migration.upSql);
    driver
      .prepare('INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)')
      .bind(migration.version, migration.description, new Date().toISOString())
      .runSync();
    appliedSet.add(migration.version);
  }

  return Array.from(appliedSet);
}

/**
 * Asynchronous migration runner for Cloudflare Workers D1 bindings (`CloudflareD1WorkerDriver`).
 */
export async function runAsyncMigrations(driver: ID1CompatibleSqlDriver): Promise<string[]> {
  await driver.execAsync(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = await driver
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all<{ version: string }>();
  const appliedSet = new Set(appliedRows.map((r) => r.version));

  for (const migration of migrations) {
    if (appliedSet.has(migration.version)) {
      continue;
    }
    await driver.execAsync(migration.upSql);
    await driver
      .prepare('INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)')
      .bind(migration.version, migration.description, new Date().toISOString())
      .run();
    appliedSet.add(migration.version);
  }

  return Array.from(appliedSet);
}
