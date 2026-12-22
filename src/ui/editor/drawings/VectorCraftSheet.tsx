import { useEffect, useRef, useState } from 'react';
import type { TechnicalDrawingDoc, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import {
  readVectorCraftWasmDrawing,
  syncDrawingDocToVectorCraftWasm,
  type VectorCraftWasmGlobal,
} from '../../../services/drawingAdapter';
import { Button } from '../../components/Button';
import { Sheet } from '../../components/Sheet';
import { useLastNonNull } from '../../components/useLastNonNull';
import { DRAWINGS_STEP } from '../../copy/terms';

export function VectorCraftSheet({
  project,
  drawing,
  isOpen,
  isReadOnly = false,
  onSave,
  onClose,
}: {
  project: TechPackProject;
  drawing: TechnicalDrawingDoc | null;
  isOpen: boolean;
  isReadOnly?: boolean;
  onSave(next: TechnicalDrawingDoc): void;
  onClose(): void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [syncState, setSyncState] = useState<{
    status: 'idle' | 'syncing' | 'synced' | 'error';
    message: string;
    download?: { fileName: string; svg: string };
  }>({ status: 'idle', message: 'Send the current flat drawing to VectorCraft to edit paths directly.' });

  const drawingId = drawing?.id ?? null;
  const lastDrawingIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isOpen) return;
    lastDrawingIdRef.current = drawingId;
    setSyncState({
      status: 'idle',
      message: 'Send the current flat drawing to VectorCraft to edit paths directly.',
    });
    let active = true;
    techPackApiClient.getDrawingTools().then(
      (res) => {
        if (active) setAvailable(res.vectorCraftAvailable);
      },
      () => {
        if (active) setAvailable(false);
      },
    );
    return () => {
      active = false;
    };
  }, [isOpen, drawingId]);

  const activeDrawing = useLastNonNull(drawing);
  const sheetOpen = Boolean(isOpen && drawing);

  const getIframeVectorCraft = () => {
    const iframeWin = iframeRef.current?.contentWindow as
      | (Window & { Uint8Array: Uint8ArrayConstructor; vectorcraft?: VectorCraftWasmGlobal })
      | null
      | undefined;
    if (!iframeWin?.vectorcraft) {
      setSyncState((prev) => ({
        ...prev,
        status: 'error',
        message: 'VectorCraft is still loading. Wait a moment and try again.',
      }));
      return null;
    }
    return { iframeWin, vc: iframeWin.vectorcraft };
  };

  const defaultFileName = `${project.style.styleCode}-${activeDrawing?.viewType ?? 'flat'}-vectorcraft.svg`;

  const handleSync = async () => {
    if (!isOpen || !drawing) return;
    setSyncState({ status: 'syncing', message: 'Sending the drawing to VectorCraft…' });
    try {
      const ctx = getIframeVectorCraft();
      if (!ctx) return;
      const { iframeWin, vc } = ctx;
      const result = await syncDrawingDocToVectorCraftWasm(
        {
          execute: (command, params) => vc.execute(command, params),
          openFile: (name, bytes) => vc.openFile(name, new iframeWin.Uint8Array(bytes)),
        },
        drawing,
      );
      setSyncState({
        status: 'synced',
        message: `Synced ${result.syncedObjectCount} drawing shapes to VectorCraft.`,
        download: {
          fileName: defaultFileName,
          svg: result.serializedSvg,
        },
      });
    } catch (err) {
      setSyncState({
        status: 'error',
        message: err instanceof Error ? err.message : 'Could not sync to VectorCraft.',
      });
    }
  };

  const handleSaveToTechPack = async () => {
    if (isReadOnly || !isOpen || !drawing) return;
    setSyncState((prev) => ({ ...prev, status: 'syncing', message: 'Saving VectorCraft edits to the tech pack…' }));
    try {
      const ctx = getIframeVectorCraft();
      if (!ctx) return;
      const result = await readVectorCraftWasmDrawing({
        execute: (command, params) => ctx.vc.execute(command, params),
      });
      onSave({
        ...drawing,
        engineAdapter: 'vectorcraft_wasm_v023',
        svgPayload: result.serializedSvg,
        vectorcraftNativeJson: JSON.stringify(result.nativeDocJson),
        updatedAt: new Date().toISOString(),
      });
      setSyncState({
        status: 'synced',
        message: 'Saved VectorCraft edits to the tech pack.',
        download: {
          fileName: defaultFileName,
          svg: result.serializedSvg,
        },
      });
    } catch (err) {
      setSyncState((prev) => ({
        ...prev,
        status: 'error',
        message: err instanceof Error ? err.message : 'Could not read the edited drawing from VectorCraft.',
      }));
    }
  };

  const handleDownloadSvg = async () => {
    if (!isOpen || !drawing) return;
    setSyncState((prev) => ({ ...prev, status: 'syncing', message: 'Preparing live SVG from VectorCraft…' }));
    try {
      const ctx = getIframeVectorCraft();
      if (!ctx) return;
      const result = await readVectorCraftWasmDrawing({
        execute: (command, params) => ctx.vc.execute(command, params),
      });
      downloadBlob(new Blob([result.serializedSvg], { type: 'image/svg+xml;charset=utf-8' }), defaultFileName);
      setSyncState({
        status: 'synced',
        message: 'Downloaded the live SVG from VectorCraft.',
        download: {
          fileName: defaultFileName,
          svg: result.serializedSvg,
        },
      });
    } catch (err) {
      setSyncState((prev) => ({
        ...prev,
        status: 'error',
        message: err instanceof Error ? err.message : 'Could not export the live SVG from VectorCraft.',
      }));
    }
  };

  return (
    <Sheet
      title="VectorCraft CAD workbench"
      width="wide"
      isOpen={sheetOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activeDrawing && (
          <div className="flex min-h-0 flex-1 flex-col gap-4 short:gap-2">
            {available === false ? (
              <p className="rounded-card bg-surface p-4 text-label text-muted">
                The advanced vector editor is not enabled on this studio. You can upload your own flat sketch, photo,
                SVG, PDF, or Adobe Illustrator (.ai) file directly in the Drawings or Files section instead.
              </p>
            ) : (
              <>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 short:gap-2">
                  <p role="status" aria-live="polite" className="text-label text-muted">
                    {syncState.message}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="small" isDisabled={syncState.status === 'syncing'} onPress={() => void handleSync()}>
                      Send drawing to VectorCraft
                    </Button>
                    {!isReadOnly && (
                      <Button
                        size="small"
                        variant="primary"
                        isDisabled={syncState.status === 'syncing'}
                        onPress={() => void handleSaveToTechPack()}
                      >
                        Save to tech pack
                      </Button>
                    )}
                    {syncState.download && (
                      <Button
                        size="small"
                        isDisabled={syncState.status === 'syncing'}
                        onPress={() => void handleDownloadSvg()}
                      >
                        Download SVG
                      </Button>
                    )}
                  </div>
                </div>
                <iframe
                  ref={iframeRef}
                  title="VectorCraft vector editor"
                  src="/vendor/vectorcraft/"
                  className="min-h-[260px] max-h-[calc(100dvh-10rem)] w-full flex-1 rounded-card border border-line bg-raised short:min-h-[140px]"
                />
              </>
            )}
            <div className="flex shrink-0 justify-end">
              <Button variant={available === false || isReadOnly ? 'primary' : 'secondary'} onPress={close}>
                {DRAWINGS_STEP.done}
              </Button>
            </div>
          </div>
        )
      }
    </Sheet>
  );
}
