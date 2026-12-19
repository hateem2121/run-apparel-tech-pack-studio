# Cloudflare D1, R2 & Email Deployment Preparation (Milestone 3)

## 1. Readiness Status: Local Verification vs. Cloud Provisioning
To maintain complete engineering honesty:
- **Implemented & Verified Locally**:
  - Async `ID1CompatibleSqlDriver` interface, `NodeSqliteD1Driver`, and `CloudflareD1WorkerDriver` adapter (`src/server/cloudStorageAbstraction.ts`).
  - Versioned SQL migrations (`migrations/0001_initial_foundation.sql`, `migrations/0002_auth_sessions_rbac_assets.sql`).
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

## 3. Applying Migrations to Cloudflare D1
When deploying to Cloudflare Workers / Pages with D1:
```bash
wrangler d1 execute run-techpack-prod --file=./migrations/0001_initial_foundation.sql
wrangler d1 execute run-techpack-prod --file=./migrations/0002_auth_sessions_rbac_assets.sql
```
Or invoke `await runDatabaseMigrations(new CloudflareD1WorkerDriver(env.DB))` during Worker initialization.
