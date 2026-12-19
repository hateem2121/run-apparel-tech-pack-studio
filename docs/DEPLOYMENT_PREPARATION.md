# Cloudflare D1, R2 & Email Deployment Preparation (Milestone 3)

## 1. Readiness Status: Local Verification vs. Cloud Provisioning
To maintain complete engineering honesty:
- **Implemented & Verified Locally**:
  - Async `ID1CompatibleSqlDriver` interface, `NodeSqliteD1Driver`, and `CloudflareD1WorkerDriver` adapter (`src/server/cloudStorageAbstraction.ts`).
  - Versioned SQL migrations (`migrations/0001_initial_foundation.sql` through `migrations/0012_brand_team_invites.sql`), dynamically discovered and applied by `runSynchronousMigrations` and `runAsyncMigrations` in `src/server/migrations.ts`.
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
All 12 versioned SQL migrations in `migrations/` must be applied in numerical order (`0001` through `0012`):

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

When applying manually to Cloudflare D1 with `wrangler`, run all files in order:
```bash
for file in ./migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  wrangler d1 execute run-techpack-prod --file="$file"
done
```

Or apply all unapplied migrations programmatically using the runners exported by `src/server/migrations.ts`:
- Local Node.js SQLite (`NodeSqliteD1Driver`):
  `runSynchronousMigrations(new NodeSqliteD1Driver(db))`
- Cloudflare Workers D1 (`CloudflareD1WorkerDriver`):
  `await runAsyncMigrations(new CloudflareD1WorkerDriver(env.DB))`

