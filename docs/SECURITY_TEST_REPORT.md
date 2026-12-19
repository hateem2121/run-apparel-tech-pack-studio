# Automated Security & Regression Test Report (Milestone 3)

## 1. Test Suite Execution Summary
- **Command**: `npx --yes tsx --test src/tests/foundation.test.ts src/tests/security_milestone3.test.ts`
- **Total Suites / Top-Level Tests**: 11 (8 Foundation & Milestone 2 Regression Tests + 3 Comprehensive Milestone 3 End-to-End Security Suites)
- **Status**: **100% PASSING (11/11 Pass, 0 Fail)**

---

## 2. Verified Security Controls (`src/tests/security_milestone3.test.ts`)

### Suite `Milestone 3.1`: Authentication, Invitations, Sessions, CSRF & Account Lifecycle
- **Public Self-Registration Blocked**: `POST /api/v1/auth/register` returns `404`.
- **Dev Fixture Isolation**: With `ALLOW_DEV_AUTH_FIXTURES=false`, `x-dev-actor-fixture` returns `401 AUTHENTICATION_REQUIRED`.
- **First-Admin Bootstrap**: Rejects wrong secret (`403`), accepts valid secret (`201`), sets `HttpOnly` cookie, and permanently blocks repeat bootstrap (`409 ADMIN_ALREADY_BOOTSTRAPPED`).
- **CSRF & Origin Validation**: State-changing `POST` without `x-csrf-token` or with cross-origin `Origin: https://malicious-site.example.com` is rejected with `403 CSRF_INVALID`.
- **Invitation Lifecycle**:
  - Admin issues invitation (`inv_tok_*`); verified `invitations.token_hash` stores SHA-256 digest (not raw token).
  - Verified `dev_email_outbox` captures invitation email.
  - Weak password (<12 chars) rejected (`400`).
  - Valid acceptance activates account (`201`).
  - Reusing accepted single-use invitation rejected (`409 INVITATION_ALREADY_USED`).
  - Non-admin (`customer`) invitation creation rejected (`403`).
  - Cancelled invitation acceptance rejected (`410 INVITATION_CANCELLED`).
  - Expired invitation acceptance rejected (`410 INVITATION_EXPIRED`).
- **Session Fixation & Rotation**: Logging in while holding an existing session cookie rotates the cookie and immediately invalidates the prior session cookie (`401`).
- **Password Recovery**: Single-use recovery token (`rec_tok_*`) rotates password, revokes prior sessions, and blocks token reuse (`409 RECOVERY_TOKEN_USED`).
- **Account Suspension**: Admin suspending an account immediately revokes active sessions (`401`) and blocks subsequent login (`403`).

### Suite `Milestone 3.2`: Multi-Tenant RBAC, Snapshot-Scoped Staff Boundary & R2 Asset Security
- **Cross-Tenant Isolation (Customer A vs. Customer B)**: Customer B receives `403 FORBIDDEN` when attempting to read, list, or export Customer A's project or assets.
- **Unsubmitted Working Draft Protection from Staff**: Before Customer A submits their project, RUN APPAREL Staff (`staff`) receives `403 FORBIDDEN` on `GET /api/v1/projects/:id` and `GET /api/v1/projects/:id/assets/:assetId/download`.
- **Snapshot-Only Staff Access After Submission**: After Customer A submits Revision 1 (`"Submitted V1 Windbreaker"`) and subsequently edits their working draft (`"UNSUBMITTED SECRET WORKING DRAFT V2"`), Staff inspecting `GET /api/v1/projects/:id` receives **only** the immutable Revision 1 snapshot (`"Submitted V1 Windbreaker"`), never the unsubmitted working draft edits.
- **R2 Asset Validation & SVG Sanitization**:
  - Dangerous extensions (`malware.exe`) and unsupported MIME types (`application/zip`) rejected (`400`).
  - Malicious SVG containing `<script>`, `onload=`, `onclick=`, and `<foreignObject>` is sanitized at upload and served with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.

### Suite `Milestone 3.3`: Verification Provenance, Invalidation & Storage Drivers
- **Production Fixture Lock**: `isDevAuthFixturesAllowed({ NODE_ENV: 'production', ALLOW_DEV_AUTH_FIXTURES: 'true' }) === false`.
- **Verification Provenance & Automatic Invalidation**:
  - Customer blocked from setting `factory_approved` (`throws Error`).
  - Customer sets `customer_checked` (`isFactoryApproved: false`).
  - Staff sets `factory_approved` (`isFactoryApproved: true`).
  - Editing the measurement value automatically resets `verificationStatus` to `'unverified'` and `isFactoryApproved` to `false` with `invalidatedAt` and `invalidationReason`.
- **Path Traversal Prevention**: `EphemeralFilesystemR2Driver` rejects `../../etc/passwd`.
