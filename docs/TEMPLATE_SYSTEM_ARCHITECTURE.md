# Template System Architecture (Milestone 6)

## 1. Overview & Architectural Purpose

The **RUN APPAREL Template System** provides a versioned, typed, category-aware product blueprint architecture covering 10 apparel and sewn-accessory product families (**79 built-in templates** and **21 reusable technical component blocks**). It bridges beginner-friendly Guided Mode onboarding and high-density Professional Mode engineering without ever inventing production dimensions, grading increments, tolerances, fabric GSM, BOM consumptions, or seam allowances.

## 2. Core Modules & Layer Responsibilities

| Layer | Module Path | Responsibility |
|---|---|---|
| **Template Schema & Taxonomy** | `src/domain/templateSchemas.ts` | Defines `ProductTemplateBlueprintSchema`, `TemplateProductFamilyId` (Groups A–J), `ReusableComponentBlockSchema`, `PomTemplateDefinitionSchema`, `TemplatePublicationStatusSchema`, `TemplateQualityStatusSchema`, and `TemplateDiffSummarySchema`. |
| **Reusable Components & POMs** | `src/domain/templateComponentsAndPoms.ts` | Houses the **56 canonical POM definitions** (`POM_TEMPLATE_LIBRARY`) and **21 composable technical component blocks** (`REUSABLE_COMPONENT_BLOCK_LIBRARY`) with explicit `requiresComponents` and `mutuallyExclusiveWith` rules. |
| **Built-In Template Registry** | `src/domain/templateCatalog.ts` | Defines and validates all **79 built-in product blueprints** (`BUILTIN_PRODUCT_TEMPLATE_CATALOG`) across Groups A–J with category-specific section applicability, Guided Mode chapters, material/BOM/construction/labeling/quality slots, and procedural 2D technical drawing generators. |
| **Composition, Instantiation & Diff Engine** | `src/domain/templateEngine.ts` | Implements `detectComponentCompositionConflicts`, `composeTemplateBlueprint`, `validateTemplateBlueprint` (5-pillar quality evaluation), `instantiateProjectFromTemplate`, `compareTemplateVersions`, `previewProjectTemplateMigration`, and `applyProjectTemplateMigration`. |
| **Persistent Governance Repository** | `src/server/sqliteRepository.ts` & `migrations/0003_template_library_governance.sql` | Persists master templates (`product_templates`) and immutable revision snapshots (`template_versions`) in SQLite/D1 with server-side RBAC enforcement (`customer`, `staff`, `admin`) and security audit logging. |
| **HTTP API Endpoints** | `server.ts` & `src/services/apiClient.ts` | Exposes `/api/templates`, `/api/templates/:templateId`, `/api/templates/:templateId/versions`, `/api/templates/compose`, `/api/templates/:templateId/instantiate`, and `/api/projects/:projectId/template-migration/*`. |
| **Template Library Studio UI** | `src/components/TemplateLibraryStudio.tsx` | Provides the Paper & Ink Template Browser, 10-Family Filter Bar, Component Block Composer with live conflict diagnostics, 5-Pillar Quality & Factory-Validation Inspector, Version Diff Viewer, and Staff Governance Drawer. |

## 3. Non-Negotiable Manufacturing Integrity Rules

1. **Zero Invented Production Values**: Every instantiated POM (`baseSizeValue`, `toleranceMinus`, `tolerancePlus`), Material (`weightSpec`, `fullWidth`, `usableWidth`), BOM row (`consumptionPerUnit`, `quantityPerUnit`), and Construction operation (`seamAllowance`, `stitchesPerInchOrCm`) is initialized with `value: null`, `origin: 'missing'`, and `verificationStatus: 'unverified'`.
2. **Truthful Factory Validation Status**: Built-in templates report `factoryValidationStatus: 'not_factory_validated'` and `manufacturingContentVerification: 'internal_technical_guidance_only'` unless documented external factory validation has occurred.
3. **Immutable Project Isolation**: Instantiating a template deep-copies and remaps all entity IDs (`pomId`, `bomId`, `constructionId`, `drawingId`, `annotationId`). Publishing a new template version never mutates existing customer projects.
