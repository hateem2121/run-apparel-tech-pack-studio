-- Migration 0010: costing sheets (gap list item 7, 29 Nov 2026).
-- Costs are kept outside the project payload so customers never receive them: only staff and
-- admin can read or save a row here, and it is never copied into revisions, submissions or PDFs.

CREATE TABLE IF NOT EXISTS project_costings (
  project_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  costing_json TEXT NOT NULL,
  state_version INTEGER NOT NULL DEFAULT 1,
  updated_by_user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_costings_org ON project_costings(organization_id);
