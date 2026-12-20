-- Migration 0016: Workspace-level Licensed ISO 3758 Care Symbol Pack Slot
-- Additive migration: preserves all existing tables and rows.

CREATE TABLE IF NOT EXISTS workspace_care_symbol_packs (
  organization_id TEXT PRIMARY KEY,
  pack_name TEXT NOT NULL,
  license_holder TEXT NOT NULL DEFAULT '',
  license_reference TEXT NOT NULL DEFAULT '',
  license_confirmed INTEGER NOT NULL DEFAULT 0,
  active_source TEXT NOT NULL DEFAULT 'neutral_astm' CHECK (active_source IN ('neutral_astm', 'licensed_iso3758')),
  glyphs_json TEXT NOT NULL,
  uploaded_by_user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
