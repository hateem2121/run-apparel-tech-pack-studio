# Database Migrations & Schema Evolution (Milestone 3)

## 1. Migration Architecture
Database schema evolution is managed via versioned, non-destructive SQL migrations located in `/migrations/*.sql` and executed through `runDatabaseMigrations(driver)` in `src/server/migrations.ts`.

- **Tracking Table**: `schema_migrations` (`version TEXT PRIMARY KEY`, `description TEXT NOT NULL`, `applied_at TEXT NOT NULL`).
- **Atomicity**: Each unapplied migration executes inside `driver.batch([...])` along with its `INSERT INTO schema_migrations` record.
- **Zero Destructive Reset**: No migration ever runs `DROP TABLE`, `TRUNCATE`, or deletes existing customer projects, revisions, submissions, or audit records.

---

## 2. Versioned Migration Catalog

### `0001_initial_foundation` (`/migrations/0001_initial_foundation.sql`)
Establishes the core domain tables (idempotent `CREATE TABLE IF NOT EXISTS` so existing Milestone 1 & 2 databases preserve 100% of their rows):
- `projects` (`id`, `organization_id`, `style_code`, `style_name`, `category_id`, `lifecycle_state`, `workflow_status`, `current_revision_number`, `has_submitted_snapshot`, `is_favorite`, `folder`, `updated_at`, `payload_json`)
- `project_revisions` (`id`, `project_id`, `organization_id`, `revision_number`, `revision_label`, `created_at`, `created_by`, `created_by_name`, `revision_notes`, `snapshot_json`)
- `submissions` (`id`, `project_id`, `organization_id`, `organization_name`, `revision_id`, `revision_number`, `revision_label`, `submitted_at`, `submitted_by`, `submitted_by_name`, `customer_notes`, `review_status`, `reviewed_at`, `reviewed_by`, `reviewed_by_name`, `review_summary_notes`, `immutable_payload_json`)
- `audit_events` (`id`, `timestamp`, `actor_id`, `actor_name`, `actor_role`, `organization_id`, `action`, `project_id`, `summary`, `metadata_json`)

### `0002_auth_sessions_rbac_assets` (`/migrations/0002_auth_sessions_rbac_assets.sql`)
Adds Milestone 3 authentication, session management, invitation-only onboarding, password recovery, R2 asset metadata, and system governance tables:
- `system_settings` (`key`, `value_json`, `updated_at`) — tracks `admin_bootstrap_completed`.
- `accounts` (`id`, `email`, `display_name`, `role`, `organization_id`, `organization_name`, `password_hash`, `password_salt`, `status`, `created_at`, `updated_at`, `last_login_at`)
- `invitations` (`id`, `email`, `role`, `organization_id`, `organization_name`, `token_hash`, `status`, `expires_at`, `invited_by_account_id`, `invited_by_name`, `created_at`, `accepted_at`, `accepted_by_account_id`, `revoked_at`, `notes`)
- `sessions` (`id`, `account_id`, `token_hash`, `csrf_token`, `created_at`, `expires_at`, `last_active_at`, `revoked_at`, `ip_address`, `user_agent`)
- `password_recovery_tokens` (`id`, `account_id`, `token_hash`, `expires_at`, `created_at`, `used_at`)
- `project_assets` (`id`, `project_id`, `organization_id`, `file_name`, `sanitized_file_name`, `mime_type`, `size_bytes`, `sha256_hex`, `storage_object_key`, `asset_category`, `uploaded_at`, `uploaded_by`, `uploaded_by_name`, `shared_with_submission`, `description`)
- `dev_email_outbox` (`id`, `recipient_email`, `subject`, `category`, `body_text`, `metadata_json`, `created_at`)
