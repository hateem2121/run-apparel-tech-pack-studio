# Import Security & File Validation Controls (Milestone 7)

## 1. Multi-Layer Upload & Parser Defenses (`detectAndValidateImportFormat`)

1. **Blocked Macro & Executable Extensions**:
   - `.xlsm`, `.xlsb`, `.xls`, `.doc`, `.docm`, `.pptm`, `.exe`, `.dll`, `.bat`, `.cmd`, `.sh`, `.js`, `.mjs`, `.cjs`, `.ts`, `.php`, `.py`, `.rb`, `.pl`, `.jar`, `.msi`, `.vbs`, `.ps1`, `.scr`, `.hta`, `.html`, `.htm`, `.xhtml` are rejected before storage or parsing.
2. **Magic-Byte Verification**:
   - `.xlsx` must begin with `PK\x03\x04` (`0x504B0304`).
   - `.pdf` must begin with `%PDF-` and must not contain `/Encrypt`.
   - `.png` must begin with `89 50 4E 47 0D 0A 1A 0A` and have dimensions `<= 12,000 x 12,000 px`.
   - `.jpg`/`.jpeg` must begin with `FF D8 FF`.
   - `.webp` must begin with `RIFF....WEBP`.
   - Text spreadsheets reject archive, PDF and executable signatures. The studio checks for invalid characters and embedded nulls after decoding UTF-8 or marked UTF-16. Accepted uploads retain their original bytes.
3. **ZIP Decompression Bomb & Embedded VBA Macro Protection (`inspectZipArchiveSafety`)**:
   - Rejects `.xlsx` archives with `> 250` internal ZIP entries, `> 15 MB` total uncompressed size, or `> 120:1` compression ratio.
   - Scans both local ZIP headers and central directory for `vbaProject.bin` or `.bin` macro streams and rejects workbooks with embedded macros even if renamed to `.xlsx`.
4. **Spreadsheet Formula Injection Neutralization**:
   - Cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` (excluding valid signed numbers such as `-0.8` or `+1.25`) are flagged with `hasFormulaDangerPrefix: true` and a security warning, never evaluated as formulas, and prefixed with `'` on CSV export (`escapeCsvFormulaCell` in `src/domain/excelExportEngine.ts`).
5. **SVG Sanitization (`sanitizeSvgContent`)**:
   - Blocks `<!DOCTYPE` / `<!ENTITY` XXE payloads and strips `<script>`, `<foreignObject>`, inline `on*` handlers, and `javascript:` URIs.
