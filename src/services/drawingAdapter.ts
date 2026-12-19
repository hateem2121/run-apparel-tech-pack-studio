import {
  DrawingAnnotation,
  DrawingAnnotationKind,
  DrawingAnnotationSchema,
  DrawingLayer,
  DrawingLeaderStyle,
  DrawingVectorObject,
  ProductCategoryId,
  SeamStitchStyle,
  TechnicalDrawingDoc,
  TechnicalDrawingDocSchema,
  TechPackProject,
  VectorAnchorPoint,
  VectorObjectKind,
} from '../domain/schemas';
import { IDrawingDocumentService } from './contracts';

/**
 * Deterministic FNV-1a / dual-lane hex digest for browser + Node compatibility.
 */
export function computeDrawingContentDigest(payload: string): string {
  let h1 = 0x811c9dc5 ^ payload.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `cad-${hex1}${hex2}`;
}

export function createDefaultDrawingLayers(): DrawingLayer[] {
  return [
    {
      id: 'lyr_silhouette',
      name: '01 · Garment Silhouette & Contour',
      role: 'silhouette_contour',
      visible: true,
      locked: false,
      opacity: 1,
      order: 0,
    },
    {
      id: 'lyr_seams',
      name: '02 · Construction Seams & ISO Stitching',
      role: 'seams_stitching',
      visible: true,
      locked: false,
      opacity: 1,
      order: 1,
    },
    {
      id: 'lyr_trims',
      name: '03 · Trims, Zippers, Hardware & Labels',
      role: 'trims_hardware',
      visible: true,
      locked: false,
      opacity: 1,
      order: 2,
    },
    {
      id: 'lyr_callouts',
      name: '04 · POM / BOM / Construction Callouts',
      role: 'callouts_dimensions',
      visible: true,
      locked: false,
      opacity: 1,
      order: 3,
    },
  ];
}

export interface GarmentComponentPreset {
  key: string;
  name: string;
  category: 'collars_necklines' | 'plackets_zippers' | 'pockets' | 'sleeves_cuffs_hems' | 'hardware_accessories' | 'labels_markers';
  description: string;
  defaultLayerId: string;
  createObjects: (offsetX?: number, offsetY?: number) => DrawingVectorObject[];
}

/**
 * Reusable Apparel & Accessory Technical Component Library (Prompt 04 §6.2 & §10).
 * All components produce editable structured vector objects and are explicitly marked
 * as illustrative technical flat geometry (never factory-graded pattern pieces).
 */
export const GARMENT_COMPONENT_LIBRARY: GarmentComponentPreset[] = [
  {
    key: 'collar_crew_rib',
    name: '1x1 Rib Crew Neckband',
    category: 'collars_necklines',
    description: 'Curved rib-knit crew collar with double-needle coverstitch seam.',
    defaultLayerId: 'lyr_trims',
    createObjects: (ox = 410, oy = 65) => [
      {
        id: `obj_comp_crew_${Date.now()}_1`,
        layerId: 'lyr_trims',
        name: 'Crew Neck Rib Band [Illustrative]',
        kind: 'bezier_path',
        x: ox,
        y: oy,
        width: 180,
        height: 45,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 6,
        closed: true,
        points: [
          { id: 'pt_1', x: ox, y: oy, pointType: 'corner' },
          {
            id: 'pt_2',
            x: ox + 90,
            y: oy + 32,
            handleInX: ox + 45,
            handleInY: oy + 32,
            handleOutX: ox + 135,
            handleOutY: oy + 32,
            pointType: 'smooth',
          },
          { id: 'pt_3', x: ox + 180, y: oy, pointType: 'corner' },
          {
            id: 'pt_4',
            x: ox + 90,
            y: oy + 46,
            handleInX: ox + 140,
            handleInY: oy + 46,
            handleOutX: ox + 40,
            handleOutY: oy + 46,
            pointType: 'smooth',
          },
        ],
        strokeColor: '#1C1917',
        strokeWidth: 2.5,
        seamStyle: 'rib_knit_texture',
        fillColor: '#F5F3EE',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'collar_crew_rib',
      },
    ],
  },
  {
    key: 'placket_quarter_zip',
    name: 'Quarter-Zip Placket & Garage',
    category: 'plackets_zippers',
    description: 'Center-front reverse-coil zipper track with top chin guard / zipper garage.',
    defaultLayerId: 'lyr_trims',
    createObjects: (ox = 492, oy = 72) => [
      {
        id: `obj_comp_qzip_${Date.now()}_1`,
        layerId: 'lyr_trims',
        name: 'Quarter-Zip Placket Welt [Illustrative]',
        kind: 'rect',
        x: ox,
        y: oy,
        width: 16,
        height: 165,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 2,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#1C1917',
        strokeWidth: 2,
        seamStyle: 'single_needle_topstitch',
        fillColor: '#FAF9F5',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'placket_quarter_zip',
      },
      {
        id: `obj_comp_qzip_${Date.now()}_2`,
        layerId: 'lyr_trims',
        name: 'Zipper Teeth Track [Illustrative]',
        kind: 'line',
        x: ox + 8,
        y: oy + 10,
        width: 0,
        height: 150,
        x2: ox + 8,
        y2: oy + 160,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#44403C',
        strokeWidth: 3,
        seamStyle: 'zipper_teeth',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'placket_quarter_zip',
      },
    ],
  },
  {
    key: 'pocket_kangaroo',
    name: 'Front Kangaroo Patch Pocket',
    category: 'pockets',
    description: 'Angled entry lower front kangaroo pocket with bartack stress corners.',
    defaultLayerId: 'lyr_seams',
    createObjects: (ox = 390, oy = 370) => [
      {
        id: `obj_comp_kang_${Date.now()}_1`,
        layerId: 'lyr_seams',
        name: 'Kangaroo Pocket Contour [Illustrative]',
        kind: 'path',
        x: ox,
        y: oy,
        width: 220,
        height: 125,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 6,
        closed: true,
        points: [
          { id: 'kp_1', x: ox + 28, y: oy, pointType: 'corner' },
          { id: 'kp_2', x: ox + 192, y: oy, pointType: 'corner' },
          { id: 'kp_3', x: ox + 220, y: oy + 48, pointType: 'corner' },
          { id: 'kp_4', x: ox + 220, y: oy + 125, pointType: 'corner' },
          { id: 'kp_5', x: ox, y: oy + 125, pointType: 'corner' },
          { id: 'kp_6', x: ox, y: oy + 48, pointType: 'corner' },
        ],
        strokeColor: '#1C1917',
        strokeWidth: 2.2,
        seamStyle: 'double_needle_coverstitch',
        fillColor: '#FFFFFF',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'pocket_kangaroo',
      },
    ],
  },
  {
    key: 'pocket_zip_welt',
    name: 'Bonded Chest Zip Welt Pocket',
    category: 'pockets',
    description: 'Laser-cut / bonded chest welt pocket with bartack ends.',
    defaultLayerId: 'lyr_trims',
    createObjects: (ox = 545, oy = 185) => [
      {
        id: `obj_comp_welt_${Date.now()}_1`,
        layerId: 'lyr_trims',
        name: 'Chest Zip Welt Frame [Illustrative]',
        kind: 'rect',
        x: ox,
        y: oy,
        width: 14,
        height: 110,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 1,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#1C1917',
        strokeWidth: 1.8,
        seamStyle: 'single_needle_topstitch',
        fillColor: '#F3F1EC',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'pocket_zip_welt',
      },
    ],
  },
  {
    key: 'seam_raglan_flatlock',
    name: 'Raglan Sleeve ISO 607 Flatlock Pair',
    category: 'sleeves_cuffs_hems',
    description: 'Symmetrical raglan armhole seams with ISO 607 flatlock stitch indication.',
    defaultLayerId: 'lyr_seams',
    createObjects: (ox = 350, oy = 90) => [
      {
        id: `obj_comp_raglan_l_${Date.now()}`,
        layerId: 'lyr_seams',
        name: 'Left Raglan Seam (ISO 607) [Illustrative]',
        kind: 'bezier_path',
        x: ox,
        y: oy,
        width: 70,
        height: 110,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        closed: false,
        points: [
          { id: 'rl_1', x: ox + 65, y: oy, pointType: 'corner' },
          {
            id: 'rl_2',
            x: ox,
            y: oy + 105,
            handleInX: ox + 35,
            handleInY: oy + 45,
            handleOutX: ox,
            handleOutY: oy + 105,
            pointType: 'smooth',
          },
        ],
        strokeColor: '#9A3412',
        strokeWidth: 2.5,
        seamStyle: 'flatlock_seam',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'seam_raglan_flatlock',
      },
      {
        id: `obj_comp_raglan_r_${Date.now()}_2`,
        layerId: 'lyr_seams',
        name: 'Right Raglan Seam (ISO 607) [Illustrative]',
        kind: 'bezier_path',
        x: ox + 235,
        y: oy,
        width: 70,
        height: 110,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        closed: false,
        points: [
          { id: 'rr_1', x: ox + 235, y: oy, pointType: 'corner' },
          {
            id: 'rr_2',
            x: ox + 300,
            y: oy + 105,
            handleInX: ox + 265,
            handleInY: oy + 45,
            handleOutX: ox + 300,
            handleOutY: oy + 105,
            pointType: 'smooth',
          },
        ],
        strokeColor: '#9A3412',
        strokeWidth: 2.5,
        seamStyle: 'flatlock_seam',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'seam_raglan_flatlock',
      },
    ],
  },
  {
    key: 'cuff_rib_thumbhole',
    name: 'Athletic Rib Cuff with Thumbhole',
    category: 'sleeves_cuffs_hems',
    description: 'Double-layer self/rib sleeve cuff with bartacked thumbhole opening.',
    defaultLayerId: 'lyr_trims',
    createObjects: (ox = 195, oy = 235) => [
      {
        id: `obj_comp_cuff_${Date.now()}`,
        layerId: 'lyr_trims',
        name: 'Rib Cuff + Thumbhole [Illustrative]',
        kind: 'rect',
        x: ox,
        y: oy,
        width: 68,
        height: 28,
        rotation: -32,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 2,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#1C1917',
        strokeWidth: 2.2,
        seamStyle: 'rib_knit_texture',
        fillColor: '#F3F1EC',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'cuff_rib_thumbhole',
      },
    ],
  },
  {
    key: 'hardware_drawcord_cordlock',
    name: 'Shockcord Drawstring & Toggle Lock',
    category: 'hardware_accessories',
    description: 'Elasticated shockcord loop with barrel cordlock and metal eyelets.',
    defaultLayerId: 'lyr_trims',
    createObjects: (ox = 460, oy = 520) => [
      {
        id: `obj_comp_cord_${Date.now()}`,
        layerId: 'lyr_trims',
        name: 'Drawcord + Cordlock Toggle [Illustrative]',
        kind: 'bezier_path',
        x: ox,
        y: oy,
        width: 80,
        height: 45,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        closed: false,
        points: [
          { id: 'dc_1', x: ox, y: oy, pointType: 'corner' },
          {
            id: 'dc_2',
            x: ox + 25,
            y: oy + 38,
            handleInX: ox + 5,
            handleInY: oy + 30,
            handleOutX: ox + 45,
            handleOutY: oy + 30,
            pointType: 'smooth',
          },
          { id: 'dc_3', x: ox + 50, y: oy, pointType: 'corner' },
        ],
        strokeColor: '#1C1917',
        strokeWidth: 2.5,
        seamStyle: 'solid_contour',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'hardware_drawcord_cordlock',
      },
    ],
  },
  {
    key: 'hardware_webbing_buckle',
    name: '25mm Nylon Webbing & Side-Release Buckle',
    category: 'hardware_accessories',
    description: 'Heavy-duty pack/accessory webbing strap with box-X stitch reinforcement.',
    defaultLayerId: 'lyr_trims',
    createObjects: (ox = 440, oy = 280) => [
      {
        id: `obj_comp_buckle_${Date.now()}`,
        layerId: 'lyr_trims',
        name: 'Webbing Strap & Buckle [Illustrative]',
        kind: 'rect',
        x: ox,
        y: oy,
        width: 120,
        height: 28,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 3,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#1C1917',
        strokeWidth: 2.2,
        seamStyle: 'bartack_reinforcement',
        fillColor: '#E7E5E4',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'hardware_webbing_buckle',
      },
    ],
  },
  {
    key: 'label_neck_woven',
    name: 'Main Brand Woven Damask Neck Label',
    category: 'labels_markers',
    description: 'Center-back neck woven label or heat-transfer size/origin stamp.',
    defaultLayerId: 'lyr_trims',
    createObjects: (ox = 472, oy = 84) => [
      {
        id: `obj_comp_lbl_${Date.now()}`,
        layerId: 'lyr_trims',
        name: 'CB Neck Woven Label [Illustrative]',
        kind: 'rect',
        x: ox,
        y: oy,
        width: 56,
        height: 22,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 1,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#1C1917',
        strokeWidth: 1.5,
        seamStyle: 'single_needle_topstitch',
        fillColor: '#FAF9F5',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'label_neck_woven',
      },
    ],
  },
  {
    key: 'marker_grainline_vertical',
    name: 'Vertical Straight-of-Grain Arrow',
    category: 'labels_markers',
    description: 'Standard apparel warp grainline indicator arrow.',
    defaultLayerId: 'lyr_callouts',
    createObjects: (ox = 500, oy = 180) => [
      {
        id: `obj_comp_grain_${Date.now()}`,
        layerId: 'lyr_callouts',
        name: 'Warp Grainline Arrow [Illustrative]',
        kind: 'line',
        x: ox,
        y: oy,
        width: 0,
        height: 240,
        x2: ox,
        y2: oy + 240,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#0F766E',
        strokeWidth: 1.8,
        seamStyle: 'grainline_arrow',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
        componentKey: 'marker_grainline_vertical',
      },
    ],
  },
];

/**
 * Generates category-specific editable vector objects for any viewType across all 11 product categories
 * (Prompt 04 §6.2 & §10).
 */
export function createCategoryEditableVectorObjects(
  categoryId: ProductCategoryId,
  viewType: TechnicalDrawingDoc['viewType']
): DrawingVectorObject[] {
  const objs: DrawingVectorObject[] = [];
  const suffix = `${categoryId}_${viewType}`;

  if (categoryId === 'shorts_trousers_leggings') {
    // Bottoms silhouette (waistband, hip, outseam, inseam, hem)
    objs.push(
      {
        id: `obj_sil_${suffix}`,
        layerId: 'lyr_silhouette',
        name: `${viewType.toUpperCase()} Bottoms Silhouette [Illustrative]`,
        kind: 'path',
        x: 340,
        y: 80,
        width: 320,
        height: 460,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        closed: true,
        points: [
          { id: 'p1', x: 360, y: 80, pointType: 'corner' },
          { id: 'p2', x: 640, y: 80, pointType: 'corner' },
          { id: 'p3', x: 665, y: 530, pointType: 'corner' },
          { id: 'p4', x: 535, y: 530, pointType: 'corner' },
          { id: 'p5', x: 500, y: 245, pointType: 'corner' },
          { id: 'p6', x: 465, y: 530, pointType: 'corner' },
          { id: 'p7', x: 335, y: 530, pointType: 'corner' },
        ],
        strokeColor: '#1C1917',
        strokeWidth: 3.2,
        seamStyle: 'solid_contour',
        fillColor: '#FFFFFF',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_wb_${suffix}`,
        layerId: 'lyr_seams',
        name: 'Elasticated Waistband Seam',
        kind: 'line',
        x: 362,
        y: 122,
        width: 276,
        height: 0,
        x2: 638,
        y2: 122,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#9A3412',
        strokeWidth: 2.2,
        seamStyle: 'double_needle_coverstitch',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_rise_${suffix}`,
        layerId: 'lyr_seams',
        name: 'Center Rise Seam',
        kind: 'line',
        x: 500,
        y: 80,
        width: 0,
        height: 165,
        x2: 500,
        y2: 245,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#1C1917',
        strokeWidth: 2,
        seamStyle: 'flatlock_seam',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      }
    );
    return objs;
  }

  if (categoryId === 'caps_headwear') {
    // 6-Panel Crown + Visor Brim
    objs.push(
      {
        id: `obj_crown_${suffix}`,
        layerId: 'lyr_silhouette',
        name: `${viewType.toUpperCase()} 6-Panel Crown Dome [Illustrative]`,
        kind: 'bezier_path',
        x: 330,
        y: 140,
        width: 340,
        height: 220,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        closed: true,
        points: [
          { id: 'c1', x: 330, y: 360, pointType: 'corner' },
          {
            id: 'c2',
            x: 500,
            y: 140,
            handleInX: 330,
            handleInY: 190,
            handleOutX: 670,
            handleOutY: 190,
            pointType: 'smooth',
          },
          { id: 'c3', x: 670, y: 360, pointType: 'corner' },
        ],
        strokeColor: '#1C1917',
        strokeWidth: 3.2,
        seamStyle: 'solid_contour',
        fillColor: '#FFFFFF',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_brim_${suffix}`,
        layerId: 'lyr_seams',
        name: 'Curved Visor Peak & Multi-Row Stitch',
        kind: 'bezier_path',
        x: 310,
        y: 360,
        width: 380,
        height: 95,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        closed: true,
        points: [
          { id: 'b1', x: 330, y: 360, pointType: 'corner' },
          { id: 'b2', x: 670, y: 360, pointType: 'corner' },
          {
            id: 'b3',
            x: 500,
            y: 450,
            handleInX: 690,
            handleInY: 435,
            handleOutX: 310,
            handleOutY: 435,
            pointType: 'smooth',
          },
        ],
        strokeColor: '#9A3412',
        strokeWidth: 2.2,
        seamStyle: 'single_needle_topstitch',
        fillColor: '#FAF9F5',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      }
    );
    return objs;
  }

  if (categoryId === 'sewn_accessories') {
    objs.push(
      {
        id: `obj_pouch_${suffix}`,
        layerId: 'lyr_silhouette',
        name: `${viewType.toUpperCase()} Sewn Accessory Pouch Body [Illustrative]`,
        kind: 'rect',
        x: 240,
        y: 170,
        width: 520,
        height: 310,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 26,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#1C1917',
        strokeWidth: 3.2,
        seamStyle: 'solid_contour',
        fillColor: '#FFFFFF',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_pouch_zip_${suffix}`,
        layerId: 'lyr_trims',
        name: 'Top Zipper Closure Track',
        kind: 'line',
        x: 265,
        y: 215,
        width: 470,
        height: 0,
        x2: 735,
        y2: 215,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#44403C',
        strokeWidth: 3,
        seamStyle: 'zipper_teeth',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_pouch_hem_${suffix}`,
        layerId: 'lyr_seams',
        name: 'Bottom Gusset Seam',
        kind: 'line',
        x: 265,
        y: 452,
        width: 470,
        height: 0,
        x2: 735,
        y2: 452,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#9A3412',
        strokeWidth: 2,
        seamStyle: 'single_needle_topstitch',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
    );
    return objs;
  }

  if (categoryId === 'bags_packs') {
    // Structured Pack Main Body + Zip Compartment + Top Handle
    objs.push(
      {
        id: `obj_pack_${suffix}`,
        layerId: 'lyr_silhouette',
        name: `${viewType.toUpperCase()} Pack / Backpack Main Body [Illustrative]`,
        kind: 'rect',
        x: 340,
        y: 110,
        width: 320,
        height: 420,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 28,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#1C1917',
        strokeWidth: 3.2,
        seamStyle: 'solid_contour',
        fillColor: '#FFFFFF',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_pack_zip_${suffix}`,
        layerId: 'lyr_trims',
        name: 'Front Organizer Zip Track',
        kind: 'line',
        x: 370,
        y: 250,
        width: 260,
        height: 0,
        x2: 630,
        y2: 250,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#44403C',
        strokeWidth: 3,
        seamStyle: 'zipper_teeth',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_pack_pocket_${suffix}`,
        layerId: 'lyr_seams',
        name: 'Front Utility Pocket Panel',
        kind: 'rect',
        x: 372,
        y: 315,
        width: 256,
        height: 175,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 14,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#9A3412',
        strokeWidth: 2,
        seamStyle: 'single_needle_topstitch',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
    );
    return objs;
  }

  if (categoryId === 'hoodies_sweatshirts' || categoryId === 'jackets_outerwear' || categoryId === 'training_apparel') {
    const isHoodie = categoryId === 'hoodies_sweatshirts';
    const isJacket = categoryId === 'jackets_outerwear';
    objs.push(
      {
        id: `obj_outer_long_${suffix}`,
        layerId: 'lyr_silhouette',
        name: `${viewType.toUpperCase()} ${isHoodie ? 'Hoodie' : isJacket ? 'Outerwear Jacket' : 'Long-Sleeve Training Top'} [Illustrative]`,
        kind: 'path',
        x: 195,
        y: isHoodie ? 48 : 62,
        width: 610,
        height: 500,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 12,
        closed: true,
        points: [
          { id: 'l1', x: 350, y: 112, pointType: 'corner' },
          { id: 'l2', x: 432, y: isHoodie ? 52 : 68, pointType: 'corner' },
          { id: 'l3', x: 568, y: isHoodie ? 52 : 68, pointType: 'corner' },
          { id: 'l4', x: 650, y: 112, pointType: 'corner' },
          { id: 'l5', x: 795, y: 472, pointType: 'corner' },
          { id: 'l6', x: 730, y: 492, pointType: 'corner' },
          { id: 'l7', x: 648, y: 248, pointType: 'corner' },
          { id: 'l8', x: 652, y: 545, pointType: 'corner' },
          { id: 'l9', x: 348, y: 545, pointType: 'corner' },
          { id: 'l10', x: 352, y: 248, pointType: 'corner' },
          { id: 'l11', x: 270, y: 492, pointType: 'corner' },
          { id: 'l12', x: 205, y: 472, pointType: 'corner' },
        ],
        strokeColor: '#1C1917',
        strokeWidth: 3.5,
        seamStyle: 'solid_contour',
        fillColor: '#FFFFFF',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_hem_long_${suffix}`,
        layerId: 'lyr_seams',
        name: isHoodie ? 'Ribbed Waistband Hem Seam' : 'Bottom Hem Stitch Line',
        kind: 'line',
        x: 348,
        y: isHoodie ? 500 : 522,
        width: 304,
        height: 0,
        x2: 652,
        y2: isHoodie ? 500 : 522,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#1C1917',
        strokeWidth: 2,
        seamStyle: 'double_needle_coverstitch',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
    );

    if (viewType === 'front' && isHoodie) {
      objs.push({
        id: `obj_kangaroo_${suffix}`,
        layerId: 'lyr_seams',
        name: 'Front Kangaroo Pocket',
        kind: 'rect',
        x: 392,
        y: 375,
        width: 216,
        height: 118,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 8,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: '#9A3412',
        strokeWidth: 2.2,
        seamStyle: 'single_needle_topstitch',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      });
    } else if (viewType === 'front' && (isJacket || categoryId === 'training_apparel')) {
      objs.push({
        id: `obj_cf_zip_${suffix}`,
        layerId: 'lyr_trims',
        name: isJacket ? 'Full Centre-Front Zipper Track' : '1/4-Zip Placket Track',
        kind: 'line',
        x: 500,
        y: 68,
        width: 0,
        height: isJacket ? 477 : 185,
        x2: 500,
        y2: isJacket ? 545 : 253,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#44403C',
        strokeWidth: 3.5,
        seamStyle: 'zipper_teeth',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      });
    }
    return objs;
  }

  if (categoryId === 'activewear_compression') {
    objs.push(
      {
        id: `obj_comp_${suffix}`,
        layerId: 'lyr_silhouette',
        name: `${viewType.toUpperCase()} Compression Top / Sports Bra Silhouette [Illustrative]`,
        kind: 'path',
        x: 340,
        y: 80,
        width: 320,
        height: 410,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 8,
        closed: true,
        points: [
          { id: 'a1', x: 382, y: 80, pointType: 'corner' },
          { id: 'a2', x: 432, y: 80, pointType: 'corner' },
          { id: 'a3', x: 500, y: viewType === 'front' ? 185 : 130, pointType: 'corner' },
          { id: 'a4', x: 568, y: 80, pointType: 'corner' },
          { id: 'a5', x: 618, y: 80, pointType: 'corner' },
          { id: 'a6', x: 655, y: 240, pointType: 'corner' },
          { id: 'a7', x: 640, y: 490, pointType: 'corner' },
          { id: 'a8', x: 360, y: 490, pointType: 'corner' },
          { id: 'a9', x: 345, y: 240, pointType: 'corner' },
        ],
        strokeColor: '#1C1917',
        strokeWidth: 3.4,
        seamStyle: 'solid_contour',
        fillColor: '#FFFFFF',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
      {
        id: `obj_comp_band_${suffix}`,
        layerId: 'lyr_seams',
        name: 'Underbust Elasticated Support Band',
        kind: 'line',
        x: 360,
        y: 440,
        width: 280,
        height: 0,
        x2: 640,
        y2: 440,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 4,
        points: [],
        closed: false,
        strokeColor: '#9A3412',
        strokeWidth: 2.2,
        seamStyle: 'flatlock_seam',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      },
    );
    return objs;
  }

  // Short-Sleeve Upper-Body Apparel Silhouette (T-Shirts, Polos, Jerseys, Custom)
  objs.push(
    {
      id: `obj_torso_${suffix}`,
      layerId: 'lyr_silhouette',
      name: `${viewType.toUpperCase()} Garment Torso & Sleeve Block [Illustrative]`,
      kind: 'path',
      x: 210,
      y: 65,
      width: 580,
      height: 475,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      radius: 0,
      sides: 12,
      closed: true,
      points: [
        { id: 't1', x: 320, y: 90, pointType: 'corner' },
        { id: 't2', x: 410, y: 65, pointType: 'corner' },
        { id: 't3', x: 590, y: 65, pointType: 'corner' },
        { id: 't4', x: 680, y: 90, pointType: 'corner' },
        { id: 't5', x: 790, y: 220, pointType: 'corner' },
        { id: 't6', x: 720, y: 275, pointType: 'corner' },
        { id: 't7', x: 650, y: 185, pointType: 'corner' },
        { id: 't8', x: 650, y: 540, pointType: 'corner' },
        { id: 't9', x: 350, y: 540, pointType: 'corner' },
        { id: 't10', x: 350, y: 185, pointType: 'corner' },
        { id: 't11', x: 280, y: 275, pointType: 'corner' },
        { id: 't12', x: 210, y: 220, pointType: 'corner' },
      ],
      strokeColor: '#1C1917',
      strokeWidth: 3.5,
      seamStyle: 'solid_contour',
      fillColor: '#FFFFFF',
      opacity: 1,
      visible: true,
      locked: false,
      childIds: [],
    },
    {
      id: `obj_chest_seam_${suffix}`,
      layerId: 'lyr_seams',
      name: 'Chest Yoke / Measurement Reference Seam',
      kind: 'line',
      x: 350,
      y: 220,
      width: 300,
      height: 0,
      x2: 650,
      y2: 220,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      radius: 0,
      sides: 4,
      points: [],
      closed: false,
      strokeColor: '#9A3412',
      strokeWidth: 2.2,
      seamStyle: 'single_needle_topstitch',
      fillColor: 'none',
      opacity: 1,
      visible: true,
      locked: false,
      childIds: [],
    },
    {
      id: `obj_hem_seam_${suffix}`,
      layerId: 'lyr_seams',
      name: 'Bottom Hem Double-Needle Coverstitch (ISO 406)',
      kind: 'line',
      x: 350,
      y: 518,
      width: 300,
      height: 0,
      x2: 650,
      y2: 518,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      radius: 0,
      sides: 4,
      points: [],
      closed: false,
      strokeColor: '#1C1917',
      strokeWidth: 2,
      seamStyle: 'double_needle_coverstitch',
      fillColor: 'none',
      opacity: 1,
      visible: true,
      locked: false,
      childIds: [],
    }
  );

  return objs;
}

/**
 * Converts a `VectorAnchorPoint[]` list into an SVG `<path d="...">` string,
 * supporting both straight polyline segments and cubic Bézier control handles.
 */
export function buildSvgPathFromAnchorPoints(
  points: VectorAnchorPoint[],
  closed: boolean
): string {
  if (points.length === 0) return '';
  const first = points[0];
  const parts: string[] = [`M ${roundCoord(first.x)} ${roundCoord(first.y)}`];

  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const hasOut = prev.handleOutX !== undefined && prev.handleOutY !== undefined;
    const hasIn = curr.handleInX !== undefined && curr.handleInY !== undefined;

    if (hasOut || hasIn) {
      const c1x = prev.handleOutX ?? prev.x;
      const c1y = prev.handleOutY ?? prev.y;
      const c2x = curr.handleInX ?? curr.x;
      const c2y = curr.handleInY ?? curr.y;
      parts.push(
        `C ${roundCoord(c1x)} ${roundCoord(c1y)}, ${roundCoord(c2x)} ${roundCoord(c2y)}, ${roundCoord(curr.x)} ${roundCoord(curr.y)}`
      );
    } else {
      parts.push(`L ${roundCoord(curr.x)} ${roundCoord(curr.y)}`);
    }
  }

  if (closed && points.length > 2) {
    const last = points[points.length - 1];
    const hasOut = last.handleOutX !== undefined && last.handleOutY !== undefined;
    const hasIn = first.handleInX !== undefined && first.handleInY !== undefined;
    if (hasOut || hasIn) {
      const c1x = last.handleOutX ?? last.x;
      const c1y = last.handleOutY ?? last.y;
      const c2x = first.handleInX ?? first.x;
      const c2y = first.handleInY ?? first.y;
      parts.push(
        `C ${roundCoord(c1x)} ${roundCoord(c1y)}, ${roundCoord(c2x)} ${roundCoord(c2y)}, ${roundCoord(first.x)} ${roundCoord(first.y)}`
      );
    }
    parts.push('Z');
  }

  return parts.join(' ');
}

function roundCoord(n: number): number {
  return Math.round(n * 100) / 100;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function getSeamDashArray(seamStyle: SeamStitchStyle): string | undefined {
  switch (seamStyle) {
    case 'single_needle_topstitch':
      return '7,5';
    case 'double_needle_coverstitch':
      return '8,4';
    case 'flatlock_seam':
      return '4,3,1,3';
    case 'overlock_edge':
      return '3,3';
    case 'bartack_reinforcement':
      return '2,1.5';
    case 'zipper_teeth':
      return '3,2';
    case 'rib_knit_texture':
      return '1.5,3';
    case 'construction_guide':
      return '4,4';
    case 'grainline_arrow':
    case 'solid_contour':
    default:
      return undefined;
  }
}

function hasPreservedVectorCraftSvg(doc: TechnicalDrawingDoc): boolean {
  return doc.engineAdapter === 'vectorcraft_wasm_v023' && /<svg[\s>]/i.test(doc.svgPayload);
}

function extractSerializedSvg(serialized: Record<string, unknown>): string {
  const base64 = typeof serialized.dataBase64 === 'string' ? serialized.dataBase64 : '';
  return typeof serialized.text === 'string'
    ? serialized.text
    : base64
      ? new TextDecoder().decode(Uint8Array.from(atob(base64), character => character.charCodeAt(0)))
      : '';
}

/**
 * Ensures any legacy `TechnicalDrawingDoc` (e.g., from Milestone 1-3 starter projects)
 * is hydrated with structured layers and editable vector objects without losing its existing
 * annotations or title.
 */
export function ensureHydratedDrawingDoc(
  doc: TechnicalDrawingDoc,
  categoryId: ProductCategoryId = 'training_apparel'
): TechnicalDrawingDoc {
  const layers =
    doc.layers && doc.layers.length > 0 ? doc.layers : createDefaultDrawingLayers();
  const vectorObjects =
    doc.vectorObjects && doc.vectorObjects.length > 0
      ? doc.vectorObjects
      : createCategoryEditableVectorObjects(categoryId, doc.viewType);

  const artboard = doc.artboard ?? {
    width: 1000,
    height: 620,
    units: 'px' as const,
    gridSize: 20,
    showGrid: true,
    snapToGrid: true,
    showCenterGuide: true,
    illustrativeDisclaimer:
      'Illustrative 2D Technical Flat — Visual canvas coordinates are not graded production patterns.',
  };

  const normalizedAnnotations = doc.annotations.map((ann, idx) => ({
    ...ann,
    annotationKind: ann.annotationKind ?? (ann.linkedBomId ? 'callout_bom' : ann.linkedConstructionId ? 'callout_construction' : 'callout_pom'),
    badgeNumber: ann.badgeNumber ?? idx + 1,
    leaderStyle: ann.leaderStyle ?? 'elbow_arrow',
    visualCanvasDistancePx:
      ann.visualCanvasDistancePx ??
      roundCoord(Math.hypot(ann.targetX - ann.anchorX, ann.targetY - ann.anchorY)),
    notes: ann.notes ?? '',
  }));

  const hydrated: TechnicalDrawingDoc = {
    ...doc,
    engineVersion: doc.engineVersion || 'run-cad-2.0.0+vc-0.23.0',
    artboard,
    layers,
    vectorObjects,
    layersCount: Math.max(1, layers.length),
    annotations: normalizedAnnotations,
  };

  const preserveVectorCraftSvg = hasPreservedVectorCraftSvg(hydrated);
  const resolvedSvg = preserveVectorCraftSvg ? hydrated.svgPayload : compileDrawingToSvg(hydrated);
  return {
    ...hydrated,
    svgPayload: resolvedSvg,
    contentSha256: computeDrawingContentDigest(
      JSON.stringify({
        layers: hydrated.layers,
        vectorObjects: hydrated.vectorObjects,
        annotations: hydrated.annotations,
        ...(preserveVectorCraftSvg ? { svgPayload: resolvedSvg } : {}),
      })
    ),
  };
}

/**
 * Compiles a structured `TechnicalDrawingDoc` into clean, deterministic, self-contained SVG XML
 * for preview, print/PDF export, and standalone SVG download (Prompt 04 §14).
 */
export function compileDrawingToSvg(
  doc: TechnicalDrawingDoc,
  options?: { includeCalloutOverlays?: boolean; includeGrid?: boolean }
): string {
  const width = doc.artboard?.width || 1000;
  const height = doc.artboard?.height || 620;
  const showCenter = doc.artboard?.showCenterGuide ?? true;
  const includeCallouts = options?.includeCalloutOverlays ?? false;

  const sortedLayers = [...(doc.layers.length > 0 ? doc.layers : createDefaultDrawingLayers())].sort(
    (a, b) => a.order - b.order
  );

  const layerGroupsSvg: string[] = [];

  for (const layer of sortedLayers) {
    if (!layer.visible) continue;
    const layerObjs = doc.vectorObjects.filter((o) => o.layerId === layer.id && o.visible);
    if (layerObjs.length === 0) continue;

    const objStrings: string[] = [];
    for (const obj of layerObjs) {
      const dash = getSeamDashArray(obj.seamStyle);
      const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
      const opacityAttr = obj.opacity < 1 ? ` opacity="${roundCoord(obj.opacity)}"` : '';
      const cx = roundCoord(obj.x + obj.width / 2);
      const cy = roundCoord(obj.y + obj.height / 2);
      const transforms: string[] = [];
      if (obj.rotation !== 0) {
        transforms.push(`rotate(${roundCoord(obj.rotation)} ${cx} ${cy})`);
      }
      if (obj.flipX || obj.flipY || obj.scaleX !== 1 || obj.scaleY !== 1) {
        const sx = (obj.flipX ? -1 : 1) * (obj.scaleX || 1);
        const sy = (obj.flipY ? -1 : 1) * (obj.scaleY || 1);
        transforms.push(
          `translate(${cx} ${cy}) scale(${roundCoord(sx)} ${roundCoord(sy)}) translate(${-cx} ${-cy})`
        );
      }
      const transformAttr = transforms.length > 0 ? ` transform="${transforms.join(' ')}"` : '';

      if (obj.kind === 'rect') {
        objStrings.push(
          `    <rect id="${escapeXml(obj.id)}" data-name="${escapeXml(obj.name)}" x="${roundCoord(obj.x)}" y="${roundCoord(obj.y)}" width="${roundCoord(Math.max(1, obj.width))}" height="${roundCoord(Math.max(1, obj.height))}" rx="${roundCoord(obj.radius || 0)}" fill="${escapeXml(obj.fillColor)}" stroke="${escapeXml(obj.strokeColor)}" stroke-width="${roundCoord(obj.strokeWidth)}"${dashAttr}${opacityAttr}${transformAttr}/>`
        );
      } else if (obj.kind === 'ellipse') {
        const rx = roundCoord(Math.max(1, obj.width / 2));
        const ry = roundCoord(Math.max(1, obj.height / 2));
        objStrings.push(
          `    <ellipse id="${escapeXml(obj.id)}" data-name="${escapeXml(obj.name)}" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${escapeXml(obj.fillColor)}" stroke="${escapeXml(obj.strokeColor)}" stroke-width="${roundCoord(obj.strokeWidth)}"${dashAttr}${opacityAttr}${transformAttr}/>`
        );
      } else if (obj.kind === 'line') {
        const x2 = obj.x2 !== undefined ? obj.x2 : obj.x + obj.width;
        const y2 = obj.y2 !== undefined ? obj.y2 : obj.y + obj.height;
        const markerAttr =
          obj.seamStyle === 'grainline_arrow'
            ? ' marker-start="url(#cad-arrow)" marker-end="url(#cad-arrow)"'
            : '';
        objStrings.push(
          `    <line id="${escapeXml(obj.id)}" data-name="${escapeXml(obj.name)}" x1="${roundCoord(obj.x)}" y1="${roundCoord(obj.y)}" x2="${roundCoord(x2)}" y2="${roundCoord(y2)}" stroke="${escapeXml(obj.strokeColor)}" stroke-width="${roundCoord(obj.strokeWidth)}"${dashAttr}${markerAttr}${opacityAttr}${transformAttr}/>`
        );
        if (obj.seamStyle === 'double_needle_coverstitch') {
          objStrings.push(
            `    <line x1="${roundCoord(obj.x)}" y1="${roundCoord(obj.y + 4)}" x2="${roundCoord(x2)}" y2="${roundCoord(y2 + 4)}" stroke="${escapeXml(obj.strokeColor)}" stroke-width="${roundCoord(Math.max(1, obj.strokeWidth * 0.75))}" stroke-dasharray="8,4"${opacityAttr}${transformAttr}/>`
          );
        }
      } else if (obj.kind === 'polygon') {
        const sides = Math.max(3, Math.min(24, obj.sides || 6));
        const r = Math.max(4, Math.min(obj.width, obj.height) / 2);
        const pts: string[] = [];
        for (let i = 0; i < sides; i++) {
          const angle = (i * 2 * Math.PI) / sides - Math.PI / 2;
          pts.push(`${roundCoord(cx + r * Math.cos(angle))},${roundCoord(cy + r * Math.sin(angle))}`);
        }
        objStrings.push(
          `    <polygon id="${escapeXml(obj.id)}" data-name="${escapeXml(obj.name)}" points="${pts.join(' ')}" fill="${escapeXml(obj.fillColor)}" stroke="${escapeXml(obj.strokeColor)}" stroke-width="${roundCoord(obj.strokeWidth)}"${dashAttr}${opacityAttr}${transformAttr}/>`
        );
      } else if (obj.kind === 'path' || obj.kind === 'bezier_path' || obj.kind === 'garment_component') {
        const pathD =
          obj.points && obj.points.length > 0
            ? buildSvgPathFromAnchorPoints(obj.points, obj.closed)
            : obj.svgPathD || '';
        if (pathD) {
          objStrings.push(
            `    <path id="${escapeXml(obj.id)}" data-name="${escapeXml(obj.name)}" d="${escapeXml(pathD)}" fill="${escapeXml(obj.fillColor)}" stroke="${escapeXml(obj.strokeColor)}" stroke-width="${roundCoord(obj.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"${dashAttr}${opacityAttr}${transformAttr}/>`
          );
        }
      } else if (obj.kind === 'text' && obj.textValue) {
        objStrings.push(
          `    <text id="${escapeXml(obj.id)}" x="${roundCoord(obj.x)}" y="${roundCoord(obj.y)}" fill="${escapeXml(obj.strokeColor)}" font-family="IBM Plex Mono, monospace" font-size="${roundCoord(obj.fontSize || 12)}" font-weight="600"${opacityAttr}${transformAttr}>${escapeXml(obj.textValue)}</text>`
        );
      }
    }

    layerGroupsSvg.push(
      `  <g id="${escapeXml(layer.id)}" data-layer-name="${escapeXml(layer.name)}" opacity="${roundCoord(layer.opacity)}">\n${objStrings.join('\n')}\n  </g>`
    );
  }

  let calloutSvg = '';
  if (includeCallouts && doc.annotations.length > 0) {
    const calloutItems = doc.annotations.map((ann, idx) => {
      const badge = ann.badgeNumber ?? idx + 1;
      const color = ann.linkedPomId
        ? '#9A3412'
        : ann.linkedBomId
          ? '#0F766E'
          : ann.linkedConstructionId
            ? '#1D4ED8'
            : '#57534E';
      return [
        `    <g id="${escapeXml(ann.id)}" data-annotation-kind="${escapeXml(ann.annotationKind || 'callout_pom')}">`,
        `      <line x1="${roundCoord(ann.anchorX)}" y1="${roundCoord(ann.anchorY)}" x2="${roundCoord(ann.targetX)}" y2="${roundCoord(ann.targetY)}" stroke="${color}" stroke-width="1.75" marker-start="url(#cad-arrow)"/>`,
        `      <circle cx="${roundCoord(ann.anchorX)}" cy="${roundCoord(ann.anchorY)}" r="3.5" fill="${color}"/>`,
        `      <rect x="${roundCoord(ann.targetX - 12)}" y="${roundCoord(ann.targetY - 10)}" width="${Math.max(28, ann.label.length * 6.5 + 24)}" height="20" rx="2" fill="${color}" stroke="#1C1917" stroke-width="1"/>`,
        `      <text x="${roundCoord(ann.targetX - 6)}" y="${roundCoord(ann.targetY + 4)}" fill="#FFFFFF" font-family="IBM Plex Mono, monospace" font-size="10" font-weight="700">#${badge} ${escapeXml(ann.label)}</text>`,
        `    </g>`,
      ].join('\n');
    });
    calloutSvg = `\n  <g id="lyr_exported_callouts" data-layer-name="Exported Specification Callouts">\n${calloutItems.join('\n')}\n  </g>`;
  }

  const centerLineSvg = showCenter
    ? `\n  <line x1="${roundCoord(width / 2)}" y1="24" x2="${roundCoord(width / 2)}" y2="${height - 24}" stroke="#D6D3CD" stroke-width="1" stroke-dasharray="5,5"/>`
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" data-run-cad-version="${escapeXml(doc.engineVersion || 'run-cad-2.0.0+vc-0.23.0')}" data-view-type="${escapeXml(doc.viewType)}">`,
    `  <defs>`,
    `    <marker id="cad-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">`,
    `      <path d="M 0 1 L 10 5 L 0 9 z" fill="#1C1917"/>`,
    `    </marker>`,
    `  </defs>`,
    `  <rect width="${width}" height="${height}" fill="#FAF9F5"/>${centerLineSvg}`,
    layerGroupsSvg.join('\n'),
    calloutSvg,
    `</svg>`,
  ].join('\n');
}

// ============================================================================
// BIDIRECTIONAL SPECIFICATION LINKING & BROKEN-LINK INTEGRITY ENGINE (§8 & §9)
// ============================================================================

export type DrawingLinkIssueKind =
  | 'orphaned_pom_link'
  | 'orphaned_bom_link'
  | 'orphaned_construction_link'
  | 'detached_vector_object'
  | 'duplicate_annotation_id'
  | 'unlinked_callout'
  | 'asymmetric_pom_backlink';

export interface DrawingLinkIntegrityIssue {
  id: string;
  severity: 'error' | 'warning';
  kind: DrawingLinkIssueKind;
  drawingId: string;
  drawingTitle: string;
  annotationId: string;
  annotationLabel: string;
  brokenTargetId?: string;
  description: string;
  suggestedResolution: string;
}

export const drawingSpecificationLinkFields = {
  pom: { field: 'linkedPomId', kind: 'callout_pom' },
  bom: { field: 'linkedBomId', kind: 'callout_bom' },
  construction: { field: 'linkedConstructionId', kind: 'callout_construction' },
} as const;

export type DrawingSpecificationLink = keyof typeof drawingSpecificationLinkFields;

export function changeAnnotationSpecificationLink(
  annotation: DrawingAnnotation,
  type: DrawingSpecificationLink,
  id?: string,
): DrawingAnnotation {
  const { field, kind } = drawingSpecificationLinkFields[type];
  const next = { ...annotation, [field]: id };
  if (annotation.annotationKind === 'dimension_line' || annotation.annotationKind === 'detail_marker') return next;
  const links = Object.values(drawingSpecificationLinkFields);
  const remaining = links.find(link => next[link.field]);
  const keepKind = annotation.annotationKind === 'text_note' ||
    links.some(link => link.kind === annotation.annotationKind && next[link.field]);
  return {
    ...next,
    annotationKind: id ? kind : keepKind ? annotation.annotationKind : remaining?.kind ?? 'text_note',
  };
}

/**
 * Inspects all drawings in a `TechPackProject` for broken, orphaned, duplicate,
 * detached, or asymmetric POM / BOM / Construction specification links (Prompt 04 §8 & §9).
 */
export function inspectProjectDrawingLinks(
  project: TechPackProject
): DrawingLinkIntegrityIssue[] {
  const issues: DrawingLinkIntegrityIssue[] = [];
  const validPoms = new Map(project.pointsOfMeasure.map((p) => [p.id, p]));
  const validBoms = new Map(project.bomEntries.map((b) => [b.id, b]));
  const validConstructions = new Map(project.constructionSpecs.map((c) => [c.id, c]));
  const seenAnnotationIds = new Set<string>();
  const allExistingAnnotationIds = new Set<string>();

  for (const drw of project.drawings) {
    const objectIds = new Set((drw.vectorObjects ?? []).map((o) => o.id));

    for (const ann of drw.annotations) {
      allExistingAnnotationIds.add(ann.id);

      if (seenAnnotationIds.has(ann.id)) {
        issues.push({
          id: `lnk_dup_${ann.id}`,
          severity: 'error',
          kind: 'duplicate_annotation_id',
          drawingId: drw.id,
          drawingTitle: drw.title,
          annotationId: ann.id,
          annotationLabel: ann.label,
          description: `Duplicate annotation ID "${ann.id}" detected on drawing "${drw.title}".`,
          suggestedResolution: 'Regenerate a unique annotation ID or remove the duplicate callout.',
        });
      }
      seenAnnotationIds.add(ann.id);

      const hasAnyLink = Boolean(
        ann.linkedPomId || ann.linkedBomId || ann.linkedConstructionId
      );
      if (!hasAnyLink && ann.annotationKind !== 'text_note') {
        issues.push({
          id: `lnk_unlinked_${ann.id}`,
          severity: 'warning',
          kind: 'unlinked_callout',
          drawingId: drw.id,
          drawingTitle: drw.title,
          annotationId: ann.id,
          annotationLabel: ann.label,
          description: `Callout "${ann.label}" is not linked to any POM, BOM component, or Construction operation.`,
          suggestedResolution: 'Link the callout to a POM, BOM entry, or Construction spec, or mark it as a general Text Note.',
        });
      }

      if (ann.linkedPomId && !validPoms.has(ann.linkedPomId)) {
        issues.push({
          id: `lnk_pom_${ann.id}`,
          severity: 'error',
          kind: 'orphaned_pom_link',
          drawingId: drw.id,
          drawingTitle: drw.title,
          annotationId: ann.id,
          annotationLabel: ann.label,
          brokenTargetId: ann.linkedPomId,
          description: `Callout "${ann.label}" references deleted or non-existent POM ID "${ann.linkedPomId}".`,
          suggestedResolution: 'Relink to an active Point of Measure or convert to an unlinked note.',
        });
      } else if (ann.linkedPomId) {
        const targetPom = validPoms.get(ann.linkedPomId)!;
        if (!targetPom.linkedDrawingAnnotationIds.includes(ann.id)) {
          issues.push({
            id: `lnk_asym_${ann.id}`,
            severity: 'warning',
            kind: 'asymmetric_pom_backlink',
            drawingId: drw.id,
            drawingTitle: drw.title,
            annotationId: ann.id,
            annotationLabel: ann.label,
            brokenTargetId: ann.linkedPomId,
            description: `Callout "${ann.label}" links to ${targetPom.pomCode}, but ${targetPom.pomCode}.linkedDrawingAnnotationIds is missing backlink "${ann.id}".`,
            suggestedResolution: 'Synchronize bidirectional POM backlinks.',
          });
        }
      }

      if (ann.linkedBomId && !validBoms.has(ann.linkedBomId)) {
        issues.push({
          id: `lnk_bom_${ann.id}`,
          severity: 'error',
          kind: 'orphaned_bom_link',
          drawingId: drw.id,
          drawingTitle: drw.title,
          annotationId: ann.id,
          annotationLabel: ann.label,
          brokenTargetId: ann.linkedBomId,
          description: `Callout "${ann.label}" references deleted or non-existent BOM ID "${ann.linkedBomId}".`,
          suggestedResolution: 'Relink to an active BOM entry or convert to an unlinked note.',
        });
      }

      if (ann.linkedConstructionId && !validConstructions.has(ann.linkedConstructionId)) {
        issues.push({
          id: `lnk_con_${ann.id}`,
          severity: 'error',
          kind: 'orphaned_construction_link',
          drawingId: drw.id,
          drawingTitle: drw.title,
          annotationId: ann.id,
          annotationLabel: ann.label,
          brokenTargetId: ann.linkedConstructionId,
          description: `Callout "${ann.label}" references deleted or non-existent Construction ID "${ann.linkedConstructionId}".`,
          suggestedResolution: 'Relink to an active Construction operation or convert to an unlinked note.',
        });
      }

      if (ann.attachedObjectId && objectIds.size > 0 && !objectIds.has(ann.attachedObjectId)) {
        issues.push({
          id: `lnk_obj_${ann.id}`,
          severity: 'warning',
          kind: 'detached_vector_object',
          drawingId: drw.id,
          drawingTitle: drw.title,
          annotationId: ann.id,
          annotationLabel: ann.label,
          brokenTargetId: ann.attachedObjectId,
          description: `Callout "${ann.label}" was attached to vector element "${ann.attachedObjectId}" which has been deleted.`,
          suggestedResolution: 'Attach to an existing vector element or keep as coordinate-anchored callout.',
        });
      }
    }
  }

  // Also check if any POM has dangling linkedDrawingAnnotationIds
  for (const pom of project.pointsOfMeasure) {
    for (const annId of pom.linkedDrawingAnnotationIds) {
      if (!allExistingAnnotationIds.has(annId)) {
        issues.push({
          id: `lnk_pom_dangling_${pom.id}_${annId}`,
          severity: 'warning',
          kind: 'asymmetric_pom_backlink',
          drawingId: project.drawings[0]?.id || 'none',
          drawingTitle: project.drawings[0]?.title || 'Drawing',
          annotationId: annId,
          annotationLabel: `${pom.pomCode} backlink`,
          brokenTargetId: pom.id,
          description: `POM "${pom.pomCode}" retains dangling reference to deleted annotation "${annId}".`,
          suggestedResolution: 'Synchronize bidirectional POM backlinks.',
        });
      }
    }
  }

  return issues;
}

export type BrokenLinkResolutionCommand =
  | { action: 'relink_pom'; targetPomId: string }
  | { action: 'relink_bom'; targetBomId: string }
  | { action: 'relink_construction'; targetConstructionId: string }
  | { action: 'convert_to_unlinked_note' }
  | { action: 'delete_annotation' }
  | { action: 'clear_detached_object' }
  | { action: 'sync_bidirectional_backlinks' };

/**
 * Explicitly resolves a broken or unlinked drawing annotation without silently reassigning
 * unrelated specifications or altering manufacturing POM measurements (Prompt 04 §8 & §9).
 */
export function resolveBrokenDrawingLink(
  project: TechPackProject,
  drawingId: string,
  annotationId: string,
  resolution: BrokenLinkResolutionCommand,
  nowIso = new Date().toISOString()
): TechPackProject {
  const nextDrawings = project.drawings.map((drw) => {
    if (drw.id !== drawingId && resolution.action !== 'sync_bidirectional_backlinks') {
      return drw;
    }
    const filteredAnnotations =
      resolution.action === 'delete_annotation'
        ? drw.annotations.filter((ann) => ann.id !== annotationId)
        : drw.annotations;

    const nextAnnotations = filteredAnnotations.map((ann) => {
      if (ann.id !== annotationId) return ann;
      if (resolution.action === 'relink_pom') {
        return {
          ...ann,
          annotationKind: 'callout_pom' as const,
          linkedPomId: resolution.targetPomId || undefined,
          linkedBomId: undefined,
          linkedConstructionId: undefined,
        };
      }
      if (resolution.action === 'relink_bom') {
        return {
          ...ann,
          annotationKind: 'callout_bom' as const,
          linkedPomId: undefined,
          linkedBomId: resolution.targetBomId || undefined,
          linkedConstructionId: undefined,
        };
      }
      if (resolution.action === 'relink_construction') {
        return {
          ...ann,
          annotationKind: 'callout_construction' as const,
          linkedPomId: undefined,
          linkedBomId: undefined,
          linkedConstructionId: resolution.targetConstructionId || undefined,
        };
      }
      if (resolution.action === 'convert_to_unlinked_note') {
        return {
          ...ann,
          annotationKind: 'text_note' as const,
          linkedPomId: undefined,
          linkedBomId: undefined,
          linkedConstructionId: undefined,
        };
      }
      if (resolution.action === 'clear_detached_object') {
        return {
          ...ann,
          attachedObjectId: undefined,
        };
      }
      return ann;
    });

    return ensureHydratedDrawingDoc(
      {
        ...drw,
        annotations: nextAnnotations,
        updatedAt: nowIso,
      },
      project.style.categoryId
    );
  });

  // Recompute exact bidirectional POM backlinks from all active annotations across all drawings
  const pomToAnnotationIds = new Map<string, string[]>();
  for (const drw of nextDrawings) {
    for (const ann of drw.annotations) {
      if (ann.linkedPomId) {
        const list = pomToAnnotationIds.get(ann.linkedPomId) ?? [];
        if (!list.includes(ann.id)) {
          list.push(ann.id);
        }
        pomToAnnotationIds.set(ann.linkedPomId, list);
      }
    }
  }

  const nextPoms = project.pointsOfMeasure.map((pom) => ({
    ...pom,
    // Notice: baseSizeValue and gradedValues are NEVER modified by drawing link operations!
    linkedDrawingAnnotationIds: pomToAnnotationIds.get(pom.id) ?? [],
  }));

  return {
    ...project,
    drawings: nextDrawings,
    pointsOfMeasure: nextPoms,
    updatedAt: nowIso,
  };
}

// ============================================================================
// UNDO / REDO HISTORY STACK & VECTOR CAD OPERATIONS (§6 & §7)
// ============================================================================

export class DrawingHistoryStack {
  private past: TechnicalDrawingDoc[] = [];
  private future: TechnicalDrawingDoc[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 50) {
    this.maxDepth = maxDepth;
  }

  recordBeforeMutation(current: TechnicalDrawingDoc): void {
    const clone: TechnicalDrawingDoc = JSON.parse(JSON.stringify(current));
    this.past.push(clone);
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.future = [];
  }

  undo(current: TechnicalDrawingDoc): TechnicalDrawingDoc | null {
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push(JSON.parse(JSON.stringify(current)));
    return previous;
  }

  redo(current: TechnicalDrawingDoc): TechnicalDrawingDoc | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(JSON.parse(JSON.stringify(current)));
    return next;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }
}

export function snapCoordinateToGrid(
  value: number,
  gridSize: number,
  snapEnabled: boolean
): number {
  if (!snapEnabled || gridSize <= 1) return roundCoord(value);
  return Math.round(value / gridSize) * gridSize;
}

/**
 * Pure Vector CAD Manipulation Functions (Unit-Testable without DOM)
 */
export const vectorCadOperations = {
  addVectorShape(
    doc: TechnicalDrawingDoc,
    input: {
      kind: VectorObjectKind;
      name: string;
      layerId?: string;
      x: number;
      y: number;
      width: number;
      height: number;
      x2?: number;
      y2?: number;
      radius?: number;
      sides?: number;
      seamStyle?: SeamStitchStyle;
      strokeColor?: string;
      strokeWidth?: number;
      fillColor?: string;
      points?: VectorAnchorPoint[];
      closed?: boolean;
      textValue?: string;
    },
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const hydrated = ensureHydratedDrawingDoc(doc);
    const newObj: DrawingVectorObject = {
      id: `obj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      layerId: input.layerId || 'lyr_seams',
      name: input.name,
      kind: input.kind,
      x: roundCoord(input.x),
      y: roundCoord(input.y),
      width: roundCoord(input.width),
      height: roundCoord(input.height),
      x2: input.x2 !== undefined ? roundCoord(input.x2) : undefined,
      y2: input.y2 !== undefined ? roundCoord(input.y2) : undefined,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      radius: input.radius ?? 0,
      sides: input.sides ?? 6,
      points: input.points ?? [],
      closed: input.closed ?? (input.kind === 'rect' || input.kind === 'ellipse' || input.kind === 'polygon'),
      strokeColor: input.strokeColor ?? '#1C1917',
      strokeWidth: input.strokeWidth ?? 2.5,
      seamStyle: input.seamStyle ?? 'solid_contour',
      fillColor: input.fillColor ?? 'none',
      opacity: 1,
      visible: true,
      locked: false,
      childIds: [],
      textValue: input.textValue,
      fontSize: 13,
    };

    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: [...hydrated.vectorObjects, newObj],
      updatedAt: nowIso,
    });
  },

  insertComponentPreset(
    doc: TechnicalDrawingDoc,
    componentKey: string,
    offsetX?: number,
    offsetY?: number,
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const preset = GARMENT_COMPONENT_LIBRARY.find((c) => c.key === componentKey);
    if (!preset) {
      throw new Error(`Unknown garment component preset "${componentKey}".`);
    }
    const hydrated = ensureHydratedDrawingDoc(doc);
    const created = preset.createObjects(offsetX, offsetY);
    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: [...hydrated.vectorObjects, ...created],
      updatedAt: nowIso,
    });
  },

  updateAnchorPoint(
    doc: TechnicalDrawingDoc,
    objectId: string,
    pointId: string,
    patch: Partial<Pick<VectorAnchorPoint, 'x' | 'y' | 'handleInX' | 'handleInY' | 'handleOutX' | 'handleOutY' | 'pointType'>>,
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const hydrated = ensureHydratedDrawingDoc(doc);
    const nextObjects = hydrated.vectorObjects.map((obj) => {
      if (obj.id !== objectId || obj.locked) return obj;
      const nextPoints = obj.points.map((pt) =>
        pt.id === pointId
          ? {
              ...pt,
              ...patch,
              x: patch.x !== undefined ? roundCoord(patch.x) : pt.x,
              y: patch.y !== undefined ? roundCoord(patch.y) : pt.y,
            }
          : pt
      );
      return {
        ...obj,
        points: nextPoints,
      };
    });

    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: nextObjects,
      updatedAt: nowIso,
    });
  },

  transformObjects(
    doc: TechnicalDrawingDoc,
    objectIds: string[],
    transform: {
      dx?: number;
      dy?: number;
      scaleFactorX?: number;
      scaleFactorY?: number;
      rotationDeltaDeg?: number;
      setRotationDeg?: number;
      flipX?: boolean;
      flipY?: boolean;
    },
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const idSet = new Set(objectIds);
    const hydrated = ensureHydratedDrawingDoc(doc);
    const dx = transform.dx ?? 0;
    const dy = transform.dy ?? 0;

    const nextObjects = hydrated.vectorObjects.map((obj) => {
      if (!idSet.has(obj.id) || obj.locked) return obj;
      const nextPoints = obj.points.map((pt) => ({
        ...pt,
        x: roundCoord(pt.x + dx),
        y: roundCoord(pt.y + dy),
        handleInX: pt.handleInX !== undefined ? roundCoord(pt.handleInX + dx) : undefined,
        handleInY: pt.handleInY !== undefined ? roundCoord(pt.handleInY + dy) : undefined,
        handleOutX: pt.handleOutX !== undefined ? roundCoord(pt.handleOutX + dx) : undefined,
        handleOutY: pt.handleOutY !== undefined ? roundCoord(pt.handleOutY + dy) : undefined,
      }));

      return {
        ...obj,
        x: roundCoord(obj.x + dx),
        y: roundCoord(obj.y + dy),
        x2: obj.x2 !== undefined ? roundCoord(obj.x2 + dx) : undefined,
        y2: obj.y2 !== undefined ? roundCoord(obj.y2 + dy) : undefined,
        width:
          transform.scaleFactorX !== undefined
            ? roundCoord(Math.max(2, obj.width * transform.scaleFactorX))
            : obj.width,
        height:
          transform.scaleFactorY !== undefined
            ? roundCoord(Math.max(2, obj.height * transform.scaleFactorY))
            : obj.height,
        rotation:
          transform.setRotationDeg !== undefined
            ? roundCoord(transform.setRotationDeg)
            : roundCoord(obj.rotation + (transform.rotationDeltaDeg ?? 0)),
        flipX: transform.flipX !== undefined ? transform.flipX : obj.flipX,
        flipY: transform.flipY !== undefined ? transform.flipY : obj.flipY,
        points: nextPoints,
      };
    });

    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: nextObjects,
      updatedAt: nowIso,
    });
  },

  resizeObject(
    doc: TechnicalDrawingDoc,
    objectId: string,
    bounds: {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      x2?: number;
      y2?: number;
    },
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const MIN_SIZE = 4;
    const hydrated = ensureHydratedDrawingDoc(doc);
    let changed = false;

    const nextObjects = hydrated.vectorObjects.map((obj) => {
      if (obj.id !== objectId || obj.locked) return obj;

      if (obj.kind === 'line') {
        const nextX1 = bounds.x !== undefined ? roundCoord(bounds.x) : obj.x;
        const nextY1 = bounds.y !== undefined ? roundCoord(bounds.y) : obj.y;
        const nextX2 =
          bounds.x2 !== undefined ? roundCoord(bounds.x2) : (obj.x2 ?? roundCoord(obj.x + obj.width));
        const nextY2 =
          bounds.y2 !== undefined ? roundCoord(bounds.y2) : (obj.y2 ?? roundCoord(obj.y + obj.height));
        if (Math.hypot(nextX2 - nextX1, nextY2 - nextY1) < MIN_SIZE) {
          return obj;
        }
        changed = true;
        return {
          ...obj,
          x: nextX1,
          y: nextY1,
          x2: nextX2,
          y2: nextY2,
          width: roundCoord(Math.abs(nextX2 - nextX1)),
          height: roundCoord(Math.abs(nextY2 - nextY1)),
        };
      }

      const nextX = bounds.x !== undefined ? roundCoord(bounds.x) : obj.x;
      const nextY = bounds.y !== undefined ? roundCoord(bounds.y) : obj.y;
      const nextWidth =
        bounds.width !== undefined ? roundCoord(Math.max(MIN_SIZE, bounds.width)) : obj.width;
      const nextHeight =
        bounds.height !== undefined ? roundCoord(Math.max(MIN_SIZE, bounds.height)) : obj.height;

      const oldW = Math.max(1, obj.width);
      const oldH = Math.max(1, obj.height);
      const scaleX = nextWidth / oldW;
      const scaleY = nextHeight / oldH;

      const nextPoints =
        obj.points.length > 0
          ? obj.points.map((pt) => ({
              ...pt,
              x: roundCoord(nextX + (pt.x - obj.x) * scaleX),
              y: roundCoord(nextY + (pt.y - obj.y) * scaleY),
              handleInX:
                pt.handleInX !== undefined
                  ? roundCoord(nextX + (pt.handleInX - obj.x) * scaleX)
                  : undefined,
              handleInY:
                pt.handleInY !== undefined
                  ? roundCoord(nextY + (pt.handleInY - obj.y) * scaleY)
                  : undefined,
              handleOutX:
                pt.handleOutX !== undefined
                  ? roundCoord(nextX + (pt.handleOutX - obj.x) * scaleX)
                  : undefined,
              handleOutY:
                pt.handleOutY !== undefined
                  ? roundCoord(nextY + (pt.handleOutY - obj.y) * scaleY)
                  : undefined,
            }))
          : obj.points;

      changed = true;
      return {
        ...obj,
        x: nextX,
        y: nextY,
        width: nextWidth,
        height: nextHeight,
        points: nextPoints,
      };
    });

    if (!changed) return hydrated;

    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: nextObjects,
      updatedAt: nowIso,
    });
  },

  alignObjects(
    doc: TechnicalDrawingDoc,
    objectIds: string[],
    alignment: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom',
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const hydrated = ensureHydratedDrawingDoc(doc);
    const targets = hydrated.vectorObjects.filter((o) => objectIds.includes(o.id) && !o.locked);
    if (targets.length < 2) return hydrated;

    const minX = Math.min(...targets.map((o) => o.x));
    const maxX = Math.max(...targets.map((o) => o.x + o.width));
    const minY = Math.min(...targets.map((o) => o.y));
    const maxY = Math.max(...targets.map((o) => o.y + o.height));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    const idSet = new Set(objectIds);
    const nextObjects = hydrated.vectorObjects.map((obj) => {
      if (!idSet.has(obj.id) || obj.locked) return obj;
      let targetX = obj.x;
      let targetY = obj.y;
      if (alignment === 'left') targetX = minX;
      if (alignment === 'center') targetX = centerX - obj.width / 2;
      if (alignment === 'right') targetX = maxX - obj.width;
      if (alignment === 'top') targetY = minY;
      if (alignment === 'middle') targetY = centerY - obj.height / 2;
      if (alignment === 'bottom') targetY = maxY - obj.height;

      const dx = targetX - obj.x;
      const dy = targetY - obj.y;
      return {
        ...obj,
        x: roundCoord(targetX),
        y: roundCoord(targetY),
        x2: obj.x2 !== undefined ? roundCoord(obj.x2 + dx) : undefined,
        y2: obj.y2 !== undefined ? roundCoord(obj.y2 + dy) : undefined,
        points: obj.points.map((pt) => ({
          ...pt,
          x: roundCoord(pt.x + dx),
          y: roundCoord(pt.y + dy),
          handleInX: pt.handleInX !== undefined ? roundCoord(pt.handleInX + dx) : undefined,
          handleInY: pt.handleInY !== undefined ? roundCoord(pt.handleInY + dy) : undefined,
          handleOutX: pt.handleOutX !== undefined ? roundCoord(pt.handleOutX + dx) : undefined,
          handleOutY: pt.handleOutY !== undefined ? roundCoord(pt.handleOutY + dy) : undefined,
        })),
      };
    });

    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: nextObjects,
      updatedAt: nowIso,
    });
  },

  mirrorAcrossCenterline(
    doc: TechnicalDrawingDoc,
    objectIds: string[],
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const hydrated = ensureHydratedDrawingDoc(doc);
    const centerX = (hydrated.artboard?.width || 1000) / 2;
    const targets = hydrated.vectorObjects.filter((o) => objectIds.includes(o.id));
    if (targets.length === 0) return hydrated;

    const mirroredCopies: DrawingVectorObject[] = targets.map((orig) => {
      const mirroredX = 2 * centerX - (orig.x + orig.width);
      return {
        ...JSON.parse(JSON.stringify(orig)),
        id: `obj_mir_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${orig.name} (Mirrored)`,
        x: roundCoord(mirroredX),
        x2: orig.x2 !== undefined ? roundCoord(2 * centerX - orig.x2) : undefined,
        flipX: !orig.flipX,
        points: orig.points.map((pt) => ({
          ...pt,
          id: `${pt.id}_m`,
          x: roundCoord(2 * centerX - pt.x),
          handleInX: pt.handleInX !== undefined ? roundCoord(2 * centerX - pt.handleInX) : undefined,
          handleOutX: pt.handleOutX !== undefined ? roundCoord(2 * centerX - pt.handleOutX) : undefined,
        })),
      };
    });

    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: [...hydrated.vectorObjects, ...mirroredCopies],
      updatedAt: nowIso,
    });
  },

  groupObjects(
    doc: TechnicalDrawingDoc,
    objectIds: string[],
    groupName = 'Garment Sub-Assembly Group',
    nowIso = new Date().toISOString()
  ): { doc: TechnicalDrawingDoc; groupId: string } {
    const hydrated = ensureHydratedDrawingDoc(doc);
    const members = hydrated.vectorObjects.filter((o) => objectIds.includes(o.id));
    if (members.length < 2) {
      throw new Error('Select at least 2 vector objects to create a group.');
    }
    const groupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const minX = Math.min(...members.map((m) => m.x));
    const minY = Math.min(...members.map((m) => m.y));
    const maxX = Math.max(...members.map((m) => m.x + m.width));
    const maxY = Math.max(...members.map((m) => m.y + m.height));

    const groupObj: DrawingVectorObject = {
      id: groupId,
      layerId: members[0].layerId,
      name: groupName,
      kind: 'group',
      x: roundCoord(minX),
      y: roundCoord(minY),
      width: roundCoord(maxX - minX),
      height: roundCoord(maxY - minY),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      radius: 0,
      sides: 4,
      points: [],
      closed: true,
      strokeColor: '#1C1917',
      strokeWidth: 1,
      seamStyle: 'construction_guide',
      fillColor: 'none',
      opacity: 1,
      visible: true,
      locked: false,
      childIds: members.map((m) => m.id),
    };

    const nextObjects = hydrated.vectorObjects.map((o) =>
      objectIds.includes(o.id) ? { ...o, groupId } : o
    );

    return {
      groupId,
      doc: ensureHydratedDrawingDoc({
        ...hydrated,
        vectorObjects: [...nextObjects, groupObj],
        updatedAt: nowIso,
      }),
    };
  },

  ungroupObjects(
    doc: TechnicalDrawingDoc,
    groupId: string,
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const hydrated = ensureHydratedDrawingDoc(doc);
    const nextObjects = hydrated.vectorObjects
      .filter((o) => o.id !== groupId)
      .map((o) => (o.groupId === groupId ? { ...o, groupId: undefined } : o));

    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: nextObjects,
      updatedAt: nowIso,
    });
  },

  duplicateObjects(
    doc: TechnicalDrawingDoc,
    objectIds: string[],
    offsetPx = 20,
    nowIso = new Date().toISOString()
  ): { doc: TechnicalDrawingDoc; duplicatedIds: string[] } {
    const hydrated = ensureHydratedDrawingDoc(doc);
    const duplicatedIds: string[] = [];
    const copies: DrawingVectorObject[] = [];

    for (const orig of hydrated.vectorObjects) {
      if (!objectIds.includes(orig.id)) continue;
      const newId = `obj_dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      duplicatedIds.push(newId);
      copies.push({
        ...JSON.parse(JSON.stringify(orig)),
        id: newId,
        name: `${orig.name} Copy`,
        x: roundCoord(orig.x + offsetPx),
        y: roundCoord(orig.y + offsetPx),
        x2: orig.x2 !== undefined ? roundCoord(orig.x2 + offsetPx) : undefined,
        y2: orig.y2 !== undefined ? roundCoord(orig.y2 + offsetPx) : undefined,
        points: orig.points.map((pt) => ({
          ...pt,
          x: roundCoord(pt.x + offsetPx),
          y: roundCoord(pt.y + offsetPx),
          handleInX: pt.handleInX !== undefined ? roundCoord(pt.handleInX + offsetPx) : undefined,
          handleInY: pt.handleInY !== undefined ? roundCoord(pt.handleInY + offsetPx) : undefined,
          handleOutX: pt.handleOutX !== undefined ? roundCoord(pt.handleOutX + offsetPx) : undefined,
          handleOutY: pt.handleOutY !== undefined ? roundCoord(pt.handleOutY + offsetPx) : undefined,
        })),
      });
    }

    return {
      duplicatedIds,
      doc: ensureHydratedDrawingDoc({
        ...hydrated,
        vectorObjects: [...hydrated.vectorObjects, ...copies],
        updatedAt: nowIso,
      }),
    };
  },

  deleteObjects(
    doc: TechnicalDrawingDoc,
    objectIds: string[],
    nowIso = new Date().toISOString()
  ): TechnicalDrawingDoc {
    const idSet = new Set(objectIds);
    const hydrated = ensureHydratedDrawingDoc(doc);
    return ensureHydratedDrawingDoc({
      ...hydrated,
      vectorObjects: hydrated.vectorObjects.filter((o) => !idSet.has(o.id) || o.locked),
      updatedAt: nowIso,
    });
  },
};

/**
 * VectorCraft `v0.25.3` WebAssembly Bridge Adapter (Prompt 04 §3, §4, §5).
 * Translates between RUN APPAREL's canonical `TechnicalDrawingDoc` and the live
 * `window.vectorcraft` API. Open the studio’s complete SVG to preserve paths and
 * verify the new document before reading its native data back.
 */
export interface VectorCraftWasmGlobal {
  execute: (command: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  docInspect: (params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  uiInspect: () => Promise<Record<string, unknown>>;
  commands: () => Promise<Array<{ id: string; label: string; params: string; enabled: boolean }>>;
  openFile: (name: string, bytes: Uint8Array) => boolean;
  captureDownloads: (enabled: boolean) => void;
  files: () => Array<{ path: string; size: number }>;
  readFile: (name: string) => Uint8Array;
}

export async function syncDrawingDocToVectorCraftWasm(
  vcApi: Pick<VectorCraftWasmGlobal, 'execute' | 'openFile'>,
  doc: TechnicalDrawingDoc
): Promise<{
  syncedObjectCount: number;
  nativeDocJson: Record<string, unknown>;
  serializedSvg: string;
}> {
  const hydrated = ensureHydratedDrawingDoc(doc);
  const svg = hasPreservedVectorCraftSvg(hydrated)
    ? hydrated.svgPayload
    : compileDrawingToSvg(hydrated, { includeCalloutOverlays: true });
  const name = `run-studio-${hydrated.viewType}-${Date.now()}.svg`;
  if (!vcApi.openFile(name, new TextEncoder().encode(svg))) {
    throw new Error('VectorCraft could not open this drawing. You can still export it from the built-in editor.');
  }

  // Until the editor opens the file, the command can reject because no document is active.
  let nativeDocJson: Record<string, unknown> | undefined;
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    const candidate = await vcApi.execute('document.json', {}).catch(() => undefined);
    if (candidate?.title === name) {
      nativeDocJson = candidate;
      break;
    }
  }
  if (!nativeDocJson) {
    throw new Error('VectorCraft did not finish opening this drawing. Try again from the drawing panel.');
  }

  const serialized = await vcApi.execute('document.serialize', { format: 'svg' });
  const serializedSvg = extractSerializedSvg(serialized);
  if (!/<svg[\s>]/i.test(serializedSvg)) {
    throw new Error('The optional editor opened the drawing but could not return a valid vector file.');
  }
  return {
    syncedObjectCount: hydrated.vectorObjects.filter(object => object.visible).length,
    nativeDocJson,
    serializedSvg,
  };

}

export async function readVectorCraftWasmDrawing(
  vcApi: Pick<VectorCraftWasmGlobal, 'execute'>
): Promise<{
  nativeDocJson: Record<string, unknown>;
  serializedSvg: string;
}> {
  const serialized = await vcApi.execute('document.serialize', { format: 'svg' });
  const serializedSvg = extractSerializedSvg(serialized);
  if (!/<svg[\s>]/i.test(serializedSvg)) {
    throw new Error('VectorCraft did not return a valid SVG drawing.');
  }
  const nativeDocJson = await vcApi.execute('document.json', {}).catch(() => ({}));
  return {
    nativeDocJson,
    serializedSvg,
  };
}

/**
 * Primary `IDrawingDocumentService` implementation (`svg_native_v1` + `vectorcraft_wasm_v023` bridge).
 */
export class NativeSvgDrawingAdapter implements IDrawingDocumentService {
  readonly adapterName = 'svg_native_v1' as const;

  getEngineStatus() {
    return {
      activeAdapter: 'svg_native_v1' as const,
      vectorCraftFeasibilityStage: 'conditional_pass_v023_wasm_verified' as const,
      vectorCraftReleaseVersion: 'v0.25.3',
      vectorCraftSha256: '5b51e4b63f54f1e624beba2a65ed7570eac5d14998849bddfdf9d2ca398e4e24',
      supportsAnnotationLinking: true,
    };
  }

  generateCategorySchematicSvg(
    categoryId: ProductCategoryId,
    viewType: TechnicalDrawingDoc['viewType']
  ): string {
    const doc = this.createBlankDrawing(
      viewType,
      `${categoryId.toUpperCase()} — ${viewType.toUpperCase()} Technical Flat`,
      categoryId
    );
    return doc.svgPayload;
  }

  createBlankDrawing(
    viewType: TechnicalDrawingDoc['viewType'],
    title: string,
    categoryId: ProductCategoryId = 'training_apparel'
  ): TechnicalDrawingDoc {
    const nowIso = new Date().toISOString();
    const layers = createDefaultDrawingLayers();
    const vectorObjects = createCategoryEditableVectorObjects(categoryId, viewType);
    const rawDoc = TechnicalDrawingDocSchema.parse({
      id: `drw_${viewType}_${Date.now()}`,
      title,
      viewType,
      engineAdapter: this.adapterName,
      engineVersion: 'run-cad-2.0.0+vc-0.23.0',
      layers,
      vectorObjects,
      svgPayload: '',
      layersCount: layers.length,
      annotations: [],
      updatedAt: nowIso,
    });
    return ensureHydratedDrawingDoc(rawDoc, categoryId);
  }

  addOrUpdateAnnotation(
    drawing: TechnicalDrawingDoc,
    annotation: DrawingAnnotation & {
      annotationKind?: DrawingAnnotationKind;
      leaderStyle?: DrawingLeaderStyle;
    }
  ): TechnicalDrawingDoc {
    const validAnnotation = DrawingAnnotationSchema.parse({
      ...annotation,
      visualCanvasDistancePx: roundCoord(
        Math.hypot(annotation.targetX - annotation.anchorX, annotation.targetY - annotation.anchorY)
      ),
    });
    const existingIndex = drawing.annotations.findIndex((a) => a.id === validAnnotation.id);
    const nextAnnotations =
      existingIndex >= 0
        ? drawing.annotations.map((a, i) => (i === existingIndex ? validAnnotation : a))
        : [...drawing.annotations, validAnnotation];

    return ensureHydratedDrawingDoc({
      ...drawing,
      annotations: nextAnnotations,
      updatedAt: new Date().toISOString(),
    });
  }

  removeAnnotation(drawing: TechnicalDrawingDoc, annotationId: string): TechnicalDrawingDoc {
    return ensureHydratedDrawingDoc({
      ...drawing,
      annotations: drawing.annotations.filter((a) => a.id !== annotationId),
      updatedAt: new Date().toISOString(),
    });
  }

  exportStandaloneSvg(drawing: TechnicalDrawingDoc): string {
    const hydrated = ensureHydratedDrawingDoc(drawing);
    if (hasPreservedVectorCraftSvg(hydrated)) {
      return hydrated.svgPayload;
    }
    return compileDrawingToSvg(hydrated, { includeCalloutOverlays: true });
  }
}

export const drawingDocumentService = new NativeSvgDrawingAdapter();
