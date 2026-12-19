

## Milestone 7: Spreadsheet, PDF, SVG & Raster Import Security Hardening

- **Allowed Import MIME Types**: Added `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (`.xlsx`), `text/csv`, `application/csv`, `application/dxf`, and `image/vnd.dxf`.
- **Blocked Macro & Legacy Extensions**: Added `.xlsm`, `.xlsb`, `.xls`, `.doc`, `.docm`, `.pptm` to `BLOCKED_DANGEROUS_EXTENSIONS`.
- **Archive & Content Inspection**:
  - `.xlsx` ZIP bomb limits (`<= 250` entries, `<= 15 MB` uncompressed, `<= 120:1` ratio) and `vbaProject.bin` macro rejection.
  - Spreadsheet formula-injection prefix detection (`=`, `+`, `-`, `@`) and export neutralization (`'`).
  - PDF `%PDF-` magic-byte check and `/Encrypt` password-protected PDF rejection.
  - Raster PNG/JPEG/WebP magic-byte verification and `12,000 x 12,000 px` pixel flood protection.
