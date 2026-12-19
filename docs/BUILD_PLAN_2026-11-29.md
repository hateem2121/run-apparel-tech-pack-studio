# Build plan: production readiness (29 November 2026)

Goal: the studio holds everything a factory and the EU, UK, US, Canada and Gulf rules ask of a style, so it goes from first sample to compliant bulk without leaving the studio.

Source of the list: the Claude Docs page "Tech Pack Studio: what's left (29 Nov 2026)". Scope and answers: Hateem, 29 November 2026.

## Ground rules

- Risk group 3 (legal label text, children's safety, costing). Before merging: a separate review pass against this plan, the full checks, and Hateem's yes.
- One branch, `feature/production-readiness`, with a commit per item.
- Everything stays on this Mac. No AI, no paid services, no cloud.
- Factory-facing text stays in English. Label sheets keep their legal languages: the EU fibre names come from the text of Regulation 1007/2011 in each language, and the Canadian French names from C.R.C., c. 1551. The Saudi and UAE Arabic is a draft, marked "translation not checked" until someone ticks it.
- New project data is optional, so packs saved before this build open unchanged. Costing is kept in its own table that only staff and admin can read.
- New checks only run when the data they need exists, or when a target market is chosen, so older packs gain no new errors.
- Approvals (fit decisions, lab dips, sign-offs) are stamped by the server with the signed-in person and the time. A name sent by the browser is ignored.

## Order

| Step | Item | What gets built |
|---|---|---|
| 0 | AI leftovers | Move the 8 Google AI Studio build prompts to `archive/`; labels say "Text recognition" |
| 1 | 1 Fit and sample tracking | Sample rounds (proto, fit, salesman, size set, PP, TOP, shipment, virtual), measured vs spec per measurement with tolerance, fit comments and photos, a decision, and "apply approved changes to the pack" |
| 2 | 5 Weight and batch | Garment weight per size; production orders with batch or lot numbers |
| 3 | 3, 6, 13 Materials | Per material: restricted-substance status (AFIRM RSL v11), test reports (PFAS with date and result), certificates with expiry, recycled or organic share per fibre, and the supply chain (factory, mill, spinner, fibre origin) |
| 4 | 4 Green claims | Flags generic environmental claims in labels, hang tags and notes unless a certificate backs them |
| 5 | 2 Label sheets | One sheet per target market: EU (24 languages), UK, US (RN, care words), Canada (English and French, CA number), Saudi Arabia and UAE (Arabic draft); product-safety identity (maker, EU contact, importer) |
| 6 | 15 Children's wear | Wearer age group, drawstring and cord checks (EN 14682, 16 CFR 1120), the CPSIA tracking label, flammability and sleepwear records |
| 7 | 10 Packaging | Packaging parts with material, weight, recycled share, recyclability and marking |
| 8 | 14 Take-back data | Weight, fibre mix by weight, recyclability and durability per style |
| 9 | 16 Size labels | Size label content to ISO 8559-2:2025 from chosen body dimensions |
| 10 | 8 Colour approval | Lab-dip rounds per colourway with decision and light source; optional spectral file (CxF or QTX) |
| 11 | 7 Costing | Prices per material and trim, cost per garment, quotes; cost and quote currency; staff and admin only |
| 12 | 20 Factory sign-off | PP and top-of-production approval with evidence, before bulk release |
| 13 | 9 Factory comments | Comments typed in the offline reading copy, sent back as a file and imported; factory accounts for when hosting exists |
| 14 | 17 Passport data | A structured data file of every passport-type field; QR code later |
| 15 | 18 3D links | U3M fabric file import, CLO and Browzwear file links, virtual first sample |
| 16 | 11 Backups | Automatic backups to `~/Documents/Tech Pack Studio Backups` while the studio runs, 14 kept, each test-restored |
| 17 | 22 PDF accessibility | The remaining manual check, then the PDF/UA declaration if it passes |
| 18 | Checks | Full tests, type check, build, browser check of each screen, review pass, docs |

## Out of scope

- Item 19 brand hosting: parked until everything else is finished ("then we move to cloud").
- Item 21 AI drafting: removed.
- Translation of factory terms: none.
- Item 12 paper print: Hateem's task.

## Status at the end of the build (29 November 2026)

| Step | Commit(s) |
|---|---|
| 0 AI leftovers | `4581884` |
| 1 Fit and sample tracking | `e3896c2`, `f9a2299` |
| 2, 3 Weight, batch, materials | `b160de1` |
| 4, 5 Green claims, label sheets | `b1e550c` (Canada split into English and French lines in `f9ec78f`) |
| 6–9 Children's wear, packaging, take-back, size labels | `449a479` |
| 10, 12 Colour approval, factory sign-off | `7917422`, `0ed2b7f`, `b2b1ade` |
| 11 Costing | `f4aefea` |
| 13 Factory comments | `32ffa5a`, `8090cf9` |
| 14 Passport data | `68b19ff` |
| 15 3D links | `db48418`, `e0f69f4` |
| 16 Backups | `2b55130` |
| 17 PDF accessibility | `f9ec78f`; the PDF/UA identifier is not added (waits for a screen-reader check) |
| Added: supplier-name switch (Hateem, 29 Nov) | `833e2d8` |

Review pass against this plan: done as a separate re-read by Claude (subagents are off in this project). It found one gap, fixed in the final commit: the Arabic check was recorded by a name typed in the browser only; the server now stamps the account and time that recorded it.

Note: two single-file test runs during the build opened the main `.data/storage` database and applied migrations `0009` (15:25) and `0010` (18:58). It held no packs or users. Tests that load the server without a data folder now get a temporary one.

Not done here: item 12 paper print (Hateem), item 19 hosting (parked), the screen-reader check for PDF/UA, and the sources listed as not read in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
