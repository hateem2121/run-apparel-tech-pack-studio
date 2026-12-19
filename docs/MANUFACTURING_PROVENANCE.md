# Manufacturing Provenance & Verification Invalidation (Prompt 05 §17)

## 1. Provenance Metadata on `TraceableNumber` & `TraceableString`

Every critical numeric and string manufacturing field in `TechPackProject` carries explicit provenance metadata:
- `value`: `number | null` or `string`
- `origin`:
  - `'system_structural_placeholder'` — Unconfirmed placeholder created by category scaffolding; never treated as an approved factory spec.
  - `'user_supplied'` — Entered directly by a customer or designer.
  - `'calculated_formula'` — Deterministically computed by the grading engine.
  - `'verified_manufacturer_input'` — Confirmed by RUN APPAREL technical staff or factory pattern room.
  - `'imported'` — Imported from an external tech pack archive.
- `verificationStatus`:
  - `'unverified'`
  - `'user_confirmed'`
  - `'manufacturer_verified'`
- `updatedAt`, `updatedBy`, `verifiedAt`, `verifiedBy`, `verifiedRevision`, `notes`.

---

## 2. Role Governance & Automatic Verification Invalidation

1. **Role Boundary**: Only authenticated `staff` and `admin` actors can set `verificationStatus: 'manufacturer_verified'`. Customers can set `'unverified'` or `'user_confirmed'`.
2. **Automatic Invalidation on Edit**:
   - `updateTraceableNumberWithInvalidation(existing, newValue, actorUserId, currentRevisionNumber, nowIso)`
   - `updateTraceableStringWithInvalidation(existing, newValue, actorUserId, currentRevisionNumber, nowIso)`
   Whenever a numeric or string specification value changes (`existing.value !== newValue`), if the field was previously `'manufacturer_verified'` or `'user_confirmed'`, its `verificationStatus` is immediately reset to `'unverified'`, `origin` becomes `'user_supplied'`, and `verifiedRevision` is cleared.
3. **Project-Wide Diffusion Guard**: On project update (`SqliteTechPackStore.updateProject`), the server diffs incoming POMs, BOM quantities, and construction specs against the stored project and enforces automatic invalidation if a customer modifies any previously verified value.
