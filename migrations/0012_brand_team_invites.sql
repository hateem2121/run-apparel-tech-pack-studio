-- Migration 0012: Brand-owner self-service teammate invitations.
-- The first active customer in each brand organization becomes the brand owner (`is_org_owner = 1`),
-- allowing them to invite or revoke teammates strictly within their own brand organization (`role = 'customer'`).

ALTER TABLE users ADD COLUMN is_org_owner INTEGER NOT NULL DEFAULT 0;

UPDATE users
SET is_org_owner = 1
WHERE role = 'customer'
  AND status = 'active'
  AND NOT EXISTS (
    SELECT 1 FROM users u2
    WHERE u2.organization_id = users.organization_id
      AND u2.role = 'customer'
      AND u2.status = 'active'
      AND (
        u2.created_at < users.created_at
        OR (u2.created_at = users.created_at AND u2.id < users.id)
      )
  );
