# Authentication & Session Security Design (Milestone 3)

## 1. Invitation-Only Account Model
RUN APPAREL Tech Pack Studio operates strictly as an **invitation-only B2B technical specification workspace**. Public self-registration (`/register`, `/signup`) does not exist.

### Supported Account Roles
- **`customer`**: External apparel brand technical designers and product developers scoped strictly to their assigned `organizationId`.
- **`staff`**: Internal RUN APPAREL technical development engineers and reviewers scoped to `org_run_apparel_internal` with read/review access strictly limited to immutable customer-submitted snapshots (`submissions.immutable_payload_json`).
- **`admin`**: Internal RUN APPAREL security and workspace administrators capable of issuing invitations, suspending/reactivating accounts, revoking sessions, and reviewing submitted tech packs.

---

## 2. Cryptographic Token & Password Storage
1. **Password Hashing (`scrypt`)**:
   - Passwords must be at least 12 characters (`MIN_PASSWORD_LENGTH = 12`).
   - Hashed using Node.js `crypto.scryptSync(password, saltHex, 64, { N: 16384, r: 8, p: 1 })` with a unique 16-byte cryptographic random salt per account.
   - Verified using constant-time `crypto.timingSafeEqual` to prevent timing side-channel leaks.
2. **Invitation Tokens (`inv_tok_*`)**:
   - Generated using 256 bits of CSPRNG entropy (`crypto.randomBytes(32)`).
   - Stored in `invitations.token_hash` strictly as a **SHA-256 hex digest**. The raw token is returned once at issuance and captured in `dev_email_outbox` during local preview.
   - Enforces single-use consumption (`status = 'accepted'`), expiration (`expires_at`), and administrative revocation (`status = 'cancelled'`).
3. **Password Recovery Tokens (`rec_tok_*`)**:
   - Generated using 256 bits of CSPRNG entropy and stored strictly as a SHA-256 hash in `password_recovery_tokens.token_hash`.
   - Single-use and time-limited (2 hours). Consuming a recovery token immediately revokes all prior sessions for that account.

---

## 3. Server-Controlled Sessions & Cookie Hardening
- **Session Storage (`sessions` table)**:
  - Each login or invitation acceptance generates a 256-bit opaque session token (`ses_tok_*`) and a 192-bit CSRF token (`csrf_*`).
  - Only `SHA-256(rawSessionToken)` is persisted in `sessions.token_hash`.
- **Cookie Transport (`run_tp_session`)**:
  - Delivered via `Set-Cookie: run_tp_session=<token>; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800` (with `; Secure` automatically enabled when `NODE_ENV === 'production'`).
  - Bearer session tokens are **never** stored in browser `localStorage` or `sessionStorage`.
- **Session Fixation Prevention**:
  - Authenticating via `/api/v1/auth/login` or `/api/v1/auth/invitations/accept` while holding an existing session cookie automatically revokes the prior session row before issuing a fresh session ID and token.
- **Immediate Revocation on Suspension**:
  - When an administrator suspends an account (`POST /api/v1/auth/accounts/:id/status`), all active sessions for that account are atomically revoked in SQLite/D1.

---

## 4. CSRF & Origin Protection
- Every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated via the `run_tp_session` cookie requires:
  1. Valid `Origin` (or `Referer`) header matching the server `Host` when browser origin headers are present.
  2. Valid `x-csrf-token` header matching the active session's `csrf_token` via constant-time `timingSafeEqual`.

---

## 5. Development Fixture Isolation
- Development identity fixtures (`x-dev-actor-fixture`) are controlled by `isDevAuthFixturesAllowed(env)`.
- Whenever `NODE_ENV === 'production'` OR `ALLOW_DEV_AUTH_FIXTURES === 'false'`, fixture headers are completely ignored and unauthenticated requests return `401 AUTHENTICATION_REQUIRED`.
