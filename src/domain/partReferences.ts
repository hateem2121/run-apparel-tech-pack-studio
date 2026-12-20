import { synchronizeCrossModuleLinks } from './manufacturingEngine';
import { indexPartsByReference } from './materialReferences';
import type { TechPackProject } from './schemas';
import {
  clearSpecificationReferences,
  describeSpecificationReference,
  listSpecificationReferences,
} from './specificationReferences';

export function listPartReferences(project: TechPackProject, partId: string): string[] {
  const references = listSpecificationReferences(project, 'bom', partId);
  const partsByReference = indexPartsByReference(project.bomEntries);
  const labels = references
    .filter((reference) => reference.kind.startsWith('Drawing'))
    .map(describeSpecificationReference);
  for (const operation of project.constructionSpecs) {
    if (operation.componentRefs?.some((ref) => partsByReference.get(ref) === partId)) {
      labels.push(`Sewing operation “${operation.operationCode} · ${operation.areaOrSeam}”`);
    }
  }
  return [
    ...labels,
    ...references.filter((reference) => !reference.kind.startsWith('Drawing')).map(describeSpecificationReference),
  ];
}

export function removePartAndClearReferences(
  project: TechPackProject,
  partId: string,
  now = new Date().toISOString(),
): TechPackProject {
  if (!project.bomEntries.some((part) => part.id === partId)) return project;
  const partsByReference = indexPartsByReference(project.bomEntries);
  return synchronizeCrossModuleLinks(
    {
      ...project,
      ...clearSpecificationReferences(project, 'bom', partId, now),
      bomEntries: project.bomEntries.filter((part) => part.id !== partId),
      constructionSpecs: project.constructionSpecs.map((operation) =>
        operation.componentRefs?.some((ref) => partsByReference.get(ref) === partId)
          ? {
              ...operation,
              componentRefs: operation.componentRefs.filter((ref) => partsByReference.get(ref) !== partId),
              verificationStatus: 'unverified',
            }
          : operation,
      ),
    },
    now,
  );
}
