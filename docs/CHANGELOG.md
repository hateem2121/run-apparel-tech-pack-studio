# Changelog

Newest first. Version history (git) starts on 29 November 2026; run `git log` for every change after that date.

## 29 November 2026 — Production readiness build (`feature/production-readiness`)

Built from the gap list (Claude Docs "Tech Pack Studio: what's left (29 Nov 2026)") with Hateem's answers of the same day. Plan: [BUILD_PLAN_2026-11-29.md](BUILD_PLAN_2026-11-29.md). One commit per item; `git log 955440a..feature/production-readiness`.

- AI leftovers: the 8 Google AI Studio build prompts and `.aistudio` moved to `archive/google-ai-studio/`; "Non-AI" labels now say "text recognition".
- Sample rounds and fit (item 1): proto to shipment and virtual samples, measured against spec with tolerance, fit comments and photos, decisions stamped by the server and never reverted, approved changes applied to the pack.
- Compliance (items 3, 5, 6, 13): target markets, garment weight per size, production orders with batch numbers, per-material chemical status (AFIRM RSL, PFAS), test reports, certificates with expiry, recycled and organic share, supply chain.
- Label sheets and green claims (items 2, 4): one sheet per market (EU in each country's languages from the 24 Annex I name lists, UK, US, Canada in English and French lines, Saudi Arabia and UAE in Arabic with official SASO fibre names); generic environmental claims flagged unless a certificate backs them.
- Children's wear, packaging, take-back data, size labels (items 15, 10, 14, 16).
- Colour approval by lab dips and factory sign-off with bulk release (items 8, 20); sign-off and decision history written by the server.
- Costing (item 7): its own table (`0010_project_costings`), staff and admin only, cost and quote currency with dated manual rates.
- Factory comments (item 9): a reply form in the offline reading copy whose file is imported back; factory accounts that read only shared, submitted packs.
- Product passport data file (item 17), ESPR Annex III elements; QR later.
- 3D links (item 18): U3M 1.0/1.1 fabric files (`.u3m`, `.u3ma`) checked against the spec; CLO, Browzwear and Style3D file records.
- Automatic backups (item 11): at start, every 6 hours and at shutdown into `~/Documents/Tech Pack Studio Backups`, 14 kept, each test-restored; restore script. Tests that load the server without a data folder now use a temporary one.
- PDF accessibility (item 22): label lines tagged with their language, notice boxes tagged as lists, headers and footers classified, section headings as peers. The PDF/UA identifier is not added.
- Supplier names: one switch for supplier, factory and certificate-holder names in PDFs, reading copies and the passport file; withheld by default on RUN APPAREL's own packs.

## 29 November 2026 — Consolidation and fixes

- Started version history. Baseline commit `a7efefb` records the studio as Codex left it.
- Password reset: a test reset code appears on screen only when the studio runs on this Mac alone. Production, a network address and forwarded requests never receive it (OWASP Forgot Password Cheat Sheet).
- Reviewer assignment: the reviewer's name and permissions always come from the account list, and a save made after a colleague's change is refused without leaving a stray history entry (OWASP Authorization Cheat Sheet).
- Added the compact sample-room pack from the 24 Nov pilot copy and made it the default for new exports and submissions. Empty required sections are listed once under Outstanding instructions on the cover, and short sections share pages.
- Archived the code, docs and reports of the four separate copies (`…-milestone-10`, `…-design-review`, `…-internal-pilot`, `…-repaired-v1`) in `archive/`, with the untouched Google AI Studio build as a git bundle. The copies were moved to the Trash and the pilot's unlocked certificate keys were deleted.
- Corrected `PDF_PRINT_PRESETS.md`, which listed preset names that never existed, and the section and preset counts in `ARCHITECTURE.md` and `DOMAIN_MODEL.md`.
- The VectorCraft setup script now removes its download folder when it finishes.
- Start review, record decision, withdraw and archive no longer write a history entry (or, for decisions, change the submission's status) when a colleague saved first; archive now refuses a stale save.
- The compact cover names missing construction once.
- The new-pack form, rename form and alerts drawer load the first time they open (first-load code 166,582 → 162,121 bytes compressed).
- Switched the drawing editor to VectorCraft `v0.24.1` after a side-by-side test; `v0.23.0` stays as a fallback. Corrected the VectorCraft copyright holder in `OPEN_SOURCE_LICENSES.md`.
- Tests: 101 of 101 pass.

## 25–28 November 2026 — Codex audit and repairs

- Audit of design, speed, phone and keyboard use, saving, imports, PDFs and review, then repairs in this folder. Report: `~/Documents/Codex/2026-11-25/run-apparel-tech-pack-studio-audit/Studio audit.html`.
- Database steps `0007_personal_alert_history`, `0008_audit_trail_history` and `0009_submission_reading_copies`.
- Tests grew from 53 to 97.

## Milestones 8 and 9 (Prompts 08 and 09)

Recorded in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) rather than here.

## Milestone 7 (Prompt 07) — Advanced Document Importing, Non-AI OCR, Rule-Based Extraction, Field Mapping & Reconciliation

- Reconciled Milestone 6 `manufacturingContentVerification` quality pillar to `'unreviewed_system_blueprint'`.
- Added `src/domain/importSchemas.ts` and `src/domain/importEngine.ts` supporting `.csv` (RFC 4180), `.xlsx` (`exceljs`), searchable & scanned `.pdf`, `.svg` vector shapes, raster images (`.png`, `.jpg`, `.webp`) with Conventional Non-AI OCR (`Tesseract.js v7.0.0`), and `.runpack.json` safe non-overwriting clone import.
- Added SQLite migration `0004_document_import_engine` (`import_sessions`, `import_jobs`, `import_mapping_profiles`) and `IDocumentImportRepository` endpoints in `src/server/sqliteRepository.ts`, `server.ts`, and `src/services/apiClient.ts`.
- Built `src/components/DocumentImportStudio.tsx` and integrated it into both Guided and Professional workspace modes in `src/components/ProjectWorkspace.tsx`, plus Zone 3 field-level import provenance inspection.
- Added `src/tests/import_milestone7.test.ts` (all 35 automated tests across Milestones 2–7 passing).
