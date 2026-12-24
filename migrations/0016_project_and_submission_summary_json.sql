-- Migration 0016: Materialized Project & Submission Summary Columns
-- Additive and non-destructive: persists compact summary JSON on projects and
-- submissions so GET /api/v1/projects?view=summary avoids reading full
-- payload_json / immutable_payload_json blobs and running per-row Zod schema
-- migration + validation on the hot path. Legacy rows with NULL summary_json
-- are transparently computed and backfilled on read.

ALTER TABLE projects ADD COLUMN summary_json TEXT;
ALTER TABLE submissions ADD COLUMN summary_json TEXT;
