# Portable Project Archive (`.runpack.json`) Safe Clone Import (Milestone 7)

## 1. Non-Overwriting Clone Architecture (`preparePortableArchiveClone`)

When a user imports a native RUN APPAREL portable archive (`.runpack.json`), `preparePortableArchiveClone` and `SqliteTechPackStore.importPortableArchiveAsNewProject` enforce strict non-destructive cloning:

1. **Schema & Integrity Verification**:
   - Validates `PortableProjectArchiveSchema` (`archiveFormat: 'run-apparel-techpack-archive-v1'`) and recomputes the deterministic `fnv64-v1:` checksum over `project` + `revisions`. Tampered archives are rejected immediately.
2. **Complete Entity ID Remapping**:
   - Generates a fresh `project.id` (`prj_imp_...`) so an existing project with the same original ID is **never** overwritten.
   - Remaps all internal entity IDs (`pointsOfMeasure`, `materials`, `bomEntries`, `constructionSpecs`, `colorways`, `drawings`, `vectorObjects`, `annotations`) and updates all cross-entity references (`linkedPomId`, `linkedBomId`, `linkedConstructionId`, `linkedDrawingAnnotationIds`, `materialId`).
3. **Tenant Ownership & Lifecycle Reset**:
   - Assigns `organizationId: actor.organizationId` and `ownerUserId: actor.userId`.
   - Resets `lifecycleState: 'draft'` and `revisionNumber: 1`.
4. **External Binary Asset Disclosure**:
   - Inspects `attachedAssetsManifest` on the archive and discloses any external R2 binary assets that were referenced by metadata rather than embedded inline.
