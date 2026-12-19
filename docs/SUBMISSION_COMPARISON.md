# Deterministic 14-Domain Submission Comparison Engine (Milestone 9)

**Engine:** `src/domain/submissionComparisonEngine.ts`  
**UI Component:** `src/components/SubmissionComparisonView.tsx`  
**API Endpoint:** `GET /api/v1/submissions/compare?baseSubmissionId=...&targetSubmissionId=...`

---

## 1. Zero-AI Deterministic Diff Architecture

Submission comparisons are 100% deterministic, rule-based, and reproducible. No LLM or generative AI is used to summarize or invent change descriptions. Both submissions must belong to the same project and the caller must be authorized to read both snapshots (customers may only compare their own organization's submissions; RUN APPAREL Staff/Admin may compare any submitted rounds of a project).

---

## 2. Fourteen Compared Manufacturing Domains

Every comparison computes exact `added`, `removed`, and `modified` diffs across all 14 domains:

1. **Product Metadata & Style (`metadata`)**: Style code, style name, category, season, target demographic, base measurement unit, size range, base size, fit notes.
2. **Measurements**: Base amounts, measurement notes, displayed decimal places, and settings that allow zero or negative values. The comparison shows each amount in the unit saved with its submission.
3. **Size grading and formulas**: Saved amounts by size, default and custom steps, fixed size values, formulas, and the units those formulas use. A rule change appears even if the saved amounts match. An empty numeric field stays empty across a unit change.
4. **Tolerances (`tolerances`)**: `toleranceMinus` and `tolerancePlus` values with explicit units.
5. **Materials (`materials`)**: Material definitions, fabric GSM, fiber composition, finish, supplier references.
6. **Bill of Materials (`bom`)**: Part codes, placement, material references, unit consumption, waste allowances, unit of measure.
7. **Construction Operations (`construction`)**: Stitch types, seam codes, SPI/needle gauge, machinery, instructions.
8. **Colorways (`colorways`)**: Colorway names, codes, Pantone/swatch assignments.
9. **Artwork & Graphics (`artwork`)**: Decoration type, dimensions, placement coordinates, print/embroidery method.
10. **Labels (`labels`)**: Care/size/main label types, dimensions, attachment placements.
11. **Packaging (`packaging`)**: Polybag, hangtag, fold spec, carton packing instructions.
12. **Quality & Testing Requirements (`quality`)**: AQL levels, inspection checkpoints, lab test standards.
13. **2D Technical Drawings (`drawings`)**: Drawing view presence, artboard dimensions, vector object counts, callout annotation counts, and drawing hashes.
14. **Frozen Submission Attachments (`attachments`)**: Included frozen asset filenames, categories, sizes, and SHA-256 checksums.

---

## 3. Unit Mismatch & Unchanged Resubmission Safeguards

- **Strict Unit Integrity**: The engine never silently equates measurements expressed in different units (e.g., `cm` vs. `in` or `mm`). Whenever `base.baseMeasurementUnit !== target.baseMeasurementUnit` or an individual POM changes units, `unitMismatchDetected = true` is flagged with an explicit unit conversion warning banner (`unit-mismatch-warning`).
- **Unchanged Resubmission Warning**: When `summaryCounts.totalChanges === 0`, `isIdenticalTechnicalContent = true` displays an explicit warning (`unchanged-resubmission-warning`) so reviewers are immediately alerted that no specification fields changed between rounds.

---

## 4. Honest Side-by-Side 2D Drawing Comparison

Because automated vector/pixel graphical overlay diffing is not simulated, `SubmissionComparisonView` renders **Side-by-Side Historical 2D Drawings** showing exact previous and current view references, vector object counts, callout counts, and changed/unchanged status labels transparently.
