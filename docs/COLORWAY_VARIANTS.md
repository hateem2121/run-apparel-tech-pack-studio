# Colorways & Product Variants Governance (Prompt 05 §10)

## 1. Screen Preview vs. Physical Standard Distinction

Each colour option can hold an optional screen colour code and a separate physical reference, such as a Pantone number or a mill sample code. A blank screen colour stays blank. A file row with an invalid screen colour code is held for review.

The working status is **Planned**, **Active** or **Dropped**. New blank options start as Planned in the editor and importer. An empty status in a supplier file keeps the current status of a matching option.

Physical sample approval is recorded separately. If a supplier file changes a checked physical reference, the importer keeps the saved reference unless the person applying the import confirms the change. Replacing that reference clears its check and physical approval. An update to the screen colour or working status alone keeps the existing physical approval.

---

## 2. Dependency Guard Against Silent Colorway Deletion

`checkColorwayDeletionDependencies(project, colorwayId)` (`src/domain/manufacturingEngine.ts`) inspects all downstream references before a colorway can be deleted:
1. **BOM Items**: `bom.applicableColorwayIds` and `bom.colorwayMappings[colorwayId]`.
2. **Artwork & Decoration**: `dec.applicableColorwayIds` and `dec.colorwayPlacements[colorwayId]`.
3. **Packaging Overrides**: `packagingConfig.variantPackagingOverrides[colorwayId]`.

If `canDeleteSafely` is `false`, `deleteColorwayWithGuard(project, colorwayId, { forceCleanupReferences: false })` refuses silent deletion and returns the exact list of dependent BOM, Artwork, and Packaging records (`blockingReferences`). When `forceCleanupReferences: true` is explicitly confirmed by the user, all downstream references are atomically cleaned up so no orphaned `colorwayId` pointers remain.
