-- ============================================================================
-- RUN APPAREL Tech Pack Studio — Migration 0003_template_library_governance
-- Milestone 6: Product Template Blueprints, Reusable Component Blocks & Governance
-- Additive schema migration; preserves all existing projects, revisions, submissions,
-- users, sessions, invitations, assets, and audit logs.
-- ============================================================================

CREATE TABLE IF NOT EXISTS product_templates (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  family_id TEXT NOT NULL,
  canonical_category_id TEXT NOT NULL,
  product_type TEXT NOT NULL,
  product_subtype TEXT NOT NULL,
  lifecycle_state TEXT NOT NULL DEFAULT 'published',
  version_number INTEGER NOT NULL DEFAULT 1,
  version_label TEXT NOT NULL DEFAULT '1.0.0',
  is_builtin INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  published_by_user_id TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_product_templates_family_state
  ON product_templates(family_id, lifecycle_state);

CREATE INDEX IF NOT EXISTS idx_product_templates_category_state
  ON product_templates(canonical_category_id, lifecycle_state);

CREATE TABLE IF NOT EXISTS template_versions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  version_number INTEGER NOT NULL,
  version_label TEXT NOT NULL,
  lifecycle_state TEXT NOT NULL,
  change_summary TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  published_by_user_id TEXT,
  created_at TEXT NOT NULL,
  published_at TEXT,
  snapshot_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_template_versions_template_ver
  ON template_versions(template_id, version_number DESC);
