# Revision Requests, Multi-Round Resubmission & Working Draft Lifecycle (Milestone 9)

**Components:** `src/components/CustomerSubmissionStudio.tsx`  
**Service:** `src/server/submissionWorkflowService.ts`

---

## 1. End-to-End Multi-Round Revision Cycle

Milestone 9 supports unlimited sequential submission rounds without overwriting or destroying historical records:

1. **Initial Submission (Round 1)**:
   - Customer prepares working draft (Rev 1), reviews validation disclosures (warnings do not automatically block submission), selects explicitly shared attachments, adds technical notes, and confirms Step 4.
   - Backend commits **Submission #1** (`submission_sequence = 1`, `submitted_revision = 1`, `submission_state = 'submitted_awaiting_review'`), freezing the JSON payload, drawings, shared attachments, and immutable Submitted PDF.
2. **Continued Private Editing**:
   - Immediately after Submission #1 commits, the customer can keep editing their working draft. None of these edits appear in Submission #1 or in the Staff Review Queue.
3. **RUN APPAREL Technical Review & Revision Request**:
   - Staff opens Submission #1 in the read-only 3-Zone Review Workspace, transitions to `in_technical_review`, pins entity-linked POM/BOM/drawing feedback, and records an append-only `revision_requested` decision.
   - Customer organization receives a tenant-isolated workflow notification.
4. **Customer Response & Working Draft Correction**:
   - Customer opens Submission #1 in `CustomerSubmissionStudio`, inspects staff feedback, clicks `Jump to Draft` to edit affected fields, saves Rev 2, and posts a customer response (`addressed_in_working_draft`).
   - Customer response does NOT auto-verify the feedback; reviewer verification remains `pending`.
5. **Resubmission (Round 2)**:
   - Customer opens the 5-step Submission Wizard, which automatically links `previousSubmissionId = Submission #1`.
   - Backend commits **Submission #2** (`submission_sequence = 2`, `submitted_revision = 2`), automatically marking Submission #1 as `superseded` (`superseded_by_submission_id = Submission #2`) while preserving Submission #1's frozen payload, PDF, assets, feedback, and decision history completely intact.
6. **Comparison & Staff Acceptance**:
   - Staff compares Submission #1 vs. Submission #2 via the deterministic 14-domain comparison view, verifies resolved feedback items, and records `staff_accepted` (still strictly marked `NOT FACTORY APPROVED`).

---

## 2. Unchanged Resubmission Detection

If a customer resubmits without changing any technical specifications between Submission #N and Submission #(N+1), the deterministic comparison engine (`compareSubmittedSnapshots`) sets `isIdenticalTechnicalContent = true` and emits an explicit `unchangedWarning` banner in both the Customer and Staff Comparison Views so unchanged resubmissions are never silently mistaken for resolved technical corrections.

---

## 3. Guided Mode Accessibility

`CustomerSubmissionStudio` includes a built-in **Plain-Language Submission & Review Guide** (`GUIDED_WORKFLOW_GLOSSARY`) explaining all 8 required concepts in plain language for first-time brand founders:
- Submission
- Technical Review
- Revision Request
- Staff Acceptance
- Factory Approval
- Unverified Specifications
- Technical Feedback
- Resubmission
