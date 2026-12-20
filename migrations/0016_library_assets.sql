-- Migration 0016: Organization-Scoped Material Library Swatch Assets
-- Additive migration: decouples shared library swatches from project_assets and projects(id) cascade deletes.

CREATE TABLE IF NOT EXISTS library_assets (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  uploaded_by_user_id TEXT NOT NULL,
  uploaded_by_name TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  sanitized_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256_hex TEXT NOT NULL,
  r2_object_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_library_assets_org
  ON library_assets(organization_id, deleted_at);
