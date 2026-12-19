# RUN APPAREL Tech Pack Studio — UX Principles (`UX_PRINCIPLES.md`)

## 1. Core Product Philosophy: Approachable Entry, Industrial Precision

RUN APPAREL Tech Pack Studio serves two distinct user personas on the exact same canonical data model (`TechPackProject`):
1. **First-Time Apparel Founders & Creative Directors (Guided Mode)**: Users who may have never authored a manufacturing tech pack before and need plain-language explanations, clear separation between what is required now versus what can be completed later, and safe guardrails.
2. **Experienced Technical Designers, Patternmakers & Production Staff (Professional 3-Zone Mode)**: Users who audit 20+ Points of Measure across 5–8 graded sizes, inspect grading formulas, verify tolerances, map multi-colorway BOM components, and require high-density tabular workflows.

---

## 2. Seven Governing UX Principles

### Principle 1: Zero Invented Specifications (Provenance Integrity)
- Selecting a product category preset (`tshirts_polos`, `jackets_outerwear`, `bags_packs`, etc.) scaffolds the **structural slots** (standard POM codes, measurement methods, BOM placements, and ISO seam operations), but **never invents numerical measurements or material compositions**.
- Every unpopulated value is explicitly marked `origin="missing"` (`MISS`) until the user enters a value or calculates it via an explicit grading rule.
- All instructional examples in Guided Mode are labeled **`Example Only — Not Applied to Your Spec`** and are never auto-inserted into user fields.

### Principle 2: Single Canonical Source of Truth Across Modes
- Guided Mode and Professional Mode are two lenses over the exact same `TechPackProject` state.
- Switching between **Guided Mode** and **Professional 3-Zone** is instantaneous, lossless, and requires zero data migration or re-entry.

### Principle 3: Progressive Disclosure ("Required Now" vs. "Complete Later")
- Project creation (`CreateProjectModal.tsx`) separates **Fieldset 01: Required Now** (Style Code, Product Name, Category Family, Base Unit, and Initial Mode) from **Fieldset 02: Optional Context — Can Be Completed Later** (Season, Fit Block, Folder, Product Summary).
- Users can initiate a valid tech pack in under 15 seconds and progressively refine measurements, tolerances, BOM yields, and 2D technical flat callout pins across 5 Guided Chapters.

### Principle 4: Truthful Persistence & Recoverable Local Draft Buffering
- The interface **never** displays "Saved" before the backend SQLite repository (`/tmp/techpack.sqlite`) confirms the write and returns the updated revision state.
- While a user edits fields between saves, changes are labeled **`Unsaved local draft edits (Buffered in session — click Save to commit)`** and written to a local browser recovery buffer (`draftRecoveryService.ts`).
- If a tab is closed or reloaded before saving, reopening the project surfaces an **Interrupted Local Draft Buffer** banner allowing 1-click restoration or dismissal.
- If a `409 OptimisticConcurrencyError` occurs, the user's unsaved edits are preserved in memory and can be exported as a `.runpack.json` archive or compared before reloading the server revision.

### Principle 5: Never Block Draft Exports Over Incomplete Specifications
- Pre-production validation distinguishes between **Critical Errors** (e.g., missing Base Size measurements or invalid grading formulas) and **Warnings / Info** (e.g., unverified dimensions or missing BOM consumption estimates).
- While critical errors are clearly highlighted before factory submission, users can always save drafts, capture revision snapshots, and export `.runpack.json` portable backups at any stage.

### Principle 6: High-Contrast Editorial Clarity Over Decorative Chrome
- Inspired by physical factory specification dossiers, the interface uses warm Alabaster paper (`#FAF9F5`), crisp white specification sheets (`#FFFFFF`), 1px Carbon Ink (`#1C1917`) structural borders, and tabular monospace numerals (`IBM Plex Mono`).
- No decorative charts, fake telemetry, or unrequested AI assistants appear anywhere in the workspace.

### Principle 7: Linked Data Navigation (Zero Dead Ends)
- Every validation finding in Section 06 or the Right Inspector is a clickable button that jumps directly to the relevant specification section and selects the offending POM row.
- Every 2D Technical Flat callout pin links bidirectionally to its Point of Measure (`linkedPomId`) or BOM component (`linkedBomId`).
