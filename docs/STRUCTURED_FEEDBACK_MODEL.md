# Structured Technical Feedback Model & Drawing Overlay (Milestone 9)

**Schemas:** `src/domain/submissionWorkflowSchemas.ts`  
**Freshness Engine:** `evaluateFeedbackTargetFreshness` in `src/domain/submissionComparisonEngine.ts`  
**Tables:** `submission_feedback_items`, `submission_feedback_responses`

---

## 1. Ten Technical Feedback Categories

Feedback is structured rather than forced into untyped chat messages (while still supporting general technical observations when no single entity applies):

1. `measurement_clarification` — Measurement Clarification
2. `grading_correction` — Grading Correction
3. `bom_material_clarification` — BOM / Material Clarification
4. `construction_instruction` — Construction Instruction
5. `artwork_placement` — Artwork Placement
6. `labeling_packaging` — Labeling / Packaging
7. `drawing_discrepancy` — 2D Drawing Discrepancy
8. `missing_information` — Missing Information
9. `quality_requirement` — Quality Requirement
10. `general_technical_observation` — General Technical Observation

Priority levels: `low`, `medium`, `high`, `critical`.

---

## 2. Stable Entity & Non-Destructive Drawing Binding

Each `submission_feedback_items` record captures:
- `target_section`: `overview`, `measurements`, `grading`, `materials`, `bom`, `construction`, `colorways`, `artwork`, `labels_packaging`, `quality`, `drawings`, `attachments`, or `general`.
- `target_entity_type` & `target_entity_id` & `target_entity_label`: Stable identifiers (e.g., `pom` + `POM-A01`, `bom` + `MAT-SHELL-01`, `construction` + `op_id`, `drawing_view` + `view_id`).
- `drawing_view_id`, `drawing_object_id`, `drawing_x`, `drawing_y`: Optional 2D drawing coordinates rendered strictly as a separate SVG review overlay layer (`M1`, `M2`, ...). Frozen underlying drawing geometry in `submissions.immutable_payload_json` is never modified.

---

## 3. Separate Customer Resolution vs. Reviewer Verification

Customers and reviewers have strictly separated resolution fields:
- **Customer Action (`POST /api/v1/submissions/:id/feedback/:feedbackId/responses`)**:
  - Customers can post responses and set `customerResolutionStatus` (`addressed_in_working_draft`, `question_for_reviewer`, `deferred`).
  - Customers **cannot** edit the reviewer's original feedback text, priority, or decision.
  - Customers **cannot** set `reviewerVerificationStatus` (`POST .../verify` returns `403 Forbidden` for customers).
- **Reviewer Action (`POST /api/v1/submissions/:id/feedback/:feedbackId/verify`)**:
  - Only `staff` and `admin` can mark an item `verified_resolved` or `still_open`, updating the top-level status to `reviewer_verified` or `open`.

---

## 4. Working-Draft Navigation & Stale/Broken Target Disclosure

When a customer inspects feedback on a historical submission inside `CustomerSubmissionStudio`, `evaluateFeedbackTargetFreshness(feedback, submittedSnapshot, currentWorkingProject)` compares the referenced entity against the live working draft:
- **`exists_unchanged`**: Working draft still contains the exact entity; `Jump to Draft` navigates directly to the target section.
- **`exists_modified`**: Entity exists in the working draft but has been edited since submission; displays an explicit `Modified in Working Draft` notice.
- **`deleted_or_missing_in_draft`**: Entity was removed or renamed in the working draft; preserves the original historical review reference and displays an explicit **Stale / Broken Link Warning** rather than silently redirecting to the wrong item.
