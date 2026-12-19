# Labeling, Care Instructions (ISO 3758:2023) & Configurable Packaging (Prompt 05 §§12–13)

## 1. Labeling & Care Specification (`LabelPackagingSpec`)

`project.labelPackagingSpecs` models individual labels, hangtags, and trim tickets:
- **Types**: `main_brand_label`, `size_label`, `care_content_label`, `coo_label`, `hangtag`, `rfid_security_tag`, `barcode_sticker`, `warning_compliance_label`, `polybag`, `tissue_insert_clip`, `inner_box`, `master_carton`, `other`.
- **Construction & Attachment**: `labelMaterial` (`woven_damask`, `satin_printed`, `cotton_twill`, `heat_transfer_tagless`, `recycled_cardstock`, `tyvek`, `ldpe_recycled`, `corrugated_board`, `other`), `foldType` (`center_fold`, `end_fold`, `mitre_fold`, `manhattan_fold`, `straight_cut`, `heat_seal`, `die_cut_hangtag`, `not_applicable`), `attachmentMethod`, `placement`.
- **Dimensions & Placement**: `widthMm` (`TraceableNumber`), `heightMm` (`TraceableNumber`), `distanceFromReferenceSeamMm` (`TraceableNumber`).
- **ISO 3758:2023 Care Symbol Sequence**:
  - Structured sequence across the 5 standard care domains:
    1. Washing (`wash_30c_normal`, `wash_30c_gentle`, `wash_40c_normal`, `hand_wash_only`, `do_not_wash`, `unconfirmed`)
    2. Bleaching (`do_not_bleach`, `non_chlorine_bleach_only`, `any_bleach_allowed`, `unconfirmed`)
    3. Drying (`tumble_dry_low`, `tumble_dry_normal`, `do_not_tumble_dry`, `line_dry_in_shade`, `dry_flat`, `unconfirmed`)
    4. Ironing (`iron_low_110c`, `iron_medium_150c`, `iron_high_200c`, `do_not_iron`, `unconfirmed`)
    5. Professional Textile Care (`do_not_dry_clean`, `dry_clean_p_normal`, `wet_clean_w_gentle`, `unconfirmed`)
- **Compliance & Legal Disclaimer**: The system never claims legal regulatory sufficiency for care/fiber labeling across target jurisdictions without human regulatory review.

---

## 2. Configurable Packaging (`PackagingConfiguration`)

`project.packagingConfig` adapts to apparel, structured headwear, and bags/packs:
- `foldingMethod`: `'flat_fold'` | `'half_fold'` | `'tri_fold'` | `'rolled'` | `'on_hanger'` | `'stuffed_unfolded'` (for caps & backpacks) | `'boxed_individual'` | `'custom'`.
- `foldedWidthCm`, `foldedLengthCm`, `foldedHeightCm` (`TraceableNumber`).
- `polybagType`, `polybagWidthCm`, `polybagLengthCm`, `polybagThicknessMicrons`, `polybagWarningLanguage`, `suffocationWarningRequired`, `ventilationHolesRequired`.
- `hangtagAttachmentPosition`, `swiftachOrStringType`, `barcodeSymbology` (`ean_13`, `upc_a`, `code_128`, `qr_code`, `gs1_datamatrix`, `none`), `innerPackQuantity`, `cartonPackRatio`, `cartonLengthCm`, `cartonWidthCm`, `cartonHeightCm`, `maxCartonGrossWeightKg`, `desiccantOrHangerNotes`, and `variantPackagingOverrides`.
