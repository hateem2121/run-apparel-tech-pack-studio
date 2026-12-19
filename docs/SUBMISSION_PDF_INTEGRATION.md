# Submission PDF Snapshot & Review Summary Integration (Milestone 9)

**Publisher Engine:** `src/domain/pdfPublishingEngine.ts` (Milestone 8 — reused, not rebuilt)  
**Workflow Integration:** `src/server/submissionWorkflowService.ts`  
**Endpoints:**
- `GET /api/v1/submissions/:submissionId/pdf` (raw PDF or `?format=json`)
- `GET /api/v1/submissions/:submissionId/review-summary-pdf` (raw PDF or `?format=json`)

---

## 1. Strict Separation of PDF Document Classes

Milestone 9 preserves a hard boundary between three distinct document artifacts:

| Document Class | When Generated | Storage & Immutability | Watermark / Status Label |
| :--- | :--- | :--- | :--- |
| **1. Customer Working Draft PDF** | On demand from editable workspace (Milestone 8 publisher) | Audited in `pdf_export_audits`; reflects current draft | `Draft` (`DRAFT — NOT APPROVED FOR PRODUCTION`) or truthful review state |
| **2. Original Submitted Tech-Pack PDF** | Once at submission commit time from the exact frozen snapshot | Stored immutably in R2 (`submissions/<projectId>/<submissionId>/submitted_tech_pack.pdf`) with SHA-256 recorded in `submission_records_meta`; **never overwritten** | `In Review` (`SUBMITTED FOR REVIEW — NOT FACTORY APPROVED`) |
| **3. Separate Review Summary PDF** | On demand for any committed submission | Dynamically compiled as a **separate** paginated PDF (`Page X of Y` footers) containing submission metadata, append-only review decisions, structured feedback, and customer responses | Explicitly states `NOT FACTORY APPROVED` on every page footer |

---

## 2. Checksum Verification & Historical Accuracy

- Every Original Submitted PDF is generated using the Milestone 8 `comprehensive_factory_tech_pack` preset strictly against the frozen `immutable_payload_json` snapshot and verified with `verifyGeneratedPdfBuffer(...)` prior to atomic commit.
- On every download via `GET /api/v1/submissions/:submissionId/pdf`, the backend reads the frozen R2 object and recomputes its SHA-256 hash against `submission_records_meta.submitted_pdf_sha256_hex`. Any checksum mismatch fails closed with an integrity error rather than returning corrupted bytes.
- Later edits to the customer's working draft, subsequent revisions, review decisions (`Revision Requested`, `Staff Accepted`), or later resubmissions **never** rewrite or mutate an earlier submission's Original Submitted PDF.

---

## 3. Protected Download Headers

Both PDF endpoints require authenticated session cookies + tenant/role authorization and emit:
- `Cache-Control: private, no-store, max-age=0`
- `X-Content-Type-Options: nosniff`
- `Content-Disposition: attachment; filename="..."`
- `X-Content-SHA256: <sha256Hex>`
