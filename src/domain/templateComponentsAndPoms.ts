import {
  PomTemplateDefinition,
  ReusableComponentBlock,
  TemplateProductFamilyId,
} from './templateSchemas';

// ============================================================================
// 1. REUSABLE POM TEMPLATE LIBRARY (Prompt 06 §8)
// ============================================================================

function definePom(
  pomDefinitionId: string,
  pomCode: string,
  name: string,
  measurementInstructions: string,
  applicableFamilies: TemplateProductFamilyId[],
  options?: Partial<PomTemplateDefinition>
): PomTemplateDefinition {
  return {
    pomDefinitionId,
    pomCode,
    name,
    measurementInstructions,
    dimensionType: options?.dimensionType ?? 'finished_garment',
    unitCategory: options?.unitCategory ?? 'cm',
    applicableFamilies,
    applicableProductTypes: options?.applicableProductTypes ?? [],
    suggestedView: options?.suggestedView ?? 'front',
    suggestedAnnotationCoords: options?.suggestedAnnotationCoords ?? {
      anchorX: 280,
      anchorY: 220,
      targetX: 620,
      targetY: 220,
    },
    applicabilityCondition: options?.applicabilityCondition ?? 'required',
    requiredByComponentId: options?.requiredByComponentId,
    verificationRequirementNote:
      options?.verificationRequirementNote ??
      'Requires physical sample or pattern measurement verification; never auto-filled.',
  };
}

const TOP_FAMILIES: TemplateProductFamilyId[] = [
  'tshirts_polos_knit_tops',
  'teamwear_sports_uniforms',
  'activewear_compression',
  'sweatshirts_hoodies',
  'jackets_vests_outerwear',
  'workwear_uniforms',
];

const BOTTOM_FAMILIES: TemplateProductFamilyId[] = [
  'shorts_trousers_bottoms',
  'activewear_compression',
  'teamwear_sports_uniforms',
  'workwear_uniforms',
];

export const POM_TEMPLATE_LIBRARY: Record<string, PomTemplateDefinition> = {
  // --- Upper-Body / Garment Top POMs ---
  pom_top_chest_width: definePom(
    'pom_top_chest_width',
    'POM-A01',
    'Chest Width (1/2) at 2.5cm Below Armhole',
    'Lay garment flat; measure horizontally from left side seam to right side seam 2.5cm below armhole intersection.',
    TOP_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 300, anchorY: 210, targetX: 700, targetY: 210 } }
  ),
  pom_top_front_length_hps: definePom(
    'pom_top_front_length_hps',
    'POM-A02',
    'Front Body Length from High Point Shoulder (HPS)',
    'Measure vertically from High Point Shoulder (HPS) at neck seam to bottom edge of front hem.',
    TOP_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 430, anchorY: 110, targetX: 430, targetY: 510 } }
  ),
  pom_top_back_length_cb: definePom(
    'pom_top_back_length_cb',
    'POM-A03',
    'Center Back Body Length from Neck Seam to Hem',
    'Measure vertically along center back from collar/neckband join seam to bottom back hem edge.',
    TOP_FAMILIES,
    { suggestedView: 'back', suggestedAnnotationCoords: { anchorX: 500, anchorY: 120, targetX: 500, targetY: 520 } }
  ),
  pom_top_across_shoulder: definePom(
    'pom_top_across_shoulder',
    'POM-A04',
    'Across Shoulder Width (Point to Point)',
    'Measure straight across from left shoulder-armhole intersection to right shoulder-armhole intersection.',
    TOP_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 290, anchorY: 135, targetX: 710, targetY: 135 } }
  ),
  pom_top_sleeve_length_sp: definePom(
    'pom_top_sleeve_length_sp',
    'POM-A05',
    'Sleeve Length from Shoulder Point',
    'Measure along outer fold of set-in sleeve from shoulder seam apex to outer cuff/hem edge.',
    TOP_FAMILIES
  ),
  pom_top_raglan_sleeve_hps: definePom(
    'pom_top_raglan_sleeve_hps',
    'POM-A06',
    'Raglan Sleeve Length from Neck Seam Intersection',
    'Measure from neckband seam along outer fold of raglan sleeve to bottom edge of sleeve hem/cuff.',
    TOP_FAMILIES
  ),
  pom_top_sleeve_opening: definePom(
    'pom_top_sleeve_opening',
    'POM-A07',
    'Sleeve / Cuff Opening Width (1/2)',
    'Measure straight across bottom edge of sleeve hem or cuff in relaxed state.',
    TOP_FAMILIES
  ),
  pom_top_armhole_straight: definePom(
    'pom_top_armhole_straight',
    'POM-A08',
    'Armhole Depth (Straight from Shoulder Point to Underarm)',
    'Measure straight diagonally from shoulder point to underarm side-seam intersection.',
    TOP_FAMILIES
  ),
  pom_top_bicep_width: definePom(
    'pom_top_bicep_width',
    'POM-A09',
    'Upper Arm / Bicep Width (1/2) at 2.5cm Below Armhole',
    'Measure perpendicular to outer sleeve fold from underarm seam to outer fold 2.5cm down from armhole.',
    TOP_FAMILIES
  ),
  pom_top_neck_width: definePom(
    'pom_top_neck_width',
    'POM-A10',
    'Neck Opening Width (Inside Seam to Seam)',
    'Measure straight across from inside left neck seam to inside right neck seam.',
    TOP_FAMILIES
  ),
  pom_top_front_neck_drop: definePom(
    'pom_top_front_neck_drop',
    'POM-A11',
    'Front Neck Drop (HPS Imaginary Line to Center Front Seam)',
    'Place straightedge across HPS points; measure vertically down to top of front neckband/V-apex.',
    TOP_FAMILIES
  ),
  pom_top_bottom_sweep: definePom(
    'pom_top_bottom_sweep',
    'POM-A12',
    'Bottom Hem Sweep Width (1/2) Relaxed',
    'Measure straight across bottom hem edge from side seam to side seam in relaxed flat state.',
    TOP_FAMILIES
  ),
  pom_top_collar_stand_height: definePom(
    'pom_top_collar_stand_height',
    'POM-A13',
    'Collar Stand / Rib Height at Center Back',
    'Measure vertically at center back from neck join seam to top edge of collar or rib band.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_top_placket_length: definePom(
    'pom_top_placket_length',
    'POM-A14',
    'Front Placket / Quarter-Zip Opening Length',
    'Measure vertically from top neck edge along center front placket/zipper to bottom box-stitch or stop.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_top_cf_zip_length: definePom(
    'pom_top_cf_zip_length',
    'POM-A15',
    'Center Front Full Zipper Length (Top Stop to Bottom Pin)',
    'Measure along zipper chain from top stop at collar edge to bottom separator box.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_top_hood_height: definePom(
    'pom_top_hood_height',
    'POM-H01',
    'Hood Height from HPS to Top Crown',
    'Lay hood flat in profile; measure vertically from HPS neck seam to highest point of hood crown.',
    ['sweatshirts_hoodies', 'jackets_vests_outerwear', 'activewear_compression']
  ),
  pom_top_hood_width: definePom(
    'pom_top_hood_width',
    'POM-H02',
    'Hood Depth / Width at Widest Point (Profile)',
    'Lay hood flat in profile; measure horizontally from front hood opening edge to back crown seam.',
    ['sweatshirts_hoodies', 'jackets_vests_outerwear']
  ),
  pom_top_kangaroo_pocket_width: definePom(
    'pom_top_kangaroo_pocket_width',
    'POM-P01',
    'Kangaroo / Patch Pocket Bottom Width',
    'Measure horizontally along bottom edge of pocket where attached to front body.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_top_pocket_opening: definePom(
    'pom_top_pocket_opening',
    'POM-P02',
    'Side / Chest Pocket Opening Length',
    'Measure along pocket entry welt or zipper opening from top bar-tack to bottom bar-tack.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_top_underbust_band: definePom(
    'pom_top_underbust_band',
    'POM-C03',
    'Underbust / Chest Elastic Band Width (1/2) Relaxed',
    'Measure straight across bottom edge of underbust elastic band in relaxed flat state.',
    ['activewear_compression']
  ),
  pom_top_strap_width: definePom(
    'pom_top_strap_width',
    'POM-C04',
    'Shoulder Strap Width at HPS',
    'Measure perpendicular across shoulder strap at High Point Shoulder.',
    ['tshirts_polos_knit_tops', 'activewear_compression', 'teamwear_sports_uniforms']
  ),
  pom_out_baffle_height: definePom(
    'pom_out_baffle_height',
    'POM-O04',
    'Quilted Insulation Baffle Channel Pitch Height',
    'Measure vertically between adjacent horizontal quilt stitch lines on front torso.',
    ['jackets_vests_outerwear'],
    { dimensionType: 'component_measurement' }
  ),

  // --- Lower-Body / Bottoms POMs ---
  pom_btm_waist_relaxed: definePom(
    'pom_btm_waist_relaxed',
    'POM-B01',
    'Waistband Width (1/2) Relaxed',
    'Align front and back top waistband edges; measure straight across top edge without tension.',
    BOTTOM_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 330, anchorY: 140, targetX: 670, targetY: 140 } }
  ),
  pom_btm_waist_extended: definePom(
    'pom_btm_waist_extended',
    'POM-B02',
    'Waistband Width (1/2) Fully Extended',
    'Extend elastic waistband laterally to full comfortable stretch limit and measure straight across.',
    BOTTOM_FAMILIES
  ),
  pom_btm_hip_width: definePom(
    'pom_btm_hip_width',
    'POM-B03',
    'Hip / Seat Width (1/2) at 18cm Below Top of Waist',
    'Measure horizontally across garment seat/hip at specified distance below top waistband edge.',
    BOTTOM_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 310, anchorY: 250, targetX: 690, targetY: 250 } }
  ),
  pom_btm_thigh_width: definePom(
    'pom_btm_thigh_width',
    'POM-B04',
    'Thigh Width (1/2) at 2.5cm Below Crotch Intersection',
    'Measure perpendicular to leg grain from inseam to outseam 2.5cm below crotch point.',
    BOTTOM_FAMILIES
  ),
  pom_btm_knee_width: definePom(
    'pom_btm_knee_width',
    'POM-B05',
    'Knee Width (1/2) at Mid-Leg Landmark',
    'Measure horizontally across leg panel at knee landmark.',
    BOTTOM_FAMILIES
  ),
  pom_btm_leg_opening: definePom(
    'pom_btm_leg_opening',
    'POM-B06',
    'Bottom Leg / Cuff Opening Width (1/2)',
    'Measure straight across bottom leg hem or ankle rib cuff in relaxed flat state.',
    BOTTOM_FAMILIES
  ),
  pom_btm_inseam_length: definePom(
    'pom_btm_inseam_length',
    'POM-B07',
    'Inseam Length from Crotch Intersection to Bottom Hem',
    'Measure along inside leg seam from crotch seam intersection (or center of gusset) to leg opening edge.',
    BOTTOM_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 480, anchorY: 290, targetX: 440, targetY: 530 } }
  ),
  pom_btm_outseam_length: definePom(
    'pom_btm_outseam_length',
    'POM-B08',
    'Outseam Total Length (Including Waistband)',
    'Measure along outer leg fold/seam from top edge of waistband to bottom leg hem.',
    BOTTOM_FAMILIES
  ),
  pom_btm_front_rise: definePom(
    'pom_btm_front_rise',
    'POM-B09',
    'Front Rise (Including Waistband)',
    'Measure along center front curve from crotch seam intersection to top edge of front waistband.',
    BOTTOM_FAMILIES
  ),
  pom_btm_back_rise: definePom(
    'pom_btm_back_rise',
    'POM-B10',
    'Back Rise (Including Waistband)',
    'Measure along center back curve from crotch seam intersection to top edge of back waistband.',
    BOTTOM_FAMILIES,
    { suggestedView: 'back' }
  ),
  pom_btm_waistband_height: definePom(
    'pom_btm_waistband_height',
    'POM-B11',
    'Waistband Height',
    'Measure vertically from waistband join seam to top edge of waistband.',
    BOTTOM_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_btm_chamois_length: definePom(
    'pom_btm_chamois_length',
    'POM-C09',
    'Cycling Chamois Pad Total Length',
    'Measure along center line of chamois insert from front apex to rear apex.',
    ['activewear_compression'],
    { dimensionType: 'component_measurement' }
  ),

  // --- Headwear POMs (Prompt 06 §4.H & §8) ---
  pom_hdw_circumference: definePom(
    'pom_hdw_circumference',
    'POM-HW01',
    'Inside Head Circumference at Sweatband Base',
    'Measure full interior perimeter along lower edge of sweatband (with adjustable strap set at center position).',
    ['headwear'],
    { suggestedAnnotationCoords: { anchorX: 290, anchorY: 360, targetX: 710, targetY: 360 } }
  ),
  pom_hdw_front_crown_height: definePom(
    'pom_hdw_front_crown_height',
    'POM-HW02',
    'Front Crown Height (Visor Seam to Top Button/Apex)',
    'Measure along center front curve from visor attachment seam to top crown center intersection.',
    ['headwear'],
    { suggestedAnnotationCoords: { anchorX: 500, anchorY: 160, targetX: 500, targetY: 350 } }
  ),
  pom_hdw_side_crown_height: definePom(
    'pom_hdw_side_crown_height',
    'POM-HW03',
    'Side Crown Height at Temple Seam',
    'Measure along side crown panel from top apex button to bottom sweatband edge above ear.',
    ['headwear']
  ),
  pom_hdw_visor_length: definePom(
    'pom_hdw_visor_length',
    'POM-HW04',
    'Visor / Brim Length at Center Front',
    'Measure straight down center line of visor from crown seam to front bill edge.',
    ['headwear'],
    { dimensionType: 'component_measurement' }
  ),
  pom_hdw_visor_width: definePom(
    'pom_hdw_visor_width',
    'POM-HW05',
    'Visor / Brim Width Across Widest Arc',
    'Measure straight across underside of visor from left corner point to right corner point.',
    ['headwear'],
    { dimensionType: 'component_measurement' }
  ),
  pom_hdw_beanie_width_relaxed: definePom(
    'pom_hdw_beanie_width_relaxed',
    'POM-HW06',
    'Beanie Bottom Opening Width (1/2) Flat Relaxed',
    'Lay knit beanie flat without tension; measure straight across bottom folded cuff edge.',
    ['headwear']
  ),
  pom_hdw_beanie_cuff_height: definePom(
    'pom_hdw_beanie_cuff_height',
    'POM-HW07',
    'Fold-Up Rib Cuff Height',
    'Measure vertically from bottom fold edge to top edge of turned-up cuff.',
    ['headwear'],
    { dimensionType: 'component_measurement' }
  ),

  // --- Bags & Carrying Accessories POMs (Prompt 06 §4.I & §8) ---
  pom_bag_overall_height: definePom(
    'pom_bag_overall_height',
    'POM-BG01',
    'Overall Bag Height (Top Seam to Base Seam)',
    'Measure vertically along back panel center line from top main seam to bottom base panel seam.',
    ['bags_carrying_accessories', 'other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 350, anchorY: 130, targetX: 350, targetY: 500 } }
  ),
  pom_bag_overall_width: definePom(
    'pom_bag_overall_width',
    'POM-BG02',
    'Overall Bag Width (Left Gusset Seam to Right Gusset Seam)',
    'Measure horizontally across widest section of front/back panel between side gusset seams.',
    ['bags_carrying_accessories', 'other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 310, anchorY: 320, targetX: 690, targetY: 320 } }
  ),
  pom_bag_base_depth: definePom(
    'pom_bag_base_depth',
    'POM-BG03',
    'Base Gusset Depth (Front Seam to Back Seam)',
    'Measure perpendicular across bottom base panel from front panel piping/seam to back panel seam.',
    ['bags_carrying_accessories', 'other_apparel_sewn_accessories']
  ),
  pom_bag_strap_length_max: definePom(
    'pom_bag_strap_length_max',
    'POM-BG04',
    'Shoulder Strap Total Length (Fully Extended)',
    'Measure along shoulder strap + adjustable webbing from top anchor seam to bottom ladder-lock buckle at max extension.',
    ['bags_carrying_accessories'],
    { dimensionType: 'component_measurement' }
  ),
  pom_bag_strap_width: definePom(
    'pom_bag_strap_width',
    'POM-BG05',
    'Padded Shoulder Strap / Webbing Width',
    'Measure perpendicular across widest padded section of shoulder strap or webbing.',
    ['bags_carrying_accessories'],
    { dimensionType: 'component_measurement' }
  ),
  pom_bag_handle_drop: definePom(
    'pom_bag_handle_drop',
    'POM-BG06',
    'Top Carry / Tote Handle Drop Height',
    'Hold handle upright; measure vertically from top bag seam to inside apex of handle loop.',
    ['bags_carrying_accessories'],
    { dimensionType: 'component_measurement' }
  ),
  pom_bag_laptop_sleeve_opening: definePom(
    'pom_bag_laptop_sleeve_opening',
    'POM-BG07',
    'Internal Laptop / Divider Compartment Opening Width',
    'Measure horizontally across top elastic/bound opening of internal padded sleeve.',
    ['bags_carrying_accessories'],
    { dimensionType: 'component_measurement' }
  ),
  pom_bag_main_zip_opening: definePom(
    'pom_bag_main_zip_opening',
    'POM-BG08',
    'Main Compartment Zipper Arc / Opening Length',
    'Measure along main zipper track from left end stop to right end stop.',
    ['bags_carrying_accessories', 'other_apparel_sewn_accessories'],
    { dimensionType: 'component_measurement' }
  ),

  // --- Sewn Accessories & Gloves/Sleeves POMs (Prompt 06 §4.J) ---
  pom_acc_total_length: definePom(
    'pom_acc_total_length',
    'POM-AC01',
    'Total Finished Length (Top Edge to Bottom Edge)',
    'Lay accessory flat without tension; measure straight from top opening edge to bottom hem.',
    ['other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 500, anchorY: 140, targetX: 500, targetY: 500 } }
  ),
  pom_acc_top_opening_width: definePom(
    'pom_acc_top_opening_width',
    'POM-AC02',
    'Top / Proximal Opening Width (1/2) Relaxed',
    'Measure straight across upper opening edge in flat relaxed state.',
    ['other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 340, anchorY: 180, targetX: 660, targetY: 180 } }
  ),
  pom_acc_bottom_opening_width: definePom(
    'pom_acc_bottom_opening_width',
    'POM-AC03',
    'Bottom / Distal Opening Width (1/2) Relaxed',
    'Measure straight across lower cuff/opening edge in flat relaxed state.',
    ['other_apparel_sewn_accessories']
  ),
  pom_acc_glove_palm_width: definePom(
    'pom_acc_glove_palm_width',
    'POM-AC04',
    'Glove Palm Width Across Knuckles (Above Thumb Crotch)',
    'Measure straight across palm from index edge to little-finger edge directly above thumb base.',
    ['other_apparel_sewn_accessories']
  ),
  pom_acc_glove_middle_finger: definePom(
    'pom_acc_glove_middle_finger',
    'POM-AC05',
    'Middle Finger Length (Tip to Fourchette Base)',
    'Measure along palm side of middle finger from tip seam to base crotch between index and middle finger.',
    ['other_apparel_sewn_accessories']
  ),

  // --- Canonical Synonyms & Additional Category Landmarks ---
  pom_top_hps_length: definePom(
    'pom_top_hps_length',
    'POM-A02',
    'Front Body Length from High Point Shoulder (HPS)',
    'Measure vertically from High Point Shoulder (HPS) at neck seam to bottom edge of front hem.',
    TOP_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 430, anchorY: 110, targetX: 430, targetY: 510 } }
  ),
  pom_top_cb_length: definePom(
    'pom_top_cb_length',
    'POM-A03',
    'Center Back Body Length from Neck Seam to Hem',
    'Measure vertically along center back from collar/neckband join seam to bottom back hem edge.',
    TOP_FAMILIES,
    { suggestedView: 'back', suggestedAnnotationCoords: { anchorX: 500, anchorY: 120, targetX: 500, targetY: 520 } }
  ),
  pom_top_collar_height: definePom(
    'pom_top_collar_height',
    'POM-A13',
    'Collar / Neckband Rib Height at Center Back',
    'Measure vertically at center back from neck join seam to top edge of collar or rib band.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_top_waist_width: definePom(
    'pom_top_waist_width',
    'POM-A16',
    'Waist / Mid-Torso Width (1/2) at Narrowest Point',
    'Measure horizontally across garment torso at natural waist landmark (typically 18cm below armhole).',
    TOP_FAMILIES
  ),
  pom_top_collar_point_length: definePom(
    'pom_top_collar_point_length',
    'POM-A17',
    'Collar Point Length at Front Tip',
    'Measure along outer edge of turn-down collar from top fold line to front collar tip point.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_top_placket_width: definePom(
    'pom_top_placket_width',
    'POM-A18',
    'Front Placket Box Width',
    'Measure horizontally across finished center-front placket from left edge to right edge.',
    TOP_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_btm_inseam: definePom(
    'pom_btm_inseam',
    'POM-B07',
    'Inseam Length from Crotch Intersection to Bottom Hem',
    'Measure along inside leg seam from crotch seam intersection (or center of gusset) to leg opening edge.',
    BOTTOM_FAMILIES,
    { suggestedAnnotationCoords: { anchorX: 480, anchorY: 290, targetX: 440, targetY: 530 } }
  ),
  pom_btm_outseam: definePom(
    'pom_btm_outseam',
    'POM-B08',
    'Outseam Total Length (Including Waistband)',
    'Measure along outer leg fold/seam from top edge of waistband to bottom leg hem.',
    BOTTOM_FAMILIES
  ),
  pom_btm_gusset_length: definePom(
    'pom_btm_gusset_length',
    'POM-B12',
    'Diamond / Articulated Crotch Gusset Total Length',
    'Measure tip-to-tip along longest axis of diamond or oval inseam gusset panel.',
    BOTTOM_FAMILIES,
    { dimensionType: 'component_measurement' }
  ),
  pom_hdw_inside_circumference: definePom(
    'pom_hdw_inside_circumference',
    'POM-HW01',
    'Inside Head Circumference at Sweatband Base',
    'Measure full interior perimeter along lower edge of sweatband (with adjustable strap set at center position).',
    ['headwear'],
    { suggestedAnnotationCoords: { anchorX: 290, anchorY: 360, targetX: 710, targetY: 360 } }
  ),
  pom_hdw_crown_height_front: definePom(
    'pom_hdw_crown_height_front',
    'POM-HW02',
    'Front Crown Height (Visor Seam to Top Button/Apex)',
    'Measure along center front curve from visor attachment seam to top crown center intersection.',
    ['headwear'],
    { suggestedAnnotationCoords: { anchorX: 500, anchorY: 160, targetX: 500, targetY: 350 } }
  ),
  pom_hdw_sweatband_height: definePom(
    'pom_hdw_sweatband_height',
    'POM-HW08',
    'Interior Sweatband Width / Height',
    'Measure vertically across interior sweatband from bottom crown fold edge to top edge of sweatband.',
    ['headwear'],
    { dimensionType: 'component_measurement' }
  ),
  pom_hdw_back_arch_width: definePom(
    'pom_hdw_back_arch_width',
    'POM-HW09',
    'Rear Keyhole Arch Opening Width',
    'Measure straight across base of rear keyhole cutout above closure strap.',
    ['headwear'],
    { suggestedView: 'back', dimensionType: 'component_measurement' }
  ),
  pom_hdw_beanie_total_height: definePom(
    'pom_hdw_beanie_total_height',
    'POM-HW10',
    'Beanie Total Crown Height (Crown Apex to Bottom Cuff Fold)',
    'Lay beanie flat; measure vertically down center line from top crown apex to bottom folded cuff edge.',
    ['headwear']
  ),
  pom_bag_height: definePom(
    'pom_bag_height',
    'POM-BG01',
    'Overall Bag Height (Top Seam to Base Seam)',
    'Measure vertically along back panel center line from top main seam to bottom base panel seam.',
    ['bags_carrying_accessories', 'other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 350, anchorY: 130, targetX: 350, targetY: 500 } }
  ),
  pom_bag_width: definePom(
    'pom_bag_width',
    'POM-BG02',
    'Overall Bag Width (Left Gusset Seam to Right Gusset Seam)',
    'Measure horizontally across widest section of front/back panel between side gusset seams.',
    ['bags_carrying_accessories', 'other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 310, anchorY: 320, targetX: 690, targetY: 320 } }
  ),
  pom_acc_length_total: definePom(
    'pom_acc_length_total',
    'POM-AC01',
    'Total Finished Length (Top Edge to Bottom Edge)',
    'Lay accessory flat without tension; measure straight from top opening edge to bottom hem.',
    ['other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 500, anchorY: 140, targetX: 500, targetY: 500 } }
  ),
  pom_acc_width_top: definePom(
    'pom_acc_width_top',
    'POM-AC02',
    'Top / Proximal Opening Width (1/2) Relaxed',
    'Measure straight across upper opening edge in flat relaxed state.',
    ['other_apparel_sewn_accessories'],
    { suggestedAnnotationCoords: { anchorX: 340, anchorY: 180, targetX: 660, targetY: 180 } }
  ),
  pom_acc_width_bottom: definePom(
    'pom_acc_width_bottom',
    'POM-AC03',
    'Bottom / Distal Opening Width (1/2) Relaxed',
    'Measure straight across lower cuff/opening edge in flat relaxed state.',
    ['other_apparel_sewn_accessories']
  ),
  pom_acc_palm_width: definePom(
    'pom_acc_palm_width',
    'POM-AC04',
    'Glove Palm Width Across Knuckles (Above Thumb Crotch)',
    'Measure straight across palm from index edge to little-finger edge directly above thumb base.',
    ['other_apparel_sewn_accessories']
  ),
  pom_acc_middle_finger_length: definePom(
    'pom_acc_middle_finger_length',
    'POM-AC05',
    'Middle Finger Length (Tip to Fourchette Base)',
    'Measure along palm side of middle finger from tip seam to base crotch between index and middle finger.',
    ['other_apparel_sewn_accessories']
  ),
};

// ============================================================================
// 2. REUSABLE COMPONENT BLOCK LIBRARY (Prompt 06 §§5–6)
// ============================================================================

export const REUSABLE_COMPONENT_BLOCK_LIBRARY: Record<string, ReusableComponentBlock> = {
  // --- A. Necklines & Collars ---
  cmp_neck_crew_rib: {
    id: 'cmp_neck_crew_rib',
    name: 'Ribbed Crew Neckline with Back Neck Tape',
    category: 'necklines_collars',
    description: 'Folded 1x1 or 2x2 rib knit neckband with interior single-jersey/twill back-neck seam cover tape.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_neck_v_mitred', 'cmp_neck_v_rib', 'cmp_neck_polo_collar', 'cmp_neck_stand_collar'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_neck_width', 'pom_top_front_neck_drop', 'pom_top_collar_stand_height'],
    bomSlots: [
      {
        slotId: 'bom_cmp_crew_rib',
        partCode: 'RIB-NCK',
        componentCategory: 'rib_trim_fabric',
        componentName: 'Crew Neckband Rib Trim & Back Neck Tape',
        placement: 'Neckline opening and interior back neck seam',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify rib recovery and finished neckband height.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_crew_rib',
        operationCode: 'CON-NCK-01',
        operationCategory: 'Neckline Attachment',
        areaOrSeam: 'Crew Neck Rib Attachment & Back Neck Binding',
        descriptionGuidance: 'Attach folded rib neckband with 4-thread overlock; bind back neck seam with self/twill tape and straddle topstitch.',
        suggestedStitchTypeIso: 'ISO 514 + ISO 406 Coverstitch',
        suggestedSeamTypeIso: 'SSa-1 / BSa-1 Taped Neck Seam',
        edgeFinishGuidance: 'Back neck seam enclosed under tape; front neck topstitched.',
        qualityCheckpointGuidance: 'Verify minimum head-passage stretch recovery without thread cracking.',
        relevantBomPartCodes: ['RIB-NCK'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'collar_crew',
    guidanceNotes: 'Standard crew neckline block; mutually exclusive with V-neck, polo collar, or stand collar.',
  },

  cmp_neck_v_mitred: {
    id: 'cmp_neck_v_mitred',
    name: 'Mitred V-Neck Rib Collar',
    category: 'necklines_collars',
    description: 'Angled V-neckline with precision mitred center-front rib overlap or apex seam.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_neck_crew_rib', 'cmp_neck_v_rib', 'cmp_neck_polo_collar', 'cmp_neck_stand_collar'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_neck_width', 'pom_top_front_neck_drop'],
    bomSlots: [
      {
        slotId: 'bom_cmp_vneck_rib',
        partCode: 'RIB-VNK',
        componentCategory: 'rib_trim_fabric',
        componentName: 'V-Neck Rib Trim',
        placement: 'Mitred V-neck opening',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify mitre angle and overlap direction (left-over-right or seamed center).',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_vneck',
        operationCode: 'CON-NCK-02',
        operationCategory: 'Neckline Attachment',
        areaOrSeam: 'Mitred V-Neck Apex & Back Neck Tape',
        descriptionGuidance: 'Lockstitch V-apex mitre accurately on center front line before overlocking neckband.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 514',
        suggestedSeamTypeIso: 'SSa-1 Mitred V-Join',
        edgeFinishGuidance: 'No puckering at V-point apex.',
        qualityCheckpointGuidance: 'Check symmetry of V-point relative to center front.',
        relevantBomPartCodes: ['RIB-VNK'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'collar_vneck',
    guidanceNotes: 'Mitred V-neck construction block.',
  },

  cmp_neck_v_rib: {
    id: 'cmp_neck_v_rib',
    name: 'Overlap / Mitred V-Neck Rib Collar',
    category: 'necklines_collars',
    description: 'Athletic V-neckline with folded rib collar, mitred or crossover center-front apex, and interior back-neck tape.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_neck_crew_rib', 'cmp_neck_v_mitred', 'cmp_neck_polo_collar', 'cmp_neck_stand_collar'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_neck_width', 'pom_top_front_neck_drop'],
    bomSlots: [
      {
        slotId: 'bom_cmp_vneck_rib_std',
        partCode: 'RIB-VNK',
        componentCategory: 'rib_trim_fabric',
        componentName: 'V-Neck Rib Trim & Back Neck Tape',
        placement: 'V-neck opening and back neck seam',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify mitre angle or overlap direction and finished rib width.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_vneck_rib_std',
        operationCode: 'CON-NCK-02',
        operationCategory: 'Neckline Attachment',
        areaOrSeam: 'V-Neck Rib Apex & Back Neck Tape',
        descriptionGuidance: 'Secure V-apex mitre or overlap on center front line; overlock neckband and bind back neck seam.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 514',
        suggestedSeamTypeIso: 'SSa-1 V-Neck Join',
        edgeFinishGuidance: 'No puckering at V-point apex.',
        qualityCheckpointGuidance: 'Check symmetry of V-point relative to center front.',
        relevantBomPartCodes: ['RIB-VNK'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'collar_vneck',
    guidanceNotes: 'Standard V-neck rib construction block.',
  },

  cmp_neck_polo_collar: {
    id: 'cmp_neck_polo_collar',
    name: 'Flat-Knit / Woven Polo Collar',
    category: 'necklines_collars',
    description: 'Turn-down polo collar attached with collar band or half-moon neck patch.',
    applicableFamilies: ['tshirts_polos_knit_tops', 'teamwear_sports_uniforms', 'workwear_uniforms'],
    mutuallyExclusiveWith: ['cmp_neck_crew_rib', 'cmp_neck_v_mitred', 'cmp_neck_v_rib', 'cmp_neck_stand_collar'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_neck_width', 'pom_top_collar_stand_height'],
    bomSlots: [
      {
        slotId: 'bom_cmp_polo_collar',
        partCode: 'COL-01',
        componentCategory: 'rib_trim_fabric',
        componentName: 'Flat-Knit / Self-Fabric Polo Collar Piece',
        placement: 'Neckline collar',
        consumptionUnit: 'pcs',
        applicability: 'required',
        guidanceNote: 'Specify collar point length and anti-curl edge if flat-knit.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_polo_collar',
        operationCode: 'CON-NCK-03',
        operationCategory: 'Neckline Attachment',
        areaOrSeam: 'Polo Collar Set & Placket Junction',
        descriptionGuidance: 'Sandwich collar between neck seam and twill tape; align collar points flush with placket edges.',
        suggestedStitchTypeIso: 'ISO 301 Single-Needle Lockstitch',
        suggestedSeamTypeIso: 'SSa-1 Enclosed Collar Band',
        edgeFinishGuidance: 'Twill tape encloses lower collar seam.',
        qualityCheckpointGuidance: 'Collar points must sit symmetrical when buttoned.',
        relevantBomPartCodes: ['COL-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'collar_polo',
    guidanceNotes: 'Pairs with button/snap placket closures.',
  },

  cmp_neck_stand_collar: {
    id: 'cmp_neck_stand_collar',
    name: 'Two-Layer Stand / Mock Collar with Chin Guard',
    category: 'necklines_collars',
    description: 'Upright cadet/stand collar designed for quarter-zip midlayers, track jackets, and outerwear.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_neck_crew_rib', 'cmp_neck_v_mitred', 'cmp_neck_v_rib', 'cmp_neck_polo_collar'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_neck_width', 'pom_top_collar_stand_height'],
    bomSlots: [
      {
        slotId: 'bom_cmp_stand_col',
        partCode: 'INT-COL',
        componentCategory: 'lining_interlining',
        componentName: 'Collar Stand Interlining & Chin Guard Facing',
        placement: 'Stand collar interior and top zipper garage',
        consumptionUnit: 'm',
        applicability: 'optional',
        guidanceNote: 'Optional lightweight fusible interlining for upright collar stability.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_stand_col',
        operationCode: 'CON-NCK-04',
        operationCategory: 'Neckline Attachment',
        areaOrSeam: 'Stand Collar & Folded Zipper Garage',
        descriptionGuidance: 'Attach outer and inner stand collar; fold top chin guard over top zipper stop to prevent skin abrasion.',
        suggestedStitchTypeIso: 'ISO 301 Lockstitch',
        suggestedSeamTypeIso: 'SSa-1 Turned & Edgestitched Stand',
        edgeFinishGuidance: 'Clean enclosed interior neck seam.',
        qualityCheckpointGuidance: 'Verify zipper puller nests smoothly inside chin guard.',
        relevantBomPartCodes: ['INT-COL'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'collar_stand',
    guidanceNotes: 'Ideal for quarter-zip and full-zip tops/jackets.',
  },

  cmp_neck_hood_3panel: {
    id: 'cmp_neck_hood_3panel',
    name: '3-Panel Ergonomic Hood Assembly',
    category: 'necklines_collars',
    description: 'Articulated 3-piece crown hood with center panel, front casing/brim, and optional drawcord or shock-cord adjustment.',
    applicableFamilies: ['sweatshirts_hoodies', 'jackets_vests_outerwear', 'activewear_compression'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_hood_height', 'pom_top_hood_width'],
    bomSlots: [
      {
        slotId: 'bom_cmp_hood_lin',
        partCode: 'FAB-HD-LIN',
        componentCategory: 'lining_interlining',
        componentName: 'Hood Interior Lining Panel',
        placement: '3-panel hood interior',
        consumptionUnit: 'm',
        applicability: 'optional',
        guidanceNote: 'Self-fabric, jersey lining, or mesh hood lining.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_hood_3p',
        operationCode: 'CON-HD-01',
        operationCategory: 'Hood Assembly',
        areaOrSeam: '3-Panel Hood Crown & Neckline Join',
        descriptionGuidance: 'Join side hood panels to center crown strip with straddle coverstitch or taped seam; stitch front drawstring channel.',
        suggestedStitchTypeIso: 'ISO 514 + ISO 406 / ISO 301',
        suggestedSeamTypeIso: 'SSa-1 with Topstitch',
        edgeFinishGuidance: 'Enclosed between outer hood and hood lining.',
        qualityCheckpointGuidance: 'Check center panel alignment with center back neck seam.',
        relevantBomPartCodes: ['FAB-HD-LIN'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'hood_3panel',
    guidanceNotes: 'Adds hood height and hood depth POMs.',
  },

  // --- B. Sleeves & Armholes ---
  cmp_slv_set_in: {
    id: 'cmp_slv_set_in',
    name: 'Set-In Sleeve Construction',
    category: 'sleeves_armholes',
    description: 'Classic tailored or athletic set-in armhole seam with defined shoulder point.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_slv_raglan', 'cmp_slv_sleeveless_bound'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening'],
    bomSlots: [],
    constructionBlocks: [
      {
        blockId: 'con_cmp_slv_setin',
        operationCode: 'CON-SLV-01',
        operationCategory: 'Sleeve Assembly',
        areaOrSeam: 'Set-In Armhole & Underarm Seam',
        descriptionGuidance: 'Set sleeve head into armhole matching front/back notches; close continuous side and underarm seam.',
        suggestedStitchTypeIso: 'ISO 514 (4-Thread Overlock)',
        suggestedSeamTypeIso: 'SSa-1 Superimposed Armhole',
        edgeFinishGuidance: 'Overlocked raw edges.',
        qualityCheckpointGuidance: 'Ensure smooth sleeve cap ease without pleats.',
        relevantBomPartCodes: [],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'sleeve_set_in',
    guidanceNotes: 'Mutually exclusive with raglan sleeve and sleeveless armhole.',
  },

  cmp_slv_raglan: {
    id: 'cmp_slv_raglan',
    name: 'Articulated Raglan Sleeve Construction',
    category: 'sleeves_armholes',
    description: 'Diagonal raglan seam running from collar/neckband to underarm for unrestricted overhead shoulder mobility.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_slv_set_in', 'cmp_slv_sleeveless_bound'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening'],
    bomSlots: [],
    constructionBlocks: [
      {
        blockId: 'con_cmp_slv_raglan',
        operationCode: 'CON-SLV-02',
        operationCategory: 'Sleeve Assembly',
        areaOrSeam: 'Front & Back Raglan Seams',
        descriptionGuidance: 'Join raglan sleeve panels to front and back torso along diagonal seam; flatlock or overlock with coverstitch.',
        suggestedStitchTypeIso: 'ISO 607 Flatlock / ISO 514',
        suggestedSeamTypeIso: 'FSa-1 Flat Seam or SSa-1',
        edgeFinishGuidance: 'Low-bulk chafe-free seam.',
        qualityCheckpointGuidance: 'Match front and back raglan notches accurately.',
        relevantBomPartCodes: [],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'sleeve_raglan',
    guidanceNotes: 'Replaces across-shoulder seam with raglan length POM from neck seam.',
  },

  cmp_slv_sleeveless_bound: {
    id: 'cmp_slv_sleeveless_bound',
    name: 'Sleeveless Bound / Ribbed Armholes',
    category: 'sleeves_armholes',
    description: 'Sleeveless tank, singlet, vest, or sports-bra armhole finished with self-binding, elastic foldover, or rib trim.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_slv_thumbhole_cuff'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_strap_width', 'pom_top_armhole_straight'],
    bomSlots: [
      {
        slotId: 'bom_cmp_arm_bind',
        partCode: 'TRM-ARM',
        componentCategory: 'rib_trim_fabric',
        componentName: 'Armhole Binding / Rib Trim',
        placement: 'Left and right armhole perimeters',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Self-fabric folder binding, FOE elastic, or 1x1 rib.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_slv_less',
        operationCode: 'CON-SLV-03',
        operationCategory: 'Armhole Finish',
        areaOrSeam: 'Sleeveless Armhole Binding',
        descriptionGuidance: 'Apply folder binding around armhole perimeter with 2-needle bottom coverstitch; close underarm with bar-tack.',
        suggestedStitchTypeIso: 'ISO 406 Coverstitch',
        suggestedSeamTypeIso: 'BSa-1 Bound Edge',
        edgeFinishGuidance: 'Raw edge enclosed inside folder binding.',
        qualityCheckpointGuidance: 'Armhole must lie flat against body without gaping.',
        relevantBomPartCodes: ['TRM-ARM'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'sleeve_none',
    guidanceNotes: 'Excludes sleeve length and cuff POMs.',
  },

  cmp_slv_rib_cuff: {
    id: 'cmp_slv_rib_cuff',
    name: 'Double-Folded Rib Knit Sleeve Cuffs',
    category: 'sleeves_armholes',
    description: 'Tubular or seamed 2x2/1x1 rib cuffs attached to long sleeves.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_slv_sleeveless_bound', 'cmp_slv_velcro_storm_tab'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_sleeve_opening'],
    bomSlots: [
      {
        slotId: 'bom_cmp_cuff_rib',
        partCode: 'RIB-CUF',
        componentCategory: 'rib_trim_fabric',
        componentName: 'Sleeve Cuff Rib Knit',
        placement: 'Left and right wrist cuffs',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify spandex content for wrist recovery.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_cuff_rib',
        operationCode: 'CON-CUF-01',
        operationCategory: 'Cuff Attachment',
        areaOrSeam: 'Rib Cuff to Sleeve Join',
        descriptionGuidance: 'Fold rib cuff in half; overlock to sleeve opening with differential feed and optional straddle topstitch.',
        suggestedStitchTypeIso: 'ISO 514 + ISO 406',
        suggestedSeamTypeIso: 'SSa-1 Cuff Join',
        edgeFinishGuidance: 'Overlocked interior.',
        qualityCheckpointGuidance: 'Check cuff recovery after 5 stretch cycles.',
        relevantBomPartCodes: ['RIB-CUF'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'cuff_rib',
    guidanceNotes: 'Requires long-sleeve top configuration.',
  },

  cmp_slv_thumbhole_cuff: {
    id: 'cmp_slv_thumbhole_cuff',
    name: 'Ergonomic Thumbhole Cuff Opening',
    category: 'sleeves_armholes',
    description: 'Integrated bartacked or envelope-pieced thumbhole opening in lower sleeve cuff for cold-weather training layers.',
    applicableFamilies: ['tshirts_polos_knit_tops', 'activewear_compression', 'sweatshirts_hoodies', 'jackets_vests_outerwear'],
    mutuallyExclusiveWith: ['cmp_slv_sleeveless_bound'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_sleeve_opening'],
    bomSlots: [],
    constructionBlocks: [
      {
        blockId: 'con_cmp_thumbhole',
        operationCode: 'CON-CUF-02',
        operationCategory: 'Cuff Attachment',
        areaOrSeam: 'Thumbhole Cuff Slit & Bar-Tacks',
        descriptionGuidance: 'Leave reinforced opening in double-layer cuff seam; secure top and bottom of thumb slit with dense bar-tacks.',
        suggestedStitchTypeIso: 'ISO 304 Bar-Tack + ISO 607',
        suggestedSeamTypeIso: 'Window-seam thumb opening',
        edgeFinishGuidance: 'Clean folded cuff edges.',
        qualityCheckpointGuidance: 'Verify thumbhole position aligns naturally with anatomical thumb rotation.',
        relevantBomPartCodes: [],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'cuff_thumbhole',
    guidanceNotes: 'Adds bartack reinforcement requirement to sleeve cuffs.',
  },

  cmp_slv_velcro_storm_tab: {
    id: 'cmp_slv_velcro_storm_tab',
    name: 'Molded Hook-and-Loop Storm Cuff Adjuster',
    category: 'sleeves_armholes',
    description: 'Die-cut or fabric-tab wrist adjuster with hook-and-loop closure for technical shells and work jackets.',
    applicableFamilies: ['jackets_vests_outerwear', 'workwear_uniforms'],
    mutuallyExclusiveWith: ['cmp_slv_rib_cuff', 'cmp_slv_sleeveless_bound'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_sleeve_opening'],
    bomSlots: [
      {
        slotId: 'bom_cmp_cuff_tab',
        partCode: 'HLP-CUF',
        componentCategory: 'hook_and_loop',
        componentName: 'Cuff Adjustment Tab & Hook-and-Loop Fastener',
        placement: 'Outer wrist cuffs',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Specify low-snag molded hook and loop cycle life.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_cuff_tab',
        operationCode: 'CON-CUF-03',
        operationCategory: 'Cuff Attachment',
        areaOrSeam: 'Storm Cuff Tab & Hook-and-Loop Box Stitch',
        descriptionGuidance: 'Insert cuff tab into outer sleeve seam; perimeter + X-box lockstitch loop patch onto cuff facing.',
        suggestedStitchTypeIso: 'ISO 301 Lockstitch',
        suggestedSeamTypeIso: 'Box-X Reinforced Patch',
        edgeFinishGuidance: 'Clean turned cuff facing.',
        qualityCheckpointGuidance: 'Peel and shear strength check on hook-and-loop attachment.',
        relevantBomPartCodes: ['HLP-CUF'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'cuff_storm_tab',
    guidanceNotes: 'Used on outerwear shells and workwear.',
  },

  // --- C. Closures ---
  cmp_cls_cf_full_zip: {
    id: 'cmp_cls_cf_full_zip',
    name: 'Center-Front Full Separating Zipper',
    category: 'closures',
    description: 'Full-length separating center-front zipper (reverse coil, molded vislon, or water-resistant AquaGuard).',
    applicableFamilies: ['sweatshirts_hoodies', 'jackets_vests_outerwear', 'workwear_uniforms', 'activewear_compression'],
    mutuallyExclusiveWith: ['cmp_cls_quarter_zip', 'cmp_cls_button_placket', 'cmp_pck_kangaroo'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_cf_zip_length'],
    bomSlots: [
      {
        slotId: 'bom_cmp_cf_zip',
        partCode: 'ZIP-CF-01',
        componentCategory: 'zipper_fastener',
        componentName: 'Center-Front Separating Zipper',
        placement: 'Center front full opening',
        consumptionUnit: 'pcs',
        applicability: 'required',
        guidanceNote: 'Specify gauge (#5 / #8), tooth type, auto-lock slider, and per-size graded zipper lengths.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_cf_zip',
        operationCode: 'CON-CLS-01',
        operationCategory: 'Zipper Application',
        areaOrSeam: 'Center Front Separating Zipper & Internal Wind Guard',
        descriptionGuidance: 'Set separating zipper with matched horizontal seam/rib alignment across left and right fronts; edgestitch 2mm from teeth.',
        suggestedStitchTypeIso: 'ISO 301 Single-Needle Lockstitch',
        suggestedSeamTypeIso: 'SSa-1 Zipper Set with Facing',
        edgeFinishGuidance: 'Internal wind flap or binding covers zipper tape.',
        qualityCheckpointGuidance: 'Zero wave/puckering along zipper tape; cross-seam alignment within 2mm.',
        relevantBomPartCodes: ['ZIP-CF-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'closure_full_zip',
    guidanceNotes: 'Mutually exclusive with quarter-zip and single-piece kangaroo pocket.',
  },

  cmp_cls_quarter_zip: {
    id: 'cmp_cls_quarter_zip',
    name: 'Center-Front Quarter / Half Zipper',
    category: 'closures',
    description: 'Closed-end center-front chest zipper for pullovers, training midlayers, and cycling/running tops.',
    applicableFamilies: TOP_FAMILIES,
    mutuallyExclusiveWith: ['cmp_cls_cf_full_zip', 'cmp_cls_button_placket'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_placket_length'],
    bomSlots: [
      {
        slotId: 'bom_cmp_qzip',
        partCode: 'ZIP-QZ-01',
        componentCategory: 'zipper_fastener',
        componentName: 'Closed-End Reverse-Coil Quarter Zipper',
        placement: 'Upper center front chest',
        consumptionUnit: 'pcs',
        applicability: 'required',
        guidanceNote: 'Specify gauge (#3 or #5), lock slider, and custom puller tab.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_qzip',
        operationCode: 'CON-CLS-02',
        operationCategory: 'Zipper Application',
        areaOrSeam: 'Quarter-Zip Placket & Bottom Box-Stitch',
        descriptionGuidance: 'Slash and face center front opening; set closed-end zipper with precision bottom triangle/box lockstitch.',
        suggestedStitchTypeIso: 'ISO 301 Lockstitch',
        suggestedSeamTypeIso: 'Welt/Faced Zipper Slash Opening',
        edgeFinishGuidance: 'Bottom zipper ends enclosed in self-fabric tab.',
        qualityCheckpointGuidance: 'Bottom corners must lie flat without dimples.',
        relevantBomPartCodes: ['ZIP-QZ-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'closure_quarter_zip',
    guidanceNotes: 'Adds front placket/zip opening POM.',
  },

  cmp_cls_button_placket: {
    id: 'cmp_cls_button_placket',
    name: 'Button-Through Placket Closure',
    category: 'closures',
    description: 'Fused box placket (polo/rugby) or full-front button placket (baseball jersey / work shirt).',
    applicableFamilies: ['tshirts_polos_knit_tops', 'teamwear_sports_uniforms', 'workwear_uniforms'],
    mutuallyExclusiveWith: ['cmp_cls_cf_full_zip', 'cmp_cls_quarter_zip'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_placket_length'],
    bomSlots: [
      {
        slotId: 'bom_cmp_btn',
        partCode: 'BTN-01',
        componentCategory: 'button_snap',
        componentName: '4-Hole Melamine / Corozo / Rubber Buttons & Placket Interlining',
        placement: 'Center front placket',
        consumptionUnit: 'pcs',
        applicability: 'required',
        guidanceNote: 'Specify button ligne size (e.g., 18L / 20L), button count, and fusible interlining.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_btn_plk',
        operationCode: 'CON-CLS-03',
        operationCategory: 'Placket & Button Application',
        areaOrSeam: 'Front Placket Box, Buttonholes & Button Attachment',
        descriptionGuidance: 'Fuse placket interlining; cut vertical/horizontal lockstitch buttonholes (ISO 304) and lockstitch buttons.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 304 Buttonhole/Button',
        suggestedSeamTypeIso: 'Fused Box Placket',
        edgeFinishGuidance: 'Enclosed lower placket box with X-stitch.',
        qualityCheckpointGuidance: 'Button pull-test verification.',
        relevantBomPartCodes: ['BTN-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'closure_button_placket',
    guidanceNotes: 'Used on polos, baseball jerseys, rugby shirts, and work shirts.',
  },

  cmp_cls_snap_placket: {
    id: 'cmp_cls_snap_placket',
    name: 'Ring-Snap / Press-Stud Storm Placket',
    category: 'closures',
    description: 'Heavy-duty metal or plastic press-stud snaps along front storm flap, coach jacket, or breakaway workwear.',
    applicableFamilies: ['jackets_vests_outerwear', 'workwear_uniforms', 'teamwear_sports_uniforms'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: [],
    bomSlots: [
      {
        slotId: 'bom_cmp_snaps',
        partCode: 'SNP-01',
        componentCategory: 'button_snap',
        componentName: '4-Part Press-Stud / Ring Snaps with Backing Washer',
        placement: 'Front placket / storm flap',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Specify brass/stainless anti-corrosion finish and snap diameter (e.g. 15mm).',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_snaps',
        operationCode: 'CON-CLS-04',
        operationCategory: 'Snap Fastener Setting',
        areaOrSeam: 'Press-Stud Snap Setting with Reinforcement Patch',
        descriptionGuidance: 'Reinforce snap locations with internal woven interlining or washer; set snaps with calibrated die press.',
        suggestedStitchTypeIso: 'Mechanical Die Press + ISO 301 Placket',
        suggestedSeamTypeIso: 'Reinforced Placket',
        edgeFinishGuidance: 'No fabric cutting around snap prongs.',
        qualityCheckpointGuidance: 'Verify snap engagement/disengagement force and pull strength.',
        relevantBomPartCodes: ['SNP-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'closure_snap_placket',
    guidanceNotes: 'Can be used standalone or as storm flap over a full zipper.',
  },

  cmp_cls_storm_flap_velcro: {
    id: 'cmp_cls_storm_flap_velcro',
    name: 'Double-Fold Exterior Waterproof Storm Flap with Hook-and-Loop',
    category: 'closures',
    description: 'Exterior weatherproof storm placket with rain-gutter fold and hook-and-loop tabs protecting a center-front full separating zipper.',
    applicableFamilies: ['jackets_vests_outerwear', 'workwear_uniforms'],
    mutuallyExclusiveWith: ['cmp_cls_quarter_zip', 'cmp_cls_button_placket'],
    requiresComponents: ['cmp_cls_cf_full_zip'],
    pomDefinitionIds: ['pom_top_cf_zip_length'],
    bomSlots: [
      {
        slotId: 'bom_cmp_storm_flap_hlp',
        partCode: 'HLP-STM-01',
        componentCategory: 'hook_and_loop',
        componentName: 'Die-Cut Low-Profile Storm Flap Hook-and-Loop Patches',
        placement: 'Center front exterior storm placket',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Requires center-front full zipper (cmp_cls_cf_full_zip). Specify hook-and-loop dimensions and spacing.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_storm_flap',
        operationCode: 'CON-CLS-05',
        operationCategory: 'Storm Placket Assembly',
        areaOrSeam: 'Exterior Rain-Gutter Storm Flap & Hook-and-Loop Tabs',
        descriptionGuidance: 'Construct double-layer storm flap with internal rain gutter; perimeter-stitch die-cut hook-and-loop patches without piercing outer waterproof face if seam-sealed.',
        suggestedStitchTypeIso: 'ISO 301 Lockstitch',
        suggestedSeamTypeIso: 'SSa-1 Turned Storm Placket',
        edgeFinishGuidance: 'Seam-taped interior join.',
        qualityCheckpointGuidance: 'Verify storm flap fully covers center-front zipper teeth without snagging.',
        relevantBomPartCodes: ['HLP-STM-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'closure_storm_flap',
    guidanceNotes: 'Requires cmp_cls_cf_full_zip.',
  },

  // --- D. Pockets ---
  cmp_pck_kangaroo: {
    id: 'cmp_pck_kangaroo',
    name: 'Front Kangaroo Patch Pocket',
    category: 'pockets',
    description: 'Classic pullover hoodie dual-entry lower front patch pocket with reinforced bar-tack corners.',
    applicableFamilies: ['sweatshirts_hoodies', 'tshirts_polos_knit_tops', 'jackets_vests_outerwear'],
    mutuallyExclusiveWith: ['cmp_cls_cf_full_zip'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_kangaroo_pocket_width', 'pom_top_pocket_opening'],
    bomSlots: [],
    constructionBlocks: [
      {
        blockId: 'con_cmp_kangaroo',
        operationCode: 'CON-PCK-01',
        operationCategory: 'Pocket Installation',
        areaOrSeam: 'Kangaroo Pocket Entry Hems & Body Attachment',
        descriptionGuidance: 'Coverstitch slanted pocket entry hems; topstitch pocket perimeter to front body and bar-tack upper/lower corners.',
        suggestedStitchTypeIso: 'ISO 406 + ISO 301 + ISO 304 Bar-Tack',
        suggestedSeamTypeIso: 'LSd-1 Patch Pocket Application',
        edgeFinishGuidance: 'Raw edges turned under and straddle-stitched.',
        qualityCheckpointGuidance: 'Check horizontal centering and corner bar-tack security.',
        relevantBomPartCodes: [],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'pocket_kangaroo',
    guidanceNotes: 'Mutually exclusive with full-length center-front separating zipper.',
  },

  cmp_pck_welt_zip: {
    id: 'cmp_pck_welt_zip',
    name: 'Zippered Welt Hand / Chest Pockets',
    category: 'pockets',
    description: 'Secure zippered welt or laser-cut bonded pockets with internal pocketing bag.',
    applicableFamilies: [...TOP_FAMILIES, ...BOTTOM_FAMILIES],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_pocket_opening'],
    bomSlots: [
      {
        slotId: 'bom_cmp_pck_zip',
        partCode: 'ZIP-PCK-01',
        componentCategory: 'zipper_fastener',
        componentName: 'Pocket Reverse-Coil Zipper & Mesh/Tricot Pocket Bag',
        placement: 'Side hand or chest pockets',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Specify pocket zipper length and pocketing fabric.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_welt_zip',
        operationCode: 'CON-PCK-02',
        operationCategory: 'Pocket Installation',
        areaOrSeam: 'Zippered Welt Pocket & Pocket Bag Assembly',
        descriptionGuidance: 'Cut pocket welt window; set reverse-coil zipper with top/bottom garages and overlock/turn pocket bag.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 514 Pocket Bag',
        suggestedSeamTypeIso: 'Welt Zipper Opening',
        edgeFinishGuidance: 'French-seamed or overlocked pocket bag interior.',
        qualityCheckpointGuidance: 'Verify square welt corners and pocket bag tear strength.',
        relevantBomPartCodes: ['ZIP-PCK-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'pocket_welt_zip',
    guidanceNotes: 'Applicable to jackets, midlayers, training shorts, and track pants.',
  },

  cmp_pck_side_seam: {
    id: 'cmp_pck_side_seam',
    name: 'In-Seam Side Hand Pockets',
    category: 'pockets',
    description: 'Concealed side-seam hand pockets with bar-tacked entry points and deep pocketing bags.',
    applicableFamilies: [...BOTTOM_FAMILIES, 'sweatshirts_hoodies', 'jackets_vests_outerwear'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_pocket_opening'],
    bomSlots: [
      {
        slotId: 'bom_cmp_pck_bag',
        partCode: 'FAB-PCK',
        componentCategory: 'lining_interlining',
        componentName: 'Pocket Bag Lining (Jersey / Pocketing Twill / Mesh)',
        placement: 'Left and right side seam pockets',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify pocketing fabric weight and color.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_side_pck',
        operationCode: 'CON-PCK-03',
        operationCategory: 'Pocket Installation',
        areaOrSeam: 'Side-Seam Pocket Entry & Bar-Tacks',
        descriptionGuidance: 'Understitch front pocket opening; secure top and bottom of pocket mouth with horizontal bar-tacks.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 514 + ISO 304 Bar-Tack',
        suggestedSeamTypeIso: 'In-Seam Pocket',
        edgeFinishGuidance: 'Pocket bag anchored into waistband seam to prevent flopping.',
        qualityCheckpointGuidance: 'Pocket opening must not gape when worn.',
        relevantBomPartCodes: ['FAB-PCK'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'pocket_side_seam',
    guidanceNotes: 'Standard pocket block for joggers, shorts, and trousers.',
  },

  cmp_pck_cargo_bellow: {
    id: 'cmp_pck_cargo_bellow',
    name: 'Bellowed Utility Cargo Thigh / Chest Pocket with Flap',
    category: 'pockets',
    description: 'Expandable pleated bellow cargo pocket with hook-and-loop or snap storm flap.',
    applicableFamilies: ['shorts_trousers_bottoms', 'workwear_uniforms', 'jackets_vests_outerwear'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_pocket_opening'],
    bomSlots: [
      {
        slotId: 'bom_cmp_cargo_cls',
        partCode: 'TRM-CRG',
        componentCategory: 'hook_and_loop',
        componentName: 'Cargo Flap Closure (Hook-and-Loop / Concealed Snaps)',
        placement: 'Cargo pocket flaps',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Specify flap fastener type.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_cargo',
        operationCode: 'CON-PCK-04',
        operationCategory: 'Pocket Installation',
        areaOrSeam: 'Bellowed Cargo Pocket & Flap Attachment',
        descriptionGuidance: 'Double-needle topstitch bellowed pocket perimeter; attach lined pocket flap above opening with bar-tacked corners.',
        suggestedStitchTypeIso: 'ISO 301 Double-Needle + ISO 304 Bar-Tack',
        suggestedSeamTypeIso: 'LSd-2 Double-Stitched Patch',
        edgeFinishGuidance: 'Drainage eyelet at base if specified.',
        qualityCheckpointGuidance: 'Verify corner reinforcement against tear-out.',
        relevantBomPartCodes: ['TRM-CRG'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'pocket_cargo',
    guidanceNotes: 'Used on cargo trousers, scrub pants, and tactical outerwear.',
  },

  // --- E. Waistbands & Hems ---
  cmp_wst_encased_elastic_drawcord: {
    id: 'cmp_wst_encased_elastic_drawcord',
    name: 'Multi-Needle Encased Elastic Waistband with Drawcord',
    category: 'waistbands_hems',
    description: '4-needle stitched encased elastic waistband with internal/external tipped drawcord and reinforced exit eyelets.',
    applicableFamilies: BOTTOM_FAMILIES,
    mutuallyExclusiveWith: ['cmp_wst_zip_fly_tailored'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_waistband_height'],
    bomSlots: [
      {
        slotId: 'bom_cmp_wst_ela',
        partCode: 'ELA-WST-01',
        componentCategory: 'elastic_tape',
        componentName: 'Heavy-Duty Woven/Knit Waistband Elastic',
        placement: 'Waistband interior',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify elastic width (e.g. 38mm / 50mm) and modulus.',
      },
      {
        slotId: 'bom_cmp_wst_crd',
        partCode: 'CRD-WST-01',
        componentCategory: 'drawcord_cordlock',
        componentName: 'Tipped Waistband Drawcord & Eyelets',
        placement: 'Waistband drawcord tunnel',
        consumptionUnit: 'pcs',
        applicability: 'required',
        guidanceNote: 'Specify aglet tip material (silicone, heat-shrink, metal) and graded cord lengths.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_wst_ela',
        operationCode: 'CON-WST-01',
        operationCategory: 'Waistband Assembly',
        areaOrSeam: 'Multi-Needle Elastic Waistband & Center-Back Lock Tack',
        descriptionGuidance: 'Encase elastic in waistband with 4-needle chainstitch/coverstitch; vertical bar-tack at center back to prevent drawcord pull-out.',
        suggestedStitchTypeIso: 'ISO 406 / ISO 401 Multi-Needle + ISO 304',
        suggestedSeamTypeIso: 'Encased Elastic Tunnel',
        edgeFinishGuidance: 'Buttonhole or grommet drawcord exits reinforced with interlining patch.',
        qualityCheckpointGuidance: 'Elastic must not twist inside casing after wash testing.',
        relevantBomPartCodes: ['ELA-WST-01', 'CRD-WST-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'waist_elastic_drawcord',
    guidanceNotes: 'Standard athletic shorts and jogger waistband.',
  },

  cmp_wst_zip_fly_tailored: {
    id: 'cmp_wst_zip_fly_tailored',
    name: 'Tailored Zip-Fly Waistband with Belt Loops',
    category: 'waistbands_hems',
    description: 'Structured woven trouser waistband with J-stitch zip fly, shank button/hook closure, and bar-tacked belt loops.',
    applicableFamilies: ['shorts_trousers_bottoms', 'workwear_uniforms'],
    mutuallyExclusiveWith: ['cmp_wst_encased_elastic_drawcord'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waistband_height'],
    bomSlots: [
      {
        slotId: 'bom_cmp_fly_zip',
        partCode: 'ZIP-FLY-01',
        componentCategory: 'zipper_fastener',
        componentName: 'Brass / Coil Trouser Fly Zipper & Waistband Button',
        placement: 'Center front fly and waistband extension',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Specify ratcheting locking slider on workwear/trouser fly zipper.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_fly_zip',
        operationCode: 'CON-WST-02',
        operationCategory: 'Waistband Assembly',
        areaOrSeam: 'J-Stitch Fly Front, Waistband Curtain & Belt Loops',
        descriptionGuidance: 'Construct left/right fly shields; double-stitch J-curve and place 2 bar-tacks at base of fly; attach belt loops with top/bottom bar-tacks.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 304 Bar-Tack',
        suggestedSeamTypeIso: 'Tailored Waistband with Fly Shield',
        edgeFinishGuidance: 'Bound or clean-turned interior waistband curtain.',
        qualityCheckpointGuidance: 'Verify fly bottom bar-tack strength.',
        relevantBomPartCodes: ['ZIP-FLY-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'waist_zip_fly',
    guidanceNotes: 'Used on woven commuter trousers, cargo pants, and work trousers.',
  },

  cmp_hem_turned_coverstitch: {
    id: 'cmp_hem_turned_coverstitch',
    name: 'Turned Twin-Needle Coverstitch Hem',
    category: 'waistbands_hems',
    description: 'Clean turned bottom garment or sleeve hem finished with 2-needle bottom coverstitch (ISO 406).',
    applicableFamilies: [...TOP_FAMILIES, ...BOTTOM_FAMILIES],
    mutuallyExclusiveWith: ['cmp_hem_rib_waistband', 'cmp_hem_shockcord_adjustable'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_bottom_sweep'],
    bomSlots: [],
    constructionBlocks: [
      {
        blockId: 'con_cmp_hem_cov',
        operationCode: 'CON-HEM-01',
        operationCategory: 'Hem Construction',
        areaOrSeam: 'Turned Bottom Hem Coverstitch',
        descriptionGuidance: 'Fold bottom hem up uniformly and secure with 2-needle differential bottom coverstitch.',
        suggestedStitchTypeIso: 'ISO 406 (2-Needle Bottom Coverstitch)',
        suggestedSeamTypeIso: 'EFb-1 Turned Hem',
        edgeFinishGuidance: 'Raw edge fully covered by looper thread on interior.',
        qualityCheckpointGuidance: 'Hem must stretch without popping threads.',
        relevantBomPartCodes: [],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'hem_turned',
    guidanceNotes: 'Standard knit T-shirt, jersey, and legging hem.',
  },

  cmp_hem_rib_waistband: {
    id: 'cmp_hem_rib_waistband',
    name: 'Double-Folded Rib Knit Bottom Hem Band',
    category: 'waistbands_hems',
    description: 'Heavyweight 2x2 or 1x1 rib knit bottom waistband for hoodies, sweatshirts, and bomber jackets.',
    applicableFamilies: ['sweatshirts_hoodies', 'jackets_vests_outerwear', 'tshirts_polos_knit_tops'],
    mutuallyExclusiveWith: ['cmp_hem_turned_coverstitch', 'cmp_hem_shockcord_adjustable'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_bottom_sweep'],
    bomSlots: [
      {
        slotId: 'bom_cmp_hem_rib',
        partCode: 'RIB-HEM',
        componentCategory: 'rib_trim_fabric',
        componentName: 'Bottom Hem Rib Band',
        placement: 'Garment bottom sweep',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify finished rib band height.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_hem_rib',
        operationCode: 'CON-HEM-02',
        operationCategory: 'Hem Construction',
        areaOrSeam: 'Bottom Rib Band Attachment',
        descriptionGuidance: 'Join folded rib band to lower torso with 4-thread overlock and straddle coverstitch.',
        suggestedStitchTypeIso: 'ISO 514 + ISO 406',
        suggestedSeamTypeIso: 'SSa-1 Rib Band Join',
        edgeFinishGuidance: 'Overlocked interior seam.',
        qualityCheckpointGuidance: 'Uniform rib tension around torso perimeter.',
        relevantBomPartCodes: ['RIB-HEM'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'hem_rib_band',
    guidanceNotes: 'Mutually exclusive with turned hem and shock-cord cinch hem.',
  },

  cmp_hem_shockcord_adjustable: {
    id: 'cmp_hem_shockcord_adjustable',
    name: 'Elastic Shock-Cord & Cord-Lock Cinch Hem',
    category: 'waistbands_hems',
    description: 'Tunnel hem with elastic bungee shock-cord and spring-loaded toggle cord-locks at side seams.',
    applicableFamilies: ['jackets_vests_outerwear', 'sweatshirts_hoodies', 'workwear_uniforms'],
    mutuallyExclusiveWith: ['cmp_hem_turned_coverstitch', 'cmp_hem_rib_waistband'],
    requiresComponents: [],
    pomDefinitionIds: ['pom_top_bottom_sweep'],
    bomSlots: [
      {
        slotId: 'bom_cmp_hem_cord',
        partCode: 'CRD-HEM-01',
        componentCategory: 'drawcord_cordlock',
        componentName: '3mm Elastic Shock-Cord & Spring Cord-Locks',
        placement: 'Bottom hem tunnel',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Anchor cord-lock with grosgrain tether ribbon so loose cord loops cannot catch.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_hem_cord',
        operationCode: 'CON-HEM-03',
        operationCategory: 'Hem Construction',
        areaOrSeam: 'Cinch Hem Tunnel & Tethered Cord-Lock Anchors',
        descriptionGuidance: 'Turn and lockstitch bottom hem tunnel; set eyelets and anchor cord-locks with bartacked grosgrain loops.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 304 Bar-Tack',
        suggestedSeamTypeIso: 'EFb-1 Casing Hem',
        edgeFinishGuidance: 'Clean enclosed hem casing.',
        qualityCheckpointGuidance: 'Cord-lock must hold tension under load.',
        relevantBomPartCodes: ['CRD-HEM-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'hem_shockcord',
    guidanceNotes: 'Standard technical shell and windbreaker hem.',
  },

  // --- F. Bags, Headwear & Accessories Hardware ---
  cmp_bag_padded_ergonomic_strap: {
    id: 'cmp_bag_padded_ergonomic_strap',
    name: 'S-Curve Padded EVA Shoulder Straps with Sternum Slider',
    category: 'bags_accessories_hardware',
    description: 'Contoured closed-cell EVA foam shoulder harness with breathable air-mesh underside, load-lifter webbing, and adjustable sternum strap.',
    applicableFamilies: ['bags_carrying_accessories'],
    mutuallyExclusiveWith: [],
    requiresComponents: ['cmp_bag_webbing_buckle_system'],
    pomDefinitionIds: ['pom_bag_strap_length_max', 'pom_bag_strap_width'],
    bomSlots: [
      {
        slotId: 'bom_cmp_bag_foam',
        partCode: 'FOM-STR-01',
        componentCategory: 'foam_padding',
        componentName: 'Closed-Cell EVA Shoulder Strap Foam & Spacer Air-Mesh',
        placement: 'Left and right backpack shoulder straps',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Specify foam thickness (e.g., 8mm–10mm) and density.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_bag_strap',
        operationCode: 'CON-BAG-01',
        operationCategory: 'Strap Attachment',
        areaOrSeam: 'Shoulder Harness Upper Box-X & Lower Corner Triangles',
        descriptionGuidance: 'Anchor upper shoulder straps into reinforced back-panel yoke seam with Box-X lockstitch and 42-stitch bar-tacks.',
        suggestedStitchTypeIso: 'ISO 301 Heavy Lockstitch + ISO 304 Bar-Tack',
        suggestedSeamTypeIso: 'Load-Bearing Box-X Anchor',
        edgeFinishGuidance: 'Bound interior seam allowance.',
        qualityCheckpointGuidance: 'Dynamic strap jerk/tensile load check (ISO 13935-2:2026 where specified).',
        relevantBomPartCodes: ['FOM-STR-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'bag_padded_straps',
    guidanceNotes: 'Requires webbing & buckle adjustment hardware (`cmp_bag_webbing_buckle_system`).',
  },

  cmp_bag_webbing_buckle_system: {
    id: 'cmp_bag_webbing_buckle_system',
    name: 'High-Tensile Webbing, Ladder-Locks & Side-Release Buckles',
    category: 'bags_accessories_hardware',
    description: 'Nylon/polypropylene webbing straps with acetal/metal ladder-locks, tri-glides, and side-squeeze buckles.',
    applicableFamilies: ['bags_carrying_accessories', 'other_apparel_sewn_accessories', 'headwear'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_bag_strap_length_max'],
    bomSlots: [
      {
        slotId: 'bom_cmp_bag_web',
        partCode: 'WEB-01',
        componentCategory: 'webbing_buckle',
        componentName: 'High-Tensile Webbing & Acetal Ladder-Lock / Side-Release Buckles',
        placement: 'Adjustment straps and compression points',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify webbing width (20mm / 25mm / 38mm) and buckle breaking load.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_bag_web',
        operationCode: 'CON-BAG-02',
        operationCategory: 'Hardware Attachment',
        areaOrSeam: 'Webbing Fold-Back Stops & Buckle Bar-Tacks',
        descriptionGuidance: 'Hot-cut webbing ends to prevent fraying; fold ends 25mm through ladder-locks and bar-tack so strap cannot pull free.',
        suggestedStitchTypeIso: 'ISO 304 42-Stitch Bar-Tack',
        suggestedSeamTypeIso: 'Folded Webbing Stop',
        edgeFinishGuidance: 'Heat-sealed webbing ends.',
        qualityCheckpointGuidance: 'Verify all strap ends have safety fold-back stops.',
        relevantBomPartCodes: ['WEB-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'bag_webbing_buckles',
    guidanceNotes: 'Foundational hardware block for backpacks, duffels, waist packs, and caps.',
  },

  cmp_bag_reinforced_haul_handle: {
    id: 'cmp_bag_reinforced_haul_handle',
    name: 'Reinforced Top Haul Loop / Dual Webbing Grab Handles',
    category: 'bags_accessories_hardware',
    description: 'Folded tubular webbing haul handle with Box-X and double bar-tack reinforcement into internal backing plate.',
    applicableFamilies: ['bags_carrying_accessories'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_bag_handle_drop'],
    bomSlots: [
      {
        slotId: 'bom_cmp_bag_hdl',
        partCode: 'WEB-HDL-01',
        componentCategory: 'webbing_buckle',
        componentName: 'Tubular Haul Handle Webbing & Hypalon/Reinforcement Patch',
        placement: 'Top carry handle',
        consumptionUnit: 'pcs',
        applicability: 'required',
        guidanceNote: 'Include interior reinforcement backing behind shell fabric.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_bag_hdl',
        operationCode: 'CON-BAG-03',
        operationCategory: 'Strap Attachment',
        areaOrSeam: 'Top Haul Handle Box-X & Bar-Tack Attachment',
        descriptionGuidance: 'Fold center grip of webbing in half; attach handle ends through shell and internal reinforcement patch with Box-X stitch.',
        suggestedStitchTypeIso: 'ISO 301 Box-X + ISO 304 Bar-Tack',
        suggestedSeamTypeIso: 'Reinforced Patch Anchor',
        edgeFinishGuidance: 'Concealed raw ends.',
        qualityCheckpointGuidance: 'Static & dynamic handle load test.',
        relevantBomPartCodes: ['WEB-HDL-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'bag_haul_handle',
    guidanceNotes: 'Adds top carry handle drop POM.',
  },

  cmp_bag_ballistic_base_panel: {
    id: 'cmp_bag_ballistic_base_panel',
    name: 'Abrasion-Resistant Reinforced Base Boot & Piping',
    category: 'bags_accessories_hardware',
    description: 'Heavy-denier ballistic nylon or TPU-coated base panel with closed-cell foam bottom pad and interior bound seams.',
    applicableFamilies: ['bags_carrying_accessories', 'other_apparel_sewn_accessories'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_bag_base_depth'],
    bomSlots: [
      {
        slotId: 'bom_cmp_bag_base',
        partCode: 'FAB-BASE-01',
        componentCategory: 'reinforcement_other',
        componentName: 'Abrasion-Resistant Base Fabric & Bottom Foam Pad',
        placement: 'Exterior bottom panel and lower gusset',
        consumptionUnit: 'm',
        applicability: 'required',
        guidanceNote: 'Specify denier/coating (e.g., 840D / 1680D ballistic or TPU tarpaulin) and base foam pad thickness.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_bag_base',
        operationCode: 'CON-BAG-04',
        operationCategory: 'Bag-Panel Assembly',
        areaOrSeam: 'Base Panel Gusset Join & Interior Grosgrain Seam Binding',
        descriptionGuidance: 'Join base panel to front/side/back gussets; bind all interior raw seam allowances with 20mm grosgrain binding tape.',
        suggestedStitchTypeIso: 'ISO 301 Single-Needle Lockstitch with Folder',
        suggestedSeamTypeIso: 'BSa-1 Grosgrain Bound Interior Seam',
        edgeFinishGuidance: '100% bound interior raw edges; zero exposed fray.',
        qualityCheckpointGuidance: 'Base corners must be smooth without skipped stitches through thick layers.',
        relevantBomPartCodes: ['FAB-BASE-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'bag_reinforced_base',
    guidanceNotes: 'Standard durability block for backpacks, duffels, totes, and pouches.',
  },

  cmp_bag_internal_laptop_sleeve: {
    id: 'cmp_bag_internal_laptop_sleeve',
    name: 'Suspended Padded Laptop / Hydration Compartment',
    category: 'pockets',
    description: 'Internal foam-padded divider compartment suspended 2.5cm above bag floor for drop impact protection.',
    applicableFamilies: ['bags_carrying_accessories'],
    mutuallyExclusiveWith: [],
    requiresComponents: [],
    pomDefinitionIds: ['pom_bag_laptop_sleeve_opening'],
    bomSlots: [
      {
        slotId: 'bom_cmp_laptop_slv',
        partCode: 'LIN-LAP-01',
        componentCategory: 'foam_padding',
        componentName: 'Brushed Tricot Lining, PE Foam Pad & Elastic Top Binding',
        placement: 'Main compartment back wall',
        consumptionUnit: 'sets',
        applicability: 'required',
        guidanceNote: 'Specify target device size and false-bottom drop clearance.',
      },
    ],
    constructionBlocks: [
      {
        blockId: 'con_cmp_laptop_slv',
        operationCode: 'CON-BAG-05',
        operationCategory: 'Internal Compartment',
        areaOrSeam: 'Suspended Laptop Sleeve & Top Elastic Binding',
        descriptionGuidance: 'Bind top edge of padded divider with elastic tape; sew side/bottom seams 25mm above base seam to create false-bottom suspension.',
        suggestedStitchTypeIso: 'ISO 301 + ISO 304 Corner Bar-Tacks',
        suggestedSeamTypeIso: 'Internal Divider Seam',
        edgeFinishGuidance: 'Elastic-bound top entry.',
        qualityCheckpointGuidance: 'Verify false-bottom clearance from exterior floor.',
        relevantBomPartCodes: ['LIN-LAP-01'],
        applicability: 'required',
      },
    ],
    decorationSlots: [],
    drawingComponentKey: 'bag_laptop_sleeve',
    guidanceNotes: 'Adds internal laptop compartment opening POM.',
  },
};
