-- Migration 0013: Composite indexes for role-scoped project listing and latest submission lookups
-- Additive and non-destructive: preserves all existing rows and indexes.

CREATE INDEX IF NOT EXISTS idx_projects_org_updated
  ON projects(organization_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_submissions_project_submitted
  ON submissions(project_id, submitted_at DESC);
