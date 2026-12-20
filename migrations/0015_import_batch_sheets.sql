-- Additive migration: track imported sheet names per import job for multi-sheet batch imports and per-sheet duplicate detection
ALTER TABLE import_jobs ADD COLUMN sheet_names_json TEXT NOT NULL DEFAULT '[]';
