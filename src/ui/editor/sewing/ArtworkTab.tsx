import { useState } from 'react';
import type { DecorationMethod, DecorationSpec, TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { SEWING_STEP } from '../../copy/terms';
import { VALIDATION_HIGHLIGHT_RING } from '../focusTarget';
import {
  addArtwork,
  DECORATION_METHOD_NAMES,
  removeArtwork,
  setArtworkDimensions,
  updateArtwork,
} from './sewingChanges';

export type ArtworkTabProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  highlightedEntityId?: string | null;
  onClearHighlight?: () => void;
};

const now = () => new Date().toISOString();

function ArtworkSheet({
  project,
  artwork,
  isReadOnly,
  actorId,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  artwork: DecorationSpec | null;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const activeArtwork = useLastNonNull(artwork);
  const commitChange = (next: TechPackProject) => {
    if (!artwork) return;
    onChange(next);
  };
  return (
    <Sheet
      title={activeArtwork ? `${activeArtwork.code} · ${activeArtwork.name || 'Artwork'}` : ''}
      width="wide"
      isOpen={Boolean(artwork)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activeArtwork && (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Artwork code"
                value={activeArtwork.code}
                maxLength={32}
                isReadOnly={isReadOnly}
                onChange={(code) =>
                  commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, code }), now()))
                }
              />
              <TextField
                label="Artwork name"
                value={activeArtwork.name}
                maxLength={120}
                isReadOnly={isReadOnly}
                onChange={(name) =>
                  commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, name }), now()))
                }
              />
              <SelectWithCustom
                label="How it is made"
                options={Object.entries(DECORATION_METHOD_NAMES).map(([id, label]) => ({ id, label }))}
                customOptionId="other"
                selectedKey={activeArtwork.method}
                customValue={activeArtwork.customMethodLabel ?? ''}
                customFieldLabel="Describe your artwork technique"
                customPlaceholder="e.g. 3D Chenille Patch"
                isDisabled={isReadOnly}
                onSelectChange={(val) =>
                  commitChange(
                    updateArtwork(project, activeArtwork.id, (d) => ({ ...d, method: val as DecorationMethod }), now()),
                  )
                }
                onCustomChange={(customMethodLabel) =>
                  commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, customMethodLabel }), now()))
                }
              />
              <TextField
                label="Size (width × height)"
                placeholder="e.g. 10 × 6 cm"
                value={activeArtwork.dimensionsSpec.value ?? ''}
                isReadOnly={isReadOnly}
                onChange={(val) => commitChange(setArtworkDimensions(project, activeArtwork.id, val, actorId, now()))}
              />
            </div>

            <TextField
              label="Where it sits (placement and landmark)"
              placeholder="e.g. Left chest, 18 cm below shoulder seam"
              value={activeArtwork.placement}
              maxLength={160}
              isReadOnly={isReadOnly}
              onChange={(placement) =>
                commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, placement }), now()))
              }
            />

            <CheckboxRow
              label="Position approved for production (not just a visual preview)"
              isSelected={Boolean(activeArtwork.isPositionManufacturingApproved)}
              isDisabled={isReadOnly}
              onChange={(approved) =>
                commitChange(
                  updateArtwork(
                    project,
                    activeArtwork.id,
                    (d) => ({ ...d, isPositionManufacturingApproved: approved }),
                    now(),
                  ),
                )
              }
            />

            <MediaAttachmentStrip
              projectId={project.id}
              assetIds={Array.from(
                new Set([
                  ...(activeArtwork.artworkAssetId ? [activeArtwork.artworkAssetId] : []),
                  ...(activeArtwork.supportingAssetIds ?? []),
                ]),
              )}
              category="artwork_graphic"
              label="Artwork files & placement mockup"
              helpText="Upload PNG, SVG, PDF, AI, EPS, PSD, or embroidery files (DST / EMB / PES)."
              isReadOnly={isReadOnly}
              onChange={(ids) =>
                commitChange(
                  updateArtwork(
                    project,
                    activeArtwork.id,
                    (d) => ({
                      ...d,
                      artworkAssetId: ids[0],
                      supportingAssetIds: ids,
                    }),
                    now(),
                  ),
                )
              }
            />

            <TextField
              label="Production notes"
              multiline
              value={activeArtwork.productionNotes}
              maxLength={400}
              isReadOnly={isReadOnly}
              onChange={(productionNotes) =>
                commitChange(updateArtwork(project, activeArtwork.id, (d) => ({ ...d, productionNotes }), now()))
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isReadOnly ? (
                <Button
                  variant="quiet"
                  onPress={() => {
                    commitChange(removeArtwork(project, activeArtwork.id, now()));
                    close();
                  }}
                >
                  {SEWING_STEP.remove(activeArtwork.code)}
                </Button>
              ) : (
                <span />
              )}
              <Button variant="primary" onPress={close}>
                {SEWING_STEP.done}
              </Button>
            </div>
          </div>
        )
      }
    </Sheet>
  );
}

export function ArtworkTab({
  project,
  isReadOnly,
  actorId,
  onChange,
  highlightedEntityId,
  onClearHighlight,
}: ArtworkTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const editing = project.decorationSpecs.find((d) => d.id === editingId) ?? null;

  return (
    <section aria-labelledby="sewing-artwork-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
      <StatusMessage message={status} tone="info" visuallyHidden />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="sewing-artwork-title" className="text-body font-bold">
            {SEWING_STEP.artworkTitle} ({project.decorationSpecs.length})
          </h3>
          <p className="text-label text-muted">{SEWING_STEP.artworkHelp}</p>
        </div>
        {!isReadOnly && (
          <Button
            size="small"
            onPress={() => {
              const { project: next, created } = addArtwork(project, actorId, now());
              onChange(next);
              setEditingId(created.id);
              setStatus(`Added ${created.code}.`);
            }}
          >
            {SEWING_STEP.addArtwork}
          </Button>
        )}
      </div>

      {project.decorationSpecs.length === 0 ? (
        <p className="text-label text-muted">{SEWING_STEP.noArtwork}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {project.decorationSpecs.map((dec) => (
            <li
              key={dec.id}
              data-entity-id={dec.id}
              tabIndex={-1}
              data-validation-highlight={highlightedEntityId === dec.id ? 'true' : undefined}
              onBlur={(e) => {
                if (highlightedEntityId === dec.id && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  onClearHighlight?.();
                }
              }}
              className={`flex flex-col justify-between gap-3 rounded-card bg-raised p-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                highlightedEntityId === dec.id ? VALIDATION_HIGHLIGHT_RING : ''
              }`}
            >
              <div className="flex flex-col gap-1">
                <p className="font-semibold text-body [overflow-wrap:anywhere]">
                  <span className="font-mono">{dec.code}</span> · {dec.name}
                </p>
                <p className="text-label text-muted [overflow-wrap:anywhere]">
                  {DECORATION_METHOD_NAMES[dec.method]} · {dec.placement || 'Placement not set'}
                </p>
                <p className="text-label text-muted [overflow-wrap:anywhere]">
                  {dec.dimensionsSpec.value || 'Size not set'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusChip tone={dec.isPositionManufacturingApproved ? 'done' : 'todo'}>
                  {dec.isPositionManufacturingApproved ? 'Position approved' : 'Preview only'}
                </StatusChip>
                <Button size="small" onPress={() => setEditingId(dec.id)}>
                  {SEWING_STEP.edit(dec.code)}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ArtworkSheet
        project={project}
        artwork={editing}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
        onClose={() => setEditingId(null)}
      />
    </section>
  );
}
