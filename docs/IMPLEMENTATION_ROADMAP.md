# Multi-Stage Implementation Roadmap

## Milestone 1 — Master Product Contract, Architecture & Foundation (Complete)
- Strict TypeScript + React 19 + Vite 8 + Express + SQLite (`node:sqlite`) full-stack architecture, zero-invented-spec category presets, fixed-point measurement engine, and CRUD repository.

## Milestone 2 — World-Class UI/UX, Design System, Guided Mode & Professional Workspace (Complete)
- Option 1 Recommended Hybrid UI/UX (`Paper & Ink Evolution` + `3-Zone Precision Studio` + `Guided Mode`), `Archivo` + `Instrument Serif` + `IBM Plex Mono` typography, and `draftRecoveryService.ts`.

## Milestone 3 — Production-Grade Authentication, Data Persistence, Security & Workspace Management (Complete)
- Invitation-only RBAC (`customer`, `staff`, `admin`), single-use First-Admin Bootstrap (`ADMIN_BOOTSTRAP_TOKEN`), `scrypt` + SHA-256 sessions, CSRF protection, snapshot-scoped staff boundary, and R2 asset security.

## Milestone 4 — Technical Drawing Engine, VectorCraft `v0.23.0` Integration, 2D Apparel CAD & Specification Callouts (Complete)
- Reproducible VectorCraft `v0.23.0` WASM co-processor integration, 2D garment CAD tools, bidirectional POM/BOM/Construction callout linking, visual vs. spec dimension separation, and deep SVG security sanitizer.

## Milestone 5 — Complete Manufacturing Specification Engine, Product Data Architecture, Grading, BOM, Construction, Artwork, Labels, Packaging & Quality Validation (Current — Complete)
- Remediation of `VACUUM INTO` backup classification (`SENSITIVE_FULL_SECURITY_BACKUP` vs. scrubbed and re-vacuumed **Sanitized SQLite Derivative**).
- Complete manufacturing data model (`MaterialSpec`, 5 `DimensionType`s, 5 `GradingMethod`s with asymmetric & cross-POM formulas and circular dependency detection, 16 BOM categories with waste/variant tables, ISO 4915/4916 construction operations, colorway deletion guard, artwork placement, ISO 3758:2023 care symbols, configurable packaging, quality requirements with `ISO 13935-2:2026`, `.passthrough()` custom sections, and 6 fictional product archetypes).

## Milestone 6 — Comprehensive Apparel & Accessories Template Library, Configurable Blueprints & Governance (Complete)
- 10-family product taxonomy, 79 built-in product blueprints, 31 reusable technical component blocks, 75 canonical POM definitions, deterministic blueprint composition, 5-pillar template quality validation, revisited fiber-composition draft/completion validation ($\pm 0.05\%$), staff-controlled template governance (`0003_template_library_governance`), and non-destructive project template migration.

## Milestone 7 — Document Import Studio, Conventional Non-AI OCR, Field Mapping & Reconciliation (Complete)
- Multi-format parsing (`.csv`, `.xlsx`, `.pdf`, `.svg`, raster images, `.runpack.json`), mapping profiles, field-level `ImportFieldProvenance`, non-destructive dry-run preview & transactional commit (`0004_document_import_engine`).

## Milestone 8 — Factory-Grade Multi-Page PDF Tech-Pack Publishing Engine & Real Mozilla PDF.js Studio (Complete)
- Pure `pdf-lib` two-pass PDF 1.7 engine + lazy-loaded Mozilla `pdfjs-dist` preview studio (`0005_pdf_publishing_engine`), 7 built-in presets, 3 cover styles (`dossier_grid`, `minimal_technical`, `split_visual`), A4/Letter Portrait/Landscape/Auto-Landscape matrices, horizontal column partitioning, super-tall row splitting, strict artboard clipping, raw SVG vector extraction & active-content neutralization, authorized PNG/JPEG brand logo embedding, Pass-2 exact TOC & `/Outlines` bookmarks, warning-based Draft export policy, and SHA-256 export audit ledger.

## Milestone 9 — Customer Submission Workflow, Immutable Review Snapshots, Staff Technical Review Workspace, Structured Feedback, Revision Cycles & Version Comparison (Current — Complete)
- Non-destructive migration `0006_submission_review_collaboration`, 8-state actor-guarded submission workflow state machine, FIFO priority review queue, immutable JSON/drawing/asset/PDF submission snapshots with SHA-256 verification and frozen header projection, 5-step Customer Submission Studio + Guided Mode glossary, 3-zone read-only Staff Technical Review Workspace with POM/BOM/2D SVG pin feedback and append-only decision ledger, multi-round feedback & resubmission cycle with automatic supersession, deterministic 14-domain non-AI submission comparison engine, strict `Staff Accepted` ≠ `Factory Approved` separation across DB/UI/PDFs, separate Review Summary PDF generation, tenant-isolated in-app notifications + local `dev_email_outbox` capture, and idempotent/rollback-safe transactional submission creation.

## After Milestone 9 — Audit and repairs (25–29 November 2026, Complete)
- Codex audited the studio and repaired saving, phone layouts, keyboard use, speed, imports, scan reading, drawings, PDFs and staff review in this folder (database steps `0007`–`0009`, tests 53 → 97).
- 29 Nov: version history started; password-reset and reviewer-assignment fixes; compact sample-room pack made the default; the four separate copies archived in `archive/` and removed from `~/Sites`.

## Milestone 10+ — Status on 29 November 2026
- Hosting decision: the studio runs on this Mac only. Cloud hosting, live email and cloud backups are not planned for now.
- Codex built the Milestone 10 Cloudflare work in a separate copy on 22–23 November. It was never deployed and is parked, switched off, in `archive/2026-11-24-cloud-and-pilot/`. Its database step `0007_edge_controls` would need a new number before reuse.

## Milestone 10+ — Original plan (22 November 2026): Production Cloudflare Edge Deployment, Durable Backups, Outbound Email & Factory Approval Workflow
- Live Cloudflare Workers + D1 + R2 provisioning, durable cloud backup & restore drills (replacing ephemeral `/tmp` dev storage), live transactional email provider integration (replacing local `dev_email_outbox`), formal post-staff Factory Production Approval workflow, automated retention purge policies, optional embedded Unicode/CJK font subsets, and ISO `PDF/UA` tagged structure tree generation.


