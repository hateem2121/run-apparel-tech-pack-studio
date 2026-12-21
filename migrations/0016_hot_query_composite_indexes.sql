-- Migration 0016: Composite read indexes for hot audit_events, project_assets, import_jobs, and invitations queries
-- Additive and non-destructive: preserves all existing rows and indexes (including idx_assets_project).
-- Intentionally omits an index on projects(updated_at DESC), which regresses unpaginated listProjects reads.

CREATE INDEX IF NOT EXISTS idx_audit_target_project_history
  ON audit_events(target_project_id, timestamp DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_assets_project_active_created
  ON project_assets(project_id, deleted_at, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_import_jobs_project_sha_status
  ON import_jobs(project_id, file_sha256_hex, status);

CREATE INDEX IF NOT EXISTS idx_invitations_org_role_created
  ON invitations(organization_id, role, created_at DESC);
