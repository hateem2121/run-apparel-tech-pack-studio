-- Migration 0013: Brand-Scoped Shared Material & Colorway Library with Where-Used Links
-- Additive migration: preserves all existing projects, revisions, submissions, and audit_events rows.

CREATE TABLE IF NOT EXISTS library_materials (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  material_class TEXT NOT NULL CHECK (material_class IN ('fabric', 'trim')),
  material_code TEXT NOT NULL,
  material_name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_archived INTEGER NOT NULL DEFAULT 0,
  spec_json TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_library_materials_org_class
  ON library_materials(organization_id, is_archived, material_class);
CREATE INDEX IF NOT EXISTS idx_library_materials_org_updated
  ON library_materials(organization_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS library_colorways (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  pantone_or_color_ref TEXT NOT NULL DEFAULT '',
  hex_preview TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  is_archived INTEGER NOT NULL DEFAULT 0,
  spec_json TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_library_colorways_org_archived
  ON library_colorways(organization_id, is_archived);
CREATE INDEX IF NOT EXISTS idx_library_colorways_org_updated
  ON library_colorways(organization_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_library_links (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('material', 'colorway')),
  library_item_id TEXT NOT NULL,
  project_item_id TEXT NOT NULL,
  linked_version INTEGER NOT NULL DEFAULT 1,
  sync_mode TEXT NOT NULL DEFAULT 'linked' CHECK (sync_mode IN ('linked', 'detached')),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_library_links_unique_item
  ON project_library_links(project_id, item_type, project_item_id);
CREATE INDEX IF NOT EXISTS idx_project_library_links_lookup
  ON project_library_links(organization_id, item_type, library_item_id);
CREATE INDEX IF NOT EXISTS idx_project_library_links_project
  ON project_library_links(project_id);
