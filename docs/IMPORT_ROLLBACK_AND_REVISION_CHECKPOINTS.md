# Import Rollback, Revision Checkpoints & Concurrency Safety (Milestone 7)

## 1. Atomic Revision Checkpointing (`commitImportPlanTransactionally`)

Every approved import commit executes inside an atomic `driver.batch([...])` transaction in `SqliteTechPackStore.commitImportPlanTransactionally`:

1. **Pre-Commit Revision Verification (`expectedProjectRevision`)**:
   - Compares `commitRequest.expectedProjectRevision` against the stored `projects.revision_number`.
   - If another tab or user modified the project after the dry-run preview was generated, throws `409 OptimisticConcurrencyError` so stale previews never overwrite newer work.
2. **Idempotency Replay Protection (`idempotencyKey`)**:
   - Checks `import_jobs` for `(project_id, idempotency_key)`.
   - If the same commit request is retried or double-submitted, returns `{ project, importJob, wasIdempotentReplay: true }` without re-applying mutations or incrementing `revision_number`.
3. **Immutable Revision Snapshot & Rollback**:
   - Saves a new `project_revisions` snapshot (`preCommitRevisionNumber + 1`) and records both `pre_commit_revision_number` and `post_commit_revision_number` in `import_jobs`.
   - Users can roll back any committed import at any time via **Revision History → Restore Revision** (`restoreRevision`), which non-destructively creates a new revision restoring the pre-import specification state.
4. **Submission Snapshot Immutability**:
   - Historical `submissions` rows (`immutable_payload_json`) are never mutated by subsequent imports into the working project.
