# Document Import Known Limitations & Scope Boundaries (Milestone 7)

1. **Strict Non-AI / Zero-LLM Boundary**:
   - RUN APPAREL Tech Pack Studio uses only deterministic parsers, conventional character recognition (`Tesseract.js v7.0.0`), and rule-based column header matching. It never uses generative AI or vision LLMs to guess unprinted garment dimensions from photographs.
2. **Legacy & Macro-Enabled Spreadsheets (`.xls`, `.xlsm`, `.xlsb`)**:
   - Legacy binary BIFF8 `.xls` and macro-enabled `.xlsm`/`.xlsb` files are intentionally rejected for security. Users must save workbooks as standard macro-free `.xlsx` or `.csv`.
3. **Encrypted / Password-Protected PDFs**:
   - PDFs containing `/Encrypt` dictionaries are rejected with a clear user message requesting an unencrypted document.
4. **CAD Pattern Files (`.dxf`, `.rul`)**:
   - `.dxf` and `.rul` pattern files are supported as verified `pattern_cad` reference attachments with SHA-256 provenance archiving. Full ASTM/AAMA cutting-pattern piece grading geometry conversion is outside Version 1 scope.
5. **Complex SVG Visual Effects**:
   - While `<path>`, `<rect>`, `<circle>`, `<ellipse>`, `<line>`, and `<text>` elements are converted into individually editable `DrawingVectorObject` nodes, complex SVG filter effects (`<filter>`, `<mask>`, `<pattern>`, `<clipPath>`, gradients) are preserved in the visual reference layer and disclosed in `svgSummary.unsupportedConstructs`.
