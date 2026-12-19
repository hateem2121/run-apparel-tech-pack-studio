

## Migration `0004_document_import_engine` (Milestone 7)

- **File**: `migrations/0004_document_import_engine.sql`
- **Registered In**: `src/server/migrations.ts` (`MIGRATION_0004_DOCUMENT_IMPORT_ENGINE`)
- **Additive Changes**: Creates `import_sessions`, `import_jobs` (with unique index `idx_import_jobs_idempotency`), and `import_mapping_profiles` without altering or dropping any Milestone 1–6 tables or records.
