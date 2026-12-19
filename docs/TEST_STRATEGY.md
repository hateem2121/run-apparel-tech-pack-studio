# Verification & Automated Test Strategy (Milestone 5)

## 1. Testing Philosophy

Every milestone leaves the repository in a buildable, type-checked, and automated-test-verified state. Tests exercise actual domain engines, fixed-point grading math, cross-POM dependency graphs, cryptography, HTTP session/CSRF middleware, SQLite `VACUUM INTO` sanitization, R2 asset security, and 2D vector CAD engines — never mocked return values.

---

## 2. Automated Test Suites (`45 / 45 Passing Subtests` across 7 Test Files)

Execute all 7 suites via `npm test`:
```bash
npm test
```

1. **Suite A — Foundation & Milestone 2 Regression (`src/tests/foundation.test.ts`, 8/8 PASS)**
2. **Suite B — Milestone 3 Security, Auth, RBAC & R2 Assets (`src/tests/security_milestone3.test.ts`, 3/3 PASS)**
3. **Suite C — Milestone 4 2D Vector CAD, Bidirectional Callouts, SVG Sanitizer & VectorCraft WASM (`src/tests/drawing_milestone4.test.ts`, 5/5 PASS)**
4. **Suite D — Milestone 5 Manufacturing Specification Engine & Backup Remediation (`src/tests/manufacturing_milestone5.test.ts`, 5/5 PASS)**
5. **Suite E — Milestone 6 Parameterized Template Registry & Governance (`src/tests/template_milestone6.test.ts`, 6/6 PASS)**:
   - Parameterized catalog audit across all 79 built-in templates, 31 component blocks, and 75 canonical POMs; component conflict detection, 7 representative workflows, RBAC governance, and non-destructive project migration.
6. **Suite F — Milestone 7 Document Import Studio & Non-AI OCR (`src/tests/import_milestone7.test.ts`, 8/8 PASS)**:
   - `.csv`, `.xlsx`, `.pdf`, `.svg`, raster images, `.runpack.json`, mapping profiles, field provenance, and transactional reconciliation.
7. **Suite G — Milestone 8 Factory-Grade PDF Tech-Pack Publishing Engine (`src/tests/pdf_milestone8.test.ts`, 10/10 PASS)**:
   - Warning-based Draft export & zero-value safety (`—` never `0`), imperial fraction formatting, all 7 presets & 4 paper/orientation combinations, wide matrix column partitioning & super-tall row chunking, immutable snapshot status authority, live Express HTTP `?format=binary` + CSRF + `Cache-Control: private, no-store`, multi-tenant & staff snapshot RBAC, raw SVG extraction & active-content neutralization + Mozilla `pdfjs-dist` text verification, cover layout styles (`dossier_grid`/`minimal_technical`/`split_visual`) & drawing view filters, header/footer collision protection + provenance path stripping, and authorized PNG brand logo embedding with cross-tenant rejection.

---

## 3. End-to-End Browser Visual QA & Performance Benchmarking

- **Real Browser Visual Inspection (`playwright-cli` + Headless Chromium):** Verifies lazy chunk loading, real Mozilla PDF.js (`pdfjs-dist` + Web Worker) canvas rendering on Cover (`dossier_grid` & `split_visual`), Technical Flat Drawing + Callout Legend, Landscape Multi-Size Grading Matrix, US Letter switching, and second product category (**Structured 6-Panel Cap**) with pixel inspection of screenshots and zero mutation of `RUN-DEV-101`.
- **Measured Performance Benchmarks:** Directly measures prep/layout/render duration, page count, file size, heap delta, PDF validity, `/Outlines`, and `0` blank pages across 6 distinct garment/headwear/bag archetypes plus a 210-POM × 10-size / 64-page high-complexity stress packet (see `docs/PDF_PERFORMANCE_BENCHMARKS.md` and `docs/PDF_TEST_REPORT.md`).



---

## 4. Milestone 9 Submission, Review, Security, Reliability & E2E Test Coverage

- **Dedicated Milestone 9 Automated Suite (`src/tests/submission_review_milestone9.test.ts`)**:
  - **Test 1 (Submissions & Immutability)**: Authorized customer submission, cross-tenant/staff submit rejection, frozen JSON & drawing hashes, frozen shared attachments vs. rejected private attachments, immutable submitted PDF checksum verification, idempotency replay, optimistic concurrency conflict (`409`), and validation warning non-blocking disclosure.
  - **Test 2 (Review Workflow, Structured Feedback, Resubmission, Comparison & Approval Semantics)**: Staff queue filtering (excluding unsubmitted drafts), read-only inspection, entity-linked & 2D-drawing-pinned feedback, invalid state transition rejection (`409`), customer feedback response vs. reviewer verification separation, multi-round resubmission & automatic supersession, deterministic 14-domain comparison (including unit-mismatch & unchanged-resubmission warnings), stale feedback link detection, separate Review Summary PDF verification, and strict `Staff Accepted` ≠ `Factory Approved` enforcement.
  - **Test 3 (HTTP Security, Session Cookies, CSRF & Multi-Tenant Isolation)**: Real Express server with `HttpOnly` session cookies (`run_tp_session`), `x-csrf-token` enforcement (`403 CSRF_INVALID`), Customer B cross-tenant denial on submissions/PDFs/queue/notifications, `Cache-Control: private, no-store, max-age=0` + `X-Content-Type-Options: nosniff`, unauthenticated `401` denial, and immediate session revocation on logout.
  - **Test 4 (Reliability & Concurrency Recovery)**: Staged R2 object rollback on simulated PDF failure and asset-stage failure (zero orphan SQLite/R2 records), concurrent reviewer optimistic concurrency conflict (`409`), and non-blocking notification dispatch failure handling.
  - **Test 5 (Performance Benchmark)**: 207 multi-org submissions + 213-POM large tech pack measuring submission generation + PDF render, paginated queue retrieval, snapshot detail load, PDF SHA-256 verification, 14-domain comparison, feedback creation, state transitions, and process RSS/heap memory.
- **Full Regression Suite (`npm test`)**: Runs all 8 suites (**50 / 50 passing**, 0 failed, 0 skipped), confirming zero regressions across Milestones 1–9.
- **Real-Browser Multi-Account E2E (`playwright-cli` + Headless Chromium)**: Full 27-step customer-to-staff cycle across Admin, Customer A, Customer B, and RUN APPAREL Staff with visual screenshot inspection across two verification rounds (see `docs/MILESTONE9_E2E_REPORT.md`).
