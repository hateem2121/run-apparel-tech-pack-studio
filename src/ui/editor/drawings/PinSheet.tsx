import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DrawingAnnotation, TechnicalDrawingDoc, TechPackProject } from '../../../domain/schemas';
import type { DrawingLinkIntegrityIssue } from '../../../services/drawingAdapter';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { parseMeasureInput } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { DRAWINGS_STEP } from '../../copy/terms';
import { clampArtboardPoint } from '../useSvgCanvasKeyboard';
import {
  addPin,
  coordsForSpot,
  PIN_SPOT_PRESETS,
  type PinLinkTarget,
  type PinSpotKey,
  removePin,
  repairBrokenLink,
  setPinLink,
  updatePin,
} from './drawingChanges';

const now = () => new Date().toISOString();

function encodeLink(ann: DrawingAnnotation | null): string {
  if (!ann) return 'plain';
  if (ann.linkedPomId) return `pom:${ann.linkedPomId}`;
  if (ann.linkedBomId) return `bom:${ann.linkedBomId}`;
  if (ann.linkedConstructionId) return `construction:${ann.linkedConstructionId}`;
  return 'plain';
}

function decodeLink(encoded: string): PinLinkTarget {
  if (encoded === 'plain' || !encoded.includes(':')) return { type: 'plain_note' };
  const [prefix, ...rest] = encoded.split(':');
  const id = rest.join(':');
  if (prefix === 'pom' || prefix === 'bom' || prefix === 'construction') {
    return { type: prefix, id };
  }
  return { type: 'plain_note' };
}

export function PinSheet({
  project,
  drawing,
  mode,
  pin,
  initialKind = 'pin',
  initialCoords,
  isReadOnly,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  drawing: TechnicalDrawingDoc | null;
  mode: 'add' | 'edit' | null;
  pin: DrawingAnnotation | null;
  initialKind?: 'pin' | 'text';
  initialCoords?: { anchorX: number; anchorY: number; targetX: number; targetY: number } | null;
  isReadOnly: boolean;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const [label, setLabel] = useState('');
  const [spot, setSpot] = useState<PinSpotKey>('chest');
  const [anchorX, setAnchorX] = useState('480');
  const [anchorY, setAnchorY] = useState('210');
  const [targetX, setTargetX] = useState('590');
  const [targetY, setTargetY] = useState('162');
  const [linkChoice, setLinkChoice] = useState('plain');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mode || !drawing) return;
    setError(null);
    if (mode === 'edit' && pin) {
      setLabel(pin.label);
      setSpot('custom');
      setAnchorX(String(Math.round(pin.anchorX)));
      setAnchorY(String(Math.round(pin.anchorY)));
      setTargetX(String(Math.round(pin.targetX)));
      setTargetY(String(Math.round(pin.targetY)));
      setLinkChoice(encodeLink(pin));
      setNotes(pin.notes ?? '');
      return;
    }
    setLabel('');
    setNotes('');
    setLinkChoice('plain');
    if (initialCoords) {
      setSpot('custom');
      setAnchorX(String(Math.round(initialCoords.anchorX)));
      setAnchorY(String(Math.round(initialCoords.anchorY)));
      setTargetX(String(Math.round(initialCoords.targetX)));
      setTargetY(String(Math.round(initialCoords.targetY)));
    } else {
      const coords = coordsForSpot(drawing, 'chest');
      setSpot('chest');
      setAnchorX(String(coords.anchorX));
      setAnchorY(String(coords.anchorY));
      setTargetX(String(coords.targetX));
      setTargetY(String(coords.targetY));
    }
  }, [mode, pin, drawing, initialCoords]);

  const isOpen = Boolean(mode && drawing);
  const active = useLastNonNull(mode && drawing ? { mode, drawing, pin, initialKind } : null);
  const activeDrawing = active?.drawing ?? null;
  const activeMode = active?.mode ?? null;
  const activePin = active?.pin ?? null;
  const activeInitialKind = active?.initialKind ?? 'pin';

  const artW = activeDrawing?.artboard?.width || 1000;
  const artH = activeDrawing?.artboard?.height || 620;
  const gridStep = activeDrawing?.artboard?.gridSize || 20;

  const parseCoord = (raw: string, fallback: number) => {
    const parsed = parseMeasureInput(raw, false);
    return !('error' in parsed) && parsed.value !== null ? parsed.value : fallback;
  };

  const nudgeCoordPair = (which: 'anchor' | 'target', dx: number, dy: number) => {
    setSpot('custom');
    if (which === 'anchor') {
      const next = clampArtboardPoint(parseCoord(anchorX, 480) + dx, parseCoord(anchorY, 210) + dy, artW, artH);
      setAnchorX(String(next.x));
      setAnchorY(String(next.y));
    } else {
      const next = clampArtboardPoint(parseCoord(targetX, 590) + dx, parseCoord(targetY, 162) + dy, artW, artH);
      setTargetX(String(next.x));
      setTargetY(String(next.y));
    }
  };
  const isAdd = activeMode === 'add';
  const isTextNote = isAdd ? activeInitialKind === 'text' : activePin?.annotationKind === 'text_note';
  const title = !activeMode
    ? ''
    : isAdd
      ? isTextNote
        ? 'Add drawing note'
        : DRAWINGS_STEP.addPin
      : isTextNote
        ? `Note · ${activePin?.label ?? ''}`
        : `Pin ${activePin?.badgeNumber ?? ''} · ${activePin?.label ?? ''}`;

  const linkItems: Array<{ id: string; label: string }> = [
    { id: 'plain', label: 'Plain note (no link)' },
    ...project.pointsOfMeasure.map((p) => ({ id: `pom:${p.id}`, label: `Measurement: ${p.pomCode} · ${p.name}` })),
    ...project.bomEntries.map((b) => ({ id: `bom:${b.id}`, label: `Part: ${b.partCode} · ${b.componentName}` })),
    ...project.constructionSpecs.map((c) => ({
      id: `construction:${c.id}`,
      label: `Sewing: ${c.operationCode} · ${c.areaOrSeam}`,
    })),
  ];

  const handleSave = (close: () => void) => {
    if (!mode || !drawing) return;
    if (!label.trim()) {
      setError('Write a short label for this pin.');
      return;
    }
    const anchorPt = clampArtboardPoint(parseCoord(anchorX, 480), parseCoord(anchorY, 210), artW, artH);
    const badgePt = clampArtboardPoint(
      parseCoord(targetX, Math.min(artW - 36, anchorPt.x + 110)),
      parseCoord(targetY, Math.max(36, anchorPt.y - 48)),
      artW,
      artH,
    );
    const target = decodeLink(linkChoice);

    if (mode === 'add') {
      const { project: next } = addPin(
        project,
        drawing.id,
        {
          label: label.trim(),
          kind: initialKind === 'text' ? 'text_note' : undefined,
          spotKey: spot,
          anchorX: anchorPt.x,
          anchorY: anchorPt.y,
          targetX: badgePt.x,
          targetY: badgePt.y,
          linkedPomId: initialKind === 'text' ? undefined : target.type === 'pom' ? target.id : undefined,
          linkedBomId: initialKind === 'text' ? undefined : target.type === 'bom' ? target.id : undefined,
          linkedConstructionId:
            initialKind === 'text' ? undefined : target.type === 'construction' ? target.id : undefined,
          notes,
        },
        now(),
      );
      onChange(next);
      close();
      return;
    }

    if (pin) {
      let next = updatePin(
        project,
        drawing.id,
        pin.id,
        {
          label: label.trim(),
          anchorX: anchorPt.x,
          anchorY: anchorPt.y,
          targetX: badgePt.x,
          targetY: badgePt.y,
          notes,
        },
        now(),
      );
      next = setPinLink(next, drawing.id, pin.id, target, now());
      onChange(next);
      close();
    }
  };

  return (
    <Sheet
      title={title}
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activeDrawing && (
          <div className="flex flex-col gap-6">
            <TextField
              label="Pin label"
              placeholder="e.g. Chest width or Side seam"
              value={label}
              maxLength={120}
              isReadOnly={isReadOnly}
              errorMessage={error}
              onChange={(v) => {
                setLabel(v);
                if (error) setError(null);
              }}
            />

            <Select
              label="Link to"
              value={linkChoice}
              isDisabled={isReadOnly}
              onChange={(v) => v && setLinkChoice(String(v))}
            >
              {linkItems.map((item) => (
                <SelectItem key={item.id} id={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>

            <Select
              label="Spot on the drawing"
              value={spot}
              isDisabled={isReadOnly}
              onChange={(v) => {
                const key = String(v ?? 'custom') as PinSpotKey;
                setSpot(key);
                if (key !== 'custom') {
                  const coords = coordsForSpot(activeDrawing, key);
                  setAnchorX(String(coords.anchorX));
                  setAnchorY(String(coords.anchorY));
                  setTargetX(String(coords.targetX));
                  setTargetY(String(coords.targetY));
                }
              }}
            >
              {PIN_SPOT_PRESETS.map((p) => (
                <SelectItem key={p.key} id={p.key}>
                  {p.label}
                </SelectItem>
              ))}
              <SelectItem id="custom">Custom position (X and Y)</SelectItem>
            </Select>

            <TechnicalDetailsDisclosure title="Exact position & badge coordinates (optional)">
              <div className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label="Spot X"
                    inputMode="numeric"
                    value={anchorX}
                    isReadOnly={isReadOnly}
                    onChange={(v) => {
                      setSpot('custom');
                      setAnchorX(v);
                    }}
                  />
                  <TextField
                    label="Spot Y"
                    inputMode="numeric"
                    value={anchorY}
                    isReadOnly={isReadOnly}
                    onChange={(v) => {
                      setSpot('custom');
                      setAnchorY(v);
                    }}
                  />
                </div>
                {!isReadOnly && (
                  <fieldset
                    aria-label="Nudge spot position"
                    className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0"
                  >
                    <span className="text-label text-muted">Nudge spot ({gridStep} units):</span>
                    <Button
                      size="small"
                      aria-label="Nudge spot left"
                      onPress={() => nudgeCoordPair('anchor', -gridStep, 0)}
                    >
                      <ArrowLeft aria-hidden className="size-4" />
                      Left
                    </Button>
                    <Button
                      size="small"
                      aria-label="Nudge spot right"
                      onPress={() => nudgeCoordPair('anchor', gridStep, 0)}
                    >
                      <ArrowRight aria-hidden className="size-4" />
                      Right
                    </Button>
                    <Button
                      size="small"
                      aria-label="Nudge spot up"
                      onPress={() => nudgeCoordPair('anchor', 0, -gridStep)}
                    >
                      <ArrowUp aria-hidden className="size-4" />
                      Up
                    </Button>
                    <Button
                      size="small"
                      aria-label="Nudge spot down"
                      onPress={() => nudgeCoordPair('anchor', 0, gridStep)}
                    >
                      <ArrowDown aria-hidden className="size-4" />
                      Down
                    </Button>
                  </fieldset>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label="Badge X"
                    inputMode="numeric"
                    value={targetX}
                    isReadOnly={isReadOnly}
                    onChange={(v) => {
                      setSpot('custom');
                      setTargetX(v);
                    }}
                  />
                  <TextField
                    label="Badge Y"
                    inputMode="numeric"
                    value={targetY}
                    isReadOnly={isReadOnly}
                    onChange={(v) => {
                      setSpot('custom');
                      setTargetY(v);
                    }}
                  />
                </div>
                {!isReadOnly && (
                  <fieldset
                    aria-label="Nudge badge position"
                    className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0"
                  >
                    <span className="text-label text-muted">Nudge badge ({gridStep} units):</span>
                    <Button
                      size="small"
                      aria-label="Nudge badge left"
                      onPress={() => nudgeCoordPair('target', -gridStep, 0)}
                    >
                      <ArrowLeft aria-hidden className="size-4" />
                      Left
                    </Button>
                    <Button
                      size="small"
                      aria-label="Nudge badge right"
                      onPress={() => nudgeCoordPair('target', gridStep, 0)}
                    >
                      <ArrowRight aria-hidden className="size-4" />
                      Right
                    </Button>
                    <Button
                      size="small"
                      aria-label="Nudge badge up"
                      onPress={() => nudgeCoordPair('target', 0, -gridStep)}
                    >
                      <ArrowUp aria-hidden className="size-4" />
                      Up
                    </Button>
                    <Button
                      size="small"
                      aria-label="Nudge badge down"
                      onPress={() => nudgeCoordPair('target', 0, gridStep)}
                    >
                      <ArrowDown aria-hidden className="size-4" />
                      Down
                    </Button>
                  </fieldset>
                )}
              </div>
            </TechnicalDetailsDisclosure>

            <TextField
              label="Notes"
              multiline
              value={notes}
              maxLength={300}
              isReadOnly={isReadOnly}
              onChange={setNotes}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isAdd && activePin && !isReadOnly ? (
                <Button
                  variant="quiet"
                  onPress={() => {
                    if (!drawing || !pin) return;
                    onChange(removePin(project, drawing.id, pin.id, now()));
                    close();
                  }}
                >
                  Remove pin
                </Button>
              ) : (
                <span />
              )}
              <div className="flex flex-wrap gap-3">
                <Button onPress={close}>{DRAWINGS_STEP.cancel}</Button>
                {!isReadOnly && (
                  <Button variant="primary" onPress={() => handleSave(close)}>
                    {isAdd ? DRAWINGS_STEP.placePin : DRAWINGS_STEP.done}
                  </Button>
                )}
              </div>
            </div>
          </div>
        )
      }
    </Sheet>
  );
}

export function RepairLinkDialog({
  project,
  issue,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  issue: DrawingLinkIntegrityIssue | null;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const [choice, setChoice] = useState('plain');
  const activeIssue = useLastNonNull(issue);

  const lastIssueRef = useRef(issue);
  useEffect(() => {
    if (!issue || lastIssueRef.current === issue) return;
    lastIssueRef.current = issue;
    setChoice('plain');
  }, [issue]);

  const items: Array<{ id: string; label: string }> = [
    { id: 'plain', label: 'Keep as a plain drawing note' },
    ...(activeIssue && (activeIssue.kind === 'orphaned_pom_link' || activeIssue.kind === 'unlinked_callout')
      ? project.pointsOfMeasure.map((p) => ({ id: `pom:${p.id}`, label: `Measurement: ${p.pomCode} · ${p.name}` }))
      : []),
    ...(activeIssue && (activeIssue.kind === 'orphaned_bom_link' || activeIssue.kind === 'unlinked_callout')
      ? project.bomEntries.map((b) => ({ id: `bom:${b.id}`, label: `Part: ${b.partCode} · ${b.componentName}` }))
      : []),
    ...(activeIssue && (activeIssue.kind === 'orphaned_construction_link' || activeIssue.kind === 'unlinked_callout')
      ? project.constructionSpecs.map((c) => ({
          id: `construction:${c.id}`,
          label: `Sewing: ${c.operationCode} · ${c.areaOrSeam}`,
        }))
      : []),
  ];

  return (
    <Dialog
      title="Fix drawing pin link"
      isOpen={Boolean(issue)}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activeIssue && (
          <div className="flex flex-col gap-4">
            <p className="text-label text-muted">
              {activeIssue.annotationLabel} ({activeIssue.drawingTitle}). The pin stays on the drawing — pick what it
              should point to.
            </p>
            <Select label="Link this pin to" value={choice} onChange={(v) => v && setChoice(String(v))}>
              {items.map((item) => (
                <SelectItem key={item.id} id={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>
            <div className="flex flex-wrap justify-end gap-3">
              <Button onPress={close}>{DRAWINGS_STEP.cancel}</Button>
              <Button
                variant="primary"
                onPress={() => {
                  if (!issue) return;
                  onChange(repairBrokenLink(project, issue, decodeLink(choice), now()));
                  close();
                }}
              >
                Apply link
              </Button>
            </div>
          </div>
        )
      }
    </Dialog>
  );
}
