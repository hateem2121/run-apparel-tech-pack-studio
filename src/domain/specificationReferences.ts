import {
  changeAnnotationSpecificationLink,
  computeDrawingContentDigest,
  type DrawingSpecificationLink,
  drawingSpecificationLinkFields,
} from '../services/drawingAdapter';
import type { CustomField, QualityTestRequirement, TechPackProject } from './schemas';

const qualitySection = { pom: 'measurements', bom: 'bom', construction: 'construction' } as const;

export interface SpecificationReference {
  kind: 'Drawing note' | 'Drawing shape' | 'Quality check' | 'Extra field';
  label: string;
  location?: string;
}

function qualityLinksTo(check: QualityTestRequirement, type: DrawingSpecificationLink, id: string) {
  return check.linkedEntitySection === qualitySection[type] && check.linkedEntityId === id;
}

function customFieldLinksTo(field: CustomField, type: DrawingSpecificationLink, id: string) {
  return field.fieldType === 'entity_ref' && field.referencedEntityType === type && field.referencedEntityId === id;
}

export function describeSpecificationReference(reference: SpecificationReference): string {
  return `${reference.kind} “${reference.label}”${reference.location ? ` in ${reference.location}` : ''}`;
}

export function listSpecificationReferences(
  project: TechPackProject,
  type: DrawingSpecificationLink,
  id: string,
): SpecificationReference[] {
  const references: SpecificationReference[] = [];
  const { field } = drawingSpecificationLinkFields[type];
  for (const drawing of project.drawings) {
    for (const note of drawing.annotations) {
      if (note[field] === id) references.push({ kind: 'Drawing note', label: note.label, location: drawing.title });
    }
    for (const shape of drawing.vectorObjects) {
      if (shape[field] === id) references.push({ kind: 'Drawing shape', label: shape.name, location: drawing.title });
    }
  }
  for (const check of project.qualityRequirements ?? []) {
    if (qualityLinksTo(check, type, id)) references.push({ kind: 'Quality check', label: check.code });
  }
  for (const section of project.customSections) {
    for (const field of section.fields) {
      if (customFieldLinksTo(field, type, id))
        references.push({ kind: 'Extra field', label: field.label, location: section.title });
    }
  }
  return references;
}

export function clearSpecificationReferences(
  project: TechPackProject,
  type: DrawingSpecificationLink,
  id: string,
  now: string,
): Pick<TechPackProject, 'drawings' | 'qualityRequirements' | 'customSections'> {
  const { field } = drawingSpecificationLinkFields[type];
  return {
    drawings: project.drawings.map((drawing) => {
      if (
        !drawing.annotations.some((note) => note[field] === id) &&
        !drawing.vectorObjects.some((shape) => shape[field] === id)
      )
        return drawing;
      const annotations = drawing.annotations.map((note) =>
        note[field] === id ? changeAnnotationSpecificationLink(note, type) : note,
      );
      const vectorObjects = drawing.vectorObjects.map((shape) =>
        shape[field] === id ? { ...shape, [field]: undefined } : shape,
      );
      return {
        ...drawing,
        annotations,
        vectorObjects,
        // The artwork is unchanged. Rebuilding the SVG here would replace older imported drawings.
        contentSha256: computeDrawingContentDigest(
          JSON.stringify({ layers: drawing.layers, vectorObjects, annotations }),
        ),
        updatedAt: now,
      };
    }),
    qualityRequirements: project.qualityRequirements?.map((check) =>
      qualityLinksTo(check, type, id)
        ? {
            ...check,
            linkedEntitySection: 'none',
            linkedEntityId: undefined,
            reviewDecision: 'pending',
          }
        : check,
    ),
    customSections: project.customSections.map((section) => {
      if (!section.fields.some((field) => customFieldLinksTo(field, type, id))) return section;
      return {
        ...section,
        fields: section.fields.map((field) =>
          customFieldLinksTo(field, type, id)
            ? {
                ...field,
                referencedEntityId: undefined,
              }
            : field,
        ),
      };
    }),
  };
}
