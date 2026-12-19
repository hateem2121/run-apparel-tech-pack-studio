# Known limits and past milestone notes

## Current operation

- Since 29 November 2026 the studio runs on this Mac only. Password reset codes then appear on screen for the person at the Mac; if the studio is ever opened to a network, codes stop appearing and wait in the administrator's test inbox until an email service is connected.
- Local project files and attachments use a project data folder. A hosted installation needs a persistent, backed-up disk. Shared hosting and recovery still need a real installation check. Use the [current setup guide](../README.md).
- The factory export embeds fonts and carries reading tags. PDF accessibility certification, physical printing, and a live reader check are still open. See [PDF accessibility](PDF_ACCESSIBILITY.md).
- Physical sample approval, external email delivery, and production recovery require separate real-world verification.

### Production readiness build (29 November 2026)

- Sources not read: UK and UAE textile rules, the 2026 Saudi draft (secondary sources only), and the paid standards EN 14682, ISO 8559-2, ISO 3758 and ASTM F1816. Checks that depend on them are worded as records to fill, not as verdicts.
- Arabic section headings and country names on the Saudi and UAE label sheets are drafts marked to check; the 49 Arabic fibre names are SASO's official ones (read from the 12 Jan 2024 edition).
- Spectral colour files (CxF, QTX) are stored, not read.
- U3M: only the material description is read (name, weight, thickness, fibres); textures are not. Packages must be plain zip (stored or deflate), up to 250 MB, with the description under 50 MB. CLO, Browzwear and Style3D files are recorded as text, not uploaded.
- Factory accounts need hosting to be useful; on this Mac, factories reply with the reading-copy comment file.
- The passport file follows ESPR Annex III; the textile passport rules are not fixed yet.
- Automatic backups sit on the same Mac disk as the studio and are not encrypted: they do not protect against losing or replacing the Mac. They hold password hashes and sessions, like the live database. iCloud sync of Documents was off when checked (29 Nov 2026); other sync apps were not checked.
- PDF/UA: veraPDF 1.30.0 passes 105 of 106 PDF/UA-1 rules on all nine checked layouts; the open rule is the PDF/UA identifier, left out until a screen-reader check. The human checks of the Matterhorn Protocol 1.1 were reviewed from the tag tree and page images (`scripts/audit-pdf-structure.mts`), not by a person with a screen reader.
- Supplier names: certificate numbers stay in PDFs when names are withheld; public certificate databases can name the holder from the number (not checked).

## Milestone 5 historical notes

The milestone records below describe earlier builds. Refer to the current operation notes above for storage, fonts, and PDF reading structure.

1. **Ephemeral Preview Database (`/tmp/techpack.sqlite`) & Container Cold-Start Data Loss:**
   - `TECHPACK_DB_PATH=/tmp/techpack.sqlite` resides on the container's ephemeral `/tmp` filesystem in Google AI Studio and Google Cloud Run.
   - All SQLite records in `/tmp/techpack.sqlite`—including user accounts, active sessions, invitations, audit logs, and unexported project edits—are lost whenever the container restarts, cold-starts after inactivity, is redeployed, or scales down to zero.
   - First-administrator bootstrap locking (`system_settings.admin_bootstrap_completed` and `users.role = 'admin'`) is enforced for the lifetime of the active database instance, but does not survive container `/tmp` resets until deployed to durable cloud storage.

2. **Raw `VACUUM INTO` Security Backups vs. Sanitized SQLite Derivatives (`/tmp/techpack-dev-backups/`):**
   - Raw `VACUUM INTO` snapshots in `/tmp/techpack-dev-backups/raw-security/` (`mode 0600`) are full logical copies of `/tmp/techpack.sqlite` (`classification: 'SENSITIVE_FULL_SECURITY_BACKUP'`) and therefore include `users.password_hash`, `users.password_salt`, `sessions`, `invitations`, `password_recovery_tokens`, and `dev_email_outbox`.
   - Only the explicitly scrubbed and re-vacuumed **Sanitized SQLite Derivative** (`/tmp/techpack-dev-backups/sanitized/`, `mode 0600`) and **Sanitized JSON Checkpoint Bundle** (`.dev-checkpoints/latest-dev-checkpoint.json`, `mode 0600`) have credentials and tokens removed.
   - Both `/tmp/techpack-dev-backups/` and `.dev-checkpoints/` are local container development artifacts, not durable cloud backups.

3. **Unverified Production Cloudflare D1 / R2 Integration, Backups & Disaster Recovery:**
   - While `ID1CompatibleSqlDriver` and `IR2CompatibleObjectStorageDriver` are implemented and tested locally, live production Cloudflare D1 and R2 cloud bindings, automated durable cloud backups, and disaster recovery are not yet provisioned or externally verified.

4. **Standards Reference & Legal / Regulatory Compliance Disclaimer:**
   - References to international textile and apparel standards (`ISO 4915:1991`, `ISO 4916:1991`, `ISO 3758:2023`, `ISO 8559-1:2017`, `ISO 13935-2:2026`, `ASTM`, `AATCC`) are informational engineering references only.
   - The application does **not** bundle copyrighted full standard texts and does **not** provide automated legal, customs, FTC/EU fiber-labeling, CPSIA, REACH, or laboratory certification guarantees.

5. **Development Email Outbox (`SqliteDevEmailCaptureAdapter`) & In-Memory Rate Limiting (`AuthRateLimiter`):**
   - Invitation and password-recovery messages are captured locally in `dev_email_outbox` rather than sent via external SMTP/API.
   - Sliding-window rate limiting is held in process memory and resets on server restart.


---

## Milestone 6 Limitations & Truthful Disclosures

1. **Built-In Templates Are Not External Factory-Validated (`not_factory_validated`)**:
   - All 79 built-in templates in `src/domain/templateCatalog.ts` are structurally complete (`structuralCompleteness: 'complete'`) and verified instantiable (`implementationCorrectness: 'verified_instantiable'`), but their manufacturing guidance is internal (`manufacturingContentVerification: 'internal_technical_guidance_only'`) and has **not** undergone external factory sample production validation (`factoryValidationStatus: 'not_factory_validated'`).
2. **Illustrative Unscaled 2D Technical Drawings**:
   - First-party procedural 2D technical drawings generated for templates are unscaled orthographic schematics (`containsVerifiedDimensions: false`). Pattern grading and sewing dimensions are governed strictly by verified POM tables.
3. **Ephemeral `/tmp` Storage on Cold Start**:
   - Local SQLite databases (`/tmp/techpack.sqlite`), local R2 preview assets (`/tmp/techpack-r2-preview`), and local backup snapshots under `/tmp/techpack-dev-backups` do not survive container cold starts. Users must export portable `.runpack.json` / `.techpack.json` archives and downloaded PDFs for durable external retention until Cloudflare D1/R2 production bindings are attached.

---

## Milestone 8 Limitations & Honest PDF Publishing Disclosures

1. **Standard PDF 1.7 RGB Dossiers (NOT PDF/A, NOT PDF/X, NOT CMYK Prepress):**
   - Generated PDFs are standard RGB PDF 1.7 manufacturing specification dossiers intended for digital distribution and office/factory laser printing. They are **not** ISO `PDF/A` archival files, **not** `PDF/X` commercial prepress plates, **not** CMYK or Pantone spot-ink separated, and **not** equipped with commercial bleed/crop/trim marks.
2. **Tagged PDF with reader-dependent behaviour.**
   - New factory packs and review summaries include document structure for headings, tables and illustrations. A PDF reader’s support for reading that structure varies. The studio offers a web reading view for each page. Formal PDF/UA conformance is unverified. See [PDF accessibility checks](PDF_ACCESSIBILITY.md).
3. **Language coverage depends on the embedded fonts.**
   - The generator embeds Liberation and Noto fonts and checks that each character is available before drawing it. The audit checked sample text in Urdu, Simplified Chinese, accented French, Japanese and Korean. Shared characters use Simplified Chinese shapes in automatic mode when the text has no clear Japanese or Korean script. Choose **East Asian character shapes** in print settings when the pack needs Japanese or Korean shapes for those labels. Other languages and writing combinations need their own checks.
4. **No Physical Paper Print Testing & No Cryptographic PKI Signing:**
   - PDFs were verified structurally (`pdf-lib`, `pdfjs-dist`) and visually in headless Chromium across A4 and US Letter geometries, but were **not** physically printed on paper. SHA-256 digests provide tamper-evident file checksum verification (`pdf_export_audits`), **not** X.509/PAdES cryptographic digital signatures.
5. **Illustrative Color Swatches & Unscaled Technical Flats:**
   - Colorway hex swatches inside PDFs are illustrative RGB screen previews unless physically lab-dip / swatch approved; technical flat drawings are illustrative specification diagrams governed by authoritative POM & Grading tables.



---

## Milestone 9 Limitations & Honest Operational Disclosures

1. **Ephemeral `/tmp` Persistence (SQLite & R2 Preview Are NOT Durable Storage):**
   - Submitted snapshots, frozen attachments, immutable submission PDFs, feedback records, and audit trails are currently stored in `/tmp/techpack.sqlite` and `/tmp/techpack-r2-preview`. Container restarts, evictions, or redeployments wipe `/tmp`. Production durability requires live Cloudflare D1 + Cloudflare R2 with object versioning and scheduled off-site backups (Milestone 10).
2. **External Outbound Email Delivery Is NOT Configured:**
   - Workflow notification emails are captured exclusively in the local development email outbox (`dev_email_outbox`). No SMTP/API email provider (e.g., Postmark, Resend, SES) is connected, and live email deliverability is not claimed.
3. **`Factory Approved` Workflow Is Explicitly Unimplemented / Ungranted:**
   - `Staff Accepted` confirms only RUN APPAREL digital technical review acceptance and never grants `factory_approved`. Physical sample sign-off, production fit approval, and authorized factory-approval evidence workflows are intentionally excluded from Milestone 9.
4. **Side-by-Side Historical 2D Drawings Only (No Graphical Vector Overlay Diff):**
   - `SubmissionComparisonView` presents side-by-side historical drawing metadata and references rather than claiming automated pixel/vector graphical overlay diffing.
5. **No Automated Retention Purge / Legal-Hold Erasure Pipeline Yet:**
   - Withdrawn and archived submissions remain retained safely in SQLite/R2 preview; automated GDPR erasure / authorized physical retention purge procedures require Milestone 10 production governance policies.
6. **Desktop Header Density on Narrower Staff Viewports:**
   - When signed in as Staff/Admin (with `Review Queue`, `Alerts`, account badge, `Sign Out`, and `New Tech Pack`), the top header wraps cleanly onto a second row via `flex-wrap` to prevent horizontal overflow; compacting secondary links into a dropdown is a future polish candidate.
