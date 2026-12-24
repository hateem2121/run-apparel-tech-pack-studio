import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import type { PDFPageProxy } from 'pdfjs-dist';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Key } from 'react-aria-components';
import type { PdfDocumentLayoutModel, PdfPublishWarningItem } from '../../../domain/pdfPublishingEngine';
import {
  BUILT_IN_PDF_PRESETS,
  type BuiltInPdfPresetDefinition,
  createDefaultPdfConfigurationForPreset,
  type PdfDocumentConfiguration,
  type PdfExportAuditRecord,
  type PdfExportSourceType,
  type PdfLayoutPresetId,
  type PdfPageOrientation,
  type PdfSectionId,
  type SavedPdfLayoutPresetRecord,
} from '../../../domain/pdfPublishingSchemas';
import type {
  ProjectAssetRecord,
  ProjectRevisionSummary,
  SubmissionSnapshotSummary,
  TechPackProject,
} from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { decodeBase64, downloadBase64File, downloadBlob } from '../../../services/browserDownload';
import type { ActorIdentity } from '../../../services/contracts';
import { buildPdfReadingCopy } from '../../../services/pdfReadingCopy';
import { Button } from '../../components/Button';
import { DeferredMenu, type DeferredMenuProps } from '../../components/DeferredMenu';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { PDF_STUDIO } from '../../copy/terms';
import { type PdfPageReadingContent, PdfPageReadingView, readPdfPage } from './PdfPageReadingView';
import { PdfSettingsPanel } from './PdfSettingsPanel';
import { getAvailableChangelogBaselines } from './pdfHelpers';

export interface FactoryPdfStudioProps {
  project: TechPackProject;
  revisions: ProjectRevisionSummary[];
  submissions: SubmissionSnapshotSummary[];
  activeActor: ActorIdentity;
  autosaveStatus: 'saved' | 'unsaved_changes' | 'saving' | 'error';
  savedProjectUpdatedAt?: string;
  onSaveProjectBeforeExport?: () => Promise<boolean>;
}

type ExportMenuItem = DeferredMenuProps['items'][number];

const READING_COPY_MENU_ITEM: ExportMenuItem = {
  id: 'reading_copy',
  textValue: PDF_STUDIO.downloadReading,
  content: PDF_STUDIO.downloadReading,
};

const OTHER_EXPORT_MENU_ITEMS: readonly ExportMenuItem[] = [
  {
    id: 'print',
    textValue: PDF_STUDIO.openToPrint,
    content: PDF_STUDIO.openToPrint,
  },
  {
    id: 'xlsx',
    textValue: 'Excel spec workbook (.xlsx)',
    content: 'Excel spec workbook (.xlsx)',
  },
  {
    id: 'csv',
    textValue: 'Materials & trims CSV (.csv)',
    content: 'Materials & trims CSV (.csv)',
  },
  {
    id: 'pom-csv',
    textValue: 'Measurements (POM) CSV (.csv)',
    content: 'Measurements (POM) CSV (.csv)',
  },
  {
    id: 'zip',
    textValue: 'Artwork & attached files (.zip)',
    content: 'Artwork & attached files (.zip)',
  },
];

function buildExportMenuItems(compactOptions?: { isGenerating: boolean; isSavingConfig: boolean }): ExportMenuItem[] {
  if (!compactOptions) {
    return [READING_COPY_MENU_ITEM, ...OTHER_EXPORT_MENU_ITEMS];
  }
  return [
    READING_COPY_MENU_ITEM,
    {
      id: 'refresh',
      textValue: PDF_STUDIO.refreshPreview,
      content: compactOptions.isGenerating ? PDF_STUDIO.preparingPdf : PDF_STUDIO.refreshPreview,
    },
    {
      id: 'save',
      textValue: PDF_STUDIO.saveSettings,
      content: compactOptions.isSavingConfig ? PDF_STUDIO.saving : PDF_STUDIO.saveSettings,
    },
    ...OTHER_EXPORT_MENU_ITEMS,
  ];
}

function buildExportMenuDisabledKeys(options: {
  canUsePreview: boolean;
  canDownloadStructuredExports: boolean;
  isDownloadingOtherFormat: boolean;
  disableRefresh?: boolean;
  disableSave?: boolean;
}): string[] {
  return [
    ...(options.disableRefresh ? ['refresh'] : []),
    ...(options.disableSave ? ['save'] : []),
    ...(!options.canUsePreview ? ['reading_copy', 'print'] : []),
    ...(!options.canDownloadStructuredExports || options.isDownloadingOtherFormat
      ? ['xlsx', 'csv', 'pom-csv', 'zip']
      : []),
  ];
}

function ReadinessWarningCard({
  title,
  subtitle,
  warnings,
}: {
  title: string;
  subtitle: string;
  warnings: PdfPublishWarningItem[];
}) {
  if (warnings.length === 0) {
    return null;
  }

  const seenCounts = new Map<string, number>();

  return (
    <div className="flex flex-col gap-1.5 rounded-card bg-wash p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-label font-semibold text-text">{title}</h3>
        <span className="text-meta text-muted">{subtitle}</span>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-label text-text [overflow-wrap:anywhere]">
        {warnings.map((warning) => {
          const baseKey = `${warning.code}-${warning.message}`;
          const occurrence = seenCounts.get(baseKey) ?? 0;
          seenCounts.set(baseKey, occurrence + 1);
          return <li key={occurrence === 0 ? baseKey : `${baseKey}-${occurrence}`}>{warning.message}</li>;
        })}
      </ul>
    </div>
  );
}

/**
 * Factory PDF Studio rebuilt on Paper & Ink building blocks (Plan 4, Task 4).
 * Renders the real generated PDF binary via PDF.js (`enableXfa: false`, no sandbox),
 * keeps phone first screens at 15 controls or fewer by holding print settings in a
 * Sheet below 1536px (`2xl`), and groups PDF sections under the shared seven step names.
 */
export function FactoryPdfStudio({
  project,
  revisions,
  submissions,
  activeActor,
  autosaveStatus,
  savedProjectUpdatedAt,
  onSaveProjectBeforeExport,
}: FactoryPdfStudioProps) {
  const isRunApparelPack =
    (activeActor.role === 'staff' || activeActor.role === 'admin') &&
    project.organizationId === activeActor.organizationId;
  const isExternalStaffSnapshotReader =
    project.organizationId !== activeActor.organizationId &&
    (activeActor.role === 'staff' || activeActor.role === 'admin');

  const [config, setConfig] = useState<PdfDocumentConfiguration>(() =>
    createDefaultPdfConfigurationForPreset('compact_sample_room'),
  );
  const [sourceType, setSourceType] = useState<PdfExportSourceType>(() =>
    isExternalStaffSnapshotReader ? 'submitted_snapshot' : 'live_draft',
  );
  const [sourceReferenceId, setSourceReferenceId] = useState<string | undefined>(() =>
    isExternalStaffSnapshotReader && submissions[0] ? submissions[0].id : undefined,
  );
  const [builtInPresets, setBuiltInPresets] = useState<BuiltInPdfPresetDefinition[]>(BUILT_IN_PDF_PRESETS);
  const [savedPresets, setSavedPresets] = useState<SavedPdfLayoutPresetRecord[]>([]);
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>('compact_sample_room');

  const [isGenerating, setIsGenerating] = useState(false);
  const [printSettingsProjectId, setPrintSettingsProjectId] = useState<string | null>(null);
  const [lastSaveChoiceProjectId, setLastSaveChoiceProjectId] = useState<string | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
  const [downloadingOtherFormat, setDownloadingOtherFormat] = useState<'xlsx' | 'csv' | 'pom-csv' | 'zip' | null>(null);

  const handleDownloadOtherFormat = async (format: 'xlsx' | 'csv' | 'pom-csv' | 'zip') => {
    if (downloadingOtherFormat || needsSourceChoice) return;
    setDownloadingOtherFormat(format);
    setStatusMessage(null);
    const exportSource = {
      sourceType,
      sourceReferenceId: sourceType === 'live_draft' ? undefined : sourceReferenceId,
    };
    try {
      const result =
        format === 'xlsx'
          ? await techPackApiClient.downloadProjectExcel(project.id, exportSource)
          : format === 'csv'
            ? await techPackApiClient.downloadProjectBomCsv(project.id, exportSource)
            : format === 'pom-csv'
              ? await techPackApiClient.downloadProjectPomCsv(project.id, exportSource)
              : await techPackApiClient.downloadProjectAssetsZip(project.id, exportSource);
      downloadBlob(result.blob, result.fileName);
      setStatusMessage({ type: 'ok', text: `Downloaded ${result.fileName} (${exportSourceSummary}).` });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not prepare the export file.',
      });
    } finally {
      setDownloadingOtherFormat(null);
    }
  };

  const [generatedPdf, setGeneratedPdf] = useState<{
    fileName: string;
    pdfBase64: string;
    previewSettings: string;
    layoutModel: PdfDocumentLayoutModel;
    exportAudit: PdfExportAuditRecord;
    tableHeaderLabels?: Record<string, string>;
    pageSummaries: Array<{
      pageNumber: number;
      orientation: PdfPageOrientation;
      widthPt: number;
      heightPt: number;
      sectionIds: PdfSectionId[];
      sectionTitles: string[];
    }>;
  } | null>(null);

  const [exportHistory, setExportHistory] = useState<PdfExportAuditRecord[]>([]);
  const [projectLogoAssets, setProjectLogoAssets] = useState<ProjectAssetRecord[]>([]);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'ok' | 'err' | 'warn';
    text: string;
  } | null>(null);

  const [activePageNumber, setActivePageNumber] = useState(1);
  const [zoomPercent, setZoomPercent] = useState<75 | 100 | 125 | 150>(100);
  const [showPageText, setShowPageText] = useState(false);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const readinessTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [pageText, setPageText] = useState<{
    page: number;
    version: number;
    reading?: PdfPageReadingContent;
  } | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewViewportRef = useRef<HTMLDivElement | null>(null);
  const [previewWidth, setPreviewWidth] = useState(0);
  const [pdfDocVersion, setPdfDocVersion] = useState(0);
  const [pdfJsLoadedPages, setPdfJsLoadedPages] = useState(0);
  const [pdfJsRenderError, setPdfJsRenderError] = useState<string | null>(null);
  const [isRenderingPageCanvas, setIsRenderingPageCanvas] = useState(false);

  const pdfJsDocRef = useRef<{
    numPages: number;
    getPage: (n: number) => Promise<
      Pick<PDFPageProxy, 'getTextContent' | 'getStructTree'> & {
        getViewport: (opts: { scale: number }) => { width: number; height: number };
        render: (opts: {
          canvasContext: CanvasRenderingContext2D;
          canvas: HTMLCanvasElement;
          viewport: { width: number; height: number };
        }) => { promise: Promise<void>; cancel: () => void };
      }
    >;
    destroy: () => Promise<void>;
  } | null>(null);

  const printSettingsLoaded = printSettingsProjectId === project.id;
  const useLastSave = lastSaveChoiceProjectId === project.id;
  const showingUnsavedPack =
    sourceType === 'live_draft' && autosaveStatus !== 'saved' && !isExternalStaffSnapshotReader;
  const needsSourceChoice = showingUnsavedPack && !useLastSave;
  const canDownloadStructuredExports = !needsSourceChoice;

  const exportSourceSummary = useMemo(() => {
    if (sourceType === 'revision_snapshot') {
      const targetRev = revisions.find((rev) => rev.id === (sourceReferenceId || revisions[0]?.id));
      return targetRev ? `${targetRev.revisionLabel} (#${targetRev.revisionNumber})` : 'Saved version';
    }
    if (sourceType === 'submitted_snapshot') {
      const targetId = sourceReferenceId || submissions[0]?.id;
      const idx = submissions.findIndex((sub) => sub.id === targetId);
      if (idx >= 0) {
        return `Submission #${submissions.length - idx} (locked)`;
      }
      return 'Submitted round (locked)';
    }
    if (needsSourceChoice) {
      return 'Working draft (unsaved)';
    }
    if (showingUnsavedPack && useLastSave) {
      return 'Working draft (last saved)';
    }
    return 'Working draft (last saved)';
  }, [sourceType, sourceReferenceId, revisions, submissions, needsSourceChoice, showingUnsavedPack, useLastSave]);
  const printSettingsKey = JSON.stringify([config, sourceType, sourceType === 'live_draft' ? null : sourceReferenceId]);
  const stalePrintSettings = Boolean(generatedPdf && generatedPdf.previewSettings !== printSettingsKey);
  const staleSavedVersion = Boolean(
    generatedPdf?.layoutModel.sourceType === 'live_draft' &&
      savedProjectUpdatedAt &&
      generatedPdf.layoutModel.projectUpdatedAt < savedProjectUpdatedAt,
  );
  const canUsePreview = Boolean(
    generatedPdf?.layoutModel.projectId === project.id &&
      !isGenerating &&
      !needsSourceChoice &&
      !stalePrintSettings &&
      !staleSavedVersion,
  );

  // Load saved project PDF config, presets, logo assets, and export history
  useEffect(() => {
    let cancelled = false;
    async function loadInitial() {
      void techPackApiClient
        .getProjectPdfConfig(project.id)
        .then(({ config: saved }) => {
          if (cancelled) return;
          setConfig(saved);
          setSelectedPresetKey(saved.presetId);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setPrintSettingsProjectId(project.id);
        });
      try {
        const [presetsRes, histRes, assetsRes] = await Promise.all([
          techPackApiClient.listPdfPresets(),
          techPackApiClient.listPdfExportHistory(project.id),
          techPackApiClient.listProjectAssets(project.id).catch(() => ({ assets: [] })),
        ]);
        if (cancelled) return;
        if (presetsRes.builtInPresets?.length) setBuiltInPresets(presetsRes.builtInPresets);
        setSavedPresets(presetsRes.savedPresets ?? []);
        setExportHistory(histRes.exports ?? []);
        setProjectLogoAssets(
          (assetsRes.assets ?? []).filter((a) => a.mimeType === 'image/png' || a.mimeType === 'image/jpeg'),
        );
      } catch {
        // Keep built-in defaults if offline
      }
    }
    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  const previewRequestRef = useRef(0);
  const initialPreviewTriggeredRef = useRef<string | null>(null);

  const handleGeneratePreview = useCallback(
    async (
      overrideCfg?: PdfDocumentConfiguration,
      overrideSourceType?: PdfExportSourceType,
      overrideSourceRefId?: string,
      recordAuditEvent = true,
      explicitSourceChoice = false,
    ) => {
      const targetCfg = overrideCfg ?? config;
      const targetSrcType = overrideSourceType ?? sourceType;
      const targetSrcRef = targetSrcType === 'live_draft' ? undefined : (overrideSourceRefId ?? sourceReferenceId);
      if (
        targetSrcType === 'live_draft' &&
        autosaveStatus !== 'saved' &&
        !isExternalStaffSnapshotReader &&
        !useLastSave &&
        !explicitSourceChoice
      ) {
        return;
      }
      initialPreviewTriggeredRef.current = project.id;
      const previewSettings = JSON.stringify([targetCfg, targetSrcType, targetSrcRef ?? null]);

      const request = ++previewRequestRef.current;
      setIsGenerating(true);
      setGeneratedPdf(null);
      setStatusMessage(null);
      try {
        const res = await techPackApiClient.publishProjectPdf(project.id, {
          sourceType: targetSrcType,
          sourceReferenceId: targetSrcRef,
          configuration: targetCfg,
          recordAuditEvent,
        });
        if (request !== previewRequestRef.current) return;
        setGeneratedPdf({ ...res, previewSettings });
        setActivePageNumber(1);
        const histRes = await techPackApiClient.listPdfExportHistory(project.id);
        if (request === previewRequestRef.current) setExportHistory(histRes.exports);
      } catch (err) {
        if (request !== previewRequestRef.current) return;
        setStatusMessage({
          type: 'err',
          text: err instanceof Error ? err.message : 'Could not prepare the factory PDF.',
        });
      } finally {
        if (request === previewRequestRef.current) setIsGenerating(false);
      }
    },
    [config, sourceType, sourceReferenceId, autosaveStatus, useLastSave, isExternalStaffSnapshotReader, project.id],
  );

  useEffect(() => {
    if (!printSettingsLoaded || needsSourceChoice || initialPreviewTriggeredRef.current === project.id) {
      return;
    }
    void handleGeneratePreview(undefined, undefined, undefined, false);
  }, [project.id, handleGeneratePreview, needsSourceChoice, printSettingsLoaded]);

  // Decode actual generated PDF binary via lazy-loaded PDF.js (XFA disabled, no sandbox)
  const pdfBase64 = generatedPdf?.pdfBase64 ?? null;
  useEffect(() => {
    if (!pdfBase64) return;
    const encodedPdf = pdfBase64;
    let cancelled = false;
    let loadedDoc: typeof pdfJsDocRef.current = null;
    let activeLoadingTask: { destroy?: () => Promise<void> } | null = null;

    const safeDestroy = (
      doc: (typeof pdfJsDocRef.current & { cleanup?: () => Promise<void> }) | null,
      task?: { destroy?: () => Promise<void> } | null,
    ) => {
      try {
        if (doc && typeof doc.destroy === 'function') {
          Promise.resolve(doc.destroy()).catch(() => {});
        } else if (task && typeof task.destroy === 'function') {
          Promise.resolve(task.destroy()).catch(() => {});
        } else if (doc && typeof doc.cleanup === 'function') {
          Promise.resolve(doc.cleanup()).catch(() => {});
        }
      } catch {
        // Already disposed
      }
    };

    async function loadPdf() {
      setPdfJsRenderError(null);
      try {
        const pdfjsLib = await import('pdfjs-dist');
        if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url,
          ).toString();
        }
        const loadingTask = pdfjsLib.getDocument({
          data: decodeBase64(encodedPdf),
          enableXfa: false,
        });
        activeLoadingTask = loadingTask as unknown as { destroy?: () => Promise<void> };
        const doc = (await loadingTask.promise) as unknown as NonNullable<typeof pdfJsDocRef.current>;
        if (cancelled) {
          safeDestroy(doc, activeLoadingTask);
          return;
        }
        if (pdfJsDocRef.current && pdfJsDocRef.current !== doc) {
          safeDestroy(pdfJsDocRef.current);
        }
        loadedDoc = doc;
        pdfJsDocRef.current = doc;
        setPdfJsLoadedPages(doc.numPages);
        setPdfDocVersion((v) => v + 1);
      } catch (err) {
        if (!cancelled) {
          setPdfJsRenderError(err instanceof Error ? err.message : 'Could not display the PDF preview.');
        }
      }
    }

    void loadPdf();
    return () => {
      cancelled = true;
      if (loadedDoc && pdfJsDocRef.current === loadedDoc) {
        pdfJsDocRef.current = null;
        safeDestroy(loadedDoc, activeLoadingTask);
      }
    };
  }, [pdfBase64]);

  useEffect(() => {
    const viewport = previewViewportRef.current;
    if (!viewport) return;
    const measure = () => {
      const style = getComputedStyle(viewport);
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      setPreviewWidth(Math.max(1, Math.floor(viewport.clientWidth - padding - 2)));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const doc = pdfJsDocRef.current;
    if (!showPageText || !doc || !generatedPdf) return;
    let cancelled = false;
    const page = activePageNumber;
    void doc
      .getPage(page)
      .then(readPdfPage)
      .then((reading) => {
        if (!cancelled) setPageText({ page, version: pdfDocVersion, reading });
      })
      .catch(() => {
        if (!cancelled) setPageText({ page, version: pdfDocVersion });
      });
    return () => {
      cancelled = true;
    };
  }, [showPageText, activePageNumber, pdfDocVersion, generatedPdf]);

  useEffect(() => {
    const doc = pdfJsDocRef.current;
    const canvas = previewCanvasRef.current;
    if (!doc || !canvas || pdfJsLoadedPages === 0 || previewWidth <= 0) return;

    let cancelled = false;
    let activeRenderTask: { promise: Promise<void>; cancel: () => void } | null = null;

    async function renderPage(activeDoc: NonNullable<typeof pdfJsDocRef.current>, activeCanvas: HTMLCanvasElement) {
      setIsRenderingPageCanvas(true);
      setPdfJsRenderError(null);
      try {
        const safePage = Math.max(1, Math.min(activePageNumber, activeDoc.numPages));
        const page = await activeDoc.getPage(safePage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.2, previewWidth / Math.max(1, baseViewport.width));
        const cssScale = fitScale * (zoomPercent / 100);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssViewport = page.getViewport({ scale: cssScale });
        const renderViewport = page.getViewport({ scale: cssScale * dpr });

        activeCanvas.width = Math.round(renderViewport.width);
        activeCanvas.height = Math.round(renderViewport.height);
        activeCanvas.style.width = `${Math.round(cssViewport.width)}px`;
        activeCanvas.style.height = `${Math.round(cssViewport.height)}px`;

        const ctx = activeCanvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);

        activeRenderTask = page.render({
          canvasContext: ctx,
          canvas: activeCanvas,
          viewport: renderViewport,
        });
        await activeRenderTask.promise;
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.toLowerCase().includes('cancel')) {
            setPdfJsRenderError(`Could not draw page: ${msg}`);
          }
        }
      } finally {
        if (!cancelled) setIsRenderingPageCanvas(false);
      }
    }

    if (!pdfBase64 || pdfDocVersion < 1) return;
    void renderPage(doc, canvas);
    return () => {
      cancelled = true;
      try {
        activeRenderTask?.cancel();
      } catch {
        // Already done
      }
    };
  }, [pdfDocVersion, pdfJsLoadedPages, activePageNumber, zoomPercent, pdfBase64, previewWidth]);

  const handleApplyPreset = (presetKey: string) => {
    setSelectedPresetKey(presetKey);
    const saved = savedPresets.find((p) => p.id === presetKey);
    const nextCfg = saved
      ? saved.configuration
      : createDefaultPdfConfigurationForPreset(presetKey as PdfLayoutPresetId);
    setConfig(nextCfg);
    void handleGeneratePreview(nextCfg, sourceType, sourceReferenceId);
  };

  const handleSaveProjectConfig = async () => {
    setIsSavingConfig(true);
    setStatusMessage(null);
    try {
      const res = await techPackApiClient.saveProjectPdfConfig(project.id, config);
      setConfig(res.config);
      setStatusMessage({ type: 'ok', text: 'Print settings saved for this pack.' });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save print settings.',
      });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSaveNewPreset = async (name: string, description: string) => {
    setStatusMessage(null);
    try {
      const res = await techPackApiClient.savePdfPreset({
        name,
        description: description || 'Saved PDF layout preset',
        scope: 'workspace',
        configuration: config,
      });
      const updated = await techPackApiClient.listPdfPresets();
      setSavedPresets(updated.savedPresets);
      setSelectedPresetKey(res.preset.id);
      setStatusMessage({ type: 'ok', text: `Saved preset "${res.preset.name}".` });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save preset.',
      });
    }
  };

  const handleDeleteCustomPreset = async (presetId: string) => {
    try {
      await techPackApiClient.deletePdfPreset(presetId);
      const updated = await techPackApiClient.listPdfPresets();
      setSavedPresets(updated.savedPresets);
      setSelectedPresetKey('compact_sample_room');
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete preset.',
      });
    }
  };

  const handleDownloadPdfBinary = () => {
    if (!generatedPdf || !canUsePreview) return;
    downloadBase64File(generatedPdf.pdfBase64, 'application/pdf', generatedPdf.fileName);
    setStatusMessage(null);
  };

  const handleDownloadReadingCopy = () => {
    if (!generatedPdf || !canUsePreview) return;
    const fileName = `${generatedPdf.fileName.replace(/\.pdf$/i, '')}_Reading_copy.html`;
    const markup = buildPdfReadingCopy(generatedPdf.layoutModel, config.includeTableOfContents, config.eastAsianLocale);
    downloadBlob(new Blob([markup], { type: 'text/html;charset=utf-8' }), fileName);
    setStatusMessage({ type: 'ok', text: 'Reading copy downloaded. Open it in any browser.' });
  };

  const handleOpenPdfToPrint = () => {
    if (!generatedPdf || !canUsePreview) return;
    const viewer = window.open('', '_blank');
    if (!viewer) {
      setStatusMessage({
        type: 'warn',
        text: 'Your browser blocked the new tab. Download the PDF and open it to print.',
      });
      return;
    }
    viewer.opener = null;
    const blob = new Blob([decodeBase64(generatedPdf.pdfBase64)], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    viewer.location.replace(url);
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
    setStatusMessage({ type: 'ok', text: 'Choose Print in the new PDF tab.' });
  };

  const previewLastSavedPack = () => {
    setLastSaveChoiceProjectId(project.id);
    void handleGeneratePreview(config, 'live_draft', undefined, false, true);
  };

  const saveAndPreview = async () => {
    if (!onSaveProjectBeforeExport || isGenerating || !printSettingsLoaded) return;
    setIsGenerating(true);
    setStatusMessage(null);
    try {
      if (!(await onSaveProjectBeforeExport())) {
        setStatusMessage({
          type: 'err',
          text: 'Could not save edits. Save the pack before making the PDF.',
        });
        return;
      }
      setLastSaveChoiceProjectId(null);
      await handleGeneratePreview(config, 'live_draft', undefined, false, true);
    } finally {
      setIsGenerating(false);
    }
  };

  const currentPageSummary = useMemo(() => {
    if (!generatedPdf) return null;
    return (
      generatedPdf.pageSummaries.find((p) => p.pageNumber === activePageNumber) || generatedPdf.pageSummaries[0] || null
    );
  }, [generatedPdf, activePageNumber]);

  const currentPageText = pageText?.page === activePageNumber && pageText.version === pdfDocVersion ? pageText : null;

  const evaluatedSectionMap = useMemo(() => {
    const map = new Map<string, PdfDocumentLayoutModel['sectionEvaluations'][number]>();
    if (!stalePrintSettings && !staleSavedVersion && generatedPdf?.layoutModel.sectionEvaluations) {
      for (const ev of generatedPdf.layoutModel.sectionEvaluations) map.set(ev.sectionId, ev);
    }
    return map;
  }, [generatedPdf, stalePrintSettings, staleSavedVersion]);

  const readinessBreakdown = useMemo(() => {
    const layoutModel = generatedPdf?.layoutModel;
    if (!layoutModel || layoutModel.warnings.length === 0) {
      return null;
    }
    const validationErrors: PdfPublishWarningItem[] = [];
    const validationWarnings: PdfPublishWarningItem[] = [];
    const pdfGaps: PdfPublishWarningItem[] = [];
    for (const warning of layoutModel.warnings) {
      if (warning.category === 'validation_error') {
        validationErrors.push(warning);
      } else if (warning.category === 'validation_warning') {
        validationWarnings.push(warning);
      } else {
        pdfGaps.push(warning);
      }
    }
    const summary = layoutModel.warningSummary ?? {
      validationErrors: validationErrors.length,
      validationWarnings: validationWarnings.length,
      missingSections: pdfGaps.filter((w) => w.category === 'missing_section').length,
      brokenLinks: pdfGaps.filter((w) => w.category === 'broken_link').length,
      pdfGaps: pdfGaps.length,
      total: layoutModel.warnings.length,
    };
    const parts: string[] = [layoutModel.documentStatusLabel];
    if (summary.validationErrors > 0) {
      parts.push(`${summary.validationErrors} missing`);
    }
    if (summary.validationWarnings > 0) {
      parts.push(`${summary.validationWarnings} to check`);
    }
    if (summary.pdfGaps > 0) {
      parts.push(`${summary.pdfGaps} ${summary.pdfGaps === 1 ? 'PDF gap' : 'PDF gaps'}`);
    }
    if (parts.length === 1) {
      parts.push(`${summary.total} ${summary.total === 1 ? 'item to check' : 'items to check'}`);
    }
    return {
      summary,
      triggerLabel: parts.join(' · '),
      validationErrors,
      validationWarnings,
      pdfGaps,
    };
  }, [generatedPdf]);

  const settingsContent = (
    <PdfSettingsPanel
      project={project}
      revisions={revisions}
      submissions={submissions}
      isRunApparelPack={isRunApparelPack}
      isExternalStaffSnapshotReader={isExternalStaffSnapshotReader}
      config={config}
      sourceType={sourceType}
      sourceReferenceId={sourceReferenceId}
      builtInPresets={builtInPresets}
      savedPresets={savedPresets}
      selectedPresetKey={selectedPresetKey}
      projectLogoAssets={projectLogoAssets}
      exportHistory={exportHistory}
      evaluatedSectionMap={evaluatedSectionMap}
      onChangeConfig={(next, regenerate) => {
        setConfig(next);
        if (regenerate) void handleGeneratePreview(next, sourceType, sourceReferenceId);
      }}
      onChangeSource={(nextType, nextRef) => {
        setSourceType(nextType);
        setSourceReferenceId(nextRef);
        const { baselineOptions, defaultBaseline } = getAvailableChangelogBaselines({
          sourceType: nextType,
          sourceReferenceId: nextRef,
          revisions,
          submissions,
          isExternalStaffSnapshotReader,
        });
        let nextConfig = config;
        if (config.includeAutomatedChangelog) {
          if (baselineOptions.length === 0) {
            nextConfig = {
              ...config,
              includeAutomatedChangelog: false,
              changelogBaselineRef: undefined,
            };
          } else if (
            !config.changelogBaselineRef ||
            !baselineOptions.some((opt) => opt.ref === config.changelogBaselineRef)
          ) {
            nextConfig = {
              ...config,
              changelogBaselineRef: defaultBaseline,
            };
          }
          if (nextConfig !== config) setConfig(nextConfig);
        }
        void handleGeneratePreview(nextConfig, nextType, nextRef);
      }}
      onApplyPreset={handleApplyPreset}
      onSaveNewPreset={handleSaveNewPreset}
      onDeleteCustomPreset={handleDeleteCustomPreset}
    />
  );

  const handleExportMenuAction = (key: Key) => {
    if (key === 'refresh') void handleGeneratePreview();
    else if (key === 'save') void handleSaveProjectConfig();
    else if (key === 'reading_copy') handleDownloadReadingCopy();
    else if (key === 'print') handleOpenPdfToPrint();
    else if (key === 'xlsx' || key === 'csv' || key === 'pom-csv' || key === 'zip') {
      void handleDownloadOtherFormat(key);
    }
  };

  const desktopExportMenuItems = buildExportMenuItems();
  const desktopExportDisabledKeys = buildExportMenuDisabledKeys({
    canUsePreview,
    canDownloadStructuredExports,
    isDownloadingOtherFormat: downloadingOtherFormat !== null,
  });
  const compactExportMenuItems = buildExportMenuItems({ isGenerating, isSavingConfig });
  const compactExportDisabledKeys = buildExportMenuDisabledKeys({
    canUsePreview,
    canDownloadStructuredExports,
    isDownloadingOtherFormat: downloadingOtherFormat !== null,
    disableRefresh: isGenerating || needsSourceChoice || !printSettingsLoaded,
    disableSave: isSavingConfig,
  });
  const exportMenuHeader = (
    <span data-testid="pdf-studio-export-source-summary">{`Source: ${exportSourceSummary}`}</span>
  );
  const exportMenuFooter = needsSourceChoice ? PDF_STUDIO.moreExportsLockedNote : undefined;

  return (
    <div data-testid="pdf-publishing-studio" className="flex min-w-0 flex-col gap-2.5 font-display text-body text-text">
      {/* Compact action & readiness header */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-panel bg-surface px-3 py-1.5 2xl:flex-nowrap">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="primary"
            size="small"
            isDisabled={!canUsePreview}
            data-testid="btn-download-pdf-binary"
            className="shrink-0 whitespace-nowrap"
            onPress={handleDownloadPdfBinary}
          >
            <Download aria-hidden className="size-4 shrink-0" />
            {PDF_STUDIO.downloadPdf}
          </Button>

          <div className="hidden shrink-0 lg:inline-flex">
            <DeferredMenu
              label="More exports"
              header={exportMenuHeader}
              footer={exportMenuFooter}
              trigger={
                <Button
                  size="small"
                  variant="secondary"
                  data-testid="btn-pdf-studio-more-exports"
                  className="shrink-0 whitespace-nowrap"
                  isDisabled={downloadingOtherFormat !== null}
                >
                  {downloadingOtherFormat ? 'Preparing…' : PDF_STUDIO.moreExports}
                  <ChevronDown aria-hidden className="size-4 shrink-0" />
                </Button>
              }
              disabledKeys={desktopExportDisabledKeys}
              onAction={handleExportMenuAction}
              items={desktopExportMenuItems}
            />
          </div>

          <div className="shrink-0 2xl:hidden">
            <Button size="small" className="shrink-0 whitespace-nowrap" onPress={() => setSettingsSheetOpen(true)}>
              <SlidersHorizontal aria-hidden className="size-4 shrink-0" />
              {PDF_STUDIO.printSettings}
            </Button>
          </div>

          <span aria-hidden className="hidden h-5 w-px shrink-0 bg-line lg:inline-block" />

          <div className="hidden shrink-0 items-center gap-0.5 lg:flex">
            <Button
              size="small"
              variant="quiet"
              isDisabled={isGenerating || needsSourceChoice || !printSettingsLoaded}
              data-testid="btn-generate-pdf-preview"
              className="shrink-0 whitespace-nowrap px-2.5"
              onPress={() => void handleGeneratePreview()}
            >
              <RefreshCw
                aria-hidden
                className={`size-4 shrink-0 ${isGenerating ? 'animate-spin motion-reduce:animate-none' : ''}`}
              />
              {isGenerating ? PDF_STUDIO.preparingPdf : PDF_STUDIO.refreshShort}
            </Button>
            <Button
              size="small"
              variant="quiet"
              isDisabled={isSavingConfig}
              data-testid="btn-save-pdf-config"
              className="shrink-0 whitespace-nowrap px-2.5"
              onPress={() => void handleSaveProjectConfig()}
            >
              <Save aria-hidden className="size-4 shrink-0" />
              {isSavingConfig ? PDF_STUDIO.saving : PDF_STUDIO.saveSettingsShort}
            </Button>
          </div>

          <div className="lg:hidden">
            <DeferredMenu
              label="More PDF actions"
              header={exportMenuHeader}
              footer={exportMenuFooter}
              trigger={
                <Button size="small" variant="quiet">
                  More
                </Button>
              }
              disabledKeys={compactExportDisabledKeys}
              onAction={handleExportMenuAction}
              items={compactExportMenuItems}
            />
          </div>
        </div>

        {readinessBreakdown && (
          <button
            ref={readinessTriggerRef}
            type="button"
            data-testid="pdf-readiness-trigger"
            aria-expanded={warningsOpen}
            aria-controls={warningsOpen ? 'pdf-readiness-panel' : undefined}
            onClick={() => setWarningsOpen((open) => !open)}
            className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-button bg-wash px-2.5 py-1.5 text-left text-meta font-semibold text-text outline-hidden transition-colors duration-(--ui) ease-ui hover:bg-raised focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus xl:shrink-0 xl:whitespace-nowrap"
          >
            <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" />
            <span className="min-w-0">{readinessBreakdown.triggerLabel}</span>
            <ChevronRight
              aria-hidden
              className={`size-4 shrink-0 text-muted transition-transform duration-(--ui) ease-ui ${warningsOpen ? 'rotate-90' : ''}`}
            />
          </button>
        )}
      </div>

      {/* Grouped readiness warnings panel (opened on click from header trigger) */}
      {warningsOpen && readinessBreakdown && (
        <section
          id="pdf-readiness-panel"
          data-testid="pdf-export-warnings-banner"
          aria-label="Pack readiness and PDF checks"
          className="flex flex-col gap-3 rounded-card bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-label text-muted">{PDF_STUDIO.warningsHelp}</p>
            <Button
              size="small"
              variant="quiet"
              onPress={() => {
                setWarningsOpen(false);
                readinessTriggerRef.current?.focus();
              }}
            >
              Close
            </Button>
          </div>

          <ReadinessWarningCard
            title={`Missing in pack (${readinessBreakdown.validationErrors.length} missing)`}
            subtitle="Same items shown in Check and send"
            warnings={readinessBreakdown.validationErrors}
          />
          <ReadinessWarningCard
            title={`Items to check (${readinessBreakdown.validationWarnings.length} to check)`}
            subtitle="Recommended checks from Check and send"
            warnings={readinessBreakdown.validationWarnings}
          />
          <ReadinessWarningCard
            title={`PDF section gaps & links (${readinessBreakdown.pdfGaps.length} ${
              readinessBreakdown.pdfGaps.length === 1 ? 'PDF gap' : 'PDF gaps'
            })`}
            subtitle="PDF-only section and drawing checks"
            warnings={readinessBreakdown.pdfGaps}
          />
        </section>
      )}

      {/* Unsaved pack choice */}
      {showingUnsavedPack && (
        <section aria-labelledby="pdf-save-choice-title" className="flex flex-col gap-3 rounded-panel bg-wash p-5">
          <h3 id="pdf-save-choice-title" className="text-subhead font-bold text-text">
            {PDF_STUDIO.unsavedTitle}
          </h3>
          <p className="text-label text-muted">{PDF_STUDIO.unsavedHelp}</p>
          {useLastSave && generatedPdf && (
            <p role="status" className="text-label text-text">
              This preview uses your last saved pack.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="small"
              isDisabled={
                isGenerating || autosaveStatus === 'saving' || !printSettingsLoaded || !onSaveProjectBeforeExport
              }
              onPress={() => void saveAndPreview()}
            >
              {PDF_STUDIO.saveAndPreview}
            </Button>
            <Button
              size="small"
              isDisabled={isGenerating || autosaveStatus === 'saving' || !printSettingsLoaded}
              onPress={previewLastSavedPack}
            >
              {PDF_STUDIO.previewLastSaved}
            </Button>
          </div>
        </section>
      )}

      <StatusMessage
        message={stalePrintSettings ? PDF_STUDIO.staleSettings : staleSavedVersion ? PDF_STUDIO.stalePack : null}
        tone="info"
        className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash px-4 py-2.5 text-label text-text"
        action={
          <Button size="small" onPress={() => void handleGeneratePreview()}>
            {PDF_STUDIO.refreshPreview}
          </Button>
        }
      />

      <StatusMessage
        testId="pdf-studio-status-banner"
        message={statusMessage?.text ?? null}
        tone={statusMessage?.type === 'err' ? 'error' : 'success'}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash px-4 py-2.5 text-label ${
          statusMessage?.type === 'err' ? 'text-danger' : 'text-text'
        }`}
        onDismiss={() => setStatusMessage(null)}
        dismissLabel="Dismiss status message"
      />

      {/* Main layout: settings on wide desktop (left) + PDF preview (right) */}
      <div className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-12">
        <aside className="hidden min-w-0 2xl:col-span-4 2xl:block">
          <div className="rounded-panel bg-wash p-3">{settingsContent}</div>
        </aside>

        <div className="flex min-w-0 flex-col gap-2.5 2xl:col-span-8">
          {/* Responsive preview toolbar */}
          <div
            data-testid="pdf-preview-toolbar"
            className="flex flex-wrap items-center justify-between gap-2 rounded-panel bg-surface px-3 py-1.5"
          >
            <div className="flex min-w-[min(100%,18rem)] flex-1 items-center gap-1.5">
              <Button
                size="small"
                aria-label="Previous PDF page"
                data-testid="btn-pdf-prev-page"
                className="shrink-0 px-2"
                isDisabled={!generatedPdf || activePageNumber <= 1}
                onPress={() => setActivePageNumber((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft aria-hidden className="size-4" />
              </Button>
              {generatedPdf && (
                <div className="min-w-0 flex-1">
                  <Select
                    label="Page"
                    hideLabel
                    compact
                    value={String(activePageNumber)}
                    onChange={(key) => key && setActivePageNumber(Number(key))}
                  >
                    {generatedPdf.pageSummaries.map((ps) => (
                      <SelectItem key={ps.pageNumber} id={String(ps.pageNumber)}>
                        {`Page ${ps.pageNumber} of ${generatedPdf.pageSummaries.length} — ${ps.sectionTitles[0] ?? 'Page'}`}
                      </SelectItem>
                    ))}
                  </Select>
                </div>
              )}
              <Button
                size="small"
                aria-label="Next PDF page"
                data-testid="btn-pdf-next-page"
                className="shrink-0 px-2"
                isDisabled={!generatedPdf || activePageNumber >= generatedPdf.pageSummaries.length}
                onPress={() => setActivePageNumber((p) => Math.min(generatedPdf?.pageSummaries.length || 1, p + 1))}
              >
                <ChevronRight aria-hidden className="size-4" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {currentPageSummary && (
                <div className="hidden sm:inline-flex" data-testid="pdf-paper-chip">
                  <StatusChip tone="todo">
                    {`${config.paperSize} ${currentPageSummary.orientation === 'landscape' ? 'Wide' : 'Upright'}`}
                  </StatusChip>
                </div>
              )}
              <div className="w-24 shrink-0">
                <Select
                  label="Zoom"
                  hideLabel
                  compact
                  value={String(zoomPercent)}
                  onChange={(key) => key && setZoomPercent(Number(key) as 75 | 100 | 125 | 150)}
                >
                  {([75, 100, 125, 150] as const).map((z) => (
                    <SelectItem key={z} id={String(z)}>
                      {`${z}%`}
                    </SelectItem>
                  ))}
                </Select>
              </div>
              {generatedPdf && (
                <Button
                  size="small"
                  variant={showPageText ? 'secondary' : 'quiet'}
                  aria-pressed={showPageText}
                  aria-controls={showPageText ? 'pdf-page-text-region' : undefined}
                  data-testid="btn-toggle-pdf-page-text"
                  className="shrink-0 whitespace-nowrap"
                  onPress={() => setShowPageText((open) => !open)}
                >
                  {PDF_STUDIO.pageText}
                </Button>
              )}
            </div>
          </div>

          {/* On-demand accessible page text reading view */}
          {generatedPdf && showPageText && (
            <section
              id="pdf-page-text-region"
              aria-label={`Text from PDF page ${activePageNumber}`}
              className="rounded-panel bg-surface p-4"
            >
              {!currentPageText ? (
                <p role="status" className="text-label text-muted">
                  Reading page {activePageNumber}…
                </p>
              ) : currentPageText.reading ? (
                <PdfPageReadingView
                  content={currentPageText.reading}
                  page={activePageNumber}
                  tableHeaderLabels={generatedPdf.tableHeaderLabels}
                />
              ) : (
                <p role="status" className="text-label text-muted">
                  {PDF_STUDIO.readPageError}
                </p>
              )}
            </section>
          )}

          {/* Real PDF.js Canvas Preview */}
          <ScrollableRegion
            ref={previewViewportRef}
            aria-label={`PDF page ${activePageNumber} preview viewport`}
            fadeSurface="wash"
            className="min-w-0 rounded-panel bg-wash p-2.5"
          >
            {pdfJsRenderError && (
              <p role="alert" className="mb-3 rounded-card bg-surface p-3 text-label text-danger">
                {pdfJsRenderError}
              </p>
            )}

            {isGenerating && !generatedPdf ? (
              <p role="status" className="rounded-card bg-surface p-8 text-center text-label text-muted">
                {PDF_STUDIO.preparingPdf}
              </p>
            ) : (
              <div className="relative mx-auto w-fit rounded-chip bg-raised shadow-md">
                {isRenderingPageCanvas && (
                  <p className="absolute top-2 right-2 rounded-chip bg-btn-bg px-2.5 py-1 font-mono text-meta text-btn-text">
                    Page {activePageNumber}…
                  </p>
                )}
                <canvas
                  ref={previewCanvasRef}
                  role="img"
                  data-testid="pdf-preview-canvas"
                  data-renderer="pdfjs-dist-binary"
                  data-pdfjs-pages={pdfJsLoadedPages}
                  aria-label={`PDF page ${activePageNumber} of ${generatedPdf?.pageSummaries.length || 1}`}
                  className="block"
                >
                  {`PDF page ${activePageNumber} of ${generatedPdf?.pageSummaries.length || 1}`}
                </canvas>
              </div>
            )}
          </ScrollableRegion>
        </div>
      </div>

      {/* Print settings Sheet for phones, tablets, and laptops (< 1536px) */}
      {settingsSheetOpen && (
        <Sheet
          title={PDF_STUDIO.printSettings}
          width="wide"
          isOpen={settingsSheetOpen}
          onOpenChange={setSettingsSheetOpen}
        >
          {settingsContent}
        </Sheet>
      )}
    </div>
  );
}
