# Workflow Notifications & Local Development Email Outbox (Milestone 9)

**Tables:** `workflow_notifications`, `dev_email_outbox`  
**Service:** `SubmissionWorkflowService.dispatchWorkflowNotification(...)` & `AccountSessionService.emailAdapter`  
**UI Component:** `src/components/NotificationsDrawer.tsx`

---

## 1. Supported Workflow Notification Events

| Event Type | Trigger | Recipient Scope |
| :--- | :--- | :--- |
| `submission_received` | Customer commits a new submission | RUN APPAREL Staff/Admin queue (`org_run_apparel_internal`) |
| `new_revision_submitted` | Customer commits a resubmission linked to a prior round | RUN APPAREL Staff/Admin queue |
| `review_started` | Staff transitions submission to `in_technical_review` | Owning customer organization & submitter |
| `staff_feedback_added` | Staff attaches structured feedback | Owning customer organization |
| `revision_requested` | Staff records `revision_requested` decision | Owning customer organization |
| `staff_accepted` | Staff records `staff_accepted` decision | Owning customer organization (with `Not Factory Approved` note) |
| `customer_responded` | Customer posts response on a feedback item | Assigned reviewer / RUN APPAREL Staff queue |
| `submission_withdrawn` | Customer or admin withdraws an active submission | RUN APPAREL Staff/Admin queue |
| `submission_superseded` | Newer submission supersedes an older active submission | Owning customer organization / audit history |

---

## 2. Privacy, Tenant Isolation & Idempotency

- **Tenant Isolation**: `GET /api/v1/notifications` and `POST /api/v1/notifications/:id/read` strictly filter by the authenticated actor's `organizationId` (for customers) or `org_run_apparel_internal` / `recipient_user_id` (for staff/admin). Customer B never sees notifications belonging to Customer A.
- **Minimal Data Exposure**: Notification payloads and dev email previews reference only the style code, submission sequence, event title, and authenticated in-app URL path — confidential POM tables, BOM costs, and private attachments are never embedded in email bodies.
- **Idempotency**: Every notification carries a deterministic `idempotency_key` (`UNIQUE` index in SQLite), preventing duplicate notifications during idempotent HTTP retries.
- **Non-Blocking Failure Handling**: Notification dispatch runs after the atomic submission/review commit inside a `try/catch`; if email/notification capture encounters an error, the primary workflow state remains safely committed and returns a recoverable `notificationWarning`.

---

## 3. Honest Disclosure: Unconfigured External Email Delivery

- **Working Now**: In-app notifications (`workflow_notifications` + `Alerts` badge & `NotificationsDrawer`) and local development email capture (`dev_email_outbox` via `sendWorkflowNotificationEmail` on the existing local email adapter).
- **NOT Configured**: No live external transactional email service (SMTP, Resend, Postmark, SendGrid, SES) is connected in this environment. No live email deliverability is claimed. Production outbound email requires configuring an external provider with verified SPF/DKIM/DMARC credentials in Milestone 10.
