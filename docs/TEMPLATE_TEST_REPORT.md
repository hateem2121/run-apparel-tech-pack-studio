# Template Library Automated & Acceptance Test Report (Milestone 6)

## 1. Executed Test Command & Summary

```bash
npx --yes tsx --test src/tests/*.test.ts
```

- **Total Test Suites Executed**: **27 / 27 PASS (`0` failures)**
- **Total Execution Duration**: `~4.57s`
- **TypeScript Compiler Check (`npx tsc --noEmit`)**: **PASS (`0` errors)**

## 2. Milestone 6 Test Suite Breakdown (`src/tests/template_milestone6.test.ts`)

1. **Subtest 22 — 18-Point Parameterized Audit Across All 79 Built-In Templates (`§3 & §23.1`)**:
   - Iterates over all **79 built-in templates** across Groups A–J (`10 + 9 + 8 + 8 + 6 + 8 + 8 + 7 + 8 + 7 = 79`).
   - Verifies unique IDs/slugs, Zod schema validity, valid applicability matrices, valid default & compatible component block references, valid POM definition references, truthful `not_factory_validated` disclosure, valid first-party SVG generation (`front` & `back`), and clean `TechPackProject` instantiation with **zero invented dimensions, tolerances, GSM, BOM consumptions, or seam allowances**.
2. **Subtest 23 — Reusable Component Block Library & Deterministic Conflict Detection (`§§5–6 & §23.2`)**:
   - Validates all **21 reusable component blocks** and **56 POM definitions**.
   - Verifies mutual-exclusion conflict detection (`CMP-MUTUAL-EXCLUSION`) between `cmp_neck_crew_rib` + `cmp_neck_v_rib` and `cmp_slv_set_in` + `cmp_slv_raglan`.
   - Verifies missing-dependency conflict detection (`CMP-MISSING-DEPENDENCY`) when `cmp_cls_storm_flap_velcro` is selected without `cmp_cls_cf_full_zip`, and confirms resolution when `cmp_cls_cf_full_zip` is added.
3. **Subtest 24 — 7 Representative End-to-End Product Acceptance Workflows (`§24`)**:
   - Workflow 1: Classic Short-Sleeve Crewneck T-Shirt (`tpl_a01_crewneck_tshirt`) with V-Neck component swap, user-entered POM, and portable archive round-trip (`fnv64` checksum verified).
   - Workflow 2: Pro Sublimated Soccer Match Jersey (`tpl_b01_soccer_match_jersey`) with required `artwork` applicability and Polo Collar + Button Placket component swap.
   - Workflow 3: Full-Length Compression Tights (`tpl_c04_full_length_compression_tights`) with ISO 607 flatlock seam verification.
   - Workflow 4: Pullover Fleece Hoodie (`tpl_e01_pullover_fleece_hoodie`) vs Full-Zip Fleece Hoodie (`tpl_e02_full_zip_fleece_hoodie`) kangaroo-pocket/full-zip mutual exclusion and `pom_top_cf_zip_length`.
   - Workflow 5: 3-Layer Waterproof Storm Shell (`tpl_f02_3layer_waterproof_storm_shell`) with storm flap, hook-and-loop cuff tab, and `ISO 13935-2:2026` seam strength reference.
   - Workflow 6: Structured 6-Panel Baseball Cap (`tpl_h01_structured_6panel_cap`) with headwear circumference/visor POMs and exclusion of torso/leg POMs.
   - Workflow 7: 24L Commuter Tech Backpack (`tpl_i01_commuter_tech_backpack`) with bag height/width/depth/strap POMs, Box-X hardware construction, and clean validation.
4. **Subtest 25 — Revisited Material Fiber Composition Validator (`§20`)**:
   - Verifies `empty_draft`, `incomplete_partial_draft` (`60%` unmarked $\rightarrow$ warning), `invalid_marked_complete_total` (`60%` marked complete $\rightarrow$ blocking error), `valid_complete_100` (`82% + 18% = 100%`, `33.33% x 3 = 99.99%`, and `100.04%` within $\pm 0.05\%$), and `invalid_exceeds_100` (`100.2%` $\rightarrow$ blocking error).
5. **Subtest 26 — Staff-Controlled Governance, RBAC, Immutable Versioning & Non-Destructive Project Migration (`§§13–15, 22 & 23.4`)**:
   - Verifies customer cannot create, edit, or publish templates (`AuthorizationError`), cannot view unpublished staff drafts, staff can create/edit/submit drafts for review but cannot publish, and admin can publish/archive/deprecate.
   - Verifies publishing `v2` (`1.1.0`) of a template does not overwrite existing customer projects instantiated from `v1`, and `applyProjectTemplateMigration` non-destructively adds new POM slots while preserving customer-entered measurements and creating a pre-migration revision snapshot.
6. **Subtest 27 — Performance & Scalability Benchmarks Across 79 Templates (`§21 & §25`)**:
   - Catalog search/filter across 79 templates: `< 2ms`
   - Component composition & conflict check: `< 3ms`
   - Full project instantiation + 2D SVG generation + validation: `< 12ms`.
