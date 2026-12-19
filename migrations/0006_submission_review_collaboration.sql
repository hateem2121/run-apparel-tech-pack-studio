-- Migration 0006: Milestone 9 Secure Customer Submissions, Technical Review,
-- Structured Feedback, Immutable Frozen Assets, Append-Only Decisions & Workflow Notifications
-- Additive and non-destructive: preserves all existing rows in projects, project_revisions,
-- submissions, project_assets, pdf_export_audits, users, sessions, and audit_events.

CREATE TABLE IF NOT EXISTS submission_records_meta (
  submission_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  submission_sequence INTEGER NOT NULL,
  submission_state TEXT NOT NULL DEFAULT 'submitted_awaiting_review',
  factory_approval_status TEXT NOT NULL DEFAULT 'not_approved',
  factory_approval_evidence_json TEXT,
  title TEXT NOT NULL DEFAULT '',
  development_questions TEXT NOT NULL DEFAULT '',
  requested_review_areas_json TEXT NOT NULL DEFAULT '[]',
  previous_submission_id TEXT,
  superseded_by_submission_id TEXT,
  assigned_reviewer_user_id TEXT,
  assigned_reviewer_name TEXT,
  assigned_at TEXT,
  snapshot_sha256_hex TEXT NOT NULL,
  drawings_sha256_hex TEXT NOT NULL,
  pdf_config_json TEXT NOT NULL DEFAULT '{}',
  submitted_pdf_r2_key TEXT,
  submitted_pdf_sha256_hex TEXT,
  submitted_pdf_size_bytes INTEGER,
  submitted_pdf_page_count INTEGER,
  submitted_pdf_status_label TEXT,
  validation_warnings_count INTEGER NOT NULL DEFAULT 0,
  validation_errors_count INTEGER NOT NULL DEFAULT 0,
  validation_snapshot_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT,
  state_version INTEGER NOT NULL DEFAULT 1,
  commit_stage TEXT NOT NULL DEFAULT 'committed',
  withdrawn_at TEXT,
  withdrawn_by_user_id TEXT,
  withdrawal_reason TEXT,
  retention_policy_state TEXT NOT NULL DEFAULT 'retained_immutable',
  updated_at TEXT NOT NULL,
  FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sub_meta_project_seq
  ON submission_records_meta(project_id, submission_sequence DESC);

CREATE INDEX IF NOT EXISTS idx_sub_meta_state_updated
  ON submission_records_meta(submission_state, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sub_meta_org
  ON submission_records_meta(organization_id, submission_state);

CREATE INDEX IF NOT EXISTS idx_sub_meta_assignee
  ON submission_records_meta(assigned_reviewer_user_id, submission_state);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_meta_idempotency
  ON submission_records_meta(project_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS submission_frozen_assets (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  source_asset_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  sanitized_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256_hex TEXT NOT NULL,
  immutable_r2_key TEXT NOT NULL UNIQUE,
  asset_category TEXT NOT NULL DEFAULT 'other_attachment',
  sharing_scope TEXT NOT NULL DEFAULT 'submission_shared',
  preserved_at TEXT NOT NULL,
  FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sub_frozen_assets_sub
  ON submission_frozen_assets(submission_id);

CREATE TABLE IF NOT EXISTS submission_review_decisions (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  reviewer_user_id TEXT NOT NULL,
  reviewer_name TEXT NOT NULL,
  reviewer_role TEXT NOT NULL,
  decision TEXT NOT NULL,
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  associated_feedback_ids_json TEXT NOT NULL DEFAULT '[]',
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sub_decisions_sub_created
  ON submission_review_decisions(submission_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_decisions_idempotency
  ON submission_review_decisions(submission_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS submission_feedback_items (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  submitted_revision INTEGER NOT NULL,
  author_user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  section_id TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'none',
  entity_id TEXT,
  entity_code_or_label TEXT NOT NULL DEFAULT '',
  drawing_ref_json TEXT,
  description TEXT NOT NULL,
  requested_correction TEXT NOT NULL DEFAULT '',
  evidence_asset_ids_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open',
  customer_response_status TEXT NOT NULL DEFAULT 'pending',
  reviewer_verification_status TEXT NOT NULL DEFAULT 'unverified',
  customer_response_text TEXT NOT NULL DEFAULT '',
  customer_responded_by_user_id TEXT,
  customer_responded_by_name TEXT,
  customer_responded_at TEXT,
  resolved_by_user_id TEXT,
  resolved_by_name TEXT,
  resolved_at TEXT,
  resolution_history_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sub_feedback_sub_status
  ON submission_feedback_items(submission_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sub_feedback_project
  ON submission_feedback_items(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workflow_notifications (
  id TEXT PRIMARY KEY,
  recipient_user_id TEXT,
  recipient_role TEXT,
  recipient_organization_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  project_id TEXT NOT NULL,
  submission_id TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_url TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  read_at TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workflow_notifications_org
  ON workflow_notifications(recipient_organization_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_notifications_user
  ON workflow_notifications(recipient_user_id, is_read, created_at DESC);
