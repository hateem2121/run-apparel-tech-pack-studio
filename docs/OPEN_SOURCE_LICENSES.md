# Open-Source Licenses & Third-Party Attribution

## 1. VectorCraft (`v0.24.1`)

- **Project**: VectorCraft (`https://github.com/storytold/vectorcraft`)
- **Release Tag / Commit**: `v0.24.1` (`f4922aa7ac99a4f6d56fc68a83a44945207ec610`), in use since 29 November 2026. Previously `v0.23.0` (`5d0e892e2419f63bc0ea3c743ddff2e81e15fd3a`).
- **Copyright**: Copyright (c) 2026 ArtCraft Team and the VectorCraft contributors (as stated in the release's `LICENSE-MIT`; an earlier version of this page said "Storytold")
- **License texts**: `LICENSE-MIT`, `LICENSE-APACHE` and `NOTICE` in `v0.24.1` are byte-identical to the copies preserved below (checked 29 November 2026).
- **License**: Dual-licensed under **`MIT OR Apache-2.0`** at the licensee's option.
- **Preserved License Texts in Repository**:
  - `/docs/licenses/vectorcraft/LICENSE-MIT`
  - `/docs/licenses/vectorcraft/LICENSE-APACHE`
  - `/docs/licenses/vectorcraft/NOTICE`
  - `/docs/licenses/vectorcraft/SHA256SUMS.txt`

## 2. Core Application Dependencies (`package.json`)

| Package | Version | SPDX License | Purpose |
| --- | --- | --- | --- |
| `react` / `react-dom` | `^19.0.1` | `MIT` | Frontend UI rendering |
| `express` | `^4.21.2` | `MIT` | Backend HTTP API & static asset server |
| `zod` | `^4.6.7` | `MIT` | Runtime schema validation & migration |
| `lucide-react` | `^0.546.0` | `ISC` | Editorial & technical workspace iconography |
| `tailwindcss` / `@tailwindcss/vite` | `^4.3.3` | `MIT` | Utility-first styling & design tokens |
| `motion` | `^12.23.24` | `MIT` | UI transitions |
| `dotenv` | `^17.2.3` | `BSD-2-Clause` | Environment configuration loader |
| `vite` | `^8.3.0` | `MIT` | Frontend bundler & development server |
| `typescript` | `^7.0.2` | `Apache-2.0` | Static type checking |

## 3. Japanese and Korean PDF fonts

The server uses the regular, static TrueType instances of Noto Sans JP and Noto Sans KR at weight 400. The original fonts and their licence texts are from Google Fonts. FontTools produced the static instances. The studio keeps the licence texts with the fonts in `assets/pdf-fonts/`.

FontTools pads glyphs to even byte offsets in Noto Sans, Noto Sans SC, Noto Sans JP and Noto Sans KR. The PDF writer can then embed only the glyphs a pack needs while preserving the visible letters. [pdf-lib glyph rendering issue](https://github.com/Hopding/pdf-lib/issues/1232)

- Noto Sans JP. [Pinned source](https://github.com/google/fonts/tree/295d98a7a0c17c68f1341eaeea354e7960ea70d3/ofl/notosansjp)
- Noto Sans KR. [Pinned source](https://github.com/google/fonts/tree/4efc2774c63917927efe769ca845def6bd6debae/ofl/notosanskr)
