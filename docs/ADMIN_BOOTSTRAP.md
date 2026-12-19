# First-Admin Bootstrap Procedure (Milestone 3)

## 1. Purpose
Because RUN APPAREL Tech Pack Studio disables public self-registration, a freshly provisioned database requires a secure, one-time mechanism to initialize the first `admin` account without hardcoding default admin credentials in source code or migrations.

---

## 2. Guarded Bootstrap Mechanism
Endpoint: `POST /api/v1/auth/bootstrap-admin`

### Preconditions Enforced by `AccountSessionService.bootstrapFirstAdmin()`
1. **`ADMIN_BOOTSTRAP_TOKEN` Configured**: The server environment must define a non-empty `ADMIN_BOOTSTRAP_TOKEN` (in local preview, defaults to `dev-bootstrap-admin-token-run-apparel` as documented in `.env.example`; in production, must be a high-entropy secret).
2. **Constant-Time Secret Verification**: The submitted `bootstrapSecret` must match `ADMIN_BOOTSTRAP_TOKEN` via `crypto.timingSafeEqual`. Invalid secrets are rejected with `403 FORBIDDEN` and logged as `auth_bootstrap_admin` failure events in `audit_events`.
3. **Zero Existing Admin Check & Permanent Lock**:
   - Queries both `system_settings WHERE key = 'admin_bootstrap_completed'` and `SELECT COUNT(*) FROM accounts WHERE role = 'admin'`.
   - If either indicates an administrator already exists, the endpoint permanently rejects all future requests with `409 ADMIN_ALREADY_BOOTSTRAPPED`.

---

## 3. Atomic Execution Flow
Upon valid secret verification when 0 admins exist:
1. Creates the administrator account (`role = 'admin'`, `organization_id = 'org_run_apparel_internal'`) with `scrypt` password hashing.
2. Writes `admin_bootstrap_completed = { completedAt, adminAccountId, email }` into `system_settings` inside the same `driver.batch([...])` transaction.
3. Issues an authenticated `HttpOnly` session cookie (`run_tp_session`) and CSRF token.
4. Appends an immutable `auth_bootstrap_admin` audit event.
