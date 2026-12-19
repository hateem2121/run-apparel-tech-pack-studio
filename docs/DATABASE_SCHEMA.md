

## Milestone 7: Document Import & Mapping Profile Tables (`0004_document_import_engine`)

- **`import_sessions`**: Stores active and committed `ParsedImportDocument`, `ImportMappingConfiguration`, and `ImportPreviewPlan` JSON payloads scoped by `project_id` and `organization_id`.
- **`import_jobs`**: Immutable ledger of committed or rejected import jobs with `(project_id, idempotency_key)` uniqueness, `pre_commit_revision_number`, `post_commit_revision_number`, `accepted_records_count`, and `rejected_records_count`.
- **`import_mapping_profiles`**: Organization-scoped reusable column mapping configurations (`SavedMappingProfile`) with version tracking.
