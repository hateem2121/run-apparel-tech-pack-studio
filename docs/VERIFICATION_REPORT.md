# Milestone 3 Final Verification Report

## 1. Authentication & Authorization Implementation Status
- **First-Administrator Bootstrap & Lock Semantics:**
  - `POST /api/v1/auth/bootstrap-admin` validates `ADMIN_BOOTSTRAP_TOKEN` from `process.env.ADMIN_BOOTSTRAP_TOKEN` in constant time (`crypto.timingSafeEqual`).
  - Once the first administrator is created, `system_settings.admin_bootstrap_completed` and `users.role = 'admin'` lock the bootstrap endpoint (`403 Forbidden`) in the active database instance.
  - **Empirical Container Cold-Start Finding (`2026-11-15T14:27:31Z`):** Between the `2026-11-14T21:23Z` session and `2026-11-15T14:27:31Z`, the Google AI Studio / Cloud Run container cold-started (`PID 1 /bin/bash ./start.sh` booted at `14:27 UTC`). Because `TECHPACK_DB_PATH=/tmp/techpack.sqlite` resides on the container's ephemeral `/tmp` (`tmpfs`) filesystem, `/tmp/techpack.sqlite` was wiped by the container cold-start and re-initialized at `2026-11-15T14:27:31.380Z`. Consequently, the administrator record and bootstrap lock stored in the prior container's `/tmp/techpack.sqlite` did not survive the container cold-start. All UI and documentation explicitly describe the bootstrap lock as **locked in the current database** rather than permanently surviving database loss.
- **Sessions, Cookies, Revocation & CSRF:**
  - Sessions use 32-byte cryptographically random tokens (`generateSecureOpaqueToken`), stored only as SHA-256 hex digests (`token_sha256`) in `sessions`.
  - Cookies (`run_tp_session`) are serialized with `HttpOnly; SameSite=Lax; Path=/; Max-Age=<SESSION_TTL_HOURS * 3600>` and `Secure` when HTTPS/`NODE_ENV === 'production'`.
  - State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) enforce `X-CSRF-Token` and `Origin`/`Host` validation (`403 CsrfValidationError`).
  - Logout (`POST /api/v1/auth/logout`), explicit session revocation (`POST /api/v1/auth/sessions/:id/revoke`), password reset, and account suspension immediately revoke server sessions.
- **Invitation-Only Onboarding & Password Recovery:**
  - Public self-registration does not exist (`404`).
  - Single-use invitations (`POST /api/v1/auth/invitations`) and password recovery tokens (`POST /api/v1/auth/recovery/request`) are hashed with SHA-256 at rest, enforce TTL expiry (`INVITATION_TTL_HOURS`, 30-minute recovery TTL), reject reuse/cancelled tokens, and capture local preview messages in `dev_email_outbox` (`SqliteDevEmailCaptureAdapter`).
- **Development Fixtures Disabled:**
  - `ALLOW_DEV_AUTH_FIXTURES=false` is active in the environment and default code configuration; `X-Dev-Actor-Fixture` headers are ignored and unauthenticated API calls return `401`.

## 2. Customer & Staff Isolation Verification
- **Customer A vs. Customer B Isolation:**
  - Verified in `src/tests/security_milestone3.test.ts` (Milestone 3.2) and `src/tests/foundation.test.ts` (Subtest 5): Customer B receives `403 FORBIDDEN` when attempting to read, update, rename, duplicate, archive, view revisions/submissions, export backups, or access/delete R2 assets belonging to Customer A.
- **Staff Snapshot-Only Access Boundary:**
  - Staff (`org_run_apparel_internal`) receive `403 FORBIDDEN` on unsubmitted customer projects and private customer assets.
  - Once a customer submits a project (`POST /api/v1/projects/:id/submit`), Staff can read and review only the **immutable submitted snapshot** (`submissions.immutable_payload_json`) and assets with `isSubmissionShared = true`. Subsequent unsubmitted customer draft edits (`Rev 2+`) remain strictly hidden from Staff.
- **Privilege Escalation Prevention & Account Suspension:**
  - Customers cannot issue invitations, list users, or assign `staff`/`admin` roles (`403 FORBIDDEN`).
  - Suspending an account (`POST /api/v1/auth/users/:id/suspend`) immediately revokes all active sessions (`revoked_at`) and blocks subsequent API calls (`401`) and login attempts (`403`).

## 3. Existing Project Preservation & Legacy Fixture Ownership Analysis
- **Status of Previously Reported Projects:**
  - Starter project `prj_dev_starter_01` (`RUN-DEV-101 — AeroGrid Quarter-Zip Training Midlayer`) is intact in `/tmp/techpack.sqlite` (`revision_number: 1`, `lifecycle_state: "in_progress"`).
  - The 8 archived `TMP-CRUD-179468*` test projects (`prj_1794687819962_uxhfy8` through `prj_1794691221947_4hfra9`) created by `foundation.test.ts` Subtest 7 in the `2026-11-14` container session resided in ephemeral `/tmp/techpack.sqlite` and were cleared when the container cold-started at `2026-11-15T14:27:31Z`. `foundation.test.ts` Subtest 7 has been updated to verify `/tmp/techpack.sqlite` read/diagnostics non-destructively while running write/archive CRUD cycles in an isolated temporary `/tmp` SQLite file.
- **Accessibility of Legacy Fixture-Owned Projects (`RUN-DEV-101`):**
  - `prj_dev_starter_01` (`RUN-DEV-101`) is owned by `organization_id: "org_customer_alpha"` (`Atelier Nord Athletics`) and `owner_user_id: "usr_cust_alpha_01"`, with `0` submissions.
  - Under Milestone 3 RBAC (`ALLOW_DEV_AUTH_FIXTURES=false`):
    1. **Administrator / Staff (`org_run_apparel_internal`):** Cannot access `RUN-DEV-101` because it is an unsubmitted draft in external tenant `org_customer_alpha`.
    2. **Invited Customer in `org_customer_alpha`:** An Administrator can issue a single-use invitation for `role: "customer"` with `organizationId: "org_customer_alpha"`. Once accepted, that customer account can immediately read and edit `RUN-DEV-101` because `IdentityAccessService` scopes customer project access by `organizationId`. However, `owner_user_id` remains the legacy fixture string `"usr_cust_alpha_01"`.
  - **No Silent Ownership Transfer Executed:** Per instructions, ownership of `RUN-DEV-101` has not been silently transferred. A proposed audited, non-destructive ownership migration procedure is documented in the completion report for user authorization.

## 4. Measurement Verification & Provenance Safety
- **UI & Domain Safeguards:**
  - `verificationBasisInput` in `ProjectWorkspace.tsx` defaults to `""` (empty), requiring an explicit verification basis (`>= 3` characters) before recording any check.
  - In `applyTraceableNumberVerification` (`src/domain/schemas.ts`), `customer` actors can **never** elevate self-entered (`user_supplied`) or `calculated` measurements to `'verified'`, `'staff_reviewed'`, or `'factory_approved'` (`origin: 'verified'`, `isFactoryApproved: true`). Customer checks always record `verificationStatus: 'customer_checked'` and `isFactoryApproved: false`.
- **Server-Side Repository Enforcement & Audit Trail (`src/server/sqliteRepository.ts`):**
  - `updateProject` enforces server-side provenance rules on every `PUT /api/v1/projects/:id` call:
    1. Rejects any `customer` attempt to set `verificationStatus` to `'verified'`, `'staff_reviewed'`, or `'factory_approved'`, or `origin: 'verified'`, or `isFactoryApproved: true` (`403 AuthorizationError`).
    2. Rejects any verification lacking a declared `verificationBasis` (`>= 3` characters) or attempting to verify a `null` value.
    3. Automatically invalidates prior verification (`verificationStatus: 'unverified'`, `isFactoryApproved: false`, `invalidatedAt`, `invalidationReason`) whenever a POM `baseSizeValue.value` or `gradedValues[size].value` is modified compared to the stored record.
    4. Records dedicated `'measurement.verified'` and `'measurement.verification_invalidated'` audit events in `audit_events`.

## 5. Regression, Build, TypeScript & Browser E2E Verification Results
- `npx --yes tsx --test src/tests/foundation.test.ts src/tests/security_milestone3.test.ts`: **11/11 tests passing (0 failures)**.
- `compile_applet` (`npm run build`) & `lint_applet` (`tsc --noEmit`): **Succeeded (0 errors)**.
- `playwright-cli` live headless Chromium check against `http://localhost:3000`: **Succeeded (0 console errors, 0 page errors)**.
