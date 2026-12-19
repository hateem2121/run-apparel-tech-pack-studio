import type { PointOfMeasure, ProductCategoryId } from '../../domain/schemas';

export interface DiagramSvgPath {
  d: string;
  kind: 'outline' | 'seam' | 'trim' | 'dashed';
}

export interface PomCalloutCoords {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  view: 'front' | 'back';
  zone: string;
}

export interface CategoryDiagramSpec {
  categoryId: ProductCategoryId;
  title: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  frontPaths: readonly DiagramSvgPath[];
  backPaths: readonly DiagramSvgPath[];
  /** Standard anatomical POM arrow coordinates in 400×440 space. */
  zones: Record<string, PomCalloutCoords>;
}

const VB_W = 400;
const VB_H = 440;

const UPPER_ZONES_SHORT: Record<string, PomCalloutCoords> = {
  chest: { x1: 112, y1: 185, x2: 288, y2: 185, view: 'front', zone: 'chest' },
  body_length: { x1: 235, y1: 58, x2: 235, y2: 382, view: 'front', zone: 'body_length' },
  back_length: { x1: 200, y1: 56, x2: 200, y2: 382, view: 'back', zone: 'back_length' },
  shoulder: { x1: 102, y1: 76, x2: 298, y2: 76, view: 'front', zone: 'shoulder' },
  sleeve: { x1: 298, y1: 76, x2: 355, y2: 168, view: 'front', zone: 'sleeve' },
  armhole: { x1: 288, y1: 86, x2: 288, y2: 174, view: 'front', zone: 'armhole' },
  bicep: { x1: 300, y1: 140, x2: 342, y2: 118, view: 'front', zone: 'bicep' },
  cuff: { x1: 320, y1: 194, x2: 356, y2: 168, view: 'front', zone: 'cuff' },
  hem: { x1: 112, y1: 374, x2: 288, y2: 374, view: 'front', zone: 'hem' },
  neck: { x1: 158, y1: 62, x2: 242, y2: 62, view: 'front', zone: 'neck' },
  waist: { x1: 116, y1: 275, x2: 284, y2: 275, view: 'front', zone: 'waist' },
};

const UPPER_ZONES_LONG: Record<string, PomCalloutCoords> = {
  chest: { x1: 116, y1: 182, x2: 284, y2: 182, view: 'front', zone: 'chest' },
  body_length: { x1: 235, y1: 74, x2: 235, y2: 382, view: 'front', zone: 'body_length' },
  back_length: { x1: 200, y1: 72, x2: 200, y2: 382, view: 'back', zone: 'back_length' },
  shoulder: { x1: 106, y1: 86, x2: 294, y2: 86, view: 'front', zone: 'shoulder' },
  sleeve: { x1: 294, y1: 86, x2: 368, y2: 332, view: 'front', zone: 'sleeve' },
  cb_sleeve: { x1: 200, y1: 72, x2: 368, y2: 332, view: 'back', zone: 'cb_sleeve' },
  armhole: { x1: 284, y1: 96, x2: 284, y2: 176, view: 'front', zone: 'armhole' },
  bicep: { x1: 296, y1: 178, x2: 338, y2: 166, view: 'front', zone: 'bicep' },
  cuff: { x1: 332, y1: 338, x2: 368, y2: 328, view: 'front', zone: 'cuff' },
  hem: { x1: 120, y1: 374, x2: 280, y2: 374, view: 'front', zone: 'hem' },
  neck: { x1: 158, y1: 76, x2: 242, y2: 76, view: 'front', zone: 'neck' },
  hood: { x1: 200, y1: 18, x2: 200, y2: 82, view: 'front', zone: 'hood' },
  waist: { x1: 118, y1: 274, x2: 282, y2: 274, view: 'front', zone: 'waist' },
};

const BOTTOMS_ZONES: Record<string, PomCalloutCoords> = {
  waist: { x1: 122, y1: 58, x2: 278, y2: 58, view: 'front', zone: 'waist' },
  hip: { x1: 112, y1: 146, x2: 288, y2: 146, view: 'front', zone: 'hip' },
  thigh: { x1: 200, y1: 196, x2: 294, y2: 196, view: 'front', zone: 'thigh' },
  front_rise: { x1: 200, y1: 48, x2: 200, y2: 186, view: 'front', zone: 'front_rise' },
  back_rise: { x1: 200, y1: 42, x2: 200, y2: 196, view: 'back', zone: 'back_rise' },
  inseam: { x1: 212, y1: 188, x2: 226, y2: 396, view: 'front', zone: 'inseam' },
  outseam: { x1: 96, y1: 48, x2: 108, y2: 396, view: 'front', zone: 'outseam' },
  hem: { x1: 226, y1: 392, x2: 282, y2: 392, view: 'front', zone: 'hem' },
  knee: { x1: 218, y1: 292, x2: 286, y2: 292, view: 'front', zone: 'knee' },
};

const CAP_ZONES: Record<string, PomCalloutCoords> = {
  circumference: { x1: 86, y1: 272, x2: 314, y2: 272, view: 'front', zone: 'circumference' },
  crown_height: { x1: 200, y1: 96, x2: 200, y2: 272, view: 'front', zone: 'crown_height' },
  visor: { x1: 200, y1: 272, x2: 200, y2: 356, view: 'front', zone: 'visor' },
  panel_width: { x1: 138, y1: 185, x2: 262, y2: 185, view: 'front', zone: 'panel_width' },
  strap: { x1: 152, y1: 264, x2: 248, y2: 264, view: 'back', zone: 'strap' },
};

const BAG_ZONES: Record<string, PomCalloutCoords> = {
  height: { x1: 318, y1: 72, x2: 318, y2: 378, view: 'front', zone: 'height' },
  width: { x1: 104, y1: 225, x2: 296, y2: 225, view: 'front', zone: 'width' },
  depth: { x1: 104, y1: 398, x2: 176, y2: 398, view: 'front', zone: 'depth' },
  pocket: { x1: 126, y1: 268, x2: 274, y2: 268, view: 'front', zone: 'pocket' },
  strap: { x1: 145, y1: 94, x2: 145, y2: 326, view: 'back', zone: 'strap' },
};

const ACCESSORY_ZONES: Record<string, PomCalloutCoords> = {
  width: { x1: 76, y1: 215, x2: 324, y2: 215, view: 'front', zone: 'width' },
  height: { x1: 344, y1: 122, x2: 344, y2: 318, view: 'front', zone: 'height' },
  depth: { x1: 96, y1: 344, x2: 188, y2: 344, view: 'front', zone: 'depth' },
  opening: { x1: 92, y1: 140, x2: 308, y2: 140, view: 'front', zone: 'opening' },
};

export const CATEGORY_DIAGRAM_SPECS: Record<ProductCategoryId, CategoryDiagramSpec> = {
  tshirts_polos: {
    categoryId: 'tshirts_polos',
    title: 'T-Shirt / Polo Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M156 62 Q200 94 244 62 L298 76 L356 168 L318 196 L288 156 L288 382 L112 382 L112 156 L82 196 L44 168 L102 76 Z',
      },
      { kind: 'seam', d: 'M152 66 Q200 104 248 66' },
      { kind: 'dashed', d: 'M112 368 L288 368' },
      { kind: 'dashed', d: 'M51 160 L87 186 M349 160 L313 186' },
      { kind: 'seam', d: 'M112 156 Q120 112 106 78 M288 156 Q280 112 294 78' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M156 58 Q200 72 244 58 L298 76 L356 168 L318 196 L288 156 L288 382 L112 382 L112 156 L82 196 L44 168 L102 76 Z',
      },
      { kind: 'seam', d: 'M154 63 Q200 78 246 63' },
      { kind: 'dashed', d: 'M112 368 L288 368' },
      { kind: 'seam', d: 'M112 156 Q120 112 106 78 M288 156 Q280 112 294 78' },
    ],
    zones: UPPER_ZONES_SHORT,
  },

  jerseys_uniforms: {
    categoryId: 'jerseys_uniforms',
    title: 'Athletic Jersey Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M154 58 L200 112 L246 58 L298 74 L354 164 L318 194 L288 154 L286 384 Q200 396 114 384 L112 154 L82 194 L46 164 L102 74 Z',
      },
      { kind: 'seam', d: 'M158 66 L200 118 L242 66' },
      { kind: 'seam', d: 'M156 62 L112 154 M244 62 L288 154' },
      { kind: 'dashed', d: 'M132 162 L132 382 M268 162 L268 382' },
      { kind: 'dashed', d: 'M114 372 Q200 384 286 372' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M154 56 Q200 68 246 56 L298 74 L354 164 L318 194 L288 154 L286 388 Q200 400 114 388 L112 154 L82 194 L46 164 L102 74 Z',
      },
      { kind: 'seam', d: 'M156 60 L112 154 M244 60 L288 154' },
      { kind: 'dashed', d: 'M132 162 L132 384 M268 162 L268 384' },
    ],
    zones: UPPER_ZONES_SHORT,
  },

  training_apparel: {
    categoryId: 'training_apparel',
    title: 'Long-Sleeve 1/4-Zip Training Top',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M164 46 L236 46 L242 74 L294 86 L368 332 L332 342 L282 178 L280 382 L120 382 L118 178 L68 342 L32 332 L106 86 L158 74 Z',
      },
      { kind: 'seam', d: 'M158 74 L242 74' },
      { kind: 'trim', d: 'M200 46 L200 176' },
      { kind: 'dashed', d: 'M120 368 L280 368 M36 320 L71 330 M364 320 L329 330' },
      { kind: 'seam', d: 'M158 74 L118 178 M242 74 L282 178' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M164 46 L236 46 L242 74 L294 86 L368 332 L332 342 L282 178 L280 382 L120 382 L118 178 L68 342 L32 332 L106 86 L158 74 Z',
      },
      { kind: 'seam', d: 'M158 74 L242 74' },
      { kind: 'seam', d: 'M158 74 L118 178 M242 74 L282 178' },
      { kind: 'dashed', d: 'M120 368 L280 368' },
    ],
    zones: UPPER_ZONES_LONG,
  },

  activewear_compression: {
    categoryId: 'activewear_compression',
    title: 'Activewear Compression / Sports Top',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M134 62 L162 62 Q200 140 238 62 L266 62 Q272 146 292 178 L282 344 L118 344 L108 178 Q128 146 134 62 Z',
      },
      { kind: 'seam', d: 'M118 308 L282 308' },
      { kind: 'dashed', d: 'M118 332 L282 332' },
      { kind: 'dashed', d: 'M140 162 Q134 238 146 308 M260 162 Q266 238 254 308' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M134 62 L162 62 Q200 94 238 62 L266 62 Q246 146 292 190 L282 344 L118 344 L108 190 Q154 146 134 62 Z',
      },
      { kind: 'seam', d: 'M118 308 L282 308' },
      { kind: 'dashed', d: 'M118 332 L282 332' },
    ],
    zones: {
      chest: { x1: 112, y1: 196, x2: 288, y2: 196, view: 'front', zone: 'chest' },
      hem: { x1: 118, y1: 326, x2: 282, y2: 326, view: 'front', zone: 'hem' },
      waist: { x1: 118, y1: 308, x2: 282, y2: 308, view: 'front', zone: 'waist' },
      body_length: { x1: 236, y1: 62, x2: 236, y2: 344, view: 'front', zone: 'body_length' },
      back_length: { x1: 200, y1: 88, x2: 200, y2: 344, view: 'back', zone: 'back_length' },
      shoulder: { x1: 134, y1: 62, x2: 266, y2: 62, view: 'front', zone: 'shoulder' },
      armhole: { x1: 274, y1: 72, x2: 290, y2: 178, view: 'front', zone: 'armhole' },
      neck: { x1: 162, y1: 66, x2: 238, y2: 66, view: 'front', zone: 'neck' },
    },
  },

  shorts_trousers_leggings: {
    categoryId: 'shorts_trousers_leggings',
    title: 'Trousers / Joggers / Leggings Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M122 48 L278 48 L296 164 L282 396 L226 396 L200 186 L174 396 L118 396 L104 164 Z',
      },
      { kind: 'seam', d: 'M120 76 L280 76' },
      { kind: 'seam', d: 'M200 76 L200 186' },
      { kind: 'trim', d: 'M192 64 L182 114 M208 64 L218 114' },
      { kind: 'dashed', d: 'M114 96 L142 152 M286 96 L258 152' },
      { kind: 'dashed', d: 'M118 378 L174 378 M226 378 L282 378' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M122 42 Q200 54 278 42 L296 164 L282 396 L226 396 L200 194 L174 396 L118 396 L104 164 Z',
      },
      { kind: 'seam', d: 'M120 74 Q200 84 280 74' },
      { kind: 'seam', d: 'M200 74 L200 194' },
      { kind: 'seam', d: 'M222 104 L264 104 L262 146 L224 146 Z' },
      { kind: 'dashed', d: 'M118 378 L174 378 M226 378 L282 378' },
    ],
    zones: BOTTOMS_ZONES,
  },

  hoodies_sweatshirts: {
    categoryId: 'hoodies_sweatshirts',
    title: 'Pullover Hoodie Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M156 80 C148 34 170 18 200 18 C230 18 252 34 244 80 L296 90 L370 330 L330 342 L284 182 L280 384 L120 384 L116 182 L70 342 L30 330 L104 90 Z',
      },
      { kind: 'seam', d: 'M162 82 C164 40 178 28 200 28 C222 28 236 40 238 82' },
      { kind: 'trim', d: 'M186 82 L182 154 M214 82 L218 154' },
      { kind: 'seam', d: 'M144 260 L256 260 L270 340 L130 340 Z' },
      { kind: 'seam', d: 'M120 352 L280 352' },
      { kind: 'seam', d: 'M36 312 L74 324 M364 312 L326 324' },
      { kind: 'dashed', d: 'M116 182 Q122 132 108 92 M284 182 Q278 132 292 92' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M152 80 C142 36 168 18 200 18 C232 18 258 36 248 80 L296 90 L370 330 L330 342 L284 182 L280 384 L120 384 L116 182 L70 342 L30 330 L104 90 Z',
      },
      { kind: 'seam', d: 'M152 80 Q200 144 248 80' },
      { kind: 'seam', d: 'M200 18 L200 112' },
      { kind: 'seam', d: 'M120 352 L280 352' },
      { kind: 'seam', d: 'M36 312 L74 324 M364 312 L326 324' },
    ],
    zones: UPPER_ZONES_LONG,
  },

  jackets_outerwear: {
    categoryId: 'jackets_outerwear',
    title: 'Technical Shell / Insulated Jacket Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M162 44 L238 44 L244 76 L298 90 L372 336 L332 346 L284 182 L286 386 L114 386 L116 182 L68 346 L28 336 L102 90 L156 76 Z',
      },
      { kind: 'seam', d: 'M156 76 L244 76' },
      { kind: 'trim', d: 'M200 44 L200 386' },
      { kind: 'trim', d: 'M132 248 L152 326 M268 248 L248 326' },
      { kind: 'trim', d: 'M216 138 L260 138' },
      { kind: 'dashed', d: 'M114 368 L286 368' },
      { kind: 'seam', d: 'M116 182 Q122 132 106 90 M284 182 Q278 132 294 90' },
      { kind: 'dashed', d: 'M34 320 L72 330 M366 320 L328 330' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M162 44 L238 44 L244 76 L298 90 L372 336 L332 346 L284 182 L286 392 Q200 404 114 392 L116 182 L68 346 L28 336 L102 90 L156 76 Z',
      },
      { kind: 'seam', d: 'M112 136 L288 136' },
      { kind: 'seam', d: 'M156 76 L244 76' },
      { kind: 'dashed', d: 'M114 374 Q200 386 286 374' },
    ],
    zones: UPPER_ZONES_LONG,
  },

  caps_headwear: {
    categoryId: 'caps_headwear',
    title: 'Structured 6-Panel Cap Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M86 272 C86 140 134 96 200 96 C266 96 314 140 314 272 Z',
      },
      {
        kind: 'outline',
        d: 'M86 272 Q200 302 314 272 Q298 354 200 356 Q102 354 86 272 Z',
      },
      { kind: 'seam', d: 'M200 96 L200 282' },
      { kind: 'seam', d: 'M200 96 Q146 154 134 276 M200 96 Q254 154 266 276' },
      { kind: 'trim', d: 'M192 92 Q200 84 208 92' },
      { kind: 'dashed', d: 'M104 294 Q200 334 296 294 M118 316 Q200 348 282 316' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M86 272 C86 140 134 96 200 96 C266 96 314 140 314 272 L248 272 C244 234 156 234 152 272 Z',
      },
      { kind: 'trim', d: 'M148 258 L252 258 L252 272 L148 272 Z' },
      { kind: 'seam', d: 'M200 96 L200 238 M200 96 Q146 154 134 270 M200 96 Q254 154 266 270' },
    ],
    zones: CAP_ZONES,
  },

  bags_packs: {
    categoryId: 'bags_packs',
    title: 'Technical Pack / Backpack Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M132 72 L268 72 Q296 72 296 102 L296 352 Q296 378 268 378 L132 378 Q104 378 104 352 L104 102 Q104 72 132 72 Z',
      },
      { kind: 'trim', d: 'M168 72 C168 42 232 42 232 72' },
      { kind: 'seam', d: 'M124 226 L276 226 L276 346 L124 346 Z' },
      { kind: 'trim', d: 'M124 246 L276 246 M124 132 L276 132' },
      { kind: 'dashed', d: 'M116 364 L284 364' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M132 72 L268 72 Q296 72 296 102 L296 352 Q296 378 268 378 L132 378 Q104 378 104 352 L104 102 Q104 72 132 72 Z',
      },
      { kind: 'seam', d: 'M158 92 C126 152 120 248 134 334 L160 334 C150 250 154 166 178 96 Z' },
      { kind: 'seam', d: 'M242 92 C274 152 280 248 266 334 L240 334 C250 250 246 166 222 96 Z' },
      { kind: 'trim', d: 'M146 196 L254 196' },
    ],
    zones: BAG_ZONES,
  },

  sewn_accessories: {
    categoryId: 'sewn_accessories',
    title: 'Sewn Utility Pouch / Accessory Flat',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M92 122 L308 122 Q324 122 324 138 L324 302 Q324 318 308 318 L92 318 Q76 318 76 302 L76 138 Q76 122 92 122 Z',
      },
      { kind: 'trim', d: 'M84 148 L316 148' },
      { kind: 'trim', d: 'M324 140 L346 140 L346 160 L324 160' },
      { kind: 'dashed', d: 'M88 304 L312 304' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M92 122 L308 122 Q324 122 324 138 L324 302 Q324 318 308 318 L92 318 Q76 318 76 302 L76 138 Q76 122 92 122 Z',
      },
      { kind: 'seam', d: 'M122 172 L278 172 L278 272 L122 272 Z' },
      { kind: 'dashed', d: 'M88 304 L312 304' },
    ],
    zones: ACCESSORY_ZONES,
  },

  custom_category: {
    categoryId: 'custom_category',
    title: 'Custom Product Measurement Guide',
    viewBoxWidth: VB_W,
    viewBoxHeight: VB_H,
    frontPaths: [
      {
        kind: 'outline',
        d: 'M96 86 L304 86 L304 354 L96 354 Z',
      },
      { kind: 'dashed', d: 'M200 86 L200 354 M96 220 L304 220' },
      { kind: 'seam', d: 'M116 106 L284 106 L284 334 L116 334 Z' },
    ],
    backPaths: [
      {
        kind: 'outline',
        d: 'M96 86 L304 86 L304 354 L96 354 Z',
      },
      { kind: 'dashed', d: 'M200 86 L200 354' },
    ],
    zones: {
      width: { x1: 96, y1: 220, x2: 304, y2: 220, view: 'front', zone: 'width' },
      height: { x1: 200, y1: 86, x2: 200, y2: 354, view: 'front', zone: 'height' },
      depth: { x1: 96, y1: 374, x2: 196, y2: 374, view: 'front', zone: 'depth' },
    },
  },
};

export function getCategoryDiagramSpec(categoryId: ProductCategoryId): CategoryDiagramSpec {
  return CATEGORY_DIAGRAM_SPECS[categoryId] ?? CATEGORY_DIAGRAM_SPECS.custom_category;
}

/**
 * Resolves a POM's anatomical measurement arrow on the category's 400×440 flat diagram
 * based on its POM code and plain-language name.
 */
export function resolvePomCalloutLine(
  categoryId: ProductCategoryId,
  pom: Pick<PointOfMeasure, 'pomCode' | 'name' | 'measurementMethod'>,
  fallbackIndex = 0,
): PomCalloutCoords {
  const spec = getCategoryDiagramSpec(categoryId);
  const zones = spec.zones;
  const text = `${pom.pomCode} ${pom.name} ${pom.measurementMethod ?? ''}`.toLowerCase();

  const fallbackZone = Object.values(zones)[0];
  const pick = (key: string): PomCalloutCoords | null => (zones[key] ? zones[key] : null);
  const pickOrFallback = (key: string): PomCalloutCoords => zones[key] ?? fallbackZone;

  // Headwear keywords
  if (categoryId === 'caps_headwear') {
    if (/circumference|sweatband|head/.test(text)) return pickOrFallback('circumference');
    if (/crown|height/.test(text)) return pickOrFallback('crown_height');
    if (/visor|brim|peak/.test(text)) return pickOrFallback('visor');
    if (/strap|closure|back/.test(text)) return pickOrFallback('strap');
    return pick('panel_width') ?? fallbackZone;
  }

  // Bags & accessories
  if (categoryId === 'bags_packs' || categoryId === 'sewn_accessories') {
    if (/height|length/.test(text)) return pickOrFallback('height');
    if (/depth|gusset|base/.test(text)) return pickOrFallback('depth');
    if (/strap|handle/.test(text) && zones.strap) return zones.strap;
    if (/pocket|opening|zip/.test(text)) {
      const pocketOrOpening = zones.pocket ?? zones.opening;
      if (pocketOrOpening) return pocketOrOpening;
    }
    return pick('width') ?? fallbackZone;
  }

  // Bottoms keywords
  if (categoryId === 'shorts_trousers_leggings') {
    if (/waist/.test(text)) return pickOrFallback('waist');
    if (/hip|seat/.test(text)) return pickOrFallback('hip');
    if (/inseam|inside\s*leg/.test(text)) return pickOrFallback('inseam');
    if (/outseam|side\s*length|outside\s*leg|total\s*length/.test(text)) return pickOrFallback('outseam');
    if (/back\s*rise/.test(text)) return pickOrFallback('back_rise');
    if (/rise/.test(text)) return pickOrFallback('front_rise');
    if (/thigh/.test(text)) return pickOrFallback('thigh');
    if (/knee/.test(text)) return pickOrFallback('knee');
    if (/leg\s*opening|hem|cuff|ankle/.test(text)) return pickOrFallback('hem');
  }

  // Upper body apparel keywords
  if (/chest|bust|pit\s*to\s*pit|across\s*chest/.test(text) && zones.chest) return zones.chest;
  if (/sleeve.*center\s*back|\bcb\b.*sleeve|raglan/.test(text) && zones.cb_sleeve) return zones.cb_sleeve;
  if (/sleeve\s*opening|cuff/.test(text) && zones.cuff) return zones.cuff;
  if (/sleeve/.test(text) && zones.sleeve) return zones.sleeve;
  if (/shoulder/.test(text) && zones.shoulder) return zones.shoulder;
  if (/center\s*back|cb\s*length|back\s*length/.test(text) && zones.back_length) return zones.back_length;
  if (/body\s*length|hps|high\s*point\s*shoulder|front\s*length|length/.test(text) && zones.body_length) {
    return zones.body_length;
  }
  if (/armhole|armscye/.test(text) && zones.armhole) return zones.armhole;
  if (/bicep|upper\s*arm/.test(text) && zones.bicep) return zones.bicep;
  if (/hood/.test(text) && zones.hood) return zones.hood;
  if (/neck|collar/.test(text) && zones.neck) return zones.neck;
  if (/hem|sweep|bottom\s*opening|bottom\s*width|underbust/.test(text) && zones.hem) return zones.hem;
  if (/waist/.test(text) && zones.waist) return zones.waist;

  const list = Object.values(zones);
  return list[fallbackIndex % list.length];
}

/** Scales a 400×440 measurement diagram coordinate into the 1000×700 CAD artboard. */
export function mapDiagramPointToArtboard(
  x: number,
  y: number,
  artboardWidth = 1000,
  artboardHeight = 700,
): { x: number; y: number } {
  const padX = (artboardWidth - 600) / 2;
  const padY = (artboardHeight - 620) / 2;
  return {
    x: Math.round(padX + (x / VB_W) * 600),
    y: Math.round(padY + (y / VB_H) * 620),
  };
}
