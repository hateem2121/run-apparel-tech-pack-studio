-- Migration 0016: Self-serve trial signup and Stripe-ready workspace billing
-- Existing organizations (invited customers, factories, internal staff/admin) default to
-- plan_tier='legacy', subscription_status='active', trial_ends_at=NULL, seat_limit=25
-- so no existing workspace is locked out after migrating.

ALTER TABLE organizations ADD COLUMN plan_tier TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE organizations ADD COLUMN subscription_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE organizations ADD COLUMN trial_ends_at TEXT;
ALTER TABLE organizations ADD COLUMN seat_limit INTEGER NOT NULL DEFAULT 25;
ALTER TABLE organizations ADD COLUMN billing_cycle TEXT NOT NULL DEFAULT 'monthly';
ALTER TABLE organizations ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE organizations ADD COLUMN stripe_subscription_id TEXT;

CREATE INDEX IF NOT EXISTS idx_organizations_stripe_customer ON organizations(stripe_customer_id);
CREATE INDEX IF NOT EXISTS idx_organizations_stripe_subscription ON organizations(stripe_subscription_id);

CREATE TABLE IF NOT EXISTS billing_events (
  id TEXT PRIMARY KEY,
  provider_event_id TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'stripe',
  event_type TEXT NOT NULL,
  organization_id TEXT,
  payload_json TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_billing_events_org ON billing_events(organization_id, processed_at);
