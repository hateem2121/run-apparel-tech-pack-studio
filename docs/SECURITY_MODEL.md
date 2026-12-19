# Security, Authentication & Multi-Tenant Isolation Model (Milestone 3)

## 1. Invitation-Only Authentication & Session Security
1. **No Public Self-Registration**: Public signup routes are omitted. New accounts can only be created via an Admin-issued single-use invitation (`POST /api/v1/auth/invitations` -> `POST /api/v1/auth/invitations/accept`) or the one-time guarded First-Admin Bootstrap (`POST /api/v1/auth/bootstrap-admin`).
2. **Password & Token Cryptography**:
   - Passwords require at least 12 characters and are hashed using `crypto.scryptSync` (`N=16384, r=8, p=1`) with a unique 16-byte random salt per user and verified via `crypto.timingSafeEqual`.
   - Invitation tokens (`inv_tok_*`), password recovery tokens (`rec_tok_*`), and session tokens (`ses_tok_*`) are generated with 256 bits of CSPRNG entropy and stored strictly as **SHA-256 hex digests** at rest.
3. **Opaque HttpOnly Session Cookies & CSRF Protection**:
   - Session tokens are delivered exclusively via `Set-Cookie: run_tp_session=<token>; Path=/; HttpOnly; SameSite=Lax` (plus `; Secure` in production) and are **never** stored in `localStorage`.
   - Logging in or accepting an invitation automatically rotates the session ID and revokes any prior session cookie to prevent session fixation.
   - State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated via cookies must pass both `Origin`/`Host` validation and constant-time `x-csrf-token` validation (`verifyCsrfAndOrigin`).
4. **Sliding-Window Rate Limiting**:
   - `AuthRateLimiter` protects `/api/v1/auth/login`, `/api/v1/auth/invitations/accept`, `/api/v1/auth/password-recovery/*`, and `/api/v1/auth/bootstrap-admin` against brute-force abuse (`429 RATE_LIMITED`).
5. **Development Fixture Hard Lock**:
   - `isDevAuthFixturesAllowed(env)` disables `x-dev-actor-fixture` whenever `NODE_ENV === 'production'` or `ALLOW_DEV_AUTH_FIXTURES === 'false'`.

---

## 2. Multi-Tenant Object-Level Authorization & Snapshot-Scoped Staff Boundary
Enforced in `src/services/authService.ts` (`IdentityAccessService`) and `src/server/sqliteRepository.ts`:
- **Customer Isolation**: `customer` actors can only read, write, export, or manage assets for projects where `project.tenant.organizationId === actor.organizationId`.
- **Snapshot-Only Staff Access**:
  - `staff` and `admin` actors **cannot** read a customer's unsubmitted working draft (`403 FORBIDDEN`).
  - Once a customer submits a project (`hasSubmittedSnapshot = true`), `staff` and `admin` actors inspecting the project receive **only the latest immutable submitted snapshot** (`submissions.immutable_payload_json`) and assets marked `sharedWithSubmission = true`. Subsequent unsubmitted customer edits to their working draft remain strictly private to the customer organization.

---

## 3. R2 Asset Security & Safe Grading Expression Evaluation
- **Asset Upload Hardening**: `ProjectAssetStorageService` enforces a 5 MB limit, allowlisted MIME types (`image/png`, `image/jpeg`, `image/webp`, `image/svg+xml`, `application/pdf`), a dangerous extension blocklist (`.exe`, `.sh`, `.js`, `.html`, etc.), path-traversal key rejection, and active SVG `<script>`/`onload`/`<foreignObject>` sanitization, serving downloads with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.
- **Zero `eval()` in Formula Grading**: `src/domain/measurementEngine.ts` uses a custom recursive-descent arithmetic parser accepting only numbers, `+`, `-`, `*`, `/`, parentheses, and `BASE`, `INDEX`, `STEP`.
