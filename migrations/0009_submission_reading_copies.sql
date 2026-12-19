CREATE TABLE IF NOT EXISTS submission_reading_copies (
  submission_id TEXT PRIMARY KEY,
  immutable_r2_key TEXT NOT NULL UNIQUE,
  sha256_hex TEXT NOT NULL,
  FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE
);
