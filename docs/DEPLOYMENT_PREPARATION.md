# Cloudflare D1, R2 & Email Deployment Preparation (Milestone 3)

## 1. Readiness Status: Local Verification vs. Cloud Provisioning
To maintain complete engineering honesty:
- **Implemented & Verified Locally**:
  - Async `ID1CompatibleSqlDriver` interface and `NodeSqliteD1Driver` (`src/server/cloudStorageAbstraction.ts`).
  - Versioned SQL migrations (`migrations/0001_initial_foundation.sql` through `migrations/0015_import_batch_sheets.sql`, 17 files), dynamically discovered and applied by `runSynchronousMigrations` in `src/server/migrations.ts`.
  - `IR2CompatibleObjectStorageDriver` interface, `ProjectAssetStorageService` upload validation/SVG sanitization, and `EphemeralFilesystemR2Driver`.
  - `EmailDeliveryAdapter` interface and `SqliteDevEmailCaptureAdapter` (`dev_email_outbox` table).
- **Requires Cloud Provisioning Outside AI Studio Preview**:
  - Provisioning a live Cloudflare D1 database (`wrangler d1 create run-techpack-prod`) and binding `env.DB`.
  - Provisioning a live Cloudflare R2 bucket (`wrangler r2 bucket create run-techpack-assets`) and binding `env.ASSETS_BUCKET`.
  - Connecting a production transactional email provider (e.g., Resend, Postmark, AWS SES) implementing `EmailDeliveryAdapter`.

---

## 2. Required Production Environment Variables
When deploying to production:
- `NODE_ENV="production"` (Automatically disables `x-dev-actor-fixture` and enables `; Secure` on `run_tp_session` cookies).
- `ALLOW_DEV_AUTH_FIXTURES="false"` (Defense-in-depth lock).
- `ADMIN_BOOTSTRAP_TOKEN="<high-entropy-64-char-random-secret>"` (Used once for `POST /api/v1/auth/bootstrap-admin`, after which bootstrap permanently locks in `system_settings`).

---

## 3. Applying Migrations to SQLite and Cloudflare D1
All 17 versioned SQL migrations in `migrations/` must be applied in lexical order (`0001` through `0015`):

1. `migrations/0001_initial_foundation.sql`
2. `migrations/0002_auth_sessions_rbac_assets.sql`
3. `migrations/0003_template_library_governance.sql`
4. `migrations/0004_document_import_engine.sql`
5. `migrations/0005_pdf_publishing_engine.sql`
6. `migrations/0006_submission_review_collaboration.sql`
7. `migrations/0007_personal_alert_history.sql`
8. `migrations/0008_audit_trail_history.sql`
9. `migrations/0009_submission_reading_copies.sql`
10. `migrations/0010_project_costings.sql`
11. `migrations/0011_factory_engineering_overlay.sql`
12. `migrations/0012_brand_team_invites.sql`
13. `migrations/0013_brand_rbac_roles.sql`
14. `migrations/0013_projects_list_indexes.sql`
15. `migrations/0013_shared_material_library.sql`
16. `migrations/0014_review_queue_indexes_and_meta_summary.sql`
17. `migrations/0015_import_batch_sheets.sql`

When applying manually to Cloudflare D1 with `wrangler`, run all files in order:
```bash
for file in ./migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  wrangler d1 execute run-techpack-prod --file="$file"
done
```

For local Node.js SQLite (`NodeSqliteD1Driver`), unapplied migrations can also be applied programmatically using `runSynchronousMigrations(new NodeSqliteD1Driver(dbFilePath))` exported by `src/server/migrations.ts`.
