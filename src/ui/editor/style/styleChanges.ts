import { recalculateAllProjectPoms } from '../../../domain/measurementEngine';
import type { SizeEntry, TechPackProject } from '../../../domain/schemas';

/** Step 1's changes (Plan 3, Task 4), moved out of ProjectWorkspace.tsx with the same rules. */

export type StyleField =
  | 'styleCode'
  | 'styleName'
  | 'productSummary'
  | 'seasonOrCollection'
  | 'targetGenderOrFit'
  | 'countryOfOriginTarget'
  | 'folder';

/** Plain words for the fit choices; the stored values stay the same. */
export const FIT_NAMES: Record<TechPackProject['style']['targetGenderOrFit'], string> = {
  unisex: 'Unisex',
  mens: 'Men’s',
  womens: 'Women’s',
  youth: 'Youth',
  accessory_one_size: 'One size',
  custom: 'Other',
  not_applicable: 'Does not apply',
};

export function setStyleField(
  project: TechPackProject,
  field: StyleField,
  value: string,
  nowIso: string,
): TechPackProject {
  if (field === 'folder') {
    if (project.organization.folder === value) return project;
    return { ...project, organization: { ...project.organization, folder: value }, updatedAt: nowIso };
  }
  if (project.style[field] === value) return project;
  return { ...project, style: { ...project.style, [field]: value }, updatedAt: nowIso };
}

const regrade = (project: TechPackProject, sizes: SizeEntry[], actorId: string, nowIso: string) =>
  recalculateAllProjectPoms(project.pointsOfMeasure, sizes, actorId, project.revisionNumber, nowIso).poms;

const CANONICAL_SIZE_ORDER = [
  '4XS',
  'XXXXS',
  '3XS',
  'XXXS',
  '2XS',
  'XXS',
  'XS',
  'S',
  'M',
  'L',
  'XL',
  '2XL',
  'XXL',
  '3XL',
  'XXXL',
  '4XL',
  'XXXXL',
  '5XL',
  '6XL',
  '7XL',
  '8XL',
] as const;

const CANONICAL_SIZE_RANK = new Map<string, number>(CANONICAL_SIZE_ORDER.map((code, index) => [code, index]));

function sizeRank(code: string): { kind: 'alpha' | 'num' | 'other'; value: number } {
  const upper = code.trim().toUpperCase();
  const alpha = CANONICAL_SIZE_RANK.get(upper);
  if (alpha !== undefined) return { kind: 'alpha', value: alpha };
  const num = Number(upper);
  if (Number.isFinite(num) && /^\d+(?:\.\d+)?$/.test(upper)) return { kind: 'num', value: num };
  return { kind: 'other', value: Number.MAX_SAFE_INTEGER };
}

/** Sorts recognised apparel sizes canonically (e.g. XS before S, 2XL after XL) while preserving unknown codes at the end. */
export function sortSizeRangeCanonical(codes: string[]): string[] {
  return [...codes].sort((a, b) => {
    const ra = sizeRank(a);
    const rb = sizeRank(b);
    if (ra.kind === rb.kind && ra.kind !== 'other') return ra.value - rb.value;
    if (ra.kind !== 'other' && rb.kind === 'other') return -1;
    if (ra.kind === 'other' && rb.kind !== 'other') return 1;
    return 0;
  });
}

function sortSizeEntriesCanonical(entries: SizeEntry[]): SizeEntry[] {
  return [...entries]
    .sort((a, b) => {
      const ra = sizeRank(a.code);
      const rb = sizeRank(b.code);
      if (ra.kind === rb.kind && ra.kind !== 'other') return ra.value - rb.value;
      if (ra.kind !== 'other' && rb.kind === 'other') return -1;
      if (ra.kind === 'other' && rb.kind !== 'other') return 1;
      return a.sortOrder - b.sortOrder;
    })
    .map((entry, index) => ({ ...entry, sortOrder: index }));
}

export type SizeChange = { project: TechPackProject } | { error: string };

/** Adds a size in canonical order (or at the end if custom). The code is trimmed and put in capitals; duplicates are refused. */
export function addSize(
  project: TechPackProject,
  rawCode: string,
  rawLabel: string,
  actorId: string,
  nowIso: string,
): SizeChange {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { error: 'Type a size code, such as XXL.' };
  if (project.sizeSystem.sizes.some((size) => size.code === code))
    return { error: `${code} is already a size in this pack.` };
  const entry: SizeEntry = {
    id: `sz_${Date.parse(nowIso)}_${Math.random().toString(36).slice(2, 8)}`,
    code,
    label: rawLabel.trim() || code,
    sortOrder: project.sizeSystem.sizes.length,
    isBaseSize: project.sizeSystem.sizes.length === 0,
  };
  const addedRank = sizeRank(code);
  const sizes =
    addedRank.kind !== 'other'
      ? sortSizeEntriesCanonical([...project.sizeSystem.sizes, entry])
      : [...project.sizeSystem.sizes, entry].map((item, index) => ({ ...item, sortOrder: index }));
  return {
    project: {
      ...project,
      sizeSystem: { ...project.sizeSystem, sizes },
      pointsOfMeasure: regrade(project, sizes, actorId, nowIso),
      updatedAt: nowIso,
    },
  };
}

/** Moves a size earlier (-1) or later (+1) in the scale and recalculates grading. */
export function moveSize(
  project: TechPackProject,
  sizeId: string,
  direction: -1 | 1,
  actorId: string,
  nowIso: string,
): SizeChange {
  const ordered = [...project.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder);
  const idx = ordered.findIndex((s) => s.id === sizeId);
  const target = idx + direction;
  if (idx < 0 || target < 0 || target >= ordered.length) return { project };
  const next = [...ordered];
  [next[idx], next[target]] = [next[target], next[idx]];
  const sizes = next.map((entry, index) => ({ ...entry, sortOrder: index }));
  return {
    project: {
      ...project,
      sizeSystem: { ...project.sizeSystem, sizes },
      pointsOfMeasure: regrade(project, sizes, actorId, nowIso),
      updatedAt: nowIso,
    },
  };
}

/** Removes a size and prunes orphaned gradedValues keys. The starting size and the only size stay. */
export function removeSize(project: TechPackProject, sizeId: string, actorId: string, nowIso: string): SizeChange {
  const size = project.sizeSystem.sizes.find((entry) => entry.id === sizeId);
  if (!size) return { error: 'That size is not in this pack.' };
  if (size.isBaseSize) return { error: 'Choose another starting size before you remove this one.' };
  if (project.sizeSystem.sizes.length <= 1) return { error: 'A pack needs at least one size.' };
  const sizes = project.sizeSystem.sizes
    .filter((entry) => entry.id !== sizeId)
    .map((entry, index) => ({ ...entry, sortOrder: index }));
  const cleanedPoms = project.pointsOfMeasure.map((pom) => {
    if (!(size.code in pom.gradedValues)) return pom;
    const { [size.code]: _removed, ...rest } = pom.gradedValues;
    return { ...pom, gradedValues: rest };
  });
  return {
    project: {
      ...project,
      sizeSystem: { ...project.sizeSystem, sizes },
      pointsOfMeasure: regrade({ ...project, pointsOfMeasure: cleanedPoms }, sizes, actorId, nowIso),
      updatedAt: nowIso,
    },
  };
}
