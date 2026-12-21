import type { TechPackProject } from '../../../domain/schemas';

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
