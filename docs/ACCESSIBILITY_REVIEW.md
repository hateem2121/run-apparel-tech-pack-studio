# RUN APPAREL Tech Pack Studio — Accessibility Review (`ACCESSIBILITY_REVIEW.md`)

**Target Standard:** WCAG 2.2 Level AA

---

## 1. Perceivable: Contrast & Non-Color State Differentiation

- **Text & Structural Contrast**:
  - Primary carbon ink (`#141413`) on Alabaster paper (`#FAF9F5`) achieves **16.2:1** contrast (exceeding WCAG AAA 7:1).
  - Secondary stone ink (`#57534E`) on white sheets (`#FFFFFF`) achieves **7.4:1** contrast.
  - 1px structural borders (`#1C1917`) achieve **14.8:1** contrast.
- **Zero Color-Only Meaning**:
  - Every data provenance state (`missing`, `user_supplied`, `calculated`, `reference_derived`, `verified`) pairs background/border color tokens with explicit uppercase monospace text badges (`MISS`, `USER`, `CALC`, `REF`, `✓ VER`).
  - Validation findings include explicit severity prefixes (`[ERROR]`, `[WARNING]`, `[INFO]`) in addition to semantic border/fill colors.

---

## 2. Operable: Keyboard Navigation, Focus Visibility & Drag Alternatives

- **High-Visibility Focus Rings**:
  - Configured globally in `/src/index.css` via `:focus-visible { outline: 2px solid #1C1917; outline-offset: 2px; }`.
- **Keyboard Shortcuts**:
  - `Ctrl+S` / `Cmd+S` in `ProjectWorkspace.tsx` saves changes to SQLite.
  - `Escape` in `CreateProjectModal.tsx` and `ProjectDashboard.tsx` (archive confirmation modal) closes the active modal.
- **WCAG 2.2 Dragging Movements Alternative (SC 2.5.7)**:
  - Resizing the Left Specification Tree (Zone 1) and Right Contextual Inspector (Zone 3) supports mouse drag handles (`role="separator"`) **and** explicit `-` / `+` keyboard-accessible width adjustment buttons (`20px` increments) plus 1-click collapse/expand toggle buttons (`aria-label="Collapse Specification Tree"` / `"Expand Specification Tree"`).
  - Placing callout pins on 2D Technical Flats works via clicking canvas coordinates or selecting POM/BOM links directly via keyboard-navigable `<select>` controls.

---

## 3. Understandable & Robust: Semantic HTML & ARIA Associations

- **Semantic Data Tables**:
  - All specification matrices (`ProjectDashboard` Ledger, `Points of Measure & Grading Matrix`, `Bill of Materials`, and `10-Criterion Comparison Matrix`) use native `<table>`, `<thead>`, `<tbody>`, `<th scope="col">`, and `aria-label` attributes.
- **Form Labeling**:
  - Every interactive input inside table cells and forms has either an explicit `<label htmlFor="...">` or descriptive `aria-label` (e.g., `aria-label="Base size measurement for POM-01"`, `aria-label="Minus tolerance for POM-01"`).
- **Modal Dialog Semantics**:
  - `CreateProjectModal.tsx`, `RenameProjectModal.tsx`, and the Archive Confirmation dialog use `role="dialog"`, `aria-modal="true"`, and `aria-labelledby`.
- **Reduced Motion Compliance**:
  - `@media (prefers-reduced-motion: reduce)` in `/src/index.css` disables non-essential transitions and animations.
