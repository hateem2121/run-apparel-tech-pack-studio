import type { TechPackProject } from './schemas';

function withoutId(list: string[] | undefined, deletedAssetId: string): string[] | undefined {
  if (!list) return list;
  const filtered = list.filter((id) => id !== deletedAssetId);
  return filtered.length === list.length ? list : filtered;
}

/**
 * Scrubs a deleted asset ID from every entity in a TechPackProject so deleted uploads
 * never leave broken thumbnails or orphaned PDF/submission references.
 */
export function scrubDeletedAssetReferences(
  project: TechPackProject,
  deletedAssetId: string,
  nowIso = new Date().toISOString(),
): TechPackProject {
  let anyChanged = false;

  let nextStyle = project.style;
  if (project.style.referenceImageAssetIds?.includes(deletedAssetId)) {
    anyChanged = true;
    nextStyle = {
      ...project.style,
      referenceImageAssetIds: withoutId(project.style.referenceImageAssetIds, deletedAssetId),
    };
  }

  const nextPoms = project.pointsOfMeasure.map((pom) => {
    const refChanged = pom.referenceAssetId === deletedAssetId;
    const listChanged = pom.supportingAssetIds?.includes(deletedAssetId) ?? false;
    if (!refChanged && !listChanged) return pom;
    anyChanged = true;
    return {
      ...pom,
      referenceAssetId: refChanged ? undefined : pom.referenceAssetId,
      supportingAssetIds: withoutId(pom.supportingAssetIds, deletedAssetId),
    };
  });

  const nextMaterials = project.materials?.map((mat) => {
    const listChanged = mat.supportingAssetIds.includes(deletedAssetId);
    const certChanged = mat.compliance?.certificates.some((c) => c.assetId === deletedAssetId) ?? false;
    const testChanged = mat.compliance?.testReports.some((t) => t.assetId === deletedAssetId) ?? false;
    const supplyChanged = mat.compliance?.supplyChain.some((s) => s.evidenceAssetIds.includes(deletedAssetId)) ?? false;
    if (!listChanged && !certChanged && !testChanged && !supplyChanged) return mat;
    anyChanged = true;
    return {
      ...mat,
      supportingAssetIds: mat.supportingAssetIds.filter((id) => id !== deletedAssetId),
      compliance: mat.compliance
        ? {
            ...mat.compliance,
            certificates: mat.compliance.certificates.map((c) =>
              c.assetId === deletedAssetId ? { ...c, assetId: undefined } : c,
            ),
            testReports: mat.compliance.testReports.map((t) =>
              t.assetId === deletedAssetId ? { ...t, assetId: undefined } : t,
            ),
            supplyChain: mat.compliance.supplyChain.map((s) =>
              s.evidenceAssetIds.includes(deletedAssetId)
                ? { ...s, evidenceAssetIds: s.evidenceAssetIds.filter((id) => id !== deletedAssetId) }
                : s,
            ),
          }
        : undefined,
    };
  });

  const nextBom = project.bomEntries.map((bom) => {
    if (!bom.supportingAssetIds?.includes(deletedAssetId)) return bom;
    anyChanged = true;
    return { ...bom, supportingAssetIds: withoutId(bom.supportingAssetIds, deletedAssetId) };
  });

  const nextColorways = project.colorways.map((cw) => {
    const listChanged = cw.supportingAssetIds?.includes(deletedAssetId) ?? false;
    const dipsChanged = cw.labDips?.some((d) => d.spectralAssetIds.includes(deletedAssetId)) ?? false;
    if (!listChanged && !dipsChanged) return cw;
    anyChanged = true;
    return {
      ...cw,
      supportingAssetIds: withoutId(cw.supportingAssetIds, deletedAssetId),
      labDips: cw.labDips?.map((d) => ({
        ...d,
        spectralAssetIds: d.spectralAssetIds.filter((id) => id !== deletedAssetId),
      })),
    };
  });

  const nextConstruction = project.constructionSpecs.map((c) => {
    if (!c.supportingAssetIds?.includes(deletedAssetId)) return c;
    anyChanged = true;
    return { ...c, supportingAssetIds: withoutId(c.supportingAssetIds, deletedAssetId) };
  });

  const nextDecorations = project.decorationSpecs.map((d) => {
    const artChanged = d.artworkAssetId === deletedAssetId;
    const listChanged = d.supportingAssetIds?.includes(deletedAssetId) ?? false;
    if (!artChanged && !listChanged) return d;
    anyChanged = true;
    return {
      ...d,
      artworkAssetId: artChanged ? undefined : d.artworkAssetId,
      supportingAssetIds: withoutId(d.supportingAssetIds, deletedAssetId),
    };
  });

  const nextLabels = project.labelPackagingSpecs.map((l) => {
    const artChanged = l.artworkAssetId === deletedAssetId;
    const listChanged = l.supportingAssetIds?.includes(deletedAssetId) ?? false;
    if (!artChanged && !listChanged) return l;
    anyChanged = true;
    return {
      ...l,
      artworkAssetId: artChanged ? undefined : l.artworkAssetId,
      supportingAssetIds: withoutId(l.supportingAssetIds, deletedAssetId),
    };
  });

  let nextPackaging = project.packagingConfig;
  if (project.packagingConfig?.supportingAssetIds.includes(deletedAssetId)) {
    anyChanged = true;
    nextPackaging = {
      ...project.packagingConfig,
      supportingAssetIds: project.packagingConfig.supportingAssetIds.filter((id) => id !== deletedAssetId),
    };
  }

  const nextQuality = project.qualityRequirements?.map((q) => {
    if (!q.supportingEvidenceAssetIds.includes(deletedAssetId)) return q;
    anyChanged = true;
    return {
      ...q,
      supportingEvidenceAssetIds: q.supportingEvidenceAssetIds.filter((id) => id !== deletedAssetId),
    };
  });

  const nextDrawings = project.drawings.map((d) => {
    if (d.backgroundAssetId !== deletedAssetId) return d;
    anyChanged = true;
    return { ...d, backgroundAssetId: undefined };
  });

  const omitAssetAnnotation = (map?: Record<string, unknown[]>) => {
    if (!map || !Object.hasOwn(map, deletedAssetId)) return map;
    const next = { ...map };
    delete next[deletedAssetId];
    return Object.keys(next).length > 0 ? next : undefined;
  };

  const nextSamples = project.sampleRounds?.map((round) => {
    const hasRoundPhoto = round.photoAssetIds?.includes(deletedAssetId) ?? false;
    const hasRoundAnnotation = Boolean(round.photoAnnotations && Object.hasOwn(round.photoAnnotations, deletedAssetId));
    const hasMeasPhoto = round.measurements.some((m) => m.photoAssetIds.includes(deletedAssetId));
    const hasCommentPhoto = round.comments.some(
      (c) =>
        c.photoAssetIds.includes(deletedAssetId) ||
        Boolean(c.photoAnnotations && Object.hasOwn(c.photoAnnotations, deletedAssetId)),
    );
    if (!hasRoundPhoto && !hasRoundAnnotation && !hasMeasPhoto && !hasCommentPhoto) return round;
    anyChanged = true;
    return {
      ...round,
      photoAssetIds: hasRoundPhoto ? round.photoAssetIds.filter((id) => id !== deletedAssetId) : round.photoAssetIds,
      ...(hasRoundAnnotation
        ? { photoAnnotations: omitAssetAnnotation(round.photoAnnotations) as typeof round.photoAnnotations }
        : {}),
      measurements: hasMeasPhoto
        ? round.measurements.map((m) =>
            m.photoAssetIds.includes(deletedAssetId)
              ? { ...m, photoAssetIds: m.photoAssetIds.filter((id) => id !== deletedAssetId) }
              : m,
          )
        : round.measurements,
      comments: hasCommentPhoto
        ? round.comments.map((c) => {
            const cHasPhoto = c.photoAssetIds.includes(deletedAssetId);
            const cHasAnn = Boolean(c.photoAnnotations && Object.hasOwn(c.photoAnnotations, deletedAssetId));
            if (!cHasPhoto && !cHasAnn) return c;
            return {
              ...c,
              photoAssetIds: cHasPhoto ? c.photoAssetIds.filter((id) => id !== deletedAssetId) : c.photoAssetIds,
              ...(cHasAnn
                ? { photoAnnotations: omitAssetAnnotation(c.photoAnnotations) as typeof c.photoAnnotations }
                : {}),
            };
          })
        : round.comments,
    };
  });

  const nextCompliance = (() => {
    const comp = project.compliance;
    if (!comp) return comp;
    const cpcChanged = comp.childSafety?.cpcAssetId === deletedAssetId;
    const prodCertChanged = comp.productCertificates?.some((c) => c.assetId === deletedAssetId) ?? false;
    if (!cpcChanged && !prodCertChanged) return comp;
    anyChanged = true;
    return {
      ...comp,
      childSafety: cpcChanged && comp.childSafety ? { ...comp.childSafety, cpcAssetId: undefined } : comp.childSafety,
      productCertificates: prodCertChanged
        ? comp.productCertificates.map((c) => (c.assetId === deletedAssetId ? { ...c, assetId: undefined } : c))
        : comp.productCertificates,
    };
  })();

  if (!anyChanged) {
    return project;
  }

  return {
    ...project,
    style: nextStyle,
    pointsOfMeasure: nextPoms,
    materials: nextMaterials,
    bomEntries: nextBom,
    colorways: nextColorways,
    constructionSpecs: nextConstruction,
    decorationSpecs: nextDecorations,
    labelPackagingSpecs: nextLabels,
    packagingConfig: nextPackaging,
    qualityRequirements: nextQuality,
    drawings: nextDrawings,
    sampleRounds: nextSamples,
    compliance: nextCompliance,
    updatedAt: nowIso,
  };
}

/** Collects every unique asset ID referenced anywhere across a TechPackProject. */
export function collectReferencedAssetIds(project: TechPackProject): string[] {
  const ids = new Set<string>();
  const add = (id?: string) => {
    if (id) ids.add(id);
  };
  const addAll = (list?: string[]) => {
    if (!list) return;
    for (const id of list) if (id) ids.add(id);
  };

  addAll(project.style.referenceImageAssetIds);
  for (const pom of project.pointsOfMeasure) {
    add(pom.referenceAssetId);
    addAll(pom.supportingAssetIds);
  }
  for (const mat of project.materials ?? []) {
    addAll(mat.supportingAssetIds);
    for (const c of mat.compliance?.certificates ?? []) add(c.assetId);
    for (const t of mat.compliance?.testReports ?? []) add(t.assetId);
    for (const s of mat.compliance?.supplyChain ?? []) addAll(s.evidenceAssetIds);
  }
  for (const bom of project.bomEntries) addAll(bom.supportingAssetIds);
  for (const cw of project.colorways) {
    addAll(cw.supportingAssetIds);
    for (const dip of cw.labDips ?? []) addAll(dip.spectralAssetIds);
  }
  for (const con of project.constructionSpecs) addAll(con.supportingAssetIds);
  for (const dec of project.decorationSpecs) {
    add(dec.artworkAssetId);
    addAll(dec.supportingAssetIds);
  }
  for (const lbl of project.labelPackagingSpecs) {
    add(lbl.artworkAssetId);
    addAll(lbl.supportingAssetIds);
  }
  addAll(project.packagingConfig?.supportingAssetIds);
  for (const q of project.qualityRequirements ?? []) addAll(q.supportingEvidenceAssetIds);
  for (const drw of project.drawings) add(drw.backgroundAssetId);
  for (const round of project.sampleRounds ?? []) {
    addAll(round.photoAssetIds);
    for (const m of round.measurements) addAll(m.photoAssetIds);
    for (const c of round.comments) addAll(c.photoAssetIds);
  }
  add(project.compliance?.childSafety?.cpcAssetId);
  for (const c of project.compliance?.productCertificates ?? []) add(c.assetId);
  return Array.from(ids);
}
