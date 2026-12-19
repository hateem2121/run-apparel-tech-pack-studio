# Multi-Tenant Authorization Matrix (Milestone 3)

## 1. Governing Principles
1. **Default Deny**: Every API route resolves an `ActorIdentity` before invoking domain or repository methods. Unauthenticated requests receive `401 AUTHENTICATION_REQUIRED`.
2. **Strict Tenant Isolation**: Customer accounts (`role = 'customer'`) can only read, write, export, or manage assets for projects where `project.tenant.organizationId === actor.organizationId`.
3. **Snapshot-Scoped Staff Access Boundary**: Internal RUN APPAREL staff (`role = 'staff'` or `'admin'`) **cannot** access a customer's unsubmitted working draft (`403 FORBIDDEN`). Once a customer submits a tech pack (`POST /api/v1/projects/:id/submit`), staff access is strictly restricted to the **immutable submitted snapshot** (`submissions.immutable_payload_json`) and assets marked `sharedWithSubmission = true`. Subsequent unsubmitted customer edits to their working draft remain invisible to RUN APPAREL staff until a new submission snapshot is created.

---

## 2. Capability & Resource Authorization Matrix

| Operation / Endpoint | Customer (Own Org) | Customer (Other Org) | RUN APPAREL Staff (`staff`) | RUN APPAREL Admin (`admin`) |
| :--- | :--- | :--- | :--- | :--- |
| **Bootstrap First Admin** (`POST /api/v1/auth/bootstrap-admin`) | Denied (Requires Secret & 0 Admins) | Denied | Denied | Allowed once when 0 admins exist |
| **Issue / List / Cancel Invitations** (`/api/v1/auth/invitations`) | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` | **Allowed** |
| **List Own Brand Team Members** (`GET /api/v1/team/members`) | **Allowed (Own Org Only)** | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| **List / Invite / Revoke Brand Teammates** (`/api/v1/team/invitations*`) | **Allowed (Brand Owner `is_org_owner=1` Only; strictly locked to own org & `customer` role)** | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` (Use `/api/v1/auth/invitations`) |
| **List / Suspend / Activate Accounts** (`/api/v1/auth/accounts`) | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` | **Allowed** |
| **Revoke Own Sessions** (`/api/v1/auth/sessions/*`) | **Allowed (Own)** | Denied | **Allowed (Own)** | **Allowed (Own + Suspended Users)** |
| **Create Project** (`POST /api/v1/projects`) | **Allowed** | N/A | `403 FORBIDDEN` | `403 FORBIDDEN` (Unless own org) |
| **Read Unsubmitted Working Draft** (`GET /api/v1/projects/:id`) | **Allowed** | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| **Read Submitted Project** (`GET /api/v1/projects/:id`) | **Allowed (Working Draft)** | `403 FORBIDDEN` | **Allowed (Immutable Submitted Snapshot Only)** | **Allowed (Immutable Submitted Snapshot Only)** |
| **Modify / Rename / Archive / Restore Project** | **Allowed** | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| **Submit Immutable Snapshot** (`POST /api/v1/projects/:id/submit`) | **Allowed** | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| **Record Staff Review Decision** (`POST /api/v1/submissions/:id/review`) | `403 FORBIDDEN` | `403 FORBIDDEN` | **Allowed** | **Allowed** |
| **Mark Measurement `customer_checked`** | **Allowed** (`isFactoryApproved=false`) | `403 FORBIDDEN` | **Allowed** | **Allowed** |
| **Mark Measurement `staff_reviewed` / `verified` / `factory_approved`** | `403 FORBIDDEN` | `403 FORBIDDEN` | **Allowed** | **Allowed** |
| **Upload / Delete Project Asset** (`/api/v1/projects/:id/assets`) | **Allowed** | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| **Download Project Asset** (`GET .../assets/:assetId/download`) | **Allowed** | `403 FORBIDDEN` | **Allowed ONLY if project submitted & `sharedWithSubmission=true`** | **Allowed ONLY if project submitted & `sharedWithSubmission=true`** |
| **Export / Import Portable Backup** (`/api/v1/projects/:id/backup`) | **Allowed** | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| **View Audit Events** (`GET /api/v1/audit-events`) | **Scoped to Own Org** | Denied | **Global Audit Read** | **Global Audit Read** |
