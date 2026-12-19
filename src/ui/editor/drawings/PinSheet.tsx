import { useEffect, useState } from 'react';
import type { DrawingAnnotation, TechnicalDrawingDoc, TechPackProject } from '../../../domain/schemas';
import type { DrawingLinkIntegrityIssue } from '../../../services/drawingAdapter';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { parseMeasureInput } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { DRAWINGS_STEP } from '../../copy/terms';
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
    } else {
      const coords = coordsForSpot(drawing, 'chest');
      setSpot('chest');
      setAnchorX(String(coords.anchorX));
      setAnchorY(String(coords.anchorY));
    }
  }, [mode, pin, drawing, initialCoords]);

  if (!mode || !drawing) return null;
  const isAdd = mode === 'add';
  const isTextNote = isAdd ? initialKind === 'text' : pin?.annotationKind === 'text_note';
  const title = isAdd
    ? isTextNote
      ? 'Add drawing note'
      : DRAWINGS_STEP.addPin
    : isTextNote
      ? `Note · ${pin?.label ?? ''}`
      : `Pin ${pin?.badgeNumber ?? ''} · ${pin?.label ?? ''}`;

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
    if (!label.trim()) {
      setError('Write a short label for this pin.');
      return;
    }
    const parsedX = parseMeasureInput(anchorX, false);
    const parsedY = parseMeasureInput(anchorY, false);
    const x = !('error' in parsedX) && parsedX.value !== null ? parsedX.value : 480;
    const y = !('error' in parsedY) && parsedY.value !== null ? parsedY.value : 210;
    const target = decodeLink(linkChoice);

    if (isAdd) {
      const { project: next } = addPin(
        project,
        drawing.id,
        {
          label: label.trim(),
          kind: isTextNote ? 'text_note' : undefined,
          spotKey: spot,
          anchorX: x,
          anchorY: y,
          targetX: initialCoords?.targetX,
          targetY: initialCoords?.targetY,
          linkedPomId: isTextNote ? undefined : target.type === 'pom' ? target.id : undefined,
          linkedBomId: isTextNote ? undefined : target.type === 'bom' ? target.id : undefined,
          linkedConstructionId: isTextNote ? undefined : target.type === 'construction' ? target.id : undefined,
          notes,
        },
        now(),
      );
      onChange(next);
      close();
      return;
    }

    if (pin) {
      let next = updatePin(project, drawing.id, pin.id, { label: label.trim(), anchorX: x, anchorY: y, notes }, now());
      next = setPinLink(next, drawing.id, pin.id, target, now());
      onChange(next);
      close();
    }
  };

  return (
    <Sheet
      title={title}
      width="wide"
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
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
                const coords = coordsForSpot(drawing, key);
                setAnchorX(String(coords.anchorX));
                setAnchorY(String(coords.anchorY));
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

          <TechnicalDetailsDisclosure title="Exact position coordinates (optional — drag the pin on the drawing instead)">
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
            {!isAdd && pin && !isReadOnly ? (
              <Button
                variant="quiet"
                onPress={() => {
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
      )}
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

  useEffect(() => {
    void issue;
    setChoice('plain');
  }, [issue]);

  if (!issue) return null;

  const items: Array<{ id: string; label: string }> = [
    { id: 'plain', label: 'Keep as a plain drawing note' },
    ...(issue.kind === 'orphaned_pom_link' || issue.kind === 'unlinked_callout'
      ? project.pointsOfMeasure.map((p) => ({ id: `pom:${p.id}`, label: `Measurement: ${p.pomCode} · ${p.name}` }))
      : []),
    ...(issue.kind === 'orphaned_bom_link' || issue.kind === 'unlinked_callout'
      ? project.bomEntries.map((b) => ({ id: `bom:${b.id}`, label: `Part: ${b.partCode} · ${b.componentName}` }))
      : []),
    ...(issue.kind === 'orphaned_construction_link' || issue.kind === 'unlinked_callout'
      ? project.constructionSpecs.map((c) => ({
          id: `construction:${c.id}`,
          label: `Sewing: ${c.operationCode} · ${c.areaOrSeam}`,
        }))
      : []),
  ];

  return (
    <Dialog
      title="Fix drawing pin link"
      isOpen
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex flex-col gap-4">
          <p className="text-[15px] text-muted">
            {issue.annotationLabel} ({issue.drawingTitle}). The pin stays on the drawing — pick what it should point to.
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
                onChange(repairBrokenLink(project, issue, decodeLink(choice), now()));
                close();
              }}
            >
              Apply link
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
