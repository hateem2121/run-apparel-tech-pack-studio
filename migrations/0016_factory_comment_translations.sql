-- Migration 0016: Cached bidirectional machine translation for factory comments
-- Additive and non-destructive: stores display-only translations separately from projects.payload_json.

CREATE TABLE IF NOT EXISTS factory_comment_translations (
  source_text_sha256 TEXT NOT NULL,
  target_language TEXT NOT NULL,
  detected_source_language TEXT NOT NULL DEFAULT 'unknown',
  translated_text TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (source_text_sha256, target_language)
);

CREATE INDEX IF NOT EXISTS idx_factory_comment_translations_created
  ON factory_comment_translations(created_at DESC);
