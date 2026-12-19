# Submission & Review Performance Benchmark Report (Milestone 9)

**Benchmark Test:** `src/tests/submission_review_milestone9.test.ts` (Test 5: Performance Benchmark)  
**Environment:** Linux container (AI Studio Preview), Node.js v22 (`node:sqlite` + local filesystem R2 preview driver in `/tmp`), single-process Express/TSX runtime.  
**Note:** All figures below are actual measured timings recorded from live test execution (`[M9_BENCHMARK]`); no synthetic or estimated values are reported.

---

## 1. Benchmark Workload Configuration

- **Organizations & Queue Scale**: Multiple customer organizations with **207 total committed submissions** in SQLite (`submission_records_meta` + `submissions`).
- **Large Tech Pack Complexity**: **213 Points of Measure (POMs)** across full size grading tables, BOM entries, construction operations, multiple 2D drawing views, and frozen attachments.
- **Pagination**: Server-side SQLite pagination (`page`, `pageSize`) with composite indexes on `submission_records_meta(submission_state, submitted_at)` and `submission_records_meta(project_id, submission_sequence)`.

---

## 2. Actual Measured Results

| Operation | Workload | Measured Duration (Latest Post-Fix Run) | Prior Full-Suite Run |
| :--- | :--- | ---: | ---: |
| **Submission Generation + Immutable PDF Render + Freeze** | 213-POM project -> frozen snapshot + verified PDF + SQLite batch | **647.7 ms** | 704.6 ms |
| **Staff Review Queue Paginated Fetch** | Page fetch across 207 multi-org submissions with FIFO priority sort | **28.8 ms** | 27.0 ms |
| **Submission Detail Retrieval** | Full 213-POM frozen snapshot + frozen assets + feedback + decisions | **20.3 ms** | 16.6 ms |
| **Immutable Submitted PDF Download + SHA-256 Verify** | R2 read + cryptographic SHA-256 integrity verification | **2.5 ms** | 2.4 ms |
| **Deterministic 14-Domain Version Comparison** | Comparing two 213-POM submitted snapshots | **16.5 ms** | 18.4 ms |
| **Structured Feedback Creation** | Entity-linked feedback insert + audit + notification | **9.1 ms** | 6.9 ms |
| **Workflow State Transition** | Optimistic-concurrency guarded transition + audit | **3.5 ms** | 2.2 ms |

### Process Memory Usage at Benchmark Completion
- **RSS (Resident Set Size)**: `723.8 MB` (694.5 MB in full-suite run)
- **V8 Heap Used**: `341.2 MB` (340.7 MB in full-suite run)

---

## 3. Observations & Scaling Notes

- Server-side pagination avoids loading all customer projects or all frozen payloads into the browser; queue page fetches across 207 submissions complete in **< 30 ms**.
- Immutable PDF rendering for a 213-POM tech pack completes in **~650 ms** and is paid only once at submission commit time; subsequent downloads verify the cached frozen PDF in **~2.5 ms**.
- **Production Scaling Caveat**: Because `SUBMISSION_SUMMARY_SELECT_SQL` uses `json_extract(s.immutable_payload_json, ...)` for frozen style fields, when migrating to Cloudflare D1 with thousands of submissions in Milestone 10, denormalizing `frozen_style_code`, `frozen_style_name`, and `frozen_category_id` into indexed columns on `submission_records_meta` is recommended to keep D1 row reads minimal.
