import { useEffect, useRef, useState } from 'react';
import type { TechnicalDrawingDoc, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import { syncDrawingDocToVectorCraftWasm, type VectorCraftWasmGlobal } from '../../../services/drawingAdapter';
import { Button } from '../../components/Button';
import { Sheet } from '../../components/Sheet';
import { DRAWINGS_STEP } from '../../copy/terms';

export function VectorCraftSheet({
  project,
  drawing,
  isOpen,
  onClose,
}: {
  project: TechPackProject;
  drawing: TechnicalDrawingDoc | null;
  isOpen: boolean;
  onClose(): void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [syncState, setSyncState] = useState<{
    status: 'idle' | 'syncing' | 'synced' | 'error';
    message: string;
    download?: { fileName: string; svg: string };
  }>({ status: 'idle', message: 'Send the current flat drawing to VectorCraft to edit paths directly.' });

  useEffect(() => {
    if (!isOpen) return;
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
  }, [isOpen]);

  if (!isOpen || !drawing) return null;

  const handleSync = async () => {
    setSyncState({ status: 'syncing', message: 'Sending the drawing to VectorCraft…' });
    try {
      const iframeWin = iframeRef.current?.contentWindow as
        | (Window & { Uint8Array: Uint8ArrayConstructor; vectorcraft?: VectorCraftWasmGlobal })
        | null
        | undefined;
      if (!iframeWin?.vectorcraft) {
        setSyncState({
          status: 'error',
          message: 'VectorCraft is still loading. Wait a moment and try again.',
        });
        return;
      }
      const vc = iframeWin.vectorcraft;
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
          fileName: `${project.style.styleCode}-${drawing.viewType}-vectorcraft.svg`,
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

  return (
    <Sheet
      title="VectorCraft CAD workbench"
      width="wide"
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) => (
        <div className="flex min-h-0 flex-1 flex-col gap-4 short:gap-2">
          {available === false ? (
            <p className="rounded-card bg-surface p-4 text-[15px] text-muted">
              The advanced vector editor is not enabled on this studio. You can upload your own flat sketch, photo, SVG,
              PDF, or Adobe Illustrator (.ai) file directly in the Drawings or Files section instead.
            </p>
          ) : (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 short:gap-2">
                <p role="status" aria-live="polite" className="text-[15px] text-muted">
                  {syncState.message}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="small" isDisabled={syncState.status === 'syncing'} onPress={() => void handleSync()}>
                    Send drawing to VectorCraft
                  </Button>
                  {syncState.download && (
                    <Button
                      size="small"
                      onPress={() => {
                        const dl = syncState.download;
                        if (!dl) return;
                        downloadBlob(new Blob([dl.svg], { type: 'image/svg+xml;charset=utf-8' }), dl.fileName);
                      }}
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
            <Button variant="primary" onPress={close}>
              {DRAWINGS_STEP.done}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
