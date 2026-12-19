CREATE TABLE IF NOT EXISTS workflow_notification_reads (
  notification_id TEXT NOT NULL REFERENCES workflow_notifications(id) ON DELETE CASCADE,
  reader_user_id TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (notification_id, reader_user_id)
);

CREATE INDEX IF NOT EXISTS idx_workflow_notifications_history
  ON workflow_notifications(recipient_organization_id, created_at DESC, id DESC);
