import type { ReactNode } from 'react';
import type { ProductCategoryId } from '../../domain/schemas';

type GarmentArt = {
  /** Read out by screen readers: what the drawing shows, in plain words. */
  name: string;
  lines: ReactNode;
};

/*
 * One line drawing per kind of product (Plan 2, Task 4). Ink lines on paper,
 * no fills: each is drawn on a 96 × 96 grid with a 1.5 line, so at 96px it is
 * the brand's thin line, and each has the detail that tells it apart — the
 * collar and buttons of a polo, the hood and pocket of a hoodie, the brim of
 * a cap, the straps of a bag.
 */

/** Cuff lines a little above the end of a long sleeve that ends at `y`. */
function cuffs(y: number) {
  return (
    <>
      <path d={`M12.8 ${y - 5} L20.6 ${y - 3}`} />
      <path d={`M83.2 ${y - 5} L75.4 ${y - 3}`} />
    </>
  );
}

export const GARMENT_ART: Record<ProductCategoryId, GarmentArt> = {
  tshirts_polos: {
    name: 'A polo shirt with a collar and short sleeves',
    lines: (
      <>
        <path d="M38 16 L24 22 L10 38 L19 46 L27 38 L27 82 L69 82 L69 38 L77 46 L86 38 L72 22 L58 16" />
        <path d="M38 16 Q48 19 58 16" />
        <path d="M38 16 L35 25 L46 30 L48 28 L50 30 L61 25 L58 16" />
        <path d="M45 29.5 L45 44 L51 44 L51 29.5" />
        <circle cx="48" cy="34" r="1" />
        <circle cx="48" cy="39.5" r="1" />
        <path d="M13 35.6 L21.6 43.3" />
        <path d="M83 35.6 L74.4 43.3" />
      </>
    ),
  },
  jerseys_uniforms: {
    name: 'A sports jersey with a V-neck and the number 10',
    lines: (
      <>
        <path d="M38 16 L22 21 L8 33 L16 44 L27 37 L27 82 L69 82 L69 37 L80 44 L88 33 L74 21 L58 16" />
        <path d="M38 16 L48 31 L58 16" />
        <path d="M41 16.5 L48 27 L55 16.5" />
        <path d="M37 48 L41 45 L41 66" />
        <ellipse cx="53" cy="55.5" rx="5.5" ry="10.5" />
      </>
    ),
  },
  training_apparel: {
    name: 'A long-sleeved training top with a short zip at the neck',
    lines: (
      <>
        <path d="M38 15 L25 22 Q16 30 12 70 L20 72 Q24 50 28 38 L28 82 L68 82 L68 38 Q72 50 76 72 L84 70 Q80 30 71 22 L58 15" />
        <path d="M38 15 L38 9 L58 9 L58 15" />
        <path d="M48 9 L48 34" />
        <path d="M46 34 L50 34 L50 39 L46 39 Z" />
        <path d="M28 77 L68 77" />
        {cuffs(70)}
      </>
    ),
  },
  activewear_compression: {
    name: 'A sports bra with racer straps',
    lines: (
      <>
        <path d="M30 22 L35 22 Q37 38 48 43 Q59 38 61 22 L66 22 Q68 38 72 52 L72 74 L24 74 L24 52 Q28 38 30 22 Z" />
        <path d="M24 64 L72 64" />
        <path d="M34 54 Q48 60 62 54" />
      </>
    ),
  },
  shorts_trousers_leggings: {
    name: 'A pair of shorts with a drawcord waist',
    lines: (
      <>
        <path d="M22 22 L74 22 L74 31 L22 31 Z" />
        <path d="M22 31 L18 72 L45 74 L48 46 L51 74 L78 72 L74 31" />
        <path d="M46 31 Q45 38 42 42" />
        <path d="M50 31 Q51 38 54 42" />
        <path d="M18.6 66 L45.5 68" />
        <path d="M50.5 68 L77.4 66" />
      </>
    ),
  },
  hoodies_sweatshirts: {
    name: 'A hoodie with a hood and a front pocket',
    lines: (
      <>
        <path d="M36 21 L25 25 Q16 32 12 72 L20 74 Q24 52 28 40 L28 84 L68 84 L68 40 Q72 52 76 74 L84 72 Q80 32 71 25 L60 21" />
        <path d="M33 23 C29 1 67 1 63 23" />
        <path d="M39.5 23 C39.5 10 56.5 10 56.5 23 Q52 28 48 32 Q44 28 39.5 23 Z" />
        <path d="M45 28.5 L44 39" />
        <path d="M51 28.5 L52 39" />
        <path d="M38 60 L58 60 L63 74 L33 74 Z" />
        <path d="M28 79 L68 79" />
        {cuffs(72)}
      </>
    ),
  },
  jackets_outerwear: {
    name: 'A jacket with a high collar, a full zip and two pockets',
    lines: (
      <>
        <path d="M36 16 L25 22 Q16 30 12 72 L20 74 Q24 52 28 38 L28 86 L68 86 L68 38 Q72 52 76 74 L84 72 Q80 30 71 22 L60 16" />
        <path d="M36 16 L35 7 L61 7 L60 16" />
        <path d="M36 16 Q48 20 60 16" />
        <path d="M48 7 L48 86" />
        <path d="M46 11 L50 11 L50 17 L46 17 Z" />
        <path d="M33 58 L40 68" />
        <path d="M63 58 L56 68" />
        <path d="M54 30 L63 30" />
        {cuffs(72)}
      </>
    ),
  },
  caps_headwear: {
    name: 'A cap with a curved brim',
    lines: (
      <>
        <path d="M16 62 C15 33 64 26 70 57" />
        <path d="M16 62 Q42 67 70 57" />
        <path d="M70 57 Q86 56 91 64 Q80 71 60 63" />
        <path d="M43 31 Q39 46 40 65" />
        <path d="M43 31 Q57 40 59 61" />
        <circle cx="43" cy="30" r="2" />
        <circle cx="28" cy="46" r="1.2" />
      </>
    ),
  },
  bags_packs: {
    name: 'A backpack with a top handle, two straps and a front pocket',
    lines: (
      <>
        <path d="M28 27 Q28 19 36 19 L60 19 Q68 19 68 27 L68 80 Q68 85 63 85 L33 85 Q28 85 28 80 Z" />
        <path d="M42 19 Q42 11 48 11 Q54 11 54 19" />
        <path d="M30 35 Q48 29 66 35" />
        <path d="M34 56 L62 56 L62 76 Q62 79 59 79 L37 79 Q34 79 34 76 Z" />
        <path d="M34 62 L62 62" />
        <path d="M28 30 Q19 46 23 76" />
        <path d="M68 30 Q77 46 73 76" />
      </>
    ),
  },
  sewn_accessories: {
    name: 'A sock with a ribbed cuff',
    lines: (
      <>
        <path d="M34 10 L54 10 L54 50 Q56 56 62 58 L78 64 Q89 68 85 78 Q81 85 72 82 L46 76 Q32 72 34 58 Z" />
        <path d="M34 19 L54 19" />
        <path d="M39 10 L39 19" />
        <path d="M44 10 L44 19" />
        <path d="M49 10 L49 19" />
        <path d="M34 62 Q43 62 46 76" />
        <path d="M76 63.4 Q72 72 75 82.6" />
      </>
    ),
  },
  custom_category: {
    name: 'A dashed square with a plus sign, for something else',
    lines: (
      <>
        <rect x="20" y="20" width="56" height="56" rx="12" strokeDasharray="4 4" />
        <path d="M48 36 L48 60" />
        <path d="M36 48 L60 48" />
      </>
    ),
  },
};

export type GarmentPictureProps = {
  categoryId: ProductCategoryId;
  className?: string;
  /** Inside something that already says the name (a card), hide it from screen readers. */
  decorative?: boolean;
};

/** The drawing for a kind of product. It takes the text colour, so it works in every theme. */
export function GarmentPicture({ categoryId, className, decorative }: GarmentPictureProps) {
  const art = GARMENT_ART[categoryId] ?? GARMENT_ART.custom_category;
  return (
    <svg
      aria-hidden={decorative || undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : art.name}
      viewBox="0 0 96 96"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {!decorative && <title>{art.name}</title>}
      {art.lines}
    </svg>
  );
}
