# Cloudflare D1 Adapter Compatibility (Milestone 3)

## 1. Unified Async SQL Driver Contract (`ID1CompatibleSqlDriver`)
All repository, migration, authentication, session, and asset metadata operations in RUN APPAREL Tech Pack Studio execute against the async `ID1CompatibleSqlDriver` interface (`src/server/cloudStorageAbstraction.ts`):

```ts
export interface ID1CompatiblePreparedStatement {
  bind(...values: SqlPrimitive[]): ID1CompatiblePreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; changes: number }>;
}

export interface ID1CompatibleSqlDriver {
  readonly driverName: string;
  readonly isProductionDurable: boolean;
  prepare(sql: string): ID1CompatiblePreparedStatement;
  batch(statements: ID1CompatiblePreparedStatement[]): Promise<Array<{ success: boolean; changes: number }>>;
  exec(sqlBatch: string): Promise<void>;
  close(): void;
}
```

---

## 2. Implemented Drivers
1. **`NodeSqliteD1Driver` (Verified Locally in Google AI Studio Preview)**:
   - Wraps Node's built-in `node:sqlite` (`DatabaseSync`) behind the async `ID1CompatibleSqlDriver` interface.
   - Implements atomic `batch(statements)` using `BEGIN IMMEDIATE; ... COMMIT; / ROLLBACK;` transactions.
   - Implements consistent online backup via `backupTo(destinationPath)` (`PRAGMA wal_checkpoint(TRUNCATE); VACUUM INTO '...';`).
2. **`CloudflareD1WorkerDriver` (Implemented for Cloudflare Workers / Pages Deployment)**:
   - Wraps a native Cloudflare Worker `env.DB` (`D1Database`) binding directly.
   - Delegates `.prepare(sql).bind(...).first() / .all() / .run()` and atomic `env.DB.batch([...])` to Cloudflare D1's edge SQLite engine.

---

## 3. SQL Dialect Discipline
To guarantee compatibility between local `node:sqlite` and Cloudflare D1:
- All timestamps are stored as ISO-8601 UTC strings (`TEXT`).
- All booleans are stored as `INTEGER` (`0` or `1`).
- Multi-statement atomic writes use `driver.batch([...])` rather than driver-specific stored procedures or Node-only synchronous callbacks.
- All queries use positional `?` parameters via `.bind(...)`.
