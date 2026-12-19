-- Migration 0013: Review Queue Indexes & Denormalized Style Summary Columns
-- Additive and non-destructive: preserves all immutable submission snapshots
-- while allowing staff review queue filtering, sorting, and pagination in SQLite/D1
-- without per-row json_extract(immutable_payload_json) calls or full-table scans.

ALTER TABLE submission_records_meta ADD COLUMN style_code TEXT;
ALTER TABLE submission_records_meta ADD COLUMN style_name TEXT;
ALTER TABLE submission_records_meta ADD COLUMN category_id TEXT;

-- One-time backfill of existing metadata rows from their immutable snapshot payload,
-- falling back to the project table if a legacy payload lacks a style field.
UPDATE submission_records_meta
SET
  style_code = COALESCE(
    (SELECT json_extract(s.immutable_payload_json, '$.style.styleCode')
     FROM submissions s
     WHERE s.id = submission_records_meta.submission_id),
    (SELECT p.style_code
     FROM projects p
     WHERE p.id = submission_records_meta.project_id)
  ),
  style_name = COALESCE(
    (SELECT json_extract(s.immutable_payload_json, '$.style.styleName')
     FROM submissions s
     WHERE s.id = submission_records_meta.submission_id),
    (SELECT p.style_name
     FROM projects p
     WHERE p.id = submission_records_meta.project_id)
  ),
  category_id = COALESCE(
    (SELECT json_extract(s.immutable_payload_json, '$.style.categoryId')
     FROM submissions s
     WHERE s.id = submission_records_meta.submission_id),
    (SELECT p.category_id
     FROM projects p
     WHERE p.id = submission_records_meta.project_id)
  )
WHERE style_code IS NULL OR style_name IS NULL OR category_id IS NULL;

-- Covering index on submissions ordered by submitted_at DESC (with id tiebreaker)
-- so index-ordered pagination, filtered COUNT(*), state facets, and priority_default
-- page_ids selection avoid scanning submissions table pages containing immutable_payload_json.
CREATE INDEX IF NOT EXISTS idx_submissions_submitted_at
  ON submissions(submitted_at DESC, id ASC, project_id, review_status);

CREATE INDEX IF NOT EXISTS idx_submissions_org_submitted
  ON submissions(organization_id, submitted_at DESC);

-- Composite indexes on submission_records_meta for staff review queue filters and sorts.
CREATE INDEX IF NOT EXISTS idx_sub_meta_updated_at
  ON submission_records_meta(updated_at DESC, submission_id ASC);

CREATE INDEX IF NOT EXISTS idx_sub_meta_category_state
  ON submission_records_meta(category_id, submission_state, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sub_meta_state_prev_updated
  ON submission_records_meta(submission_state, previous_submission_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sub_meta_org_category_state
  ON submission_records_meta(organization_id, category_id, submission_state);
