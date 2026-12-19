# Submission & Review Authorization Matrix (Milestone 9)

**Enforcement:** Server-side deny-by-default RBAC in `server.ts` + `src/server/submissionWorkflowService.ts`  
**Approved Version 1 Roles:** `customer`, `staff`, `admin` (no public self-registration, no extra public roles added)

---

## 1. Endpoint Authorization Matrix

Every endpoint requires an authenticated `HttpOnly` session cookie (`run_tp_session`). Every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) additionally enforces `x-csrf-token` validation against the active server-side session record.

| Endpoint | Unauthenticated | Customer (Owner Org) | Customer (Other Org) | RUN APPAREL Staff | Administrator |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST /api/v1/projects/:projectId/submissions` | `401` | Allow (own project only) | `403` | `403` | `403` (cannot submit as customer) |
| `GET /api/v1/projects/:projectId/submissions` | `401` | Allow (own project) | `403` | Allow (committed only) | Allow |
| `GET /api/v1/review-queue` | `401` | `403` | `403` | Allow (committed only) | Allow (committed only) |
| `GET /api/v1/submissions/compare` | `401` | Allow (own project rounds) | `403` | Allow (same project) | Allow |
| `GET /api/v1/submissions/:id` | `401` | Allow (own org) | `403` | Allow (read-only snapshot) | Allow |
| `GET /api/v1/submissions/:id/pdf` | `401` | Allow (own org) | `403` | Allow | Allow |
| `GET /api/v1/submissions/:id/review-summary-pdf` | `401` | Allow (own org) | `403` | Allow | Allow |
| `GET /api/v1/submissions/:id/assets/:frozenAssetId` | `401` | Allow (own org) | `403` | Allow (frozen shared only) | Allow |
| `POST /api/v1/submissions/:id/start-review` | `401` | `403` | `403` | Allow | Allow |
| `POST /api/v1/submissions/:id/assign` | `401` | `403` | `403` | Allow | Allow |
| `POST /api/v1/submissions/:id/decisions` | `401` | `403` | `403` | Allow | Allow |
| `POST /api/v1/submissions/:id/feedback` | `401` | `403` | `403` | Allow | Allow |
| `POST /api/v1/submissions/:id/feedback/:fbId/responses` | `401` | Allow (own org) | `403` | Allow | Allow |
| `POST /api/v1/submissions/:id/feedback/:fbId/verify` | `401` | `403` | `403` | Allow | Allow |
| `POST /api/v1/submissions/:id/withdraw` | `401` | Allow (own org, pre-accept) | `403` | `403` | Allow |
| `POST /api/v1/submissions/:id/archive` | `401` | `403` | `403` | `403` | Allow (terminal states) |
| `GET /api/v1/notifications` | `401` | Own org only | Own org only | Staff queue + own user | Staff queue + own user |
| `POST /api/v1/notifications/:id/read` | `401` | Own recipient only | `403` | Own recipient only | Own recipient only |

---

## 2. Hard Isolation Invariants Verified

1. **Unsubmitted Working Drafts**: Staff cannot list, query, or open unsubmitted customer projects or private working drafts (`GET /api/v1/review-queue` strictly excludes unsubmitted drafts; live project edit routes deny staff).
2. **Private Project Assets**: Working assets with `is_submission_shared = 0` cannot be frozen into submissions and cannot be downloaded by staff.
3. **Read-Only Review Boundary**: Inspecting a submission grants zero write access to the customer's working project (`PUT /api/v1/projects/:id` rejects staff).
4. **No Reviewer Impersonation**: Customers receive `403` on start-review, assign, decisions, staff feedback creation, and reviewer feedback verification.
5. **Session Revocation**: Immediately upon logout, session revocation, or user suspension, prior cookies are rejected with `401`.
