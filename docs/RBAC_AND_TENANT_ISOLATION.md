

## Milestone 7: Document Import & Mapping Profile Tenant Isolation

- **Import Sessions & History (`import_sessions`, `import_jobs`)**:
  - `saveImportSession`, `getImportSession`, `generateAndSaveImportPreview`, `commitImportPlanTransactionally`, and `listImportHistoryForProject` enforce `identityAccessService.canMutateProject` / `canReadProject` before reading or writing any import session or job.
- **Organization Mapping Profiles (`import_mapping_profiles`)**:
  - Scoped strictly by `actor.organizationId`; cross-tenant read, update, or delete attempts throw `403 AuthorizationError`.
- **Portable Archive Clone (`.runpack.json`)**:
  - `importPortableArchiveAsNewProject` assigns the newly cloned project to `actor.organizationId` and `actor.userId` with fresh remapped entity IDs, never overwriting any existing project in any tenant.
