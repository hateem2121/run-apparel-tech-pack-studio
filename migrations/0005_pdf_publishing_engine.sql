-- Migration 0005: Factory-Grade PDF Tech-Pack Publishing Engine (Milestone 8)
-- Additive tables for per-project PDF layout configurations (decoupled from manufacturing data),
-- reusable workspace/shared print presets, and auditable PDF export records with SHA-256 checksums.

CREATE TABLE IF NOT EXISTS project_pdf_configs (
  project_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  schema_version TEXT NOT NULL DEFAULT '1.0.0',
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_pdf_configs_org
  ON project_pdf_configs(organization_id);

CREATE TABLE IF NOT EXISTS pdf_layout_presets (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'workspace',
  version INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdf_layout_presets_org
  ON pdf_layout_presets(organization_id, scope);

CREATE TABLE IF NOT EXISTS pdf_export_audits (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  project_revision INTEGER NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'live_draft',
  source_reference_id TEXT,
  actor_user_id TEXT NOT NULL,
  actor_display_name TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL,
  exported_at TEXT NOT NULL,
  config_schema_version TEXT NOT NULL DEFAULT '1.0.0',
  publishing_engine_version TEXT NOT NULL,
  preset_id TEXT NOT NULL,
  document_status_label TEXT NOT NULL,
  result_status TEXT NOT NULL,
  file_sha256_hex TEXT,
  file_size_bytes INTEGER,
  page_count INTEGER,
  warnings_count INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT,
  config_json TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pdf_export_audits_project
  ON pdf_export_audits(project_id, exported_at DESC);

CREATE INDEX IF NOT EXISTS idx_pdf_export_audits_org
  ON pdf_export_audits(organization_id, exported_at DESC);
