# Staff-Controlled Template Governance (Milestone 6)

## 1. Role-Based Access Control (RBAC) Matrix

All template governance permissions are enforced server-side in `src/server/sqliteRepository.ts` and `server.ts` using authenticated session identities (`requireSessionActor`):

| Operation | Customer (`customer`) | RUN Staff (`staff`) | Administrator (`admin`) |
|---|---|---|---|
| Browse & preview `published` templates | Allowed | Allowed | Allowed |
| View `draft`, `under_review`, `archived`, or `deprecated` templates | **Denied (Filtered out)** | Allowed | Allowed |
| Instantiate a project from a published template | Allowed | Allowed | Allowed |
| Customize own instantiated project (add/remove components, POMs, BOMs) | Allowed (Own tenant only) | Snapshot-only for customer projects | Snapshot-only for customer projects |
| Create master template draft (`POST /api/templates`) | **Denied (`403 Forbidden`)** | Allowed | Allowed |
| Edit master template draft (`PUT /api/templates/:id`) | **Denied (`403 Forbidden`)** | Allowed | Allowed |
| Submit template draft for review (`POST .../lifecycle`) | **Denied (`403 Forbidden`)** | Allowed | Allowed |
| Publish, Unpublish, Archive, or Deprecate master template | **Denied (`403 Forbidden`)** | **Denied (`403 Forbidden`)** | **Allowed (`admin` only)** |

## 2. Security Audit Trail

Every privileged template lifecycle or instantiation action writes an immutable event to `security_audit_logs`:
- `template.created`
- `template.updated`
- `template.submitted_for_review`
- `template.published`
- `template.unpublished`
- `template.archived`
- `template.deprecated`
- `template.instantiated`
- `template.migrated_to_project`
