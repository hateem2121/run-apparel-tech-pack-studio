-- Migration 0013: Brand-level RBAC sub-roles (`owner`, `editor`, `viewer`) for customer workspaces.
-- Keeps top-level `role` (`customer`, `staff`, `admin`, `factory`) backward compatible.

ALTER TABLE users ADD COLUMN brand_role TEXT;
ALTER TABLE invitations ADD COLUMN brand_role TEXT;

UPDATE users
SET brand_role = CASE WHEN is_org_owner = 1 THEN 'owner' ELSE 'editor' END
WHERE role = 'customer'
  AND (brand_role IS NULL OR brand_role = '');

UPDATE invitations
SET brand_role = 'editor'
WHERE role = 'customer'
  AND (brand_role IS NULL OR brand_role = '');
