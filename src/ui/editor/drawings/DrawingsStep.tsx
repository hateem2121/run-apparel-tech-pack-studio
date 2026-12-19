import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ImagePlus, Link2, MousePointer, Plus, RectangleHorizontal, Slash, Trash2, Type } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ProjectAssetRecord, TechnicalDrawingDoc, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import { blobToBase64 } from '../../../services/browserUpload';
import {
  drawingDocumentService,
  ensureHydratedDrawingDoc,
  inspectProjectDrawingLinks,
  vectorCadOperations,
  type DrawingLinkIntegrityIssue,
} from '../../../services/drawingAdapter';
import { Button, ToggleButton } from '../../components/Button';
import { DeferredMenu } from '../../components/DeferredMenu';
import { Dialog } from '../../components/Dialog';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { DRAWINGS_STEP } from '../../copy/terms';
import { DrawingCanvas, type SimpleDrawingTool } from './DrawingCanvas';
import {
  addDrawingView,
  canRepairLinkIssue,
  commitDrawing,
  deleteDrawingView,
  describePinLink,
  MAX_DRAWING_TITLE_LENGTH,
  MAX_FILE_BYTES,
  renameDrawingView,
  VIEW_TYPE_NAMES,
} from './drawingChanges';
import { ExtraDetailsSection } from './ExtraDetailsSection';
import { FilesSection } from './FilesSection';
import { PinSheet, RepairLinkDialog } from './PinSheet';
import { VectorCraftSheet } from './VectorCraftSheet';

export type DrawingsStepProps = {
  project: TechPackProject;
  assets: ProjectAssetRecord[];
  assetsLoading?: boolean;
  assetsError?: string | null;
  isReadOnly: boolean;
  actorId: string;
  selectedDrawingId: string | null;
  onSelectDrawingId(id: string | null): void;
  onChange(next: TechPackProject): void;
  onAssetsChange(next: ProjectAssetRecord[]): void;
  onProjectUpdated?(next: TechPackProject): void;
  onRetryLoadAssets?: () => void;
};

const now = () => new Date().toISOString();

/**
 * Step 5, Drawings, pins, extra details and files (Plan 3, Task 7).
 * Large flat drawing, short toolbar, numbered pin list beside or under it,
 * keyboard-only pin placement, Extra details, and plain-English Files section.
 */
export function DrawingsStep({
  project,
  assets,
  assetsLoading = false,
  assetsError = null,
  isReadOnly,
  actorId,
  selectedDrawingId,
  onSelectDrawingId,
  onChange,
  onAssetsChange,
  onProjectUpdated,
  onRetryLoadAssets,
}: DrawingsStepProps) {
  const [activeTool, setActiveTool] = useState<SimpleDrawingTool>('select');
  const [zoomPercent, setZoomPercent] = useState(100);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [selectedObjectIds, setSelectedObjectIds] = useState<string[]>([]);
  const [pinSheetState, setPinSheetState] = useState<{
    mode: 'add' | 'edit';
    pinId?: string;
    kind?: 'pin' | 'text';
    coords?: { anchorX: number; anchorY: number; targetX: number; targetY: number };
  } | null>(null);
  const [repairIssue, setRepairIssue] = useState<DrawingLinkIntegrityIssue | null>(null);
  const [vectorCraftOpen, setVectorCraftOpen] = useState(false);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameTitle, setRenameTitle] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [underlayBusy, setUnderlayBusy] = useState(false);
  const [underlayError, setUnderlayError] = useState<string | null>(null);
  const underlayInputRef = useRef<HTMLInputElement>(null);

  const handleUploadUnderlay = async (file: File | undefined) => {
    if (!file || !activeDrawing || isReadOnly) return;
    if (file.size > MAX_FILE_BYTES) {
      setUnderlayError(`${file.name} is larger than 5 MB. Pick a smaller file.`);
      return;
    }
    setUnderlayError(null);
    setUnderlayBusy(true);
    try {
      const res = await techPackApiClient.uploadProjectAsset(project.id, {
        fileName: file.name,
        mimeType: file.type || 'image/png',
        contentBase64OrUtf8: await blobToBase64(file),
        encoding: 'base64',
        assetCategory: 'technical_drawing',
        isSubmissionShared: true,
      });
      onAssetsChange([res.asset, ...assets]);
      handleCommitDrawing({ ...activeDrawing, backgroundAssetId: res.asset.id });
    } catch (err) {
      setUnderlayError(err instanceof Error ? err.message : 'That sketch or photo could not be uploaded.');
    } finally {
      setUnderlayBusy(false);
    }
  };

  const rawDrawing = useMemo(
    () => project.drawings.find(d => d.id === selectedDrawingId) ?? project.drawings[0] ?? null,
    [project.drawings, selectedDrawingId],
  );
  const activeDrawing = useMemo(
    () => (rawDrawing ? ensureHydratedDrawingDoc(rawDrawing, project.style.categoryId) : null),
    [rawDrawing, project.style.categoryId],
  );
  const activeLayerId = activeDrawing?.layers.find(l => l.visible && !l.locked)?.id ?? activeDrawing?.layers[0]?.id ?? 'lyr_seams';
  const linkIssues = useMemo(() => inspectProjectDrawingLinks(project), [project]);

  const editingPin =
    pinSheetState?.mode === 'edit' && activeDrawing
      ? activeDrawing.annotations.find(a => a.id === pinSheetState.pinId) ?? null
      : null;

  const handleCommitDrawing = (nextDoc: TechnicalDrawingDoc) => {
    if (isReadOnly) return;
    onChange(commitDrawing(project, nextDoc, now()));
  };

  const handleInsertShapeAtCenter = (tool: 'add_line' | 'add_rect') => {
    if (!activeDrawing || isReadOnly) return;
    const layer = activeDrawing.layers.find(l => l.id === activeLayerId);
    if (!layer?.visible || layer.locked) return;
    const artW = activeDrawing.artboard?.width || 1000;
    const artH = activeDrawing.artboard?.height || 620;
    const cx = Math.round(artW / 2);
    const cy = Math.round(artH / 2);
    const next =
      tool === 'add_line'
        ? vectorCadOperations.addVectorShape(activeDrawing, {
            kind: 'line',
            name: `Seam line (${cx}, ${cy})`,
            layerId: activeLayerId,
            x: Math.max(0, cx - 80),
            y: cy,
            width: 160,
            height: 0,
            x2: Math.min(artW, cx + 80),
            y2: cy,
            seamStyle: 'single_needle_topstitch',
          })
        : vectorCadOperations.addVectorShape(activeDrawing, {
            kind: 'rect',
            name: `Pocket or panel (${cx}, ${cy})`,
            layerId: activeLayerId,
            x: cx - 50,
            y: cy - 40,
            width: 100,
            height: 80,
            radius: 2,
            seamStyle: 'single_needle_topstitch',
          });
    handleCommitDrawing(next);
    const created = next.vectorObjects[next.vectorObjects.length - 1];
    if (created) {
      setSelectedObjectIds([created.id]);
    }
    setActiveTool('select');
  };

  const handleNudgeSelectedShapes = (dx: number, dy: number) => {
    if (!activeDrawing || isReadOnly || selectedObjectIds.length === 0) return;
    handleCommitDrawing(vectorCadOperations.transformObjects(activeDrawing, selectedObjectIds, { dx, dy }));
  };

  const handleAddView = (viewType: TechnicalDrawingDoc['viewType']) => {
    if (isReadOnly) return;
    const { project: next, created } = addDrawingView(project, viewType, now());
    onChange(next);
    onSelectDrawingId(created.id);
  };

  const toolActions: Record<string, () => void> = {
    'zoom-in': () => setZoomPercent(z => Math.min(200, z + 25)),
    'zoom-fit': () => setZoomPercent(100),
    'zoom-out': () => setZoomPercent(z => Math.max(50, z - 25)),
    'toggle-grid': () => {
      if (!activeDrawing) return;
      handleCommitDrawing({
        ...activeDrawing,
        artboard: { ...activeDrawing.artboard, showGrid: !activeDrawing.artboard?.showGrid },
      });
    },
    'add-front': () => handleAddView('front'),
    'add-back': () => handleAddView('back'),
    'add-side': () => handleAddView('side'),
    'add-interior': () => handleAddView('interior'),
    'add-detail': () => handleAddView('detail'),
    'rename-view': () => {
      if (!activeDrawing || isReadOnly) return;
      setRenameTitle(activeDrawing.title);
      setRenameError(null);
      setRenameDialogOpen(true);
    },
    'delete-view': () => {
      if (!activeDrawing || isReadOnly) return;
      setDeleteDialogOpen(true);
    },
    'export-svg': () => {
      if (!activeDrawing) return;
      const svg = drawingDocumentService.exportStandaloneSvg(activeDrawing);
      downloadBlob(
        new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
        `${project.style.styleCode}-${activeDrawing.viewType}-flat.svg`,
      );
    },
    'open-vectorcraft': () => setVectorCraftOpen(true),
  };

  const toolMenuItems = [
    { id: 'zoom-in', textValue: 'Zoom in', content: `Zoom in (${Math.min(200, zoomPercent + 25)}%)` },
    { id: 'zoom-fit', textValue: 'Fit drawing', content: 'Fit drawing to width (100%)' },
    { id: 'zoom-out', textValue: 'Zoom out', content: `Zoom out (${Math.max(50, zoomPercent - 25)}%)` },
    ...(activeDrawing && !isReadOnly
      ? [
          {
            id: 'toggle-grid',
            textValue: activeDrawing.artboard?.showGrid ? 'Hide grid' : 'Show grid',
            content: activeDrawing.artboard?.showGrid ? 'Hide grid' : 'Show grid',
          },
        ]
      : []),
    ...(!isReadOnly
      ? [
          { id: 'add-front', textValue: 'Add Front view', content: 'Add Front view' },
          { id: 'add-back', textValue: 'Add Back view', content: 'Add Back view' },
          { id: 'add-side', textValue: 'Add Side view', content: 'Add Side view' },
          { id: 'add-interior', textValue: 'Add Inside view', content: 'Add Inside view' },
          { id: 'add-detail', textValue: 'Add Detail view', content: 'Add Detail view' },
        ]
      : []),
    ...(activeDrawing && !isReadOnly
      ? [
          { id: 'rename-view', textValue: 'Rename view', content: 'Rename view' },
          { id: 'delete-view', textValue: 'Delete view', content: 'Delete view' },
        ]
      : []),
    ...(activeDrawing
      ? [
          { id: 'export-svg', textValue: 'Download SVG', content: 'Download drawing (SVG)' },
          { id: 'open-vectorcraft', textValue: 'VectorCraft', content: 'Open VectorCraft CAD editor' },
        ]
      : []),
  ];

  const disabledToolKeys = [
    ...(zoomPercent >= 200 ? ['zoom-in'] : []),
    ...(zoomPercent <= 50 ? ['zoom-out'] : []),
  ];

  return (
    <div className="flex flex-col gap-8" data-testid="drawings-step">
      {/* 1. Flat drawings & numbered pins */}
      <section aria-labelledby="drawings-main-title" className="flex flex-col gap-5 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="drawings-main-title" className="text-body font-bold">
              {DRAWINGS_STEP.drawingsTitle} ({project.drawings.length})
            </h3>
            <p className="text-[15px] text-muted">{DRAWINGS_STEP.drawingsHelp}</p>
            {project.drawings.length === 1 && activeDrawing && (
              <p className="text-[15px] text-muted" data-testid="active-drawing-title">
                {activeDrawing.title}
              </p>
            )}
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {project.drawings.length > 1 && activeDrawing && (
              <div className="w-full min-w-0 max-w-full sm:w-64">
                <Select
                  label="Drawing view"
                  value={activeDrawing.id}
                  onChange={v => v && onSelectDrawingId(String(v))}
                >
                  {project.drawings.map(d => (
                    <SelectItem key={d.id} id={d.id}>
                      {`${d.title.trim() || VIEW_TYPE_NAMES[d.viewType]} · ${d.annotations.length} pins`}
                    </SelectItem>
                  ))}
                </Select>
              </div>
            )}
            <DeferredMenu
              label={DRAWINGS_STEP.toolsMenu}
              trigger={<Button size="small">{DRAWINGS_STEP.toolsMenu}</Button>}
              items={toolMenuItems}
              disabledKeys={disabledToolKeys}
              onAction={key => toolActions[String(key)]?.()}
            />
          </div>
        </div>

        {!activeDrawing ? (
          <div className="flex flex-col items-start gap-3 rounded-card bg-raised p-5">
            <p className="text-[15px] text-muted">{DRAWINGS_STEP.noDrawings}</p>
            {!isReadOnly && (
              <Button size="small" onPress={() => handleAddView('front')}>
                Add Front view
              </Button>
            )}
          </div>
        ) : (
          <>
            {/* Short calm toolbar */}
            {!isReadOnly && (
              <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Drawing toolbar">
                <div
                  role="group"
                  aria-label="Primary drawing tools"
                  className="flex flex-wrap gap-0.5 rounded-button bg-wash p-1"
                >
                  {(
                    [
                      { id: 'select', label: 'Select', Icon: MousePointer },
                      { id: 'pin', label: 'Pin', Icon: Link2 },
                      { id: 'text', label: 'Note', Icon: Type },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = activeTool === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setActiveTool(id)}
                        className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-button px-2.5 text-[15px] outline-hidden transition-colors duration-(--ui) ease-ui focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                          active ? 'bg-raised font-semibold text-text' : 'text-muted hover:text-text'
                        }`}
                      >
                        <Icon aria-hidden className="size-4" />
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div
                  role="group"
                  aria-label="Vector shape tools"
                  className="flex flex-wrap gap-0.5 rounded-button bg-wash p-1"
                >
                  {(
                    [
                      { id: 'add_line', label: 'Seam line', Icon: Slash },
                      { id: 'add_rect', label: 'Rectangle', Icon: RectangleHorizontal },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = activeTool === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setActiveTool(id)}
                        className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-button px-2.5 text-[15px] outline-hidden transition-colors duration-(--ui) ease-ui focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                          active ? 'bg-raised font-semibold text-text' : 'text-muted hover:text-text'
                        }`}
                      >
                        <Icon aria-hidden className="size-4" />
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div aria-hidden="true" className="hidden h-6 w-px bg-line sm:block" />
                <Button size="small" className="px-2.5" onPress={() => setPinSheetState({ mode: 'add', kind: 'pin' })}>
                  {DRAWINGS_STEP.addPin}
                </Button>
                <input
                  ref={underlayInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleUploadUnderlay(file);
                  }}
                />
                <Button
                  size="small"
                  variant="quiet"
                  className="px-2.5"
                  isDisabled={underlayBusy}
                  onPress={() => underlayInputRef.current?.click()}
                >
                  <ImagePlus aria-hidden className="size-4" />
                  {underlayBusy
                    ? 'Uploading…'
                    : activeDrawing.backgroundAssetId
                      ? 'Replace sketch / photo'
                      : 'Upload sketch / photo'}
                </Button>
                {activeDrawing.backgroundAssetId && (
                  <Button
                    size="small"
                    variant="quiet"
                    className="text-danger"
                    onPress={() => {
                      setUnderlayError(null);
                      handleCommitDrawing({ ...activeDrawing, backgroundAssetId: undefined });
                    }}
                  >
                    <Trash2 aria-hidden className="size-4" />
                    Clear photo
                  </Button>
                )}
                <ToggleButton
                  size="small"
                  variant={activeTool === 'add_line' ? 'secondary' : 'quiet'}
                  isSelected={activeTool === 'add_line'}
                  onChange={selected => setActiveTool(selected ? 'add_line' : 'select')}
                >
                  Seam line
                </ToggleButton>
                <ToggleButton
                  size="small"
                  variant={activeTool === 'add_rect' ? 'secondary' : 'quiet'}
                  isSelected={activeTool === 'add_rect'}
                  onChange={selected => setActiveTool(selected ? 'add_rect' : 'select')}
                >
                  Rectangle
                </ToggleButton>
                {(activeTool === 'add_line' || activeTool === 'add_rect') && (
                  <Button size="small" onPress={() => handleInsertShapeAtCenter(activeTool)}>
                    <Plus aria-hidden className="size-4" />
                    {activeTool === 'add_line' ? 'Place seam line' : 'Place rectangle'}
                  </Button>
                )}
                {selectedObjectIds.length > 0 && (
                  <>
                    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Nudge selected shape">
                      <Button
                        size="small"
                        variant="quiet"
                        aria-label="Move shape left"
                        onPress={() => handleNudgeSelectedShapes(-(activeDrawing.artboard?.gridSize || 20), 0)}
                      >
                        <ArrowLeft aria-hidden className="size-4" />
                        Left
                      </Button>
                      <Button
                        size="small"
                        variant="quiet"
                        aria-label="Move shape right"
                        onPress={() => handleNudgeSelectedShapes(activeDrawing.artboard?.gridSize || 20, 0)}
                      >
                        <ArrowRight aria-hidden className="size-4" />
                        Right
                      </Button>
                      <Button
                        size="small"
                        variant="quiet"
                        aria-label="Move shape up"
                        onPress={() => handleNudgeSelectedShapes(0, -(activeDrawing.artboard?.gridSize || 20))}
                      >
                        <ArrowUp aria-hidden className="size-4" />
                        Up
                      </Button>
                      <Button
                        size="small"
                        variant="quiet"
                        aria-label="Move shape down"
                        onPress={() => handleNudgeSelectedShapes(0, activeDrawing.artboard?.gridSize || 20)}
                      >
                        <ArrowDown aria-hidden className="size-4" />
                        Down
                      </Button>
                    </div>
                    <Button
                      size="small"
                      variant="quiet"
                      onPress={() => {
                        handleCommitDrawing(vectorCadOperations.deleteObjects(activeDrawing, selectedObjectIds));
                        setSelectedObjectIds([]);
                      }}
                    >
                      Delete shape
                    </Button>
                  </>
                )}
              </div>
            )}

            {underlayError && (
              <p role="alert" className="m-0 rounded-card bg-raised p-3 text-[15px] text-danger">
                {underlayError}
              </p>
            )}

            {/* Broken link warnings */}
            {linkIssues.length > 0 && (
              <div className="flex flex-col gap-2 rounded-card bg-raised p-4">
                <p className="text-[15px] font-semibold text-danger">
                  {linkIssues.length} {linkIssues.length === 1 ? 'pin link needs fixing' : 'pin links need fixing'}
                </p>
                <ul className="flex flex-col gap-2">
                  {linkIssues.map((issue, idx) => (
                    <li key={`${issue.annotationId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                      <span>{issue.annotationLabel}</span>
                      {!isReadOnly && canRepairLinkIssue(issue) && (
                        <Button size="small" onPress={() => setRepairIssue(issue)}>
                          Fix link
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Canvas + Numbered Pins side by side on desktop, stacked on phone/tablet */}
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start">
              <DrawingCanvas
                project={project}
                drawing={activeDrawing}
                activeTool={activeTool}
                activeLayerId={activeLayerId}
                zoomPercent={zoomPercent}
                isReadOnly={isReadOnly}
                selectedPinId={selectedPinId}
                selectedObjectIds={selectedObjectIds}
                onSelectPin={setSelectedPinId}
                onSelectObjects={setSelectedObjectIds}
                onSpotChosen={(coords, kind) => {
                  setPinSheetState({ mode: 'add', coords, kind });
                  setActiveTool('select');
                }}
                onCommitDrawing={handleCommitDrawing}
              />

              <div className="flex flex-col gap-3 rounded-card bg-raised p-4">
                <div className="flex flex-col gap-1">
                  <h4 className="text-body font-bold">
                    {DRAWINGS_STEP.pinsTitle} ({activeDrawing.annotations.length})
                  </h4>
                  <p className="text-[15px] text-muted">{DRAWINGS_STEP.pinsHelp}</p>
                </div>

                {activeDrawing.annotations.length === 0 ? (
                  <p className="text-[15px] text-muted">{DRAWINGS_STEP.noPins}</p>
                ) : (
                  <ol className="flex flex-col gap-3">
                    {activeDrawing.annotations.map((ann, idx) => {
                      const num = ann.badgeNumber ?? idx + 1;
                      const linkText = describePinLink(project, ann);
                      const isBroken = linkText.startsWith('broken');
                      return (
                        <li
                          key={ann.id}
                          className="flex flex-col gap-2 rounded-card bg-surface p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-body [overflow-wrap:anywhere]">
                              <span className="font-mono">{num}</span> · {ann.label}
                            </p>
                            {isBroken && <StatusChip tone="error">Broken link</StatusChip>}
                          </div>
                          <p className="text-[15px] text-muted [overflow-wrap:anywhere]">{linkText}</p>
                          <div className="flex justify-end">
                            <Button
                              size="small"
                              onPress={() => {
                                setSelectedPinId(ann.id);
                                setPinSheetState({ mode: 'edit', pinId: ann.id });
                              }}
                            >
                              Edit pin {num}
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            </div>
          </>
        )}
      </section>

      {/* 2. Extra details (custom sections) */}
      <ExtraDetailsSection
        project={project}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={onChange}
      />

      {/* 3. Files (attachments) */}
      <FilesSection
        projectId={project.id}
        assets={assets}
        assetsLoading={assetsLoading}
        assetsError={assetsError}
        isReadOnly={isReadOnly}
        onAssetsChange={onAssetsChange}
        onProjectUpdated={onProjectUpdated}
        onRetryLoadAssets={onRetryLoadAssets}
      />

      <PinSheet
        project={project}
        drawing={activeDrawing}
        mode={pinSheetState?.mode ?? null}
        pin={editingPin}
        initialKind={pinSheetState?.kind ?? 'pin'}
        initialCoords={pinSheetState?.coords ?? null}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setPinSheetState(null)}
      />

      <RepairLinkDialog
        project={project}
        issue={repairIssue}
        onChange={onChange}
        onClose={() => setRepairIssue(null)}
      />

      <VectorCraftSheet
        project={project}
        drawing={activeDrawing}
        isOpen={vectorCraftOpen}
        isReadOnly={isReadOnly}
        onSave={handleCommitDrawing}
        onClose={() => setVectorCraftOpen(false)}
      />

      {activeDrawing && (
        <Dialog
          title="Rename drawing view"
          isOpen={renameDialogOpen}
          onOpenChange={setRenameDialogOpen}
        >
          {close => (
            <form
              className="flex flex-col gap-4"
              onSubmit={e => {
                e.preventDefault();
                const trimmed = renameTitle.trim();
                if (!trimmed) {
                  setRenameError('Write a title for this drawing view.');
                  return;
                }
                onChange(renameDrawingView(project, activeDrawing.id, trimmed, now()));
                close();
              }}
            >
              <TextField
                label="View title"
                value={renameTitle}
                onChange={v => {
                  setRenameTitle(v.slice(0, MAX_DRAWING_TITLE_LENGTH));
                  setRenameError(null);
                }}
                maxLength={MAX_DRAWING_TITLE_LENGTH}
                description={`Up to ${MAX_DRAWING_TITLE_LENGTH} characters.`}
                errorMessage={renameError}
                autoFocus
              />
              <div className="flex flex-wrap justify-end gap-2">
                <Button onPress={close}>Cancel</Button>
                <Button type="submit" variant="primary">
                  Save title
                </Button>
              </div>
            </form>
          )}
        </Dialog>
      )}

      {activeDrawing && (
        <Dialog
          title="Delete drawing view"
          isOpen={deleteDialogOpen}
          onOpenChange={setDeleteDialogOpen}
        >
          {close => (
            <div className="flex flex-col gap-4">
              <p className="text-body text-text">
                Delete <span className="font-semibold">{activeDrawing.title}</span>?
                {activeDrawing.annotations.length > 0
                  ? ` This will also remove its ${activeDrawing.annotations.length} ${activeDrawing.annotations.length === 1 ? 'pin' : 'pins'}.`
                  : ''}
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button onPress={close}>Cancel</Button>
                <Button
                  variant="secondary"
                  className="text-danger"
                  onPress={() => {
                    const { project: next, nextSelectedDrawingId } = deleteDrawingView(
                      project,
                      activeDrawing.id,
                      now(),
                    );
                    onChange(next);
                    onSelectDrawingId(nextSelectedDrawingId);
                    setSelectedPinId(null);
                    setSelectedObjectIds([]);
                    close();
                  }}
                >
                  Delete view
                </Button>
              </div>
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}
