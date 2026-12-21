# Tabular Parsing Engine — CSV & Excel (.xlsx) (Milestone 7)

## 1. RFC 4180 CSV Parser (`parseUploadedDocumentBuffer` & `parseRfc4180CsvGrid`)
Located in `src/domain/importEngine.ts`, the CSV parser implements deterministic character-by-character state machine parsing:
- **UTF-8 BOM Stripping**: Automatically strips leading `\uFEFF` byte-order marks.
- **Delimiter Auto-Detection**: Inspects unquoted delimiters across initial rows to support `,`, `;`, and `\t`.
- **Quoted Fields & Escaped Quotes**: Preserves commas and multiline line breaks (`\n`, `\r\n`) inside `"..."` quotes and unescapes `""` to `"`.
- **Leading-Zero Preservation**: Codes matching `/^0\d+$/` (such as `"0012"` or `"009"`) are classified as `dataType: 'string'` so leading zeros are never stripped by numeric coercion.
- **Duplicate Header Disambiguation**: Duplicate column headers (e.g., two `Notes` columns) are disambiguated (`Notes`, `Notes_2`) with an explicit warning.

## 2. Excel `.xlsx` Workbook Parser (`parseXlsxBuffer`)
Uses `ExcelJS` (`^4.4.0`) after passing `inspectZipArchiveSafety`:
- **Multi-Sheet Inspection**: Extracts all worksheets along with `isHiddenSheet` (`worksheet.state !== 'visible'`) and `isHiddenRow` (`row.hidden === true`).
- **Merged Cell Auditing**: Captures `worksheet.model.merges` (`mergedCellRanges`) and warns when merged header/data regions exist.
- **Safe Formula Handling**: Workbook formulas are never evaluated or executed. If a cell contains a formula (`cell.formula`), the parser extracts the cached result (`cell.result`) and records `formulaExpression` on `ExtractedCell` for provenance auditing.
- **Macro Rejection**: Any workbook with `.xlsm` / `.xlsb` extension or containing `vbaProject.bin` inside the ZIP container is rejected before parsing.
