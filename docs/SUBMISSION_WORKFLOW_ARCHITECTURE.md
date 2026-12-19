# Submission Workflow Architecture (Milestone 9)

**Application:** RUN APPAREL Tech Pack Studio  
**Milestone:** 9 — Customer Tech-Pack Submission, RUN APPAREL Technical Review & Revision Collaboration  
**Status:** Implemented & Verified (Local SQLite + Ephemeral Filesystem R2 Preview)

---

## 1. Architectural Overview

Milestone 9 adds a complete, tenant-isolated customer-to-RUN-APPAREL technical submission and review lifecycle on top of the existing Milestone 1–8 architecture without replacing the database, storage boundary, drawing engine, or Milestone 8 PDF publisher.

### Core Separation of Concerns
1. **Customer Working Draft (`projects`, `project_revisions`, `project_assets`)**:
   - Remains privately owned and continuously editable by the customer organization.
   - Never visible to RUN APPAREL Staff or other customer organizations.
2. **Immutable Submitted Snapshot (`submissions`, `submission_records_meta`, `submission_frozen_assets`)**:
   - Created only when an authorized customer explicitly completes the 5-step submission workflow (`confirmedByUser: true`).
   - Captures a frozen JSON copy of the project document, frozen 2D drawings, SHA-256 content hashes, dedicated frozen copies of explicitly shared attachments, and a dedicated immutable Milestone 8 PDF stored under `submissions/<projectId>/<submissionId>/...`.
3. **Append-Only Review Layer (`submission_review_decisions`, `submission_feedback_items`, `submission_feedback_responses`)**:
   - Reviewers inspect the frozen snapshot in a strictly read-only 3-zone workspace.
   - Structured feedback and non-destructive 2D SVG drawing pins are stored as separate linked records and never mutate submitted drawing geometry or working drafts.
4. **Tenant-Isolated Workflow Notifications (`workflow_notifications` + Dev Email Outbox)**:
   - Dispatches in-app workflow alerts scoped strictly by `recipient_organization_id` and `recipient_user_id`.
   - Captures sanitized email previews in the existing local development email outbox (`dev_email_outbox`) without exposing confidential BOM/POM values.

---

## 2. Database Schema & Migrations

Migration **`0006_submission_review_collaboration.sql`** (registered in `src/server/migrations.ts` and applied non-destructively on top of Migrations `0001`–`0005`) introduces six new tables:
- `submission_records_meta`: Extended Milestone 9 workflow state, sequence numbers, idempotency keys, optimistic concurrency `state_version`, reviewer assignment, SHA-256 checksums, immutable PDF R2 key & metadata, explicit `factory_approval_status`, withdrawal metadata, and retention state.
- `submission_frozen_assets`: Immutable frozen copies of explicitly submission-shared attachments at submit time (independent R2 keys and SHA-256 hashes).
- `submission_review_decisions`: Append-only history of reviewer decisions (`comment_only`, `revision_requested`, `staff_accepted`, plus state transition records).
- `submission_feedback_items`: Structured technical feedback linked to manufacturing sections, stable entity identifiers (POM/BOM/construction/material/artwork/drawing), and optional non-destructive 2D SVG coordinates.
- `submission_feedback_responses`: Customer and reviewer responses preserving separate customer resolution claims vs. reviewer verification.
- `workflow_notifications`: Tenant-isolated, idempotency-keyed in-app notification records.

Existing tables (`projects`, `project_revisions`, `submissions`, `project_assets`, `pdf_export_audits`, `audit_events`) are preserved intact without destructive alteration.

---

## 3. Backend Service & Route Architecture

- **Pure Domain Modules**:
  - `src/domain/submissionWorkflowSchemas.ts`: Zod schemas for submissions, review decisions, structured feedback, notifications, and queue filters.
  - `src/domain/submissionStateMachine.ts`: Versioned state machine (`1.0.0`), transition authorization matrix, deterministic FIFO queue priority ranking, and 8-term Guided Mode glossary.
  - `src/domain/submissionComparisonEngine.ts`: Deterministic 14-domain non-AI comparison engine and working-draft feedback target freshness detector.
- **Server Service**:
  - `src/server/submissionWorkflowService.ts` (`SubmissionWorkflowService`): Orchestrates staged R2 uploads, immutable PDF generation, atomic SQLite batch commits, compensating R2 rollback on failure, idempotency replay, optimistic concurrency (`409 CONFLICT`), separate Review Summary PDF generation, and audit logging.
- **HTTP API (`server.ts`)**:
  - 18 authenticated `/api/v1/...` routes enforcing `HttpOnly` session cookies, CSRF tokens on all state-changing calls, strict RBAC, and `Cache-Control: private, no-store, max-age=0` + `X-Content-Type-Options: nosniff` on sensitive document downloads.

---

## 4. Storage & Environment Honesty

- **Actual Implementation**: Uses local SQLite (`/tmp/techpack.sqlite` via `D1CompatibleDatabaseDriver`) and local filesystem R2 preview (`/tmp/techpack-r2-preview` via `EphemeralFilesystemR2Driver`).
- **Planned Production Infrastructure**: Cloudflare D1, Cloudflare R2, durable backups, and external transactional email provider integration remain planned for Milestone 10+ and are NOT connected in this environment.
