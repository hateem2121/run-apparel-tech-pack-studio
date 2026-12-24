-- Migration 0016: Managed Organization Folders for Workspace Home
CREATE TABLE IF NOT EXISTS project_folders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(organization_id, name)
);

CREATE INDEX IF NOT EXISTS idx_project_folders_org ON project_folders(organization_id);
