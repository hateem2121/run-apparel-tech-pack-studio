# Template Versioning & Non-Destructive Project Migration (Milestone 6)

## 1. Immutable Template Version Snapshots

Every template in `product_templates` tracks:
- `current_version`: Monotonically increasing integer (`1`, `2`, `3`, ...).
- `version_label`: Semantic version label (`1.0.0`, `1.1.0`, `2.0.0`, ...).
- `lifecycle_state`: `'draft' | 'under_review' | 'published' | 'archived' | 'deprecated'`.

Whenever a template is created, updated, submitted for review, or published, `SqliteTechPackStore` records an immutable snapshot row in `template_versions` (`version_id`, `template_id`, `version_number`, `version_label`, `lifecycle_state`, `blueprint_json`, `change_summary`, `created_by`, `published_by`, `published_at`).

## 2. Structural Version Comparison (`compareTemplateVersions`)

`compareTemplateVersions(olderBlueprint, newerBlueprint)` computes a deterministic `TemplateDiffSummary`:
- `addedComponentIds` & `removedComponentIds`
- `addedPomIds` & `removedPomIds`
- `addedBomSlotIds` & `removedBomSlotIds`
- `addedConstructionBlockIds` & `removedConstructionBlockIds`
- `changedApplicabilitySections` (`section`, `from`, `to`)
- `drawingChanged` boolean
- `breakingChangesCount` & human-readable `summaryNotes`.

## 3. Non-Destructive Project Migration (`previewProjectTemplateMigration` & `applyProjectTemplateMigration`)

Publishing a new template version **never modifies existing customer projects**. If a project owner wishes to adopt structural additions from a newer version of their source template:

1. **Dry-Run Preview (`previewProjectTemplateMigration`)**:
   - Compares the project's current `sourceTemplate.templateVersion` against the target template version.
   - Identifies newly added POM definitions, Material slots, BOM slots, and Construction operations.
   - Detects any POMs or components removed in the newer template version that the customer has already populated, flagging them in `protectedUserModifiedFields` so customer data is never deleted.
2. **Confirmed Non-Destructive Migration (`applyProjectTemplateMigration`)**:
   - Requires explicit user confirmation (`confirmMigration: true`) and creates a pre-migration revision snapshot (`revisions` table) before mutating the project.
   - Appends only missing structural slots (initialized as `origin: 'missing'`, `value: null`) while **100% preserving all user-supplied measurements, tolerances, grading values, BOM entries, drawings, and verification badges**.
   - Appends a migration audit record to `project.sourceTemplate.migrationHistory`.
