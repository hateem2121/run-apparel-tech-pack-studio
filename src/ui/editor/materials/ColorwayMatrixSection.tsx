import { useEffect, useState } from 'react';
import { inferMaterialClass } from '../../../domain/bomSyncEngine';
import type { LibraryColorwayRecord } from '../../../domain/materialLibrarySchemas';
import { loadPantoneCatalog, type PantoneSwatch } from '../../../domain/pantoneCatalog';
import type { TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import { MatrixShadePicker } from './MatrixShadePicker';
import { updateColorwayComponentShade } from './materialChanges';

export type ColorwayMatrixSectionProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
};

const now = () => new Date().toISOString();

/**
 * Visual Colourway × Fabric/Trim Shade Matrix.
 * Maps every active colorway to each garment layer and trim in one grid,
 * automatically synchronizing `bomEntry.colorwayMappings` and clearing VAL-CW-002.
 */
export function ColorwayMatrixSection({ project, isReadOnly, actorId, onChange }: ColorwayMatrixSectionProps) {
  const colours = project.colorways;
  const components = project.materials ?? [];
  const [pantoneCatalog, setPantoneCatalog] = useState<readonly PantoneSwatch[]>([]);
  const [libraryColorways, setLibraryColorways] = useState<readonly LibraryColorwayRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    void loadPantoneCatalog().then((items) => {
      if (!cancelled) setPantoneCatalog(items);
    });
    void techPackApiClient
      .listLibraryColorways()
      .then((res) => {
        if (!cancelled) setLibraryColorways(res.colorways);
      })
      .catch(() => {
        // Offline or unauthenticated sessions gracefully fall back to project & Pantone swatches.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (colours.length === 0 || components.length === 0) {
    return null;
  }

  const getShade = (colorwayId: string, matId: string, matCode: string, isTrim: boolean): string => {
    const bom = project.bomEntries.find((b) => b.materialId === matId || b.partCode === matCode);
    if (bom?.colorwayMappings[colorwayId]) return bom.colorwayMappings[colorwayId];
    const cw = colours.find((c) => c.id === colorwayId);
    return isTrim ? (cw?.trimColorMappings?.[matCode] ?? '') : (cw?.materialColorMappings?.[matCode] ?? '');
  };

  const applyDtmRow = (colorwayId: string, colourLabel: string) => {
    let next = project;
    const ts = now();
    for (const mat of components) {
      next = updateColorwayComponentShade(next, colorwayId, mat.id, `DTM — ${colourLabel}`, actorId, ts);
    }
    onChange(next);
  };

  return (
    <section
      aria-labelledby="colorway-matrix-title"
      className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
      data-testid="colorway-matrix-section"
    >
      <div className="flex flex-col gap-1">
        <h3 id="colorway-matrix-title" className="text-body font-bold">
          Colourway shade matrix (which shade for each layer &amp; trim)
        </h3>
        <p className="text-label text-muted">
          Assign Pantone TCX, lab-dip, brand library, or dyed-to-match (DTM) shades per BOM component (or click “Match
          all”).
        </p>
      </div>

      <ScrollableRegion aria-label="Colourway shade matrix" showScrollHint>
        <table className="w-full border-collapse text-left text-compact">
          <thead>
            <tr className="border-b border-line text-muted">
              <th
                scope="col"
                data-sticky-col=""
                className="sticky left-0 z-10 min-w-28 max-w-36 border-r border-line bg-surface py-2 pr-3 font-semibold"
              >
                Colourway
              </th>
              {components.map((mat) => (
                <th key={mat.id} scope="col" className="min-w-44 px-2 py-2 font-semibold">
                  <span className="block font-mono text-micro">{mat.materialCode}</span>
                  <span className="line-clamp-1 font-normal text-text">{mat.materialName}</span>
                </th>
              ))}
              {!isReadOnly && (
                <th scope="col" className="py-2 pl-2 text-right font-semibold">
                  Quick fill
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {colours.map((colour) => {
              const label = colour.pantoneOrColorRef.value
                ? `${colour.name} (${colour.pantoneOrColorRef.value})`
                : colour.name;
              return (
                <tr key={colour.id} className="border-b border-line">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 min-w-28 max-w-36 border-r border-line bg-surface py-2.5 pr-3 font-medium text-text"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className="size-4 shrink-0 rounded-chip border border-line bg-wash"
                        style={colour.hexPreview ? { backgroundColor: colour.hexPreview } : undefined}
                      />
                      <span className="font-mono text-micro text-muted">{colour.code}</span>
                      <span>{colour.name}</span>
                    </div>
                  </th>
                  {components.map((mat) => {
                    const isTrim = inferMaterialClass(mat) === 'trim';
                    const value = getShade(colour.id, mat.id, mat.materialCode, isTrim);
                    return (
                      <td key={mat.id} className="px-2 py-2">
                        <MatrixShadePicker
                          ariaLabel={`Shade for ${colour.name} on ${mat.materialName}`}
                          value={value}
                          placeholder={isTrim ? 'Select trim shade / DTM' : 'Select Pantone / DTM'}
                          isReadOnly={isReadOnly}
                          rowColorway={colour}
                          projectColorways={colours}
                          libraryColorways={libraryColorways}
                          pantoneCatalog={pantoneCatalog}
                          onChange={(nextShade) =>
                            onChange(
                              updateColorwayComponentShade(project, colour.id, mat.id, nextShade, actorId, now()),
                            )
                          }
                        />
                      </td>
                    );
                  })}
                  {!isReadOnly && (
                    <td className="py-2 pl-2 text-right">
                      <Button size="small" variant="quiet" onPress={() => applyDtmRow(colour.id, label)}>
                        Match all
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollableRegion>
    </section>
  );
}
