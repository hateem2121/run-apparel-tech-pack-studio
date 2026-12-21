import { Languages, Redo2, Undo2 } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FactoryComment } from '../domain/factoryCommentSchemas';
import { PORTAL_LANGUAGES, type PortalLanguageCode } from '../domain/factoryTranslation';
import type { DraftConflict } from '../domain/mergeProjectDraft';
import { hasMixedPomUnits, IMPORTED_EXTRA_FIELDS_SECTION_ID } from '../domain/projectHelpers';
import type {
  EditingMode,
  MeasurementUnit,
  ProjectAssetRecord,
  ProjectRevisionSummary,
  SubmissionSnapshotSummary,
  TechPackProject,
} from '../domain/schemas';
import type { FeedbackSection } from '../domain/submissionWorkflowSchemas';
import type { TemplateMigrationDiffReport } from '../domain/templateEngine';
import type { ValidationFinding, ValidationReadinessReport } from '../domain/validationEngine';
import {
  canReplyFactoryComments as canActorReplyFactoryComments,
  canCreatePack,
  canMutatePack,
} from '../services/actorCapabilities';
import { techPackApiClient } from '../services/apiClient';
import type { ActorIdentity } from '../services/contracts';
import type { BufferedDraftEnvelope } from '../services/draftRecoveryService';
import { AppErrorBoundary } from '../ui/components/AppErrorBoundary';
import { Button } from '../ui/components/Button';
import { Select, SelectItem } from '../ui/components/Select';
import { StatusMessage } from '../ui/components/StatusMessage';
import { EDITOR, IMPORT_FLOW } from '../ui/copy/terms';
import { type AutosaveState, combineSaveStates } from '../ui/editor/autosaveHelpers';
import type { CustomerReplyDraft } from '../ui/editor/check/checkHelpers';
import type { CostingFlushHandle } from '../ui/editor/costing/CostingPage';
import { EditorBanners } from '../ui/editor/EditorBanners';
import { EditorFrame, type EditorPlace, type MoreAction } from '../ui/editor/EditorFrame';
import { createEditorHistory } from '../ui/editor/editorHistory';
import type { PendingFocusTarget } from '../ui/editor/focusTarget';
import { stepStatus } from '../ui/editor/stepStatus';
import {
  STEP_OF_FEEDBACK_SECTION,
  STEP_OF_VALIDATION_SECTION,
  stepName,
  visibleStepsForProject,
} from '../ui/editor/steps';
import { StyleStep } from '../ui/editor/style/StyleStep';
import { measurementLayoutFromMode, useMeasurementLayout } from '../ui/editor/viewPreference';
import type { HelpTab } from '../ui/shell/helpContent';
import { focusWithoutScroll, isElementFocusableAfterFlush } from '../ui/shell/useRouteAccessibility';

type MeasurementEngineModule = typeof import('../domain/measurementEngine');
let measurementEngineModule: MeasurementEngineModule | null = null;
let measurementEngineLoad: Promise<MeasurementEngineModule> | null = null;
const loadMeasurementEngine = () =>
  (measurementEngineLoad ??= import('../domain/measurementEngine').then(
    (module) => (measurementEngineModule = module),
    (error) => {
      measurementEngineLoad = null;
      throw error;
    },
  ));

const LazyMeasurementStep = React.lazy(() =>
  import('../ui/editor/measurements/MeasurementStep').then((module) => ({ default: module.MeasurementStep })),
);
const LazyMeasurementTable = React.lazy(() =>
  import('../ui/editor/measurements/MeasurementTable').then((module) => ({ default: module.MeasurementTable })),
);

const LazyDrawingsStep = React.lazy(() =>
  import('../ui/editor/drawings/DrawingsStep').then((module) => ({ default: module.DrawingsStep })),
);
const LazyImportFlow = React.lazy(() =>
  import('../ui/editor/import/ImportFlow').then((module) => ({ default: module.ImportFlow })),
);
const LazyPastImportsSheet = React.lazy(() =>
  import('../ui/editor/import/PastImportsSheet').then((module) => ({ default: module.PastImportsSheet })),
);
const LazyCheckAndSendPage = React.lazy(() =>
  import('../ui/editor/check/CheckAndSendPage').then((module) => ({ default: module.CheckAndSendPage })),
);
const LazyFactoryPdfStudio = React.lazy(() =>
  import('../ui/editor/check/FactoryPdfStudio').then((module) => ({ default: module.FactoryPdfStudio })),
);
const LazyMaterialsStep = React.lazy(() =>
  import('../ui/editor/materials/MaterialsStep').then((module) => ({ default: module.MaterialsStep })),
);
const LazySewingStep = React.lazy(() =>
  import('../ui/editor/sewing/SewingStep').then((module) => ({ default: module.SewingStep })),
);
const LazySamplesStep = React.lazy(() =>
  import('../ui/editor/samples/SamplesStep').then((module) => ({ default: module.SamplesStep })),
);
const LazyCostingPage = React.lazy(() =>
  import('../ui/editor/costing/CostingPage').then((module) => ({ default: module.CostingPage })),
);
const LazyMarketsStep = React.lazy(() =>
  import('../ui/editor/markets/MarketsStep').then((module) => ({ default: module.MarketsStep })),
);

export interface WorkspaceToolProps {
  projectId: string;
  label: string;
  children: React.ReactNode;
  loadingTestId?: string;
  onOpenHelp?: () => void;
}

export function WorkspaceTool({ projectId, label, children, loadingTestId, onOpenHelp }: WorkspaceToolProps) {
  return (
    <AppErrorBoundary scope="tool" label={label} resetKeys={[projectId, label]} onOpenHelp={onOpenHelp}>
      <React.Suspense
        fallback={
          <p role="status" data-testid={loadingTestId} className="rounded-card bg-surface p-4 text-label text-muted">
            Loading {label}…
          </p>
        }
      >
        {children}
      </React.Suspense>
    </AppErrorBoundary>
  );
}

export interface ProjectWorkspaceProps {
  project: TechPackProject;
  revisions: ProjectRevisionSummary[];
  submissions: SubmissionSnapshotSummary[];
  validationReport: ValidationReadinessReport;
  savedProjectUpdatedAt?: string;
  activeActor: ActorIdentity;
  autosaveStatus: 'saved' | 'unsaved_changes' | 'saving' | 'error';
  recoverableDraft?: BufferedDraftEnvelope | null;
  draftCopyUnavailable?: boolean;
  conflictError?: string | null;
  draftConflicts?: DraftConflict[];
  onResolveDraftConflict?: (preferDraft: boolean) => void;
  onDownloadLocalDraft?: () => void;
  onReopenSavedPack?: () => void;
  onAdoptProject: (
    project: TechPackProject,
    revisions?: ProjectRevisionSummary[],
    validation?: ValidationReadinessReport,
  ) => void;
  onRestoreBufferedDraft?: () => void;
  onDiscardBufferedDraft?: () => void;
  onReloadFromServer?: () => void;
  onBackToDashboard: () => void;
  onChangeProjectDraft: (next: TechPackProject) => void;
  onFlushValidation?: () => void;
  onSaveProject: (saveRevisionSnapshot: boolean, revisionNotes?: string) => Promise<boolean>;
  onRestoreRevision: (revisionId: string) => Promise<void>;
  onDuplicateProject: (projectId: string) => Promise<void>;
  onCreateSample: (project: TechPackProject) => Promise<void>;
  onExportBackup: (projectId: string) => Promise<void>;
  initialSelectedSubmissionId?: string | null;
  reviewOpenRequest?: number;
  initialImportFile?: {
    fileName: string;
    mimeType: string;
    contentBase64OrUtf8: string;
    encoding: 'base64' | 'utf8';
  } | null;
  onConsumeInitialImportFile?: () => void;
  onSubmissionCommitted?: () => Promise<void> | void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
  onCostingDirtyChange?: (dirty: boolean) => void;
  onRegisterCostingFlush?: (handle: CostingFlushHandle | null) => void;
  onOpenHelp?: (tab?: HelpTab) => void;
}

export const ProjectWorkspace: React.FC<ProjectWorkspaceProps> = ({
  project,
  revisions,
  submissions,
  validationReport,
  savedProjectUpdatedAt,
  activeActor,
  autosaveStatus,
  recoverableDraft,
  draftCopyUnavailable,
  conflictError,
  draftConflicts,
  onResolveDraftConflict,
  onDownloadLocalDraft,
  onReopenSavedPack,
  onAdoptProject,
  onRestoreBufferedDraft,
  onDiscardBufferedDraft,
  onReloadFromServer,
  onBackToDashboard,
  onChangeProjectDraft: commitDraft,
  onFlushValidation,
  onSaveProject,
  onRestoreRevision,
  onDuplicateProject,
  onCreateSample,
  onExportBackup,
  initialSelectedSubmissionId,
  reviewOpenRequest,
  initialImportFile,
  onConsumeInitialImportFile,
  onSubmissionCommitted,
  onStatusMessage,
  onCostingDirtyChange,
  onRegisterCostingFlush,
  onOpenHelp,
}) => {
  const handleOpenSupportHelp = useMemo(() => (onOpenHelp ? () => onOpenHelp('support') : undefined), [onOpenHelp]);
  const handleOpenShortcuts = useMemo(() => (onOpenHelp ? () => onOpenHelp('shortcuts') : undefined), [onOpenHelp]);
  // Step 2 measurements layout (Cards or Table) is this person's own choice, not the pack's.
  const [measurementLayout, setMeasurementLayout] = useMeasurementLayout(activeActor.userId, project.editingMode);
  const visibleStepKeys = useMemo(
    () => visibleStepsForProject(project, submissions.length, activeActor.role),
    [project, submissions.length, activeActor.role],
  );

  // Where the person is: one of the seven steps, "Check and send" or (staff) "Costing".
  const [place, setPlace] = useState<EditorPlace>('style');
  const [costingSaveState, setCostingSaveState] = useState<AutosaveState>('saved');
  const costingFlushRef = useRef<CostingFlushHandle | null>(null);
  const handleRegisterCostingFlush = useCallback(
    (handle: CostingFlushHandle | null) => {
      costingFlushRef.current = handle;
      onRegisterCostingFlush?.(handle);
    },
    [onRegisterCostingFlush],
  );
  const effectiveSaveState = combineSaveStates(autosaveStatus, costingSaveState);

  // One undo list for the whole pack (Plan 3, Task 3).
  const historyRef = useRef(createEditorHistory());
  const [, setHistoryTick] = useState(0);
  const [undoStatus, setUndoStatus] = useState('');
  const projectRef = useRef(project);
  projectRef.current = project;
  const placeRef = useRef(place);
  placeRef.current = place;

  const prevProjectIdRef = useRef(project.id);
  useEffect(() => {
    if (prevProjectIdRef.current === project.id) return;
    prevProjectIdRef.current = project.id;
    historyRef.current = createEditorHistory();
    setHistoryTick((tick) => tick + 1);
    setUndoStatus('');
    setPendingFocusTarget(null);
    setCostingSaveState('saved');
  }, [project.id]);

  useEffect(() => {
    if (autosaveStatus === 'saved') setUndoStatus('');
  }, [autosaveStatus]);

  const changeDraft = useCallback(
    (next: TechPackProject) => {
      if (next === projectRef.current) return;
      const focused = document.activeElement;
      const typing =
        focused instanceof HTMLTextAreaElement ||
        (focused instanceof HTMLInputElement &&
          !['checkbox', 'radio', 'button', 'submit', 'color', 'file'].includes(focused.type));
      historyRef.current.record(projectRef.current, {
        place: placeRef.current,
        target: typing ? focused : null,
        at: Date.now(),
      });
      setHistoryTick((tick) => tick + 1);
      setUndoStatus('');
      commitDraft(next);
    },
    [commitDraft],
  );

  const [activeTool, setActiveTool] = useState<'pdf_publisher' | null>(null);
  const [importOpen, setImportOpen] = useState(Boolean(initialImportFile));
  const [pastImportsOpen, setPastImportsOpen] = useState(false);
  const [pendingFocusTarget, setPendingFocusTarget] = useState<PendingFocusTarget | null>(null);
  const focusNonceRef = useRef(0);

  useEffect(() => {
    if (initialImportFile) {
      setImportOpen(true);
    }
  }, [initialImportFile]);
  const toolOpenerRef = useRef<HTMLButtonElement | null>(null);
  const mainSectionRef = useRef<HTMLElement>(null);

  const [customerReplyDrafts, setCustomerReplyDrafts] = useState<Record<string, CustomerReplyDraft>>({});
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(project.drawings[0]?.id || null);
  const [projectAssets, setProjectAssets] = useState<ProjectAssetRecord[]>([]);
  const [projectAssetsLoading, setProjectAssetsLoading] = useState(false);
  const [projectAssetsError, setProjectAssetsError] = useState<string | null>(null);
  const [assetsReloadTick, setAssetsReloadTick] = useState(0);
  const assetsKeyRef = useRef<string>('');
  const loadedAssetsCacheKeyRef = useRef<string | null>(null);
  const [migrationDiffPreview, setMigrationDiffPreview] = useState<TemplateMigrationDiffReport | null>(null);
  const [migrationStatusBanner, setMigrationStatusBanner] = useState<string | null>(null);
  const [portalLanguage, setPortalLanguage] = useState<PortalLanguageCode>('en');
  const [focusedPomId, setFocusedPomId] = useState<string | null>(null);

  const lastReviewOpenKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialSelectedSubmissionId) return;
    const reviewKey = `${initialSelectedSubmissionId}:${reviewOpenRequest ?? 0}`;
    if (lastReviewOpenKeyRef.current === reviewKey) return;
    lastReviewOpenKeyRef.current = reviewKey;
    onFlushValidation?.();
    setActiveTool(null);
    setPlace('check');
  }, [initialSelectedSubmissionId, onFlushValidation, reviewOpenRequest]);

  const handleRetryLoadAssets = useCallback(() => {
    setAssetsReloadTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const key = `${project.id}:${activeActor.userId}`;
    if (assetsKeyRef.current !== key) {
      assetsKeyRef.current = key;
      loadedAssetsCacheKeyRef.current = null;
      setProjectAssets([]);
      setProjectAssetsError(null);
    }
    if (place !== 'drawings') {
      setProjectAssetsLoading(false);
      return;
    }
    const cacheKey = `${key}:${assetsReloadTick}`;
    if (loadedAssetsCacheKeyRef.current === cacheKey) {
      return;
    }
    setProjectAssetsLoading(true);
    setProjectAssetsError(null);
    techPackApiClient
      .listProjectAssets(project.id)
      .then((res) => {
        if (cancelled) return;
        loadedAssetsCacheKeyRef.current = cacheKey;
        setProjectAssets(res.assets);
        setProjectAssetsError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        loadedAssetsCacheKeyRef.current = null;
        setProjectAssetsError(err instanceof Error ? err.message : 'Could not load project files. Try again.');
      })
      .finally(() => {
        if (!cancelled) setProjectAssetsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, activeActor.userId, place, assetsReloadTick]);

  const focusSection = useCallback((fieldId?: string) => {
    requestAnimationFrame(() => {
      const field = fieldId ? document.getElementById(fieldId) : null;
      if (
        field &&
        ((field instanceof HTMLInputElement && !field.disabled) || field.id === IMPORTED_EXTRA_FIELDS_SECTION_ID)
      ) {
        field.focus({ preventScroll: true });
        field.scrollIntoView({ block: 'center', inline: 'center' });
        return;
      }
      mainSectionRef.current?.focus({ preventScroll: true });
      mainSectionRef.current?.scrollIntoView({ block: 'start' });
    });
  }, []);

  const consumeFocusTarget = useCallback(
    (nonce: number, fallbackToHeading = false) => {
      setPendingFocusTarget((prev) => (prev?.nonce === nonce ? null : prev));
      if (fallbackToHeading) focusSection();
    },
    [focusSection],
  );

  const closeTool = () => {
    setActiveTool(null);
    requestAnimationFrame(() => toolOpenerRef.current?.focus());
  };

  const resolveDraftConflict = (preferDraft: boolean) => {
    onResolveDraftConflict?.(preferDraft);
    focusSection();
  };

  const isReadOnly = project.lifecycleState === 'archived' || !canMutatePack(activeActor, project);
  const canPostLiveFactoryComments =
    project.lifecycleState !== 'archived' &&
    (activeActor.role === 'factory' || activeActor.role === 'staff' || activeActor.role === 'admin');
  const canReplyFactoryComments = canActorReplyFactoryComments(activeActor, project);
  const canDuplicatePack = canCreatePack(activeActor) && canMutatePack(activeActor, project);

  const handleFactoryCommentUpdated = useCallback(
    (updated: FactoryComment) => {
      const current = projectRef.current;
      const existing = current.factoryComments ?? [];
      const exists = existing.some((c) => c.id === updated.id);
      const nextComments = exists ? existing.map((c) => (c.id === updated.id ? updated : c)) : [...existing, updated];
      onAdoptProject({
        ...current,
        factoryComments: nextComments,
      });
    },
    [onAdoptProject],
  );

  const handleFactorySharingUpdated = useCallback(
    (organizationIds: string[]) => {
      const current = projectRef.current;
      onAdoptProject({
        ...current,
        sharedWithFactoryOrganizationIds: organizationIds,
      });
    },
    [onAdoptProject],
  );

  const handleNavigateToPom = useCallback((pomId: string) => {
    setActiveTool(null);
    setFocusedPomId(pomId);
    setPlace('measurements');
  }, []);

  const flushCostingBeforeLeave = useCallback(async (): Promise<boolean> => {
    if (placeRef.current !== 'costing') return true;
    if (!costingFlushRef.current) return true;
    return costingFlushRef.current.flush();
  }, []);

  const handleTopBarSave = useCallback(async () => {
    if (isReadOnly) return;
    if (placeRef.current === 'costing') {
      if (autosaveStatus !== 'saved') {
        await onSaveProject(false);
      }
      await costingFlushRef.current?.flush();
      return;
    }
    await onSaveProject(false);
  }, [isReadOnly, autosaveStatus, onSaveProject]);

  const requestPlaceChange = useCallback(
    async (next: EditorPlace) => {
      if (next !== 'costing') {
        const ok = await flushCostingBeforeLeave();
        if (!ok) return;
      }
      if (next === 'check') onFlushValidation?.();
      setActiveTool(null);
      setPendingFocusTarget(null);
      setPlace(next);
    },
    [flushCostingBeforeLeave, onFlushValidation],
  );

  // Keyboard shortcut Ctrl+S / Cmd+S to save changes (flushing any active focused input first)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const previousActiveElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (previousActiveElement && previousActiveElement !== document.body) {
          previousActiveElement.blur();
        }
        window.setTimeout(() => {
          if (!isReadOnly && effectiveSaveState !== 'saving') {
            void handleTopBarSave();
          }
          if (isElementFocusableAfterFlush(previousActiveElement)) {
            focusWithoutScroll(previousActiveElement);
          }
        }, 0);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReadOnly, effectiveSaveState, handleTopBarSave]);

  const baseSizeEntry = useMemo(() => {
    const ordered = [...project.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder);
    return ordered.find((s) => s.isBaseSize) || ordered[0];
  }, [project.sizeSystem.sizes]);

  const visibleDraftConflicts = useMemo(() => {
    if (!draftConflicts) return undefined;
    const conflictsByField = new Map(draftConflicts.map((conflict) => [conflict.field, conflict]));
    return draftConflicts.filter((conflict) => {
      if (!baseSizeEntry || !conflict.field.startsWith('pointsOfMeasure.')) return true;
      const mirror = `.gradedValues.${baseSizeEntry.code}`;
      if (!conflict.field.endsWith(mirror)) return true;
      const primary = conflictsByField.get(`${conflict.field.slice(0, -mirror.length)}.baseSizeValue`);
      return !primary || primary.saved !== conflict.saved || primary.draft !== conflict.draft;
    });
  }, [draftConflicts, baseSizeEntry]);

  const handleSwitchEditingMode = (nextMode: EditingMode) => {
    setMeasurementLayout(measurementLayoutFromMode(nextMode));
  };

  const mixedUnits = hasMixedPomUnits(project);

  const applyConvertProjectUnit = (engine: MeasurementEngineModule, nextUnit: MeasurementUnit) => {
    const current = projectRef.current;
    if (isReadOnly || (nextUnit === current.baseMeasurementUnit && !hasMixedPomUnits(current))) return;
    const nowIso = new Date().toISOString();
    const convertedPoms = current.pointsOfMeasure.map((pom) =>
      pom.unit === nextUnit
        ? pom
        : engine.convertPomUnit(pom, nextUnit, activeActor.userId, current.revisionNumber, nowIso),
    );
    const recalculatedPoms = engine.recalculateAllProjectPoms(
      convertedPoms,
      current.sizeSystem.sizes,
      activeActor.userId,
      current.revisionNumber,
      nowIso,
    ).poms;
    changeDraft({
      ...current,
      baseMeasurementUnit: nextUnit,
      pointsOfMeasure: recalculatedPoms,
      updatedAt: nowIso,
    });
  };

  const handleConvertProjectUnit = (nextUnit: MeasurementUnit) => {
    if (isReadOnly || (nextUnit === project.baseMeasurementUnit && !mixedUnits)) return;
    if (measurementEngineModule) {
      applyConvertProjectUnit(measurementEngineModule, nextUnit);
      return;
    }
    void loadMeasurementEngine().then((engine) => applyConvertProjectUnit(engine, nextUnit));
  };

  const handlePreviewTemplateMigration = async () => {
    if (!project.sourceTemplate) return;
    setMigrationStatusBanner(null);
    try {
      const res = await techPackApiClient.previewProjectTemplateMigration(
        project.id,
        project.sourceTemplate.templateId,
      );
      setMigrationDiffPreview(res.diff);
    } catch (err) {
      setMigrationStatusBanner(err instanceof Error ? err.message : 'Unable to preview template migration.');
    }
  };

  const handleApplyTemplateMigration = async () => {
    if (!project.sourceTemplate) return;
    setMigrationStatusBanner(null);
    try {
      const res = await techPackApiClient.migrateProjectToTemplateVersion(
        project.id,
        project.sourceTemplate.templateId,
        true,
      );
      onAdoptProject(res.project);
      setMigrationDiffPreview(res.diff);
      setMigrationStatusBanner(
        `Updated to template version ${res.diff.toVersionLabel}. Everything you entered was kept.`,
      );
    } catch (err) {
      setMigrationStatusBanner(err instanceof Error ? err.message : 'Unable to apply template migration.');
    }
  };

  const handleJumpToFinding = (finding: ValidationFinding) => {
    const targetStep = STEP_OF_VALIDATION_SECTION[finding.section];
    setActiveTool(null);
    setPlace(targetStep);

    if (targetStep === 'drawings' && finding.entityId) {
      const matchedDrawing = project.drawings.find(
        (d) => d.id === finding.entityId || d.annotations.some((ann) => ann.id === finding.entityId),
      );
      if (matchedDrawing) setSelectedDrawingId(matchedDrawing.id);
    }

    if (
      targetStep === 'style' ||
      targetStep === 'measurements' ||
      targetStep === 'materials' ||
      targetStep === 'sewing'
    ) {
      focusNonceRef.current += 1;
      setPendingFocusTarget({
        section: finding.section,
        entityId: finding.entityId,
        field: finding.field,
        ruleId: finding.ruleId,
        nonce: focusNonceRef.current,
      });
      return;
    }

    setPendingFocusTarget(null);
    focusSection();
  };

  const isStaffCosting = activeActor.role === 'staff' || activeActor.role === 'admin';
  const canSeeCosting = isStaffCosting || activeActor.role === 'customer';
  const costingMode = isStaffCosting ? 'staff' : 'brand';
  const status = useMemo(() => stepStatus(project, validationReport), [project, validationReport]);

  const applyHistory = async (redo: boolean) => {
    if (isReadOnly) return;
    if (redo ? !historyRef.current.canRedo() : !historyRef.current.canUndo()) return;
    if (placeRef.current === 'costing') {
      const ok = await flushCostingBeforeLeave();
      if (!ok) return;
    }
    const step = redo ? historyRef.current.redo(projectRef.current) : historyRef.current.undo(projectRef.current);
    if (!step) return;
    setHistoryTick((tick) => tick + 1);
    commitDraft(step.project);
    const moved = step.place !== placeRef.current;
    if (moved) {
      if (step.place === 'check') onFlushValidation?.();
      setActiveTool(null);
      setPlace(step.place);
    }
    const where =
      step.place === 'check'
        ? EDITOR.check
        : step.place === 'costing'
          ? isStaffCosting
            ? EDITOR.costing
            : EDITOR.brandCosting
          : stepName(step.place);
    setUndoStatus(`${redo ? EDITOR.redone : EDITOR.undone}${moved ? ` ${EDITOR.backIn(where)}` : ''}`);
  };
  const applyHistoryRef = useRef(applyHistory);
  applyHistoryRef.current = applyHistory;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const redo =
        (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey);
      if (key !== 'z' && !redo) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[role="dialog"], [data-own-undo]')) return;
      event.preventDefault();
      void applyHistoryRef.current(redo);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const moreActions: MoreAction[] = [
    ...(historyRef.current.canRedo() ? [{ key: 'redo', label: EDITOR.redo }] : []),
    ...(['cm', 'mm', 'in'] as const).map((unit) => {
      const activeAndUniform = project.baseMeasurementUnit === unit && !mixedUnits;
      return {
        key: `unit:${unit}`,
        label: activeAndUniform
          ? `${EDITOR.units[unit]}, in use`
          : project.baseMeasurementUnit === unit && mixedUnits
            ? `${EDITOR.units[unit]} (convert all rows)`
            : EDITOR.units[unit],
        isDisabled: isReadOnly || activeAndUniform,
      };
    }),
    { key: 'import', label: EDITOR.bringInFile },
    { key: 'past_imports', label: IMPORT_FLOW.pastImports },
    { key: 'pdf', label: EDITOR.factoryPdf },
    ...(canDuplicatePack ? [{ key: 'duplicate', label: EDITOR.duplicate }] : []),
    { key: 'download', label: EDITOR.download },
    ...(project.sourceTemplate && !isReadOnly ? [{ key: 'template', label: EDITOR.newerTemplate }] : []),
  ];

  const handleMoreAction = (key: string) => {
    if (key.startsWith('unit:')) handleConvertProjectUnit(key.slice(5) as MeasurementUnit);
    else if (key === 'import') setImportOpen(true);
    else if (key === 'past_imports') setPastImportsOpen(true);
    else if (key === 'pdf') {
      void flushCostingBeforeLeave().then((ok) => {
        if (ok) setActiveTool('pdf_publisher');
      });
    } else if (key === 'duplicate') void onDuplicateProject(project.id);
    else if (key === 'download') void onExportBackup(project.id);
    else if (key === 'template') void handlePreviewTemplateMigration();
    else if (key === 'redo') void applyHistory(true);
  };

  const templateNotice = project.sourceTemplate && (
    <div
      className="mx-3 mt-3 flex flex-col gap-3 rounded-card bg-wash p-4 sm:mx-6"
      data-testid="project-source-template-banner"
    >
      <p className="text-label">
        {EDITOR.template(project.sourceTemplate.templateName, project.sourceTemplate.templateVersionLabel)}
      </p>
      {migrationDiffPreview && (
        <div className="flex flex-col gap-2" data-testid="template-migration-diff-panel">
          <p>
            Version {migrationDiffPreview.toVersionLabel} adds {migrationDiffPreview.addedPomDefinitions.length}{' '}
            measurements, {migrationDiffPreview.addedBomSlots.length} parts and{' '}
            {migrationDiffPreview.addedConstructionBlocks.length} sewing steps. Everything you entered stays.
          </p>
          {!isReadOnly && (
            <div>
              <Button
                size="small"
                onPress={() => void handleApplyTemplateMigration()}
                data-testid="btn-apply-template-migration"
              >
                Update to version {migrationDiffPreview.toVersionLabel}
              </Button>
            </div>
          )}
        </div>
      )}
      <StatusMessage message={migrationStatusBanner} tone="info" className="text-label text-text" />
    </div>
  );

  const toolTitle = activeTool === 'pdf_publisher' ? EDITOR.factoryPdf : null;

  return (
    <EditorFrame
      packName={project.style.styleName || project.style.styleCode}
      styleCode={project.style.styleCode}
      saveState={effectiveSaveState}
      hasConflict={Boolean(conflictError)}
      isReadOnly={isReadOnly}
      onSave={() => void handleTopBarSave()}
      onBack={onBackToDashboard}
      visibleStepKeys={visibleStepKeys}
      place={place}
      onPlaceChange={(next) => {
        void requestPlaceChange(next);
      }}
      status={status}
      checkSummary={
        validationReport.counts.errors === 0
          ? 'Ready to send'
          : `${validationReport.counts.errors} ${validationReport.counts.errors === 1 ? 'thing' : 'things'} missing`
      }
      showCosting={canSeeCosting}
      costingMode={costingMode}
      moreActions={moreActions}
      onMoreAction={handleMoreAction}
      undoStatus={undoStatus}
      portalLanguage={portalLanguage}
      barTools={
        <>
          {activeActor.role === 'factory' && (
            <div className="flex items-center gap-1.5" data-testid="factory-portal-header-translate">
              <Languages className="size-4 shrink-0 text-muted" aria-hidden />
              <Select
                label="Translate portal"
                hideLabel
                compact
                buttonTestId="factory-portal-language-select"
                value={portalLanguage}
                onChange={(key) => {
                  if (key !== null) setPortalLanguage(String(key) as PortalLanguageCode);
                }}
              >
                {PORTAL_LANGUAGES.map((lang) => (
                  <SelectItem key={lang.code} id={lang.code}>
                    {lang.nativeLabel}
                  </SelectItem>
                ))}
              </Select>
            </div>
          )}
          {!isReadOnly && (
            <>
              <Button
                size="small"
                variant="quiet"
                aria-label={EDITOR.undo}
                isDisabled={!historyRef.current.canUndo()}
                onPress={() => void applyHistory(false)}
              >
                <Undo2 aria-hidden className="size-5" />
              </Button>
              <span className="max-sm:hidden">
                <Button
                  size="small"
                  variant="quiet"
                  aria-label={EDITOR.redo}
                  isDisabled={!historyRef.current.canRedo()}
                  onPress={() => void applyHistory(true)}
                >
                  <Redo2 aria-hidden className="size-5" />
                </Button>
              </span>
            </>
          )}
        </>
      }
      notices={
        <>
          {templateNotice}
          <EditorBanners
            project={project}
            draftCopyUnavailable={draftCopyUnavailable}
            onDownloadLocalDraft={onDownloadLocalDraft}
            recoverableDraft={recoverableDraft}
            onRestoreBufferedDraft={onRestoreBufferedDraft}
            onDiscardBufferedDraft={onDiscardBufferedDraft}
            conflictError={conflictError}
            conflicts={visibleDraftConflicts}
            onResolveConflict={resolveDraftConflict}
            onReloadFromServer={onReloadFromServer}
            onReopenSavedPack={onReopenSavedPack}
          />
        </>
      }
      tool={toolTitle ? { title: toolTitle, onClose: closeTool } : undefined}
    >
      <section
        ref={mainSectionRef}
        tabIndex={-1}
        aria-label="Project work area"
        className="flex min-w-0 scroll-mt-[var(--scroll-offset-gap)] flex-col gap-6 outline-hidden"
      >
        {importOpen && (
          <WorkspaceTool projectId={project.id} label="the import tool" onOpenHelp={handleOpenSupportHelp}>
            <LazyImportFlow
              isOpen={importOpen}
              onClose={() => {
                setImportOpen(false);
                if (initialImportFile) onConsumeInitialImportFile?.();
              }}
              initialFilePayload={initialImportFile ?? undefined}
              onConsumeInitialFile={onConsumeInitialImportFile}
              project={project}
              readOnly={isReadOnly}
              hasUnsavedChanges={autosaveStatus !== 'saved'}
              onProjectUpdated={onAdoptProject}
              onGoToProjects={onBackToDashboard}
              onNavigateToStep={(targetStep, extraFields) => {
                void flushCostingBeforeLeave().then((ok) => {
                  if (!ok) return;
                  setPlace(targetStep);
                  focusSection(extraFields ? IMPORTED_EXTRA_FIELDS_SECTION_ID : undefined);
                });
              }}
            />
          </WorkspaceTool>
        )}

        {pastImportsOpen && (
          <WorkspaceTool projectId={project.id} label="past imports" onOpenHelp={handleOpenSupportHelp}>
            <LazyPastImportsSheet
              isOpen={pastImportsOpen}
              onOpenChange={setPastImportsOpen}
              project={project}
              revisions={revisions}
              isReadOnly={isReadOnly}
              onProjectUpdated={onAdoptProject}
            />
          </WorkspaceTool>
        )}

        {activeTool === 'pdf_publisher' && (
          <WorkspaceTool
            projectId={project.id}
            label="the print preview"
            loadingTestId="pdf-studio-loading-fallback"
            onOpenHelp={handleOpenSupportHelp}
          >
            <LazyFactoryPdfStudio
              project={project}
              revisions={revisions}
              submissions={submissions}
              activeActor={activeActor}
              autosaveStatus={autosaveStatus}
              savedProjectUpdatedAt={savedProjectUpdatedAt}
              onSaveProjectBeforeExport={() => onSaveProject(false)}
            />
          </WorkspaceTool>
        )}

        {!activeTool && (
          <>
            {/* STEP 1: STYLE AND SIZES */}
            {place === 'style' && (
              <StyleStep
                project={project}
                isReadOnly={isReadOnly}
                actorId={activeActor.userId}
                onChange={changeDraft}
                focusTarget={pendingFocusTarget}
                onConsumeFocusTarget={consumeFocusTarget}
              />
            )}

            {/* STEP 2: MEASUREMENTS */}
            {place === 'measurements' && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="m-0 text-label text-muted">
                    Choose how to view and edit measurements — both views edit the exact same spec.
                  </p>
                  <fieldset
                    aria-label="Measurements layout"
                    className="m-0 flex min-w-0 rounded-button border-0 bg-wash p-0.5"
                  >
                    {(['cards', 'table'] as const).map((option) => (
                      <Button
                        key={option}
                        size="small"
                        variant={measurementLayout === option ? 'secondary' : 'quiet'}
                        aria-pressed={measurementLayout === option}
                        onPress={() => setMeasurementLayout(option)}
                      >
                        {option === 'cards' ? 'Cards' : 'Table'}
                      </Button>
                    ))}
                  </fieldset>
                </div>

                {measurementLayout === 'cards' ? (
                  <WorkspaceTool projectId={project.id} label="measurements" onOpenHelp={handleOpenSupportHelp}>
                    <LazyMeasurementStep
                      project={project}
                      isReadOnly={isReadOnly}
                      actorId={activeActor.userId}
                      focusedPomId={focusedPomId}
                      onFocusedPomHandled={() => setFocusedPomId(null)}
                      onChangeProjectDraft={changeDraft}
                      onReloadProject={onReloadFromServer}
                      onOpenExpert={() => handleSwitchEditingMode('professional')}
                      focusTarget={pendingFocusTarget}
                      onConsumeFocusTarget={consumeFocusTarget}
                    />
                  </WorkspaceTool>
                ) : (
                  <section
                    className="flex flex-col gap-4 rounded-panel bg-surface p-5 sm:p-8"
                    aria-label="Measurements table"
                  >
                    <WorkspaceTool projectId={project.id} label="measurements table" onOpenHelp={handleOpenSupportHelp}>
                      <LazyMeasurementTable
                        project={project}
                        isReadOnly={isReadOnly}
                        actorId={activeActor.userId}
                        actor={activeActor}
                        validationFindings={validationReport.findings}
                        focusedPomId={focusedPomId}
                        onFocusedPomHandled={() => setFocusedPomId(null)}
                        onChangeProjectDraft={changeDraft}
                        onReloadProject={onReloadFromServer}
                        onConvertProjectUnit={handleConvertProjectUnit}
                        onOpenDrawings={() => setPlace('drawings')}
                        onOpenShortcuts={handleOpenShortcuts}
                        focusTarget={pendingFocusTarget}
                        onConsumeFocusTarget={consumeFocusTarget}
                      />
                    </WorkspaceTool>
                  </section>
                )}
              </div>
            )}

            {/* STEP 3: MATERIALS (BOM) AND COLOURS */}
            {place === 'materials' && (
              <WorkspaceTool projectId={project.id} label="materials and colours" onOpenHelp={handleOpenSupportHelp}>
                <LazyMaterialsStep
                  project={project}
                  isReadOnly={isReadOnly}
                  actorId={activeActor.userId}
                  onChange={changeDraft}
                  onReloadProject={onReloadFromServer}
                  focusTarget={pendingFocusTarget}
                  onConsumeFocusTarget={consumeFocusTarget}
                />
              </WorkspaceTool>
            )}

            {/* STEP 4: SEWING, ARTWORK AND LABELS */}
            {place === 'sewing' && (
              <WorkspaceTool
                projectId={project.id}
                label="sewing, artwork and labels"
                onOpenHelp={handleOpenSupportHelp}
              >
                <LazySewingStep
                  project={project}
                  isReadOnly={isReadOnly}
                  actorId={activeActor.userId}
                  onChange={changeDraft}
                  onCreateSample={
                    activeActor.isDevelopmentFixture && activeActor.role === 'customer' && canCreatePack(activeActor)
                      ? onCreateSample
                      : undefined
                  }
                  focusTarget={pendingFocusTarget}
                  onConsumeFocusTarget={consumeFocusTarget}
                />
              </WorkspaceTool>
            )}

            {/* STEP 5: DRAWINGS */}
            {place === 'drawings' && (
              <WorkspaceTool projectId={project.id} label="drawings and files" onOpenHelp={handleOpenSupportHelp}>
                <LazyDrawingsStep
                  project={project}
                  assets={projectAssets}
                  assetsLoading={projectAssetsLoading}
                  assetsError={projectAssetsError}
                  isReadOnly={isReadOnly}
                  actorId={activeActor.userId}
                  selectedDrawingId={selectedDrawingId}
                  onSelectDrawingId={setSelectedDrawingId}
                  onChange={changeDraft}
                  onAssetsChange={setProjectAssets}
                  onProjectUpdated={onAdoptProject}
                  onRetryLoadAssets={handleRetryLoadAssets}
                />
              </WorkspaceTool>
            )}

            {/* STEP 6: MARKETS AND RULES */}
            {place === 'markets' && (
              <WorkspaceTool projectId={project.id} label="markets and rules" onOpenHelp={handleOpenSupportHelp}>
                <LazyMarketsStep
                  project={project}
                  isReadOnly={isReadOnly}
                  onChange={changeDraft}
                  isRunApparelPack={
                    (activeActor.role === 'staff' || activeActor.role === 'admin') &&
                    project.organizationId === activeActor.organizationId
                  }
                />
              </WorkspaceTool>
            )}

            {/* STEP 7: SAMPLES AND FIT */}
            {place === 'samples' && (
              <WorkspaceTool projectId={project.id} label="samples and fit" onOpenHelp={handleOpenSupportHelp}>
                <LazySamplesStep
                  project={project}
                  isReadOnly={isReadOnly}
                  canPostLiveFactoryComments={canPostLiveFactoryComments}
                  canReplyFactoryComments={canReplyFactoryComments}
                  actor={activeActor}
                  portalLanguage={portalLanguage}
                  onPortalLanguageChange={setPortalLanguage}
                  onFactoryCommentUpdated={handleFactoryCommentUpdated}
                  onNavigateToPom={handleNavigateToPom}
                  onChange={changeDraft}
                />
              </WorkspaceTool>
            )}

            {/* CHECK AND SEND */}
            {place === 'check' && (
              <WorkspaceTool projectId={project.id} label="check and send" onOpenHelp={handleOpenSupportHelp}>
                <LazyCheckAndSendPage
                  project={project}
                  revisions={revisions}
                  activeActor={activeActor}
                  validationReport={validationReport}
                  isReadOnly={isReadOnly}
                  autosaveStatus={autosaveStatus}
                  onSaveProject={onSaveProject}
                  onRestoreRevision={onRestoreRevision}
                  onJumpToFinding={handleJumpToFinding}
                  onJumpToWorkingDraftSection={(section: FeedbackSection, entityId) => {
                    const target = STEP_OF_FEEDBACK_SECTION[section];
                    const nextPlace = target === 'whole_pack' ? 'style' : target;
                    setActiveTool(null);
                    setPlace(nextPlace);
                    if (
                      (section === 'drawings' || section === 'attachments') &&
                      entityId &&
                      project.drawings.some((d) => d.id === entityId)
                    ) {
                      setSelectedDrawingId(entityId);
                    }
                    if (
                      nextPlace === 'style' ||
                      nextPlace === 'measurements' ||
                      nextPlace === 'materials' ||
                      nextPlace === 'sewing'
                    ) {
                      focusNonceRef.current += 1;
                      setPendingFocusTarget({
                        section,
                        entityId: entityId ?? undefined,
                        nonce: focusNonceRef.current,
                      });
                      return;
                    }
                    setPendingFocusTarget(null);
                    focusSection();
                  }}
                  onOpenPdfPublisher={() => setActiveTool('pdf_publisher')}
                  initialSelectedSubmissionId={initialSelectedSubmissionId}
                  reviewOpenRequest={reviewOpenRequest}
                  responseDrafts={customerReplyDrafts}
                  setResponseDrafts={setCustomerReplyDrafts}
                  onSubmissionCommitted={onSubmissionCommitted}
                  onFactorySharingUpdated={handleFactorySharingUpdated}
                  onStatusMessage={onStatusMessage}
                />
              </WorkspaceTool>
            )}

            {/* COSTING (FULL FOR STAFF/ADMIN, TARGET COSTING FOR CUSTOMERS) */}
            {canSeeCosting && place === 'costing' && (
              <WorkspaceTool projectId={project.id} label="costing" onOpenHelp={handleOpenSupportHelp}>
                <LazyCostingPage
                  project={project}
                  mode={costingMode}
                  isReadOnly={isReadOnly}
                  onDirtyChange={onCostingDirtyChange}
                  onSaveStateChange={setCostingSaveState}
                  onRegisterFlush={handleRegisterCostingFlush}
                />
              </WorkspaceTool>
            )}
          </>
        )}
      </section>
    </EditorFrame>
  );
};
