-- Milestone 7: Additive D1/SQLite migration for Document Import Studio
-- Tables: import_sessions, import_jobs, import_mapping_profiles

CREATE TABLE IF NOT EXISTS import_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  source_asset_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_sha256_hex TEXT NOT NULL,
  detected_format TEXT NOT NULL,
  parsed_doc_json TEXT NOT NULL,
  latest_preview_plan_json TEXT,
  status TEXT NOT NULL DEFAULT 'parsed',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_import_sessions_project
  ON import_sessions(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_import_sessions_sha256
  ON import_sessions(project_id, file_sha256_hex);

CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  actor_display_name TEXT NOT NULL DEFAULT '',
  source_asset_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_sha256_hex TEXT NOT NULL,
  detected_format TEXT NOT NULL,
  target_domain TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  mapping_profile_id TEXT,
  status TEXT NOT NULL,
  idempotency_key TEXT,
  based_on_revision INTEGER NOT NULL,
  created_revision_number INTEGER,
  accepted_records_count INTEGER NOT NULL DEFAULT 0,
  rejected_records_count INTEGER NOT NULL DEFAULT 0,
  warnings_count INTEGER NOT NULL DEFAULT 0,
  applied_changes_json TEXT NOT NULL DEFAULT '[]',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  committed_at TEXT,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_project
  ON import_jobs(project_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_import_jobs_idempotency
  ON import_jobs(project_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS import_mapping_profiles (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  target_domain TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_import_mapping_profiles_org
  ON import_mapping_profiles(organization_id, target_domain);
