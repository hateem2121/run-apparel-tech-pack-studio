# Product Data Model & Hierarchy (`TechPackProject` v2)

## 1. Canonical Document Hierarchy

`TechPackProject` (`src/domain/schemas.ts`) is the root canonical specification aggregate persisted in SQLite (`projects.payload_json`), immutable revision history (`project_revisions.snapshot_json`), frozen customer submissions (`submissions.immutable_payload_json`), and portable `.techpack.json` archives.

```text
TechPackProject (schemaVersion: 2)
├── Identity & Governance
│   ├── id, organizationId, ownerUserId
│   ├── lifecycleState ('draft' | 'in_progress' | 'ready_for_review' | 'submitted' | 'reviewed' | 'approved' | 'archived')
│   ├── editingMode ('guided' | 'professional')
│   └── revisionNumber, revisionLabel, revisionNotes
├── StyleMetadata (Product Identity & Structure — Prompt 05 §4)
│   ├── styleCode, styleName, seasonOrCollection, customerReference
│   ├── categoryId ('tshirts_tops' | 'hoodies_sweatshirts' | 'pants_bottoms' | 'shorts' | 'jackets_outerwear' | 'training_apparel' | 'accessories_headwear' | 'custom_garment')
│   ├── subCategory, productLine, intendedUse, targetGenderOrFit
│   ├── constructionClassification ('knit' | 'woven' | 'hybrid_knit_woven' | 'seamless_knit' | 'bonded_laminated' | 'structured_headwear' | 'cut_and_sew_equipment' | 'custom')
│   ├── garmentComplexity ('basic' | 'moderate' | 'technical_multi_panel' | 'heavy_outerwear_pack')
│   ├── targetMarketRegions[], targetCustomerProfile, countryOfOriginTarget
│   └── sampleStage ('concept' | 'proto_1' | 'proto_2' | 'sms' | 'fit_sample' | 'pp_sample' | 'top_sample' | 'bulk_production')
├── SizeSystem & PointOfMeasure[] (Prompt 05 §§5–6)
├── MaterialSpec[] (Reusable Material Library — Prompt 05 §7)
├── BomItem[] (Bill of Materials — Prompt 05 §8)
├── ConstructionOperation[] (Construction & Stitch/Seam — Prompt 05 §9)
├── ColorwayVariant[] (Colorways & Variant Governance — Prompt 05 §10)
├── DecorationSpec[] (Artwork, Print & Embellishment — Prompt 05 §11)
├── LabelPackagingSpec[] & PackagingConfiguration (Prompt 05 §§12–13)
├── QualityTestRequirement[] (Quality & Physical Testing — Prompt 05 §14)
├── TechnicalDrawing[] (2D Vector CAD & Linked Callouts — Milestone 4 & Prompt 05 §16)
└── CustomSection[] (Extensible Custom Sections & Fields with .passthrough() — Prompt 05 §15)
```

---

## 2. Backward-Compatible Schema Migration (`migrateProjectSchema`)

Existing projects created in Milestones 1–4 (`schemaVersion: 1` or `2`, including `prj_dev_starter_01` — `RUN-DEV-101 AeroGrid Quarter-Zip Training Midlayer`) are upgraded non-destructively at read and write time via `migrateProjectSchema`:
- Initializes `materials: []` and `qualityRequirements: []` when absent.
- Preserves all existing POMs, graded values, BOM items, construction specs, colorways, vector drawings, and revision snapshots without altering user-authored values or ownership.
- Unknown custom properties inside `customSections` and `customSection.fields` are preserved losslessly via Zod `.passthrough()` schemas.
