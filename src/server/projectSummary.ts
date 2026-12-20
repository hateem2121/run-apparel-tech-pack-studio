import type { ProductCategoryId, TechPackProject } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import type { ProjectListEntry } from '../services/contracts';

export interface MaterializedProjectSummary {
  revisionLabel: string;
  updatedAt: string;
  style: {
    styleCode: string;
    styleName: string;
    categoryId: ProductCategoryId;
    customCategoryName?: string;
    seasonOrCollection: string;
    productSummary: string;
    customerReference: string;
  };
  organization: {
    folder: string;
    tags: string[];
    isFavorite: boolean;
  };
  counts: {
    errors: number;
    verifiedMeasurements: number;
    totalMeasurements: number;
  };
  sharedWithFactoryOrganizationIds?: string[];
}

export function buildMaterializedProjectSummary(
  project: TechPackProject,
  options?: {
    includeFactorySharing?: boolean;
    counts?: ProjectListEntry['counts'];
  },
): MaterializedProjectSummary {
  const counts = options?.counts ?? validateTechPackProject(project).counts;
  const includeFactorySharing = options?.includeFactorySharing ?? true;

  const summary: MaterializedProjectSummary = {
    revisionLabel: project.revisionLabel,
    updatedAt: project.updatedAt,
    style: {
      styleCode: project.style.styleCode,
      styleName: project.style.styleName,
      categoryId: project.style.categoryId,
      ...(project.style.customCategoryName !== undefined
        ? { customCategoryName: project.style.customCategoryName }
        : {}),
      seasonOrCollection: project.style.seasonOrCollection,
      productSummary: project.style.productSummary,
      customerReference: project.style.customerReference,
    },
    organization: {
      folder: project.organization.folder,
      tags: project.organization.tags,
      isFavorite: project.organization.isFavorite,
    },
    counts: {
      errors: counts.errors,
      verifiedMeasurements: counts.verifiedMeasurements,
      totalMeasurements: counts.totalMeasurements,
    },
  };

  if (
    includeFactorySharing &&
    Array.isArray(project.sharedWithFactoryOrganizationIds) &&
    project.sharedWithFactoryOrganizationIds.length > 0
  ) {
    summary.sharedWithFactoryOrganizationIds = project.sharedWithFactoryOrganizationIds;
  }

  return summary;
}

export function serializeMaterializedProjectSummary(
  project: TechPackProject,
  options?: {
    includeFactorySharing?: boolean;
    counts?: ProjectListEntry['counts'];
  },
): string {
  return JSON.stringify(buildMaterializedProjectSummary(project, options));
}

export function parseMaterializedProjectSummary(raw: string | null | undefined): MaterializedProjectSummary | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<MaterializedProjectSummary> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.revisionLabel !== 'string' ||
      typeof parsed.updatedAt !== 'string' ||
      !parsed.style ||
      typeof parsed.style !== 'object' ||
      typeof parsed.style.styleCode !== 'string' ||
      typeof parsed.style.styleName !== 'string' ||
      typeof parsed.style.categoryId !== 'string' ||
      typeof parsed.style.seasonOrCollection !== 'string' ||
      typeof parsed.style.productSummary !== 'string' ||
      typeof parsed.style.customerReference !== 'string' ||
      !parsed.organization ||
      typeof parsed.organization !== 'object' ||
      typeof parsed.organization.folder !== 'string' ||
      !Array.isArray(parsed.organization.tags) ||
      typeof parsed.organization.isFavorite !== 'boolean' ||
      !parsed.counts ||
      typeof parsed.counts !== 'object' ||
      typeof parsed.counts.errors !== 'number' ||
      typeof parsed.counts.verifiedMeasurements !== 'number' ||
      typeof parsed.counts.totalMeasurements !== 'number'
    ) {
      return null;
    }
    return parsed as MaterializedProjectSummary;
  } catch {
    return null;
  }
}
