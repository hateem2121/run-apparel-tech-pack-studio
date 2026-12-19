CREATE INDEX IF NOT EXISTS idx_audit_history
  ON audit_events(timestamp DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_org_history
  ON audit_events(organization_id, timestamp DESC, id DESC);
