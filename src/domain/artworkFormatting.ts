import type { ColorwayVariant, DecorationColorwayInkMapping, DecorationSpec } from './schemas';

function formatColorwayCodeLabel(cw: Pick<ColorwayVariant, 'code' | 'name'>): string {
  return cw.name ? `${cw.code} (${cw.name})` : cw.code;
}

export function resolveApplicableColorways(
  decoration: DecorationSpec,
  colorways: readonly ColorwayVariant[],
): ColorwayVariant[] {
  const ids = decoration.applicableColorwayIds ?? [];
  if (ids.length === 0) return [...colorways];
  const idSet = new Set(ids);
  return colorways.filter((c) => idSet.has(c.id));
}

export function formatApplicableColorwaysSummary(
  decoration: DecorationSpec,
  colorways: readonly ColorwayVariant[],
): string {
  const ids = decoration.applicableColorwayIds ?? [];
  if (ids.length === 0) return colorways.length > 0 ? 'All colourways' : '';
  const byId = new Map(colorways.map((c) => [c.id, c]));
  const labels = ids.map((id) => {
    const cw = byId.get(id);
    return cw ? formatColorwayCodeLabel(cw) : id;
  });
  return labels.join(', ');
}

export function formatApplicableSizesSummary(decoration: DecorationSpec): string {
  const codes = decoration.applicableSizeCodes ?? [];
  if (codes.length === 0) return '';
  return codes.join(', ');
}

export function resolveInksForColorway(
  decoration: DecorationSpec,
  colorwayId: string,
): { inkColors: string[]; note: string; isOverride: boolean } {
  const override = (decoration.colorwayInkMappings ?? []).find((m) => m.colorwayId === colorwayId);
  if (override && (override.inkColors.length > 0 || override.note.trim().length > 0)) {
    return {
      inkColors: override.inkColors.length > 0 ? override.inkColors : (decoration.artworkColors ?? []),
      note: override.note,
      isOverride: true,
    };
  }
  return {
    inkColors: decoration.artworkColors ?? [],
    note: decoration.colorwayNote ?? '',
    isOverride: false,
  };
}

export function formatColorwayInkBreakdownInline(
  decoration: DecorationSpec,
  colorways: readonly ColorwayVariant[],
): string {
  const mappings = (decoration.colorwayInkMappings ?? []).filter(
    (m) => m.inkColors.length > 0 || m.note.trim().length > 0,
  );
  if (mappings.length === 0) return '';
  const byId = new Map(colorways.map((c) => [c.id, c]));
  return mappings
    .map((m) => {
      const cw = byId.get(m.colorwayId);
      const cwLabel = cw ? formatColorwayCodeLabel(cw) : m.colorwayId;
      const parts = [m.inkColors.join(', '), m.note.trim() ? `(${m.note.trim()})` : ''].filter(Boolean).join(' ');
      return `${cwLabel}: ${parts}`;
    })
    .join('; ');
}

export type FlattenedArtworkInkRow = {
  artCode: string;
  artName: string;
  colorwayCode: string;
  colorwayName: string;
  inkColors: string;
  note: string;
};

export function buildArtworkColorwayInkRows(
  decorations: readonly DecorationSpec[],
  colorways: readonly ColorwayVariant[],
): FlattenedArtworkInkRow[] {
  const byId = new Map(colorways.map((c) => [c.id, c]));
  const rows: FlattenedArtworkInkRow[] = [];
  for (const dec of decorations) {
    const mappings: DecorationColorwayInkMapping[] = (dec.colorwayInkMappings ?? []).filter(
      (m) => m.inkColors.length > 0 || m.note.trim().length > 0,
    );
    for (const m of mappings) {
      const cw = byId.get(m.colorwayId);
      rows.push({
        artCode: dec.code,
        artName: dec.name,
        colorwayCode: cw?.code ?? m.colorwayId,
        colorwayName: cw?.name ?? 'Unknown colourway',
        inkColors: m.inkColors.join(', ') || (dec.artworkColors ?? []).join(', ') || '—',
        note: m.note.trim() || dec.colorwayNote.trim() || '—',
      });
    }
  }
  return rows;
}
