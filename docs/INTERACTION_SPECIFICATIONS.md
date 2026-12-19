# RUN APPAREL Tech Pack Studio — Interaction Specifications (`INTERACTION_SPECIFICATIONS.md`)

## 1. Project Dashboard & Specification Ledger (`ProjectDashboard.tsx`)

- **Display Mode Toggle**: Users can switch between **Ledger Table** (`table`) and **Folio Cards** (`cards`). The active preference is persisted in `localStorage` via `draftRecoveryService`.
- **Search & Multi-Faceted Filtering**:
  - Instant search across Style Code, Style Name, Season/Collection, Folder, and Tags.
  - Lifecycle tabs: `Active Workspace`, `Drafts`, `In Progress`, `Submitted`, `Reviewed`, and `Archived`.
  - Category filter across all 11 product families + Folder filter + Favorites filter (`★`) + Sort selector (`Recently Updated`, `Recently Created`, `Style Name A–Z`, `Style Code A–Z`).
- **Archive Safety Confirmation**: Clicking `Archive` on any project opens a modal dialog explaining that archiving hides the project from the active ledger while preserving all revisions and submissions under the `Archived` tab for 1-click restoration.
- **Portable Backup Import/Export**: Every project row/card supports 1-click `.runpack.json` export (with SHA-256 integrity checksum) and file upload import.

---

## 2. Project Initiation Flow (`CreateProjectModal.tsx`)

- **Collapsible Beginner Guide**: Toggleable 3-column primer explaining *What is a Tech Pack?*, *Required Now vs. Later*, and *Zero Invented Values*.
- **Category Blueprint Preview**: Selecting any of the 11 product categories (grouped into *Garments & Apparel* and *Headwear, Bags, Sewn Accessories & Custom*) previews the exact number of POM slots, BOM component slots, construction operations, and default size scale that will be scaffolded.
- **Keyboard Dismissal**: Pressing `Escape` closes the modal (when not actively submitting).

---

## 3. 3-Zone Professional Workbench (`ProjectWorkspace.tsx`)

### Zone 1: Left Specification Navigation Tree
- **Resizable**: Dragging the right vertical separator or clicking the `-` / `+` width buttons adjusts panel width between `180px` and `340px` (persisted via `draftRecoveryService`).
- **Collapsible**: Clicking the panel toggle collapses Zone 1 to a `44px` icon rail to maximize horizontal space for wide size scales.
- **Section Filtering**: Selecting `00 Complete Dossier View` renders all specification sections sequentially; selecting `01`–`06` isolates that specific section for focused editing. Red indicator dots highlight sections containing unresolved critical validation errors.
- **Quick POM Jump**: Lists all Points of Measure with their live Base Size value or `MISS` badge. Clicking any POM selects it in the matrix and opens it in Zone 3.

### Zone 2: Center Technical Work Area & Multi-Size POM Matrix
- **Live Formula & Rule Bar (`fx`)**:
  - Synchronized with the currently selected POM row (`selectedPomId`).
  - Allows switching `gradingMethod` between `Incremental Step (BASE + INDEX × STEP)`, `Explicit Formula Expression`, and `Manual Per-Size Override`.
  - Edits to `stepIncrement` or `gradingFormula` immediately run `recalculatePomGrading()` across all non-base sizes using 10,000x fixed-point arithmetic.
  - Invalid formula expressions display an inline human-readable diagnostic (`⚠ Invalid characters or unknown variables...`).
- **Sticky Table Columns & Density**:
  - `POM Code` is sticky-positioned (`sticky left-0`) during horizontal scrolling.
  - `Compact` (`py-1`) vs. `Comfortable` (`py-2`) row density toggle is persisted across sessions.
- **Multi-Row Selection & Batch Actions**:
  - Selecting checkboxes on one or more POM rows reveals a batch action bar allowing 1-click `✓ Verify Selected` or `Set Finished Garment`.

### Zone 3: Right Contextual Inspector
- **Resizable & Collapsible**: Width adjustable between `260px` and `440px` via drag handle or `-` / `+` buttons; collapsible to a `44px` rail.
- **Provenance & Calculation Audit**: Displays `origin`, `verificationStatus`, `updatedBy`, and a size-by-size breakdown showing the exact formula or step calculation applied to each graded size.
- **Validation Radar**: Displays top validation findings with 1-click jump navigation.

---

## 4. Keyboard Shortcuts & Save / Concurrency Lifecycle

- **`Ctrl+S` / `Cmd+S`**: Triggers `onSaveProject(false)` to commit current draft changes to `/tmp/techpack.sqlite`.
- **Local Draft Recovery Buffer**: Every field edit invokes `draftRecoveryService.saveDraftToBuffer(nextProject)`. Once `PUT /api/v1/projects/:id` succeeds, `draftRecoveryService.clearBufferedDraft(projectId)` clears the buffer.
- **Optimistic Concurrency (HTTP 409)**: If the server rejects a save because `expectedRevision` does not match the current database revision, a persistent red conflict banner offers **Export Backup (`.runpack.json`)** and **Reload Latest Server Revision**.
