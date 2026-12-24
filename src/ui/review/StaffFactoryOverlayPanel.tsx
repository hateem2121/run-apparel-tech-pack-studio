import { type ReactNode, useEffect, useState } from 'react';
import { type FactoryEngineeringOverlay, FactoryEngineeringOverlaySchema } from '../../domain/factoryOverlaySchemas';
import type { TechPackProject } from '../../domain/schemas';
import { techPackApiClient } from '../../services/apiClient';
import { Button } from '../components/Button';
import { DecimalField } from '../components/DecimalField';
import { TextField } from '../components/TextField';

export type StaffFactoryOverlayPanelProps = {
  project: TechPackProject;
  /** Optional preloaded overlay (skips initial loading state; useful for deterministic rendering/tests). */
  initialOverlay?: FactoryEngineeringOverlay;
};

type FactoryOverlayCardProps = {
  legend: ReactNode;
  gridClassName: string;
  children: ReactNode;
};

/**
 * Wraps a repeated factory overlay card in a native <fieldset> + <legend>
 * (WCAG 2.2 Technique H71). Card padding lives on the outer <div> and CSS Grid
 * classes live on the inner <div> so Chromium and Safari render the legend and
 * responsive columns consistently.
 */
function FactoryOverlayCard({ legend, gridClassName, children }: FactoryOverlayCardProps) {
  return (
    <div className="min-w-0 rounded-card bg-raised p-4">
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-3 block w-full p-0 font-semibold">{legend}</legend>
        <div className={`grid min-w-0 grid-cols-1 items-end gap-3 ${gridClassName}`}>{children}</div>
      </fieldset>
    </div>
  );
}

/**
 * Staff-only Factory Engineering Overlay panel inside the Staff Review Workspace.
 * Lets RUN APPAREL staff fill manufacturer-only specs (cuttable width, marker yield,
 * waste %, ISO stitch/seam codes, QC tolerances, master carton dims) without mutating
 * the customer's immutable submitted snapshot; automatically merged into Factory PDFs.
 */
export function StaffFactoryOverlayPanel({ project, initialOverlay }: StaffFactoryOverlayPanelProps) {
  const [overlay, setOverlay] = useState<FactoryEngineeringOverlay>(() =>
    FactoryEngineeringOverlaySchema.parse(initialOverlay ?? {}),
  );
  const [stateVersion, setStateVersion] = useState(0);
  const [loading, setLoading] = useState(!initialOverlay);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (initialOverlay) return;
    let cancelled = false;
    setLoading(true);
    techPackApiClient
      .getProjectFactoryOverlay(project.id)
      .then((res) => {
        if (cancelled) return;
        setOverlay(res.overlay);
        setStateVersion(res.stateVersion);
        setDirty(false);
        setStatus(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setStatus({
            tone: 'error',
            text: err instanceof Error ? err.message : 'Could not load RUN factory engineering overlay.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, initialOverlay]);

  const update = (updater: (prev: FactoryEngineeringOverlay) => FactoryEngineeringOverlay) => {
    setOverlay((prev) => updater(prev));
    setDirty(true);
    setStatus(null);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const parsed = FactoryEngineeringOverlaySchema.parse(overlay);
      const res = await techPackApiClient.saveProjectFactoryOverlay(project.id, parsed, stateVersion);
      setOverlay(res.overlay);
      setStateVersion(res.stateVersion);
      setDirty(false);
      setStatus({ tone: 'ok', text: 'Factory engineering overlay saved. Included automatically in Factory PDFs.' });
    } catch (err) {
      setStatus({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not save factory engineering overlay.',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <p role="status" className="text-label text-muted">
        Loading RUN factory specifications…
      </p>
    );
  }

  const materials = project.materials ?? [];

  return (
    <div className="@container flex min-w-0 flex-col gap-6" data-testid="staff-factory-overlay-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-body font-bold">RUN APPAREL Factory Engineering Specs</h2>
          <p className="max-w-prose text-label text-muted">
            Fill manufacturer-only specs here. The customer’s submitted snapshot stays untouched, and these values merge
            automatically into the Factory Production PDF and Excel export.
          </p>
        </div>
        <Button variant="primary" isDisabled={!dirty || saving} onPress={() => void handleSave()}>
          {saving ? 'Saving…' : dirty ? 'Save factory specs' : 'Saved'}
        </Button>
      </div>

      {status && (
        <p
          role="status"
          className={`rounded-card bg-wash p-3 text-label ${status.tone === 'error' ? 'text-danger' : 'text-accent'}`}
        >
          {status.text}
        </p>
      )}

      {/* 1. Fabric Cuttable Width & Mill Codes */}
      {materials.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3">
          <h3 className="text-body font-bold">Fabrics — Cuttable Width & Mill Reference</h3>
          <div className="flex flex-col gap-4">
            {materials.map((mat) => {
              const ov = overlay.materialOverrides[mat.id] ?? {};
              return (
                <FactoryOverlayCard
                  key={mat.id}
                  legend={
                    <>
                      <span className="font-mono">{mat.materialCode}</span> · {mat.materialName}
                    </>
                  }
                  gridClassName="@md:grid-cols-2 @xl:grid-cols-[minmax(10rem,1fr)_minmax(0,1.4fr)_minmax(10rem,1.05fr)]"
                >
                  <DecimalField
                    label={`Cuttable width (${ov.widthUnit ?? mat.widthUnit})`}
                    value={ov.usableWidth ?? mat.usableWidth.value}
                    allowZero={false}
                    onCommit={(usableWidth) =>
                      update((prev) => ({
                        ...prev,
                        materialOverrides: {
                          ...prev.materialOverrides,
                          [mat.id]: { ...prev.materialOverrides[mat.id], usableWidth },
                        },
                      }))
                    }
                  />
                  <TextField
                    label="Shrinkage allowance"
                    placeholder="e.g. ±3% warp / ±3% weft"
                    value={ov.shrinkageRequirement ?? mat.shrinkageRequirement.value ?? ''}
                    onChange={(shrinkageRequirement) =>
                      update((prev) => ({
                        ...prev,
                        materialOverrides: {
                          ...prev.materialOverrides,
                          [mat.id]: { ...prev.materialOverrides[mat.id], shrinkageRequirement },
                        },
                      }))
                    }
                  />
                  <TextField
                    label="Internal mill / article code"
                    value={ov.supplierMaterialCode ?? mat.supplierMaterialCode}
                    onChange={(supplierMaterialCode) =>
                      update((prev) => ({
                        ...prev,
                        materialOverrides: {
                          ...prev.materialOverrides,
                          [mat.id]: { ...prev.materialOverrides[mat.id], supplierMaterialCode },
                        },
                      }))
                    }
                  />
                </FactoryOverlayCard>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. BOM Marker Consumption & Waste % */}
      {project.bomEntries.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3">
          <h3 className="text-body font-bold">BOM — Marker Yield & Waste %</h3>
          <div className="flex flex-col gap-4">
            {project.bomEntries.map((bom) => {
              const ov = overlay.bomOverrides[bom.id] ?? {};
              return (
                <FactoryOverlayCard
                  key={bom.id}
                  legend={
                    <>
                      <span className="font-mono">{bom.partCode}</span> · {bom.componentName} ({bom.consumptionUnit})
                    </>
                  }
                  gridClassName="@md:grid-cols-2 @xl:grid-cols-3"
                >
                  <DecimalField
                    label={`Consumption (${bom.consumptionUnit}/pc)`}
                    value={ov.consumptionPerUnit ?? bom.consumptionPerUnit.value}
                    onCommit={(consumptionPerUnit) =>
                      update((prev) => ({
                        ...prev,
                        bomOverrides: {
                          ...prev.bomOverrides,
                          [bom.id]: { ...prev.bomOverrides[bom.id], consumptionPerUnit },
                        },
                      }))
                    }
                  />
                  <DecimalField
                    label="Waste allowance (%)"
                    value={ov.wasteAllowancePct ?? bom.wasteAllowancePct?.value ?? null}
                    max={100}
                    onCommit={(wasteAllowancePct) =>
                      update((prev) => ({
                        ...prev,
                        bomOverrides: {
                          ...prev.bomOverrides,
                          [bom.id]: { ...prev.bomOverrides[bom.id], wasteAllowancePct },
                        },
                      }))
                    }
                  />
                  <TextField
                    label="Width / marker note"
                    value={ov.widthSpec ?? bom.widthSpec.value ?? ''}
                    onChange={(widthSpec) =>
                      update((prev) => ({
                        ...prev,
                        bomOverrides: {
                          ...prev.bomOverrides,
                          [bom.id]: { ...prev.bomOverrides[bom.id], widthSpec },
                        },
                      }))
                    }
                  />
                </FactoryOverlayCard>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Sewing ISO Stitch & Seam Allowances */}
      {project.constructionSpecs.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3">
          <h3 className="text-body font-bold">Sewing — ISO Stitch Codes & Seam Allowances</h3>
          <div className="flex flex-col gap-4">
            {project.constructionSpecs.map((spec) => {
              const ov = overlay.constructionOverrides[spec.id] ?? {};
              return (
                <FactoryOverlayCard
                  key={spec.id}
                  legend={
                    <>
                      <span className="font-mono">{spec.operationCode}</span> · {spec.areaOrSeam}
                    </>
                  }
                  gridClassName="@md:grid-cols-2 @4xl:grid-cols-4"
                >
                  <TextField
                    label="ISO 4915 stitch"
                    value={ov.stitchTypeIsoCode ?? spec.stitchTypeIsoCode}
                    onChange={(stitchTypeIsoCode) =>
                      update((prev) => ({
                        ...prev,
                        constructionOverrides: {
                          ...prev.constructionOverrides,
                          [spec.id]: { ...prev.constructionOverrides[spec.id], stitchTypeIsoCode },
                        },
                      }))
                    }
                  />
                  <TextField
                    label="ISO 4916 seam"
                    value={ov.seamType ?? spec.seamType}
                    onChange={(seamType) =>
                      update((prev) => ({
                        ...prev,
                        constructionOverrides: {
                          ...prev.constructionOverrides,
                          [spec.id]: { ...prev.constructionOverrides[spec.id], seamType },
                        },
                      }))
                    }
                  />
                  <TextField
                    label="SPI / SPC"
                    value={ov.stitchesPerInchOrCm ?? spec.stitchesPerInchOrCm.value ?? ''}
                    onChange={(stitchesPerInchOrCm) =>
                      update((prev) => ({
                        ...prev,
                        constructionOverrides: {
                          ...prev.constructionOverrides,
                          [spec.id]: { ...prev.constructionOverrides[spec.id], stitchesPerInchOrCm },
                        },
                      }))
                    }
                  />
                  <TextField
                    label="Seam allowance"
                    value={ov.seamAllowance ?? spec.seamAllowance.value ?? ''}
                    onChange={(seamAllowance) =>
                      update((prev) => ({
                        ...prev,
                        constructionOverrides: {
                          ...prev.constructionOverrides,
                          [spec.id]: { ...prev.constructionOverrides[spec.id], seamAllowance },
                        },
                      }))
                    }
                  />
                </FactoryOverlayCard>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Master Carton & Engineering Notes */}
      <section className="flex min-w-0 flex-col gap-4">
        <h3 className="text-body font-bold">Master Carton & Factory Notes</h3>
        <div className="grid min-w-0 grid-cols-1 items-end gap-4 @md:grid-cols-2">
          <TextField
            label="Master carton dimensions"
            placeholder="e.g. 60 × 40 × 35 cm"
            value={
              overlay.packagingOverride?.masterCartonDimensions ??
              project.packagingConfig?.masterCartonDimensionsSpec.value ??
              ''
            }
            onChange={(masterCartonDimensions) =>
              update((prev) => ({
                ...prev,
                packagingOverride: { ...prev.packagingOverride, masterCartonDimensions },
              }))
            }
          />
          <DecimalField
            label="Pieces per master carton"
            value={overlay.packagingOverride?.unitsPerCarton ?? project.packagingConfig?.unitsPerCarton.value ?? null}
            allowZero={false}
            onCommit={(unitsPerCarton) =>
              update((prev) => ({
                ...prev,
                packagingOverride: {
                  ...prev.packagingOverride,
                  unitsPerCarton: unitsPerCarton === null ? null : Math.round(unitsPerCarton),
                },
              }))
            }
          />
        </div>
        <TextField
          label="RUN APPAREL engineering & pattern notes"
          multiline
          value={overlay.engineeringNotes}
          onChange={(engineeringNotes) => update((prev) => ({ ...prev, engineeringNotes }))}
        />
      </section>
    </div>
  );
}
