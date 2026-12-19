# Threat Model & Security Controls (Milestone 3)

## 1. Threat Actors & Assets Protected
- **Assets**: Proprietary customer apparel tech packs (POM grading specs, BOM cost/supplier references, CAD technical sketches), account credentials, invitation tokens, and manufacturing verification provenance.
- **Threat Actors**:
  1. Unauthenticated external attackers attempting unauthorized account creation, credential stuffing, or API access.
  2. Authenticated tenant users (`customer` in Org B) attempting horizontal privilege escalation (IDOR) against Org A's projects, revisions, backups, or assets.
  3. Authenticated customer users attempting vertical privilege escalation (issuing invitations, faking `factory_approved` manufacturing verification status).
  4. Curious internal reviewers (`staff`) attempting premature inspection of unsubmitted customer working drafts.
  5. Cross-Site Scripting (XSS) / Cross-Site Request Forgery (CSRF) via malicious SVG uploads or third-party websites.

---

## 2. Mitigations Implemented

| Threat / Attack Vector | Mitigation Implemented | Verification Reference |
| :--- | :--- | :--- |
| **Unauthorized Self-Registration** | Public signup routes omitted (`404`). Accounts can only be created via single-use Admin-issued invitation tokens or the one-time guarded First-Admin Bootstrap. | `security_milestone3.test.ts` (Milestone 3.1) |
| **Database Token Leakage** | Raw session tokens (`ses_tok_*`), invitation tokens (`inv_tok_*`), and recovery tokens (`rec_tok_*`) are hashed with SHA-256 before persistence. Passwords use `scrypt` (N=16384, r=8, p=1) + 16-byte random salt + `timingSafeEqual`. | `src/server/securityService.ts` |
| **Session Hijacking via XSS (`localStorage`)** | Session tokens are never stored in `localStorage`. Delivered exclusively in `HttpOnly; SameSite=Lax; Path=/` cookies (`run_tp_session`). | `src/server/securityService.ts`, `src/services/apiClient.ts` |
| **Session Fixation** | Logging in or accepting an invitation automatically revokes any pre-existing session cookie and rotates the session ID and token. | `security_milestone3.test.ts` (Milestone 3.1) |
| **Cross-Site Request Forgery (CSRF)** | State-changing cookie-authenticated requests require both `Origin`/`Host` validation and a matching `x-csrf-token` synchronized in memory (`verifyCsrfAndOrigin`). | `security_milestone3.test.ts` (Milestone 3.1) |
| **Credential Brute-Force / Abuse** | `AuthRateLimiter` enforces sliding-window IP rate limits on login, invitation acceptance, password recovery, and admin bootstrap, returning `429 RATE_LIMITED` + `Retry-After`. | `src/server/securityService.ts` |
| **Development Fixture Bypass in Production** | `isDevAuthFixturesAllowed(env)` hard-disables `x-dev-actor-fixture` whenever `NODE_ENV === 'production'` or `ALLOW_DEV_AUTH_FIXTURES === 'false'`. | `security_milestone3.test.ts` (Milestone 3.1 & 3.3) |
| **Cross-Tenant IDOR & Staff Draft Snooping** | `IdentityAccessService` + `SqliteTechPackStore` enforce tenant checks on every query and serve only `latestSubmission.immutable_payload_json` to staff when a project has been submitted. | `security_milestone3.test.ts` (Milestone 3.2) |
| **False Manufacturing Approval Claims** | `applyTraceableNumberVerification` blocks customers from setting `factory_approved` or `staff_reviewed`; `updateTraceableNumberWithInvalidation` resets verified cells to `unverified` whenever modified. | `security_milestone3.test.ts` (Milestone 3.3) |
| **Stored XSS / Path Traversal in Asset Uploads** | `ProjectAssetStorageService` blocks dangerous extensions, enforces MIME/size limits, strips `<script>`/`onload`/`<foreignObject>` from SVGs, rejects `..` keys, and serves downloads with `Content-Security-Policy: sandbox` + `X-Content-Type-Options: nosniff`. | `security_milestone3.test.ts` (Milestone 3.2 & 3.3) |
