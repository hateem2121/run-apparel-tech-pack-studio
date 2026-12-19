-- Migration 0011: RUN APPAREL staff factory-engineering overlay.
-- Keeps manufacturer-only engineering specs (cuttable width, marker yield, waste %,
-- ISO stitch codes, tolerances, master carton dims) editable by RUN staff/admin without
-- mutating the customer's immutable submitted snapshot, and merges cleanly into factory PDFs.

CREATE TABLE IF NOT EXISTS project_factory_overlays (
  project_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  overlay_json TEXT NOT NULL,
  state_version INTEGER NOT NULL DEFAULT 1,
  updated_by_user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_factory_overlays_org ON project_factory_overlays(organization_id);
