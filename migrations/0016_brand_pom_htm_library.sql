-- Migration 0016: Brand-Scoped POM & HTM Sketch Library with Linked Sync
-- Additive migration: preserves all existing projects, revisions, submissions,
-- library_materials, library_colorways, and project_library_links rows.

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
  asset_kind TEXT NOT NULL DEFAULT 'htm_sketch',
  sanitized_svg_applied INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_library_assets_org
  ON library_assets(organization_id, deleted_at);

CREATE TABLE IF NOT EXISTS library_poms (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  pom_code TEXT NOT NULL,
  name TEXT NOT NULL,
  dimension_type TEXT NOT NULL DEFAULT 'finished_garment',
  unit TEXT NOT NULL DEFAULT 'cm',
  htm_library_asset_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  is_archived INTEGER NOT NULL DEFAULT 0,
  spec_json TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (htm_library_asset_id) REFERENCES library_assets(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_library_poms_org_archived
  ON library_poms(organization_id, is_archived);
CREATE INDEX IF NOT EXISTS idx_library_poms_org_updated
  ON library_poms(organization_id, updated_at DESC);

-- Rebuild project_library_links to widen item_type CHECK constraint to include 'pom'
-- while preserving all existing 'material' and 'colorway' rows.
CREATE TABLE IF NOT EXISTS project_library_links (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('material', 'colorway', 'pom')),
  library_item_id TEXT NOT NULL,
  project_item_id TEXT NOT NULL,
  linked_version INTEGER NOT NULL DEFAULT 1,
  sync_mode TEXT NOT NULL DEFAULT 'linked' CHECK (sync_mode IN ('linked', 'detached')),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE project_library_links_new (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('material', 'colorway', 'pom')),
  library_item_id TEXT NOT NULL,
  project_item_id TEXT NOT NULL,
  linked_version INTEGER NOT NULL DEFAULT 1,
  sync_mode TEXT NOT NULL DEFAULT 'linked' CHECK (sync_mode IN ('linked', 'detached')),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

INSERT INTO project_library_links_new (
  id,
  organization_id,
  project_id,
  item_type,
  library_item_id,
  project_item_id,
  linked_version,
  sync_mode,
  updated_at
)
SELECT
  id,
  organization_id,
  project_id,
  item_type,
  library_item_id,
  project_item_id,
  linked_version,
  sync_mode,
  updated_at
FROM project_library_links;

DROP TABLE project_library_links;
ALTER TABLE project_library_links_new RENAME TO project_library_links;

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_library_links_unique_item
  ON project_library_links(project_id, item_type, project_item_id);
CREATE INDEX IF NOT EXISTS idx_project_library_links_lookup
  ON project_library_links(organization_id, item_type, library_item_id);
CREATE INDEX IF NOT EXISTS idx_project_library_links_project
  ON project_library_links(project_id);
