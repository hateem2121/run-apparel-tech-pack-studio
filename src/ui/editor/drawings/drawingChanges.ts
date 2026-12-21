import { synchronizeCrossModuleLinks } from '../../../domain/manufacturingEngine';
import {
  type CustomField,
  type CustomSection,
  createMissingTraceableString,
  createUserTraceableString,
  type DrawingAnnotation,
  type DrawingAnnotationKind,
  type TechnicalDrawingDoc,
  type TechPackProject,
} from '../../../domain/schemas';
import {
  changeAnnotationSpecificationLink,
  type DrawingLinkIntegrityIssue,
  type DrawingSpecificationLink,
  drawingDocumentService,
  ensureHydratedDrawingDoc,
} from '../../../services/drawingAdapter';

export const VIEW_TYPE_NAMES: Record<TechnicalDrawingDoc['viewType'], string> = {
  front: 'Front',
  back: 'Back',
  side: 'Side',
  interior: 'Inside',
  detail: 'Detail',
};

export type PinSpotKey = 'chest' | 'shoulder' | 'waist' | 'hem' | 'sleeve' | 'neck' | 'centre' | 'custom';

export const PIN_SPOT_PRESETS: ReadonlyArray<{
  key: Exclude<PinSpotKey, 'custom'>;
  label: string;
  xFrac: number;
  yFrac: number;
}> = [
  { key: 'chest', label: 'Chest', xFrac: 0.48, yFrac: 0.34 },
  { key: 'shoulder', label: 'Shoulder', xFrac: 0.36, yFrac: 0.2 },
  { key: 'neck', label: 'Neck or hood', xFrac: 0.5, yFrac: 0.16 },
  { key: 'waist', label: 'Waist', xFrac: 0.48, yFrac: 0.54 },
  { key: 'hem', label: 'Bottom hem', xFrac: 0.48, yFrac: 0.76 },
  { key: 'sleeve', label: 'Sleeve', xFrac: 0.24, yFrac: 0.42 },
  { key: 'centre', label: 'Centre of drawing', xFrac: 0.5, yFrac: 0.48 },
];

export function coordsForSpot(
  drawing: TechnicalDrawingDoc,
  spotKey: Exclude<PinSpotKey, 'custom'>,
): Pick<DrawingAnnotation, 'anchorX' | 'anchorY' | 'targetX' | 'targetY'> {
  const w = drawing.artboard?.width || 1000;
  const h = drawing.artboard?.height || 620;
  const preset = PIN_SPOT_PRESETS.find((s) => s.key === spotKey) ?? PIN_SPOT_PRESETS[0];
  const anchorX = Math.round(w * preset.xFrac);
  const anchorY = Math.round(h * preset.yFrac);
  return {
    anchorX,
    anchorY,
    targetX: Math.min(w - 36, anchorX + 110),
    targetY: Math.max(36, anchorY - 48),
  };
}

export function commitDrawing(
  project: TechPackProject,
  nextDoc: TechnicalDrawingDoc,
  now = new Date().toISOString(),
): TechPackProject {
  const hydrated = ensureHydratedDrawingDoc({ ...nextDoc, updatedAt: now }, project.style.categoryId);
  return synchronizeCrossModuleLinks({
    ...project,
    drawings: project.drawings.map((d) => (d.id === hydrated.id ? hydrated : d)),
    updatedAt: now,
  });
}

export const MAX_DRAWING_TITLE_LENGTH = 120;

export function addDrawingView(
  project: TechPackProject,
  viewType: TechnicalDrawingDoc['viewType'],
  now = new Date().toISOString(),
): { project: TechPackProject; created: TechnicalDrawingDoc } {
  const created = drawingDocumentService.createBlankDrawing(
    viewType,
    `${project.style.styleCode} — ${VIEW_TYPE_NAMES[viewType]} view`,
    project.style.categoryId,
  );
  return {
    created,
    project: {
      ...project,
      drawings: [...project.drawings, created],
      updatedAt: now,
    },
  };
}

export function renameDrawingView(
  project: TechPackProject,
  drawingId: string,
  title: string,
  now = new Date().toISOString(),
): TechPackProject {
  const nextTitle = title.trim().slice(0, MAX_DRAWING_TITLE_LENGTH);
  if (!nextTitle) return project;
  const target = project.drawings.find((d) => d.id === drawingId);
  if (!target) return project;
  const hydrated = ensureHydratedDrawingDoc({ ...target, title: nextTitle, updatedAt: now }, project.style.categoryId);
  return synchronizeCrossModuleLinks({
    ...project,
    drawings: project.drawings.map((d) => (d.id === drawingId ? hydrated : d)),
    updatedAt: now,
  });
}

export function deleteDrawingView(
  project: TechPackProject,
  drawingId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; nextSelectedDrawingId: string | null } {
  const removedIndex = project.drawings.findIndex((d) => d.id === drawingId);
  if (removedIndex < 0) {
    return {
      project,
      nextSelectedDrawingId: project.drawings[0]?.id ?? null,
    };
  }
  const remaining = project.drawings.filter((d) => d.id !== drawingId);
  const nextSelectedDrawingId =
    remaining.length > 0 ? remaining[Math.min(removedIndex, remaining.length - 1)].id : null;
  return {
    nextSelectedDrawingId,
    project: synchronizeCrossModuleLinks({
      ...project,
      drawings: remaining,
      updatedAt: now,
    }),
  };
}

export type AddPinInput = {
  label: string;
  kind?: DrawingAnnotationKind;
  spotKey?: PinSpotKey;
  anchorX?: number;
  anchorY?: number;
  targetX?: number;
  targetY?: number;
  linkedPomId?: string;
  linkedBomId?: string;
  linkedConstructionId?: string;
  notes?: string;
};

export function addPin(
  project: TechPackProject,
  drawingId: string,
  input: AddPinInput,
  now = new Date().toISOString(),
): { project: TechPackProject; created: DrawingAnnotation } {
  const raw = project.drawings.find((d) => d.id === drawingId);
  if (!raw) throw new Error('Drawing not found.');
  const drawing = ensureHydratedDrawingDoc(raw, project.style.categoryId);
  const spotCoords =
    input.spotKey && input.spotKey !== 'custom'
      ? coordsForSpot(drawing, input.spotKey)
      : coordsForSpot(drawing, 'chest');
  const anchorX = input.anchorX ?? spotCoords.anchorX;
  const anchorY = input.anchorY ?? spotCoords.anchorY;
  const w = drawing.artboard?.width || 1000;
  const targetX = input.targetX ?? Math.min(w - 36, anchorX + 110);
  const targetY = input.targetY ?? Math.max(36, anchorY - 48);

  const kind: DrawingAnnotationKind =
    input.kind ??
    (input.linkedPomId
      ? 'callout_pom'
      : input.linkedBomId
        ? 'callout_bom'
        : input.linkedConstructionId
          ? 'callout_construction'
          : 'text_note');

  const maxBadge = drawing.annotations.reduce((max, a) => Math.max(max, a.badgeNumber ?? 0), 0);
  const created: DrawingAnnotation = {
    id: `ann_${Date.now()}_${drawing.annotations.length + 1}`,
    viewType: drawing.viewType,
    label: input.label.trim() || 'Drawing note',
    annotationKind: kind,
    badgeNumber: maxBadge + 1,
    leaderStyle: 'elbow_arrow',
    anchorX,
    anchorY,
    targetX,
    targetY,
    linkedPomId: input.linkedPomId || undefined,
    linkedBomId: input.linkedBomId || undefined,
    linkedConstructionId: input.linkedConstructionId || undefined,
    notes: input.notes?.trim() ?? '',
  };

  const nextDoc = drawingDocumentService.addOrUpdateAnnotation(drawing, created);
  return {
    created,
    project: commitDrawing(project, nextDoc, now),
  };
}

export function updatePin(
  project: TechPackProject,
  drawingId: string,
  pinId: string,
  patch: Partial<DrawingAnnotation>,
  now = new Date().toISOString(),
): TechPackProject {
  const raw = project.drawings.find((d) => d.id === drawingId);
  if (!raw) return project;
  const drawing = ensureHydratedDrawingDoc(raw, project.style.categoryId);
  const current = drawing.annotations.find((a) => a.id === pinId);
  if (!current) return project;
  const nextDoc = drawingDocumentService.addOrUpdateAnnotation(drawing, { ...current, ...patch });
  return commitDrawing(project, nextDoc, now);
}

export function removePin(
  project: TechPackProject,
  drawingId: string,
  pinId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const raw = project.drawings.find((d) => d.id === drawingId);
  if (!raw) return project;
  const drawing = ensureHydratedDrawingDoc(raw, project.style.categoryId);
  const nextDoc = {
    ...drawing,
    annotations: drawing.annotations.filter((a) => a.id !== pinId),
  };
  return commitDrawing(project, nextDoc, now);
}

export type PinLinkTarget = { type: DrawingSpecificationLink; id: string } | { type: 'plain_note' };

export function setPinLink(
  project: TechPackProject,
  drawingId: string,
  pinId: string,
  choice: PinLinkTarget,
  now = new Date().toISOString(),
): TechPackProject {
  const raw = project.drawings.find((d) => d.id === drawingId);
  if (!raw) return project;
  const drawing = ensureHydratedDrawingDoc(raw, project.style.categoryId);
  const nextDoc: TechnicalDrawingDoc = {
    ...drawing,
    annotations: drawing.annotations.map((note) => {
      if (note.id !== pinId) return note;
      if (choice.type === 'plain_note') {
        return {
          ...note,
          annotationKind: 'text_note',
          linkedPomId: undefined,
          linkedBomId: undefined,
          linkedConstructionId: undefined,
        };
      }
      const cleared: DrawingAnnotation = {
        ...note,
        linkedPomId: undefined,
        linkedBomId: undefined,
        linkedConstructionId: undefined,
      };
      return changeAnnotationSpecificationLink(cleared, choice.type, choice.id);
    }),
  };
  return commitDrawing(project, nextDoc, now);
}

const LINK_TYPE_BY_ISSUE: Partial<Record<DrawingLinkIntegrityIssue['kind'], DrawingSpecificationLink>> = {
  orphaned_pom_link: 'pom',
  orphaned_bom_link: 'bom',
  orphaned_construction_link: 'construction',
};

export function canRepairLinkIssue(issue: DrawingLinkIntegrityIssue): boolean {
  return Boolean(LINK_TYPE_BY_ISSUE[issue.kind]) || issue.kind === 'unlinked_callout';
}

export function repairBrokenLink(
  project: TechPackProject,
  issue: DrawingLinkIntegrityIssue,
  choice: PinLinkTarget,
  now = new Date().toISOString(),
): TechPackProject {
  const raw = project.drawings.find((d) => d.id === issue.drawingId);
  if (!raw) return project;
  const brokenType = LINK_TYPE_BY_ISSUE[issue.kind];
  const drawing = ensureHydratedDrawingDoc(raw, project.style.categoryId);
  const nextDoc: TechnicalDrawingDoc = {
    ...drawing,
    annotations: drawing.annotations.map((note) => {
      if (note.id !== issue.annotationId) return note;
      if (choice.type !== 'plain_note') return changeAnnotationSpecificationLink(note, choice.type, choice.id);
      return brokenType
        ? changeAnnotationSpecificationLink(note, brokenType)
        : { ...note, annotationKind: 'text_note' };
    }),
  };
  return commitDrawing(project, nextDoc, now);
}

export function describePinLink(project: TechPackProject, ann: DrawingAnnotation): string {
  if (ann.linkedPomId) {
    const pom = project.pointsOfMeasure.find((p) => p.id === ann.linkedPomId);
    return pom ? `linked to measurement ${pom.pomCode} · ${pom.name}` : 'broken measurement link';
  }
  if (ann.linkedBomId) {
    const part = project.bomEntries.find((b) => b.id === ann.linkedBomId);
    return part ? `linked to part ${part.partCode} · ${part.componentName}` : 'broken part link';
  }
  if (ann.linkedConstructionId) {
    const op = project.constructionSpecs.find((c) => c.id === ann.linkedConstructionId);
    return op ? `linked to sewing step ${op.operationCode} · ${op.areaOrSeam}` : 'broken sewing link';
  }
  return 'plain drawing note';
}

// ---------------------------------------------------------------------------
// Extra details (custom sections)
// ---------------------------------------------------------------------------

export function addExtraSection(
  project: TechPackProject,
  title: string,
  description: string,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: CustomSection } {
  const created: CustomSection = {
    id: `csec_${Date.now()}_${project.customSections.length + 1}`,
    title: title.trim() || 'Extra details',
    description: description.trim() || 'Additional product details',
    sortOrder: project.customSections.length,
    fields: [
      {
        id: `cfld_${Date.now()}_1`,
        key: 'detail_1',
        label: 'Detail 1',
        fieldType: 'text',
        value: createMissingTraceableString(actorId, now),
        required: false,
      },
    ],
  };
  return {
    created,
    project: {
      ...project,
      customSections: [...project.customSections, created],
      updatedAt: now,
    },
  };
}

export function addExtraField(
  project: TechPackProject,
  sectionId: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    customSections: project.customSections.map((sec) => {
      if (sec.id !== sectionId) return sec;
      const idx = sec.fields.length + 1;
      const field: CustomField = {
        id: `cfld_${Date.now()}_${idx}`,
        key: `detail_${idx}`,
        label: `Detail ${idx}`,
        fieldType: 'text',
        value: createMissingTraceableString(actorId, now),
        required: false,
      };
      return { ...sec, fields: [...sec.fields, field] };
    }),
    updatedAt: now,
  };
}

export function updateExtraField(
  project: TechPackProject,
  sectionId: string,
  fieldId: string,
  patch: Partial<CustomField>,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    customSections: project.customSections.map((sec) =>
      sec.id === sectionId
        ? { ...sec, fields: sec.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)) }
        : sec,
    ),
    updatedAt: now,
  };
}

export function setExtraFieldValue(
  project: TechPackProject,
  sectionId: string,
  fieldId: string,
  value: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateExtraField(project, sectionId, fieldId, { value: createUserTraceableString(value, actorId, now) }, now);
}

export function removeExtraSection(
  project: TechPackProject,
  sectionId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    customSections: project.customSections.filter((s) => s.id !== sectionId),
    updatedAt: now,
  };
}

export function removeExtraField(
  project: TechPackProject,
  sectionId: string,
  fieldId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return {
    ...project,
    customSections: project.customSections.map((sec) =>
      sec.id === sectionId ? { ...sec, fields: sec.fields.filter((f) => f.id !== fieldId) } : sec,
    ),
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Files (attachments)
// ---------------------------------------------------------------------------

export { MAX_FILE_BYTES } from '../../../services/browserUpload';
export const ACCEPTED_FILE_EXTENSIONS =
  '.pdf,.png,.jpg,.jpeg,.webp,.svg,.ai,.eps,.dst,.emb,.pes,.psd,.tiff,.tif,.dxf,.rul';

export function describeFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function describeFileKindLabel(mimeType: string, fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.ai')) return 'Illustrator artwork (.ai)';
  if (lower.endsWith('.eps')) return 'Vector graphic (.eps)';
  if (lower.endsWith('.dst') || lower.endsWith('.emb') || lower.endsWith('.pes')) {
    return 'Embroidery file';
  }
  if (lower.endsWith('.psd')) return 'Photoshop file (.psd)';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'TIFF image';
  if (mimeType === 'image/png' || lower.endsWith('.png')) return 'PNG image';
  if (mimeType === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'JPEG photo';
  if (mimeType === 'image/webp' || lower.endsWith('.webp')) return 'WebP image';
  if (mimeType === 'image/svg+xml' || lower.endsWith('.svg')) return 'SVG vector drawing';
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'PDF document';
  if (lower.endsWith('.xlsx')) return 'Excel spreadsheet';
  if (lower.endsWith('.csv')) return 'CSV table';
  if (lower.endsWith('.dxf')) return 'CAD pattern (.dxf)';
  if (lower.endsWith('.rul')) return 'CAD grading rules (.rul)';
  return 'Attachment file';
}

export const FILE_CATEGORY_NAMES = {
  technical_drawing: 'Technical drawing',
  reference_image: 'Reference photo',
  artwork_graphic: 'Artwork or logo',
  pattern_cad: 'Pattern or grading CAD',
  color_swatch: 'Colour swatch',
  specification_doc: 'Specification file',
} as const;
