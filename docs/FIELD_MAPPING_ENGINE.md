# Rule-Based Field Mapping Engine (Milestone 7)

## 1. Deterministic Header & Alias Matching (`proposeColumnMappings`)

`proposeColumnMappings` in `src/domain/importEngine.ts` inspects extracted column headers and matches them against domain-specific rule tables (`DOMAIN_HEADER_RULES`) without any AI or LLM inference:

- **Target Domains (`ImportTargetDomain`)**:
  - `measurements_pom` (Points of Measure & Size Grading Matrix)
  - `materials` (Material & Textile Specifications)
  - `bom` (Bill of Materials & Trim Schedule)
  - `construction` (ISO 4915/4916 Seams & Operations)
  - `colorways` (Colorway Variants & Pantone References)
  - `drawing_svg_or_reference` (2D Vector Technical Drawing / Reference)
- **Rule Matching Provenance (`matchedByRule`)**:
  - `exact_header`: Exact case-insensitive match against canonical headers or the target project's declared `sizeSystem.sizes` codes.
  - `alias_heuristic`: Deterministic regular-expression match against common apparel manufacturing column aliases (e.g., `Point of Measure`, `How to Measure`, `Tol -`, `Tol +`, `GSM`, `Wastage %`, `SPI`).
  - `saved_profile`: Applied from a reusable organization-scoped `SavedMappingProfile`.
  - `user_manual`: Explicitly selected or overridden by the user in the Document Import Studio.
  - `unmatched`: Defaults safely to `unmapped_ignore` (or `needs_review_hold` when flagged by the user).

## 2. Reusable Organization Mapping Profiles (`import_mapping_profiles`)

- Organizations can save, version, list, and delete custom column mapping profiles via:
  - `GET /api/v1/imports/mapping-profiles`
  - `POST /api/v1/imports/mapping-profiles`
  - `DELETE /api/v1/imports/mapping-profiles/:profileId`
- Mapping profiles are strictly scoped to `organization_id` so one customer tenant can never view or modify another tenant's supplier mapping profiles.

## 3. Units in supplier files

- For measurements, fabric widths and seam allowances, put the unit in the file or choose a unit for values that have none. A row is held back when its stated units disagree. A width imported into an existing material uses that material’s saved width unit.
- Fabric weights must specify g/m² (GSM) or ounces per square yard. The studio applies the conversion when the incoming unit and the saved unit differ. A fabric name by itself provides no fibre percentage. The source text is kept with the material.
- A quantity in the material list needs a unit such as metres or pieces. Changing a unit must include the new quantity and must account for any size-specific quantities. A missing waste allowance leaves the gross total blank. You can enter the allowance later from the material list.
- A parts list can supply a part category and a linked material code. A code links to one material already in the pack. A missing or repeated match holds the row back. A blank field preserves the saved category or link on an existing part. If a change replaces the category or material on a checked part, approval to replace the value is required and the part needs checking again.
- A sewing file can supply an operation category, stitch and seam classes, seam allowance, stitch density, instructions and a quality check. Stitch density keeps its stated unit, which can be stitches per inch, per centimetre or per 3 centimetres. Conflicting or missing stitch units hold the row back. Replacing checked sewing information needs confirmation. A new stitch or seam class needs its own check.
- The studio asks you to refresh an older preview before applying it so the same file is checked under the current rules.

## 4. Excel charts with two heading rows

The studio combines the two heading rows when a merged header groups recognizable size columns above real measurement rows. It carries the stated units down to the size and tolerance columns. The original worksheet and cell addresses are kept with the imported values.

When a size appears twice, choose which column to keep and ignore the other. When a merged heading and the individual column state different units, correct the worksheet or ignore that column. Separate groups such as body measurements keep their labels so they do not fill garment sizes by default. To change the detected heading rows, enter the second row in the column names control.

## 5. Matching the right item in the pack

Use the item code when the pack has two materials, parts, seams, colours or measurements with the same name. A supplied code identifies the row. If there is no code, the name can match only one saved item. The studio holds repeated source codes and repeated code-free names for review. Applying an import requires at least one row ready to save.

## 6. Extra supplier fields

Use **Save as extra field** for a supplier column that has no matching field in the pack. In the preview, choose **Only save extra fields** to keep that information without adding or updating a standard row. If the file contains only extra fields, it needs no measurement unit. Blank cells leave saved notes alone. A revised note with the same item code and field name updates the saved note, and changing a checked value requires confirmation. Give each extra column a distinct name.

Open **Show imported extra fields** after saving to find the text in the pack. A factory file includes those fields when its extra specification section is included.
