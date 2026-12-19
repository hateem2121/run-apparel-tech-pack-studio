import { createCategoryEditableVectorObjects, createDefaultDrawingLayers } from '../services/drawingAdapter';
import { mapDiagramPointToArtboard, resolvePomCalloutLine } from '../ui/art/measurementDiagrams';
import { inferMaterialPropertiesFromBom } from './bomSyncEngine';
import {
  type BomComponentCategory,
  type BomEntry,
  type ConstructionSpec,
  createMissingTraceableNumber,
  createMissingTraceableString,
  type GarmentLayer,
  type MaterialSpec,
  type MeasurementUnit,
  type PointOfMeasure,
  type ProductCategoryId,
  type SizeSystem,
  type TechnicalDrawingDoc,
  type TechPackProject,
} from './schemas';

export interface ProductCategoryDefinition {
  id: ProductCategoryId;
  label: string;
  familyGroup: 'Apparel Tops' | 'Apparel Bottoms' | 'Outerwear & Fleece' | 'Headwear & Bags' | 'Custom & Accessories';
  description: string;
  recommendedBaseUnit: 'cm' | 'mm' | 'in';
  defaultTargetFit: 'unisex' | 'mens' | 'womens' | 'youth' | 'accessory_one_size' | 'custom';
  defaultSizeScale: Array<{ code: string; label: string; isBaseSize: boolean }>;
  structuralPomSlots: Array<{
    pomCode: string;
    name: string;
    measurementMethod: string;
  }>;
  structuralBomSlots: Array<{
    partCode: string;
    componentCategory: BomComponentCategory;
    componentName: string;
    placement: string;
    consumptionUnit: 'm' | 'yd' | 'pcs' | 'cones' | 'g' | 'sets';
  }>;
  structuralConstructionSlots: Array<{
    operationCode: string;
    areaOrSeam: string;
    stitchTypeIsoCode: string;
    seamType: string;
    edgeFinish: string;
  }>;
}

const apparelSizeLabels = {
  XS: 'Extra Small',
  S: 'Small',
  M: 'Medium (Base)',
  L: 'Large',
  XL: 'Extra Large',
  '2XL': '2X Large',
};

function buildApparelSizeScale(
  ...codes: Array<keyof typeof apparelSizeLabels>
): ProductCategoryDefinition['defaultSizeScale'] {
  return codes.map((code) => ({ code, label: apparelSizeLabels[code], isBaseSize: code === 'M' }));
}

/**
 * Universal Product Category Registry (Prompt 01 §5.3).
 *
 * CRITICAL CONTRACT RULE (§2.3 & §5.3):
 * Templates provide structural POM codes, measurement methods, and BOM slots ONLY.
 * They NEVER populate invented manufacturer-approved dimensions, tolerances, fabric weights,
 * or grading steps. All numerical/material specification values initialize as `origin: 'missing'`
 * with `value: null` until supplied and verified by the user or technical designer.
 */
export const PRODUCT_CATEGORY_CATALOG: Record<ProductCategoryId, ProductCategoryDefinition> = {
  tshirts_polos: {
    id: 'tshirts_polos',
    label: 'T-Shirts & Polos',
    familyGroup: 'Apparel Tops',
    description: 'Short- and long-sleeve knit tops, crewnecks, V-necks, and collared polo shirts.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'unisex',
    defaultSizeScale: buildApparelSizeScale('XS', 'S', 'M', 'L', 'XL'),
    structuralPomSlots: [
      {
        pomCode: 'POM-A01',
        name: 'Chest Width (1/2) at 2.5cm below armhole',
        measurementMethod: 'Measure flat across front chest from side seam to side seam 2.5cm below armhole.',
      },
      {
        pomCode: 'POM-A02',
        name: 'Front Body Length from High Point Shoulder (HPS)',
        measurementMethod: 'Measure vertically from High Point Shoulder to bottom hem edge.',
      },
      {
        pomCode: 'POM-A03',
        name: 'Across Shoulder Width (Seam to Seam)',
        measurementMethod: 'Measure straight across from left shoulder point to right shoulder point.',
      },
      {
        pomCode: 'POM-A04',
        name: 'Sleeve Length from Shoulder Point',
        measurementMethod: 'Measure along outer sleeve fold from shoulder point to sleeve hem.',
      },
      {
        pomCode: 'POM-A05',
        name: 'Neck Opening Width (Inside Seam to Seam)',
        measurementMethod: 'Measure straight across inside neckband seam to seam.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Primary Body Knit Fabric',
        placement: 'Front body, back body, sleeves',
        consumptionUnit: 'm',
      },
      {
        partCode: 'RIB-01',
        componentCategory: 'rib_trim_fabric',
        componentName: 'Collar Rib Trim',
        placement: 'Neckband collar binding',
        consumptionUnit: 'm',
      },
      {
        partCode: 'THD-01',
        componentCategory: 'sewing_thread',
        componentName: 'Core-Spun Assembly Thread',
        placement: 'All structural overlock and coverstitch seams',
        consumptionUnit: 'cones',
      },
      {
        partCode: 'LBL-01',
        componentCategory: 'label_packaging',
        componentName: 'Main Brand & Size Label',
        placement: 'Center back interior neck',
        consumptionUnit: 'pcs',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Shoulder & Side Seams',
        stitchTypeIsoCode: 'ISO 514 (4-Thread Overlock)',
        seamType: 'SSa-1 Superimposed Seam',
        edgeFinish: 'Overlocked raw edges enclosed',
      },
      {
        operationCode: 'CON-02',
        areaOrSeam: 'Bottom Hem & Sleeve Hems',
        stitchTypeIsoCode: 'ISO 406 (2-Needle Bottom Coverstitch)',
        seamType: 'EFb-1 Turned Hem',
        edgeFinish: 'Differential coverstitch underside',
      },
    ],
  },
  jerseys_uniforms: {
    id: 'jerseys_uniforms',
    label: 'Sports Jerseys & Team Uniforms',
    familyGroup: 'Apparel Tops',
    description: 'Athletic match jerseys, sublimated team tops, raglans, and ventilated mesh panel uniforms.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'unisex',
    defaultSizeScale: buildApparelSizeScale('S', 'M', 'L', 'XL', '2XL'),
    structuralPomSlots: [
      {
        pomCode: 'POM-J01',
        name: 'Chest Width (1/2) Below Armhole',
        measurementMethod: 'Lay garment flat; measure across chest below raglans/armholes.',
      },
      {
        pomCode: 'POM-J02',
        name: 'Back Body Length from HPS (Drop Tail)',
        measurementMethod: 'Measure from HPS to bottom edge of back hem.',
      },
      {
        pomCode: 'POM-J03',
        name: 'Raglan Sleeve Length from Neck Seam',
        measurementMethod: 'Measure from neckband intersection along sleeve outer fold to cuff edge.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Main Performance Interlock / Jacquard',
        placement: 'Front & back panels, sleeves',
        consumptionUnit: 'm',
      },
      {
        partCode: 'FAB-02',
        componentCategory: 'shell_fabric',
        componentName: 'Ventilated Underarm Mesh Gusset',
        placement: 'Side & underarm panels',
        consumptionUnit: 'm',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Raglan & Side Gusset Seams',
        stitchTypeIsoCode: 'ISO 607 (Flatlock 4-Needle 6-Thread)',
        seamType: 'FSa-1 Flat Seam',
        edgeFinish: 'Low-profile chafe-free flatlock',
      },
    ],
  },
  training_apparel: {
    id: 'training_apparel',
    label: 'Training Apparel',
    familyGroup: 'Apparel Tops',
    description: 'Quarter-zips, warm-up tops, track midlayers, and ergonomic gym training garments.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'unisex',
    defaultSizeScale: buildApparelSizeScale('S', 'M', 'L', 'XL'),
    structuralPomSlots: [
      {
        pomCode: 'POM-T01',
        name: 'Chest Width (1/2)',
        measurementMethod: 'Measure flat across chest 2.5cm below armhole.',
      },
      {
        pomCode: 'POM-T02',
        name: 'Center Front Zipper Opening Length',
        measurementMethod: 'Measure from top of collar stand along zipper teeth to bottom stop.',
      },
      {
        pomCode: 'POM-T03',
        name: 'Collar Stand Height at Center Back',
        measurementMethod: 'Measure vertically from neck seam to top edge of collar at center back.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Stretch Training Knit',
        placement: 'Main body & sleeves',
        consumptionUnit: 'm',
      },
      {
        partCode: 'ZIP-01',
        componentCategory: 'zipper_fastener',
        componentName: 'Center Front Reverse-Coil Zipper',
        placement: 'Center front placket',
        consumptionUnit: 'pcs',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Center Front Zipper & Chin Guard',
        stitchTypeIsoCode: 'ISO 301 (Single-Needle Lockstitch)',
        seamType: 'SSa-1 with folded zipper garage',
        edgeFinish: 'Clean turned binding',
      },
    ],
  },
  activewear_compression: {
    id: 'activewear_compression',
    label: 'Activewear & Compression Garments',
    familyGroup: 'Apparel Tops',
    description: 'High-elastane compression baselayers, sports bras, singlets, and skin-fit endurance tops.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'unisex',
    defaultSizeScale: buildApparelSizeScale('XS', 'S', 'M', 'L'),
    structuralPomSlots: [
      {
        pomCode: 'POM-C01',
        name: 'Chest / Bust Width (1/2) Relaxed',
        measurementMethod: 'Measure flat in relaxed state without tension.',
      },
      {
        pomCode: 'POM-C02',
        name: 'Bottom Hem / Underbust Band Width (1/2) Relaxed',
        measurementMethod: 'Measure flat along bottom elastic band in relaxed state.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: '4-Way Stretch Warp Knit Compression Fabric',
        placement: 'Main compression panels',
        consumptionUnit: 'm',
      },
      {
        partCode: 'ELA-01',
        componentCategory: 'elastic_tape',
        componentName: 'Brushed Interior Hem Elastic',
        placement: 'Bottom hem stabilization',
        consumptionUnit: 'm',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Compression Panel Seams',
        stitchTypeIsoCode: 'ISO 607 (Flatlock)',
        seamType: 'FSa-1 Flat Seam with Woolly Nylon Looper',
        edgeFinish: 'High-elongation seam stretch verified',
      },
    ],
  },
  shorts_trousers_leggings: {
    id: 'shorts_trousers_leggings',
    label: 'Shorts, Trousers & Leggings',
    familyGroup: 'Apparel Bottoms',
    description: 'Running shorts, split shorts, track pants, woven joggers, and compression tights.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'unisex',
    defaultSizeScale: buildApparelSizeScale('XS', 'S', 'M', 'L', 'XL'),
    structuralPomSlots: [
      {
        pomCode: 'POM-B01',
        name: 'Waistband Width (1/2) Relaxed',
        measurementMethod: 'Measure straight across top edge of waistband in relaxed state.',
      },
      {
        pomCode: 'POM-B02',
        name: 'Hip Width (1/2) at Specify Distance from Top of Waist',
        measurementMethod: 'Measure straight across hip horizontally.',
      },
      {
        pomCode: 'POM-B03',
        name: 'Inseam Length from Crotch Intersection to Leg Opening',
        measurementMethod: 'Measure along inside leg seam from crotch seam to bottom leg hem.',
      },
      {
        pomCode: 'POM-B04',
        name: 'Front Rise (Including Waistband)',
        measurementMethod: 'Measure along center front seam from crotch intersection to top of waistband.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Main Bottoms Shell / Stretch Woven',
        placement: 'Front & back leg panels',
        consumptionUnit: 'm',
      },
      {
        partCode: 'ELA-01',
        componentCategory: 'elastic_tape',
        componentName: 'Encased Waistband Elastic & Drawcord',
        placement: 'Waistband assembly',
        consumptionUnit: 'm',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Multi-Needle Waistband & Drawcord Bar-Tacks',
        stitchTypeIsoCode: 'ISO 406 + ISO 304 Bar-Tack',
        seamType: 'Encased tunnel waistband',
        edgeFinish: 'Laser eyelet or buttonhole exit reinforced',
      },
    ],
  },
  hoodies_sweatshirts: {
    id: 'hoodies_sweatshirts',
    label: 'Hoodies & Sweatshirts',
    familyGroup: 'Outerwear & Fleece',
    description: 'Pullover hoodies, zip-up fleece, French terry crewnecks, and heavy loopback garments.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'unisex',
    defaultSizeScale: buildApparelSizeScale('S', 'M', 'L', 'XL'),
    structuralPomSlots: [
      {
        pomCode: 'POM-H01',
        name: 'Chest Width (1/2)',
        measurementMethod: 'Measure flat across chest 2.5cm below armhole.',
      },
      {
        pomCode: 'POM-H02',
        name: 'Body Length from HPS (Including Bottom Rib)',
        measurementMethod: 'Measure from HPS to bottom edge of rib waistband.',
      },
      {
        pomCode: 'POM-H03',
        name: 'Hood Height from HPS to Crown',
        measurementMethod: 'Measure vertically from HPS neck seam to top crown of hood.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Heavyweight Fleece / French Terry',
        placement: 'Body, sleeves, outer hood, kangaroo pocket',
        consumptionUnit: 'm',
      },
      {
        partCode: 'RIB-01',
        componentCategory: 'rib_trim_fabric',
        componentName: '2x2 Spandex Rib Knit',
        placement: 'Sleeve cuffs and bottom waistband',
        consumptionUnit: 'm',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Armhole, Shoulder & Cuff Joins',
        stitchTypeIsoCode: 'ISO 514 + ISO 406 Topstitch Straddle',
        seamType: 'Overlocked with 2-needle straddle coverstitch',
        edgeFinish: 'Twill neck tape covering back neck seam',
      },
    ],
  },
  jackets_outerwear: {
    id: 'jackets_outerwear',
    label: 'Jackets & Technical Outerwear',
    familyGroup: 'Outerwear & Fleece',
    description: '3-layer waterproof shells, windbreakers, insulated puffers, and seam-sealed running jackets.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'unisex',
    defaultSizeScale: buildApparelSizeScale('S', 'M', 'L', 'XL'),
    structuralPomSlots: [
      {
        pomCode: 'POM-O01',
        name: 'Chest Width (1/2) Below Armhole',
        measurementMethod: 'Measure flat with center front zipper closed.',
      },
      {
        pomCode: 'POM-O02',
        name: 'Center Back Length from Neck Seam to Hem',
        measurementMethod: 'Measure along center back from collar seam to bottom hem.',
      },
      {
        pomCode: 'POM-O03',
        name: 'Sleeve Length from Center Back Neck (CB)',
        measurementMethod: 'Measure from center back neck over shoulder point to cuff edge.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Outer Shell Fabric (Ripstop / Membrane)',
        placement: 'Exterior shell panels & storm hood',
        consumptionUnit: 'm',
      },
      {
        partCode: 'LIN-01',
        componentCategory: 'lining_interlining',
        componentName: 'Inner Lining Fabric',
        placement: 'Interior body & sleeve lining',
        consumptionUnit: 'm',
      },
      {
        partCode: 'INS-01',
        componentCategory: 'foam_padding',
        componentName: 'Insulation / Padding Fill (optional)',
        placement: 'Body & sleeve thermal layer',
        consumptionUnit: 'm',
      },
      {
        partCode: 'PKT-01',
        componentCategory: 'lining_interlining',
        componentName: 'Pocket Bag Fabric',
        placement: 'Handwarmer & interior pocket bags',
        consumptionUnit: 'm',
      },
      {
        partCode: 'ZIP-01',
        componentCategory: 'zipper_fastener',
        componentName: 'Water-Resistant Centre-Front Zipper',
        placement: 'Centre-front closure',
        consumptionUnit: 'pcs',
      },
      {
        partCode: 'TRM-01',
        componentCategory: 'hardware_trim',
        componentName: 'Cord Locks & Shock Cord Adjusters',
        placement: 'Hood & bottom hem cinch system',
        consumptionUnit: 'sets',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Critical Weather Seams',
        stitchTypeIsoCode: 'ISO 301 Lockstitch + Heat-Sealed Seam Tape',
        seamType: 'SSa-1 with waterproof seam tape',
        edgeFinish: '100% seam-taped interior junction',
      },
    ],
  },
  caps_headwear: {
    id: 'caps_headwear',
    label: 'Caps & Headwear',
    familyGroup: 'Headwear & Bags',
    description: '5-panel running caps, 6-panel structured hats, visors, beanies, and technical headbands.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'accessory_one_size',
    defaultSizeScale: [
      { code: 'OSFM', label: 'One Size Fits Most (Base)', isBaseSize: true },
      { code: 'S/M', label: 'Small / Medium', isBaseSize: false },
      { code: 'L/XL', label: 'Large / Extra Large', isBaseSize: false },
    ],
    structuralPomSlots: [
      {
        pomCode: 'POM-HW01',
        name: 'Inside Head Circumference at Sweatband Base',
        measurementMethod: 'Measure interior perimeter along bottom edge of sweatband with closure at center mark.',
      },
      {
        pomCode: 'POM-HW02',
        name: 'Front Crown Height',
        measurementMethod: 'Measure along center front from visor junction to top crown seam.',
      },
      {
        pomCode: 'POM-HW03',
        name: 'Visor / Brim Length at Center Front',
        measurementMethod: 'Measure from crown attachment seam to front edge of visor at center.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Crown & Visor Woven Fabric',
        placement: 'Crown panels and bill cover',
        consumptionUnit: 'm',
      },
      {
        partCode: 'TRM-01',
        componentCategory: 'hardware_trim',
        componentName: 'PE Visor Board & Back Closure Buckle',
        placement: 'Front brim insert and back strap',
        consumptionUnit: 'sets',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Crown Panel Joins & Interior Seam Tape',
        stitchTypeIsoCode: 'ISO 301 Lockstitch with Double-Needle Cover Tape',
        seamType: 'Taped crown seams',
        edgeFinish: 'Moisture-wicking 3-layer sweatband attached',
      },
    ],
  },
  bags_packs: {
    id: 'bags_packs',
    label: 'Backpacks, Duffel Bags & Sewn Bags',
    familyGroup: 'Headwear & Bags',
    description: 'Hydration vests, gym duffel bags, commuter backpacks, and multi-compartment sewn packs.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'accessory_one_size',
    defaultSizeScale: [{ code: 'STD', label: 'Standard Volume (Base)', isBaseSize: true }],
    structuralPomSlots: [
      {
        pomCode: 'POM-BG01',
        name: 'Overall Bag Height (Top Seam to Base Seam)',
        measurementMethod: 'Measure vertically along back panel from top carry handle seam to base seam.',
      },
      {
        pomCode: 'POM-BG02',
        name: 'Overall Bag Width (Left Gusset to Right Gusset)',
        measurementMethod: 'Measure horizontally across widest section of main compartment.',
      },
      {
        pomCode: 'POM-BG03',
        name: 'Base Gusset Depth',
        measurementMethod: 'Measure front-to-back depth across bottom panel.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'High-Denier Abrasion-Resistant Shell Fabric',
        placement: 'Exterior body & base panel',
        consumptionUnit: 'm',
      },
      {
        partCode: 'TRM-01',
        componentCategory: 'elastic_tape',
        componentName: 'Nylon Webbing & Edge Binding Tape',
        placement: 'Shoulder straps, haul loop, interior seam binding',
        consumptionUnit: 'm',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Load-Bearing Strap Anchors & Interior Gussets',
        stitchTypeIsoCode: 'ISO 301 Box-X Stitch + 42-Stitch Bar-Tack',
        seamType: 'Bound interior seam with grosgrain tape',
        edgeFinish: 'All interior raw edges bound',
      },
    ],
  },
  sewn_accessories: {
    id: 'sewn_accessories',
    label: 'Additional Apparel & Sewn Accessories',
    familyGroup: 'Custom & Accessories',
    description: 'Arm sleeves, gaiters, gloves, socks, wristbands, belts, and technical sewn accessories.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'accessory_one_size',
    defaultSizeScale: [
      { code: 'S/M', label: 'Small / Medium (Base)', isBaseSize: true },
      { code: 'L/XL', label: 'Large / Extra Large', isBaseSize: false },
    ],
    structuralPomSlots: [
      {
        pomCode: 'POM-AC01',
        name: 'Total Finished Length',
        measurementMethod: 'Measure end-to-end flat in relaxed state.',
      },
      {
        pomCode: 'POM-AC02',
        name: 'Primary Opening Width (1/2)',
        measurementMethod: 'Measure flat across top opening edge.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Primary Accessory Textile',
        placement: 'Main body',
        consumptionUnit: 'm',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Primary Perimeter Seam',
        stitchTypeIsoCode: 'ISO 514 / ISO 607',
        seamType: 'Low-bulk assembly seam',
        edgeFinish: 'Clean bound or turned hem',
      },
    ],
  },
  custom_category: {
    id: 'custom_category',
    label: 'User-Defined Custom Product Category',
    familyGroup: 'Custom & Accessories',
    description:
      'Blank structural canvas supporting custom sections, user-defined fields, and bespoke product architectures.',
    recommendedBaseUnit: 'cm',
    defaultTargetFit: 'custom',
    defaultSizeScale: [{ code: 'BASE', label: 'Base Specification Size', isBaseSize: true }],
    structuralPomSlots: [
      {
        pomCode: 'POM-01',
        name: 'Primary Dimension A',
        measurementMethod: 'Define exact measurement points and tension state.',
      },
    ],
    structuralBomSlots: [
      {
        partCode: 'MAT-01',
        componentCategory: 'shell_fabric',
        componentName: 'Primary Material / Substrate',
        placement: 'Main assembly',
        consumptionUnit: 'pcs',
      },
    ],
    structuralConstructionSlots: [
      {
        operationCode: 'CON-01',
        areaOrSeam: 'Primary Assembly Operation',
        stitchTypeIsoCode: '',
        seamType: '',
        edgeFinish: '',
      },
    ],
  },
};

function adaptMetricLandmarkCopy(text: string, unit: MeasurementUnit): string {
  if (unit === 'in') return text.replace(/\b2\.5\s*cm\b/gi, '1 in');
  if (unit === 'mm') return text.replace(/\b2\.5\s*cm\b/gi, '25 mm');
  return text.replace(/\b2\.5cm\b/gi, '2.5 cm');
}

export function hasMixedPomUnits(project: Pick<TechPackProject, 'baseMeasurementUnit' | 'pointsOfMeasure'>): boolean {
  return project.pointsOfMeasure.some((pom) => pom.unit !== project.baseMeasurementUnit);
}

export function buildInitialCategoryStructures(
  categoryId: ProductCategoryId,
  actorId: string,
  nowIso = new Date().toISOString(),
  baseUnit?: MeasurementUnit,
): {
  sizeSystem: SizeSystem;
  pointsOfMeasure: PointOfMeasure[];
  materials: MaterialSpec[];
  bomEntries: BomEntry[];
  constructionSpecs: ConstructionSpec[];
  drawings: TechnicalDrawingDoc[];
} {
  const def = PRODUCT_CATEGORY_CATALOG[categoryId] ?? PRODUCT_CATEGORY_CATALOG.custom_category;
  const targetUnit: MeasurementUnit = baseUnit ?? def.recommendedBaseUnit;

  const sizeSystem: SizeSystem = {
    systemName: `${def.label} Standard Scale`,
    regionReference: 'Custom Specification Scale',
    authoritativeDisclaimer:
      'Display size labels only; never assume automatic regional conversion is factory-validated.',
    sizes: def.defaultSizeScale.map((sz, idx) => ({
      id: `sz_${idx + 1}_${sz.code.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      code: sz.code,
      label: sz.label,
      sortOrder: idx,
      isBaseSize: sz.isBaseSize,
    })),
  };

  const pointsOfMeasure: PointOfMeasure[] = def.structuralPomSlots.map((slot, idx) => {
    const gradedValues: Record<string, ReturnType<typeof createMissingTraceableNumber>> = {};
    for (const sz of sizeSystem.sizes) {
      gradedValues[sz.code] = createMissingTraceableNumber(actorId, nowIso);
    }
    return {
      id: `pom_${idx + 1}_${slot.pomCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      pomCode: slot.pomCode,
      name: adaptMetricLandmarkCopy(slot.name, targetUnit),
      measurementMethod: adaptMetricLandmarkCopy(slot.measurementMethod, targetUnit),
      dimensionType: 'finished_garment',
      unit: targetUnit,
      toleranceMinus: createMissingTraceableNumber(actorId, nowIso),
      tolerancePlus: createMissingTraceableNumber(actorId, nowIso),
      gradingMethod: 'manual',
      stepIncrement: null,
      baseSizeValue: createMissingTraceableNumber(actorId, nowIso),
      gradedValues,
      linkedDrawingAnnotationIds: [],
      notes: '',
    };
  });

  const materials: MaterialSpec[] = [];
  const bomEntries: BomEntry[] = def.structuralBomSlots.map((slot, idx) => {
    const bomId = `bom_${idx + 1}_${slot.partCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const matId = `mat_${idx + 1}_${slot.partCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const draftBom: BomEntry = {
      id: bomId,
      partCode: slot.partCode,
      componentCategory: slot.componentCategory,
      componentName: slot.componentName,
      materialId: matId,
      placement: slot.placement,
      composition: createMissingTraceableString(actorId, nowIso),
      constructionType: '',
      weightSpec: createMissingTraceableString(actorId, nowIso),
      widthSpec: createMissingTraceableString(actorId, nowIso),
      finishAndPerformance: '',
      supplierRef: '',
      materialCode: slot.partCode,
      consumptionPerUnit: createMissingTraceableNumber(actorId, nowIso),
      consumptionUnit: slot.consumptionUnit,
      colorwayMappings: {},
      notes: '',
    };
    const inferred = inferMaterialPropertiesFromBom(draftBom);
    materials.push({
      id: matId,
      materialCode: slot.partCode,
      materialName: slot.componentName,
      materialClass: inferred.materialClass,
      garmentLayer: inferred.garmentLayer as GarmentLayer | undefined,
      trimSpecs: inferred.trimSubtype ? { subtype: inferred.trimSubtype } : undefined,
      materialType: inferred.materialType,
      knitOrWoven:
        inferred.materialClass === 'trim'
          ? 'not_applicable'
          : inferred.materialType === 'woven_fabric'
            ? 'woven'
            : inferred.materialType === 'nonwoven_interlining'
              ? 'nonwoven'
              : 'knit',
      structureDescription: '',
      compositionFibers: [],
      compositionSummary: createMissingTraceableString(actorId, nowIso),
      weightSpec: createMissingTraceableNumber(actorId, nowIso),
      weightUnit: inferred.materialClass === 'trim' ? 'not_applicable' : 'gsm',
      fullWidth: createMissingTraceableNumber(actorId, nowIso),
      usableWidth: createMissingTraceableNumber(actorId, nowIso),
      widthUnit: inferred.materialClass === 'trim' ? 'not_applicable' : targetUnit === 'in' ? 'in' : 'cm',
      colorOrShadeNote: '',
      finishTreatment: '',
      coatingOrLamination: '',
      stretchProperties: '',
      shrinkageRequirement: createMissingTraceableString(actorId, nowIso),
      performanceProperties: '',
      placementUsage: slot.placement,
      supplierRef: '',
      supplierMaterialCode: '',
      approvedAlternatives: [],
      testingRequirements: '',
      supportingAssetIds: [],
      verificationStatus: 'unverified',
      notes: '',
    });
    return draftBom;
  });

  const constructionSpecs: ConstructionSpec[] = def.structuralConstructionSlots.map((slot, idx) => ({
    id: `con_${idx + 1}_${slot.operationCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
    operationCode: slot.operationCode,
    areaOrSeam: slot.areaOrSeam,
    stitchTypeIsoCode: slot.stitchTypeIsoCode,
    seamType: slot.seamType,
    stitchesPerInchOrCm: createMissingTraceableString(actorId, nowIso),
    seamAllowance: createMissingTraceableString(actorId, nowIso),
    edgeFinish: slot.edgeFinish,
    reinforcementDetail: '',
    workmanshipNote: '',
    standardReferenceNote: '',
  }));

  const defaultArtboard = {
    width: 1000,
    height: 700,
    units: 'px' as const,
    gridSize: 20,
    showGrid: true,
    snapToGrid: true,
    showCenterGuide: true,
    illustrativeDisclaimer:
      'Technical flat is an illustrative specification diagram; authoritative dimensions are governed by the POM & Grading table.',
  };

  const frontAnnotations = pointsOfMeasure.slice(0, 2).map((pom, idx) => {
    const line = resolvePomCalloutLine(categoryId, pom, idx);
    const p1 = mapDiagramPointToArtboard(line.x1, line.y1, defaultArtboard.width, defaultArtboard.height);
    const p2 = mapDiagramPointToArtboard(line.x2, line.y2, defaultArtboard.width, defaultArtboard.height);
    return {
      id: `ann_front_${idx + 1}`,
      viewType: 'front' as const,
      label: `${pom.pomCode}: ${pom.name}`,
      annotationKind: 'callout_pom' as const,
      badgeNumber: idx + 1,
      leaderStyle: 'elbow_arrow' as const,
      anchorX: p1.x,
      anchorY: p1.y,
      targetX: p2.x,
      targetY: p2.y,
      linkedPomId: pom.id,
      notes: pom.measurementMethod,
    };
  });

  for (let i = 0; i < frontAnnotations.length; i += 1) {
    pointsOfMeasure[i].linkedDrawingAnnotationIds = [frontAnnotations[i].id];
  }

  const drawings: TechnicalDrawingDoc[] = [
    {
      id: 'drw_front_view',
      title: 'Front Technical Flat Specification',
      viewType: 'front',
      engineAdapter: 'svg_native_v1',
      engineVersion: 'run-cad-2.0.0+vc-0.23.0',
      artboard: defaultArtboard,
      layers: createDefaultDrawingLayers(),
      vectorObjects: createCategoryEditableVectorObjects(categoryId, 'front'),
      svgPayload: '',
      layersCount: 4,
      annotations: frontAnnotations,
      updatedAt: nowIso,
    },
    {
      id: 'drw_back_view',
      title: 'Back Technical Flat Specification',
      viewType: 'back',
      engineAdapter: 'svg_native_v1',
      engineVersion: 'run-cad-2.0.0+vc-0.23.0',
      artboard: defaultArtboard,
      layers: createDefaultDrawingLayers(),
      vectorObjects: createCategoryEditableVectorObjects(categoryId, 'back'),
      svgPayload: '',
      layersCount: 4,
      annotations: [],
      updatedAt: nowIso,
    },
  ];

  return {
    sizeSystem,
    pointsOfMeasure,
    materials,
    bomEntries,
    constructionSpecs,
    drawings,
  };
}
