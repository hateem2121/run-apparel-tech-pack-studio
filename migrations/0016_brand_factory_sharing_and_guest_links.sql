-- Migration 0016: Brand-scoped factory links and expiring guest share links.
-- Enables brand organizations to manage their own linked factory workspaces,
-- invite factory partners, and issue expiring (optionally passcode-protected) guest share links.

CREATE TABLE IF NOT EXISTS brand_factory_links (
  brand_organization_id TEXT NOT NULL,
  factory_organization_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited', 'revoked')),
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (brand_organization_id, factory_organization_id),
  FOREIGN KEY (brand_organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (factory_organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_brand_factory_links_brand
  ON brand_factory_links(brand_organization_id, status);

CREATE INDEX IF NOT EXISTS idx_brand_factory_links_factory
  ON brand_factory_links(factory_organization_id, status);

CREATE TABLE IF NOT EXISTS project_guest_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  passcode_hash TEXT,
  passcode_salt TEXT,
  allow_comments INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by_user_id TEXT,
  last_accessed_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_guest_links_project
  ON project_guest_links(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_project_guest_links_org
  ON project_guest_links(organization_id);
