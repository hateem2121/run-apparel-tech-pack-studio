import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthModalTab } from './components/AuthWorkspaceModal';
import type { DraftConflict } from './domain/mergeProjectDraft';
import type { ProjectRevisionSummary, SubmissionSnapshotSummary, TechPackProject } from './domain/schemas';
import type { WorkflowNotificationRecord } from './domain/submissionWorkflowSchemas';
import type { ValidationReadinessReport } from './domain/validationEngine';
import {
  canAccessAdminTools,
  canCreatePack,
  canMutatePack,
  canReviewSubmissions,
  canUseTemplates,
} from './services/actorCapabilities';
import {
  ApiRequestError,
  getActiveFixtureKey,
  registerUnauthorizedHandler,
  setActiveFixtureKey,
  setInMemoryCsrfToken,
  techPackApiClient,
} from './services/apiClient';
import { DEV_FIXTURE_IDENTITIES } from './services/authService';
import { downloadBlob } from './services/browserDownload';
import type {
  ActorIdentity,
  CreateProjectInput,
  InstantiateProjectFromTemplateInput,
  ProjectListEntry,
  ProjectListFilter,
} from './services/contracts';
import type { BufferedDraftEnvelope } from './services/draftRecoveryService';
import { AppErrorBoundary } from './ui/components/AppErrorBoundary';
import { Button } from './ui/components/Button';
import {
  SkeletonCardGrid,
  SkeletonModalOverlay,
  SkeletonSheetOverlay,
  SkeletonShell,
  SkeletonViewport,
} from './ui/components/Skeleton';
import { type ToastMessage, ToastRegion } from './ui/components/ToastRegion';
import {
  createDebouncedAutosaveScheduler,
  createDebouncedTaskScheduler,
  createDraftFlushLifecycleListeners,
  createOnlineAutosaveRecovery,
  executeLeaveSave,
  handlePopstateWithUnsavedGuard,
  shouldBlockNavigationForUnsaved,
  shouldGuardAlertNavigation,
} from './ui/editor/autosaveHelpers';
import type { CostingFlushHandle } from './ui/editor/costing/CostingPage';
import { measurementLayoutFromMode, writeMeasurementLayout } from './ui/editor/viewPreference';
import { HomeFrame, HomeTitle, isFirstVisit } from './ui/home/HomeTitle';
import type { NewPackTemplateSelection } from './ui/newpack/NewPackFlow';
import { AppHeader } from './ui/shell/AppHeader';
import { type HelpTab, shouldIgnoreHelpHotkey } from './ui/shell/helpContent';
import { useRouteAccessibility } from './ui/shell/useRouteAccessibility';

const AuthWorkspaceModal = React.lazy(() =>
  import('./components/AuthWorkspaceModal').then((module) => ({ default: module.AuthWorkspaceModal })),
);
const SessionReauthDialog = React.lazy(() =>
  import('./ui/account/SessionReauthDialog').then((module) => ({ default: module.SessionReauthDialog })),
);
const Dialog = React.lazy(() => import('./ui/components/Dialog').then((module) => ({ default: module.Dialog })));
// The editor's code loads outside Suspense: React reveals suspended content at
// most once every 300 ms, which held the editor back after its code had arrived
// (Plan 2, Task 2). On a pack's address it downloads alongside the pack.
type WorkspaceModule = typeof import('./components/ProjectWorkspace');
let workspaceModule: WorkspaceModule | null = null;
let workspaceLoad: Promise<WorkspaceModule> | null = null;
const loadProjectWorkspace = () =>
  (workspaceLoad ??= import('./components/ProjectWorkspace').then(
    (module) => (workspaceModule = module),
    (error) => {
      workspaceLoad = null;
      throw error;
    },
  ));
if (new URLSearchParams(window.location.search).get('view') === 'specification')
  void loadProjectWorkspace().catch(() => undefined);
// The Projects home's body loads on its own too (Plan 2, Task 6): its React Aria
// lists and menus would otherwise add about 57 KB (compressed) to the code every
// page waits for. It is asked for after the first paint, so the home's title
// (HomeTitle, in the start-up code) paints first; a phone speed check charges
// the largest paint for every file requested before it.
type HomeModule = typeof import('./ui/home/ProjectsHome');
let homeModule: HomeModule | null = null;
let homeLoad: Promise<HomeModule> | null = null;
const loadProjectsHome = () =>
  (homeLoad ??= import('./ui/home/ProjectsHome').then(
    (module) => (homeModule = module),
    (error) => {
      homeLoad = null;
      throw error;
    },
  ));
// Editor-only domain engines, backup archiving, and draft recovery load on demand
// so Sign-In, Home, and initial Editor paint stay free of zod and domain tables.
type BackupServiceModule = typeof import('./services/backupService');
let backupServiceModule: BackupServiceModule | null = null;
let backupServiceLoad: Promise<BackupServiceModule> | null = null;
const loadBackupService = () =>
  (backupServiceLoad ??= import('./services/backupService').then(
    (module) => (backupServiceModule = module),
    (error) => {
      backupServiceLoad = null;
      throw error;
    },
  ));

type MergeProjectDraftModule = typeof import('./domain/mergeProjectDraft');
let mergeProjectDraftModule: MergeProjectDraftModule | null = null;
let mergeProjectDraftLoad: Promise<MergeProjectDraftModule> | null = null;
const loadMergeProjectDraft = () =>
  (mergeProjectDraftLoad ??= import('./domain/mergeProjectDraft').then(
    (module) => (mergeProjectDraftModule = module),
    (error) => {
      mergeProjectDraftLoad = null;
      throw error;
    },
  ));

type ValidationEngineModule = typeof import('./domain/validationEngine');
let validationEngineModule: ValidationEngineModule | null = null;
let validationEngineLoad: Promise<ValidationEngineModule> | null = null;
const loadValidationEngine = () =>
  (validationEngineLoad ??= import('./domain/validationEngine').then(
    (module) => (validationEngineModule = module),
    (error) => {
      validationEngineLoad = null;
      throw error;
    },
  ));

type DraftRecoveryModule = typeof import('./services/draftRecoveryService');
let draftRecoveryModule: DraftRecoveryModule | null = null;
let draftRecoveryLoad: Promise<DraftRecoveryModule> | null = null;
const loadDraftRecovery = () =>
  (draftRecoveryLoad ??= import('./services/draftRecoveryService').then(
    (module) => (draftRecoveryModule = module),
    (error) => {
      draftRecoveryLoad = null;
      throw error;
    },
  ));

const DRAFT_BUFFER_KEY_PREFIX = 'run_tp_draft_buffer_v1_';

function hasLocalDraftBufferKey(projectId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const prefix = `${DRAFT_BUFFER_KEY_PREFIX}${projectId}`;
    for (let index = 0; index < window.localStorage.length; index++) {
      const key = window.localStorage.key(index);
      if (key && (key === prefix || key.startsWith(`${prefix}:`))) {
        return true;
      }
    }
  } catch {
    // Restricted browser storage modes must never throw on project open.
  }
  return false;
}
const SystemGovernanceView = React.lazy(() =>
  import('./components/SystemGovernanceView').then((module) => ({ default: module.SystemGovernanceView })),
);
const TemplateLibraryStudio = React.lazy(() =>
  import('./components/TemplateLibraryStudio').then((module) => ({ default: module.TemplateLibraryStudio })),
);
const MaterialLibraryHub = React.lazy(() =>
  import('./ui/materials/MaterialLibraryHub').then((module) => ({ default: module.MaterialLibraryHub })),
);
const StaffReviewQueuePage = React.lazy(() =>
  import('./ui/review/StaffReviewQueuePage').then((module) => ({ default: module.StaffReviewQueuePage })),
);
const StaffReviewWorkspacePage = React.lazy(() =>
  import('./ui/review/StaffReviewWorkspacePage').then((module) => ({ default: module.StaffReviewWorkspacePage })),
);
// Dialogs load the first time they open, then stay mounted so a half-typed form survives closing.
const SignInPage = React.lazy(() =>
  import('./ui/account/SignInPage').then((module) => ({ default: module.SignInPage })),
);
const AccountPage = React.lazy(() =>
  import('./ui/account/AccountPage').then((module) => ({ default: module.AccountPage })),
);
const AdminAccessPage = React.lazy(() =>
  import('./ui/account/AdminAccessPage').then((module) => ({ default: module.AdminAccessPage })),
);
const NewPackFlow = React.lazy(() =>
  import('./ui/newpack/NewPackFlow').then((module) => ({ default: module.NewPackFlow })),
);
const ImportNewPackDialog = React.lazy(() =>
  import('./ui/home/ImportNewPackDialog').then((module) => ({ default: module.ImportNewPackDialog })),
);
const RenameDialog = React.lazy(() =>
  import('./ui/home/RenameDialog').then((module) => ({ default: module.RenameDialog })),
);
const AlertsSheet = React.lazy(() =>
  import('./ui/shell/AlertsSheet').then((module) => ({ default: module.AlertsSheet })),
);
const GuestSharePage = React.lazy(() =>
  import('./ui/guest/GuestSharePage').then((module) => ({ default: module.GuestSharePage })),
);
const HelpDrawer = React.lazy(() => import('./ui/shell/HelpDrawer').then((module) => ({ default: module.HelpDrawer })));

function resolveGuestShareTokenFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get('view') === 'guest-share') {
    const token = params.get('token')?.trim();
    if (token) return token;
  }
  const sharePath = window.location.pathname.match(/^\/share\/([^/]+)\/?$/);
  if (sharePath?.[1]) {
    return decodeURIComponent(sharePath[1]).trim() || null;
  }
  return null;
}

import type { OnboardingImportFilePayload, PendingOnboardingImportFile } from './ui/home/ImportNewPackDialog';

type TopNavView =
  | 'workspace'
  | 'templates'
  | 'materials'
  | 'active_spec'
  | 'review_queue'
  | 'access'
  | 'audit'
  | 'architecture'
  | 'account';

const viewRoutes: Record<TopNavView, string> = {
  workspace: 'projects',
  templates: 'templates',
  materials: 'materials',
  active_spec: 'specification',
  review_queue: 'review-queue',
  access: 'access',
  audit: 'audit-log',
  architecture: 'system',
  account: 'account',
};

const viewLabels: Record<TopNavView, string> = {
  workspace: 'your tech packs',
  templates: 'the template library',
  materials: 'the material library',
  active_spec: 'the tech pack editor',
  review_queue: 'the review queue',
  access: 'access management',
  audit: 'the audit log',
  architecture: 'system status',
  account: 'your account',
};

function navigationHref(
  view: TopNavView,
  projectId?: string | null,
  submissionId?: string | null,
  place?: string | null,
  commentId?: string | null,
): string {
  if (view === 'workspace') return '/';
  const params = new URLSearchParams({ view: viewRoutes[view] });
  if (view === 'active_spec' && projectId) params.set('project', projectId);
  if ((view === 'active_spec' || view === 'review_queue') && submissionId) params.set('submission', submissionId);
  if (view === 'active_spec' && place) params.set('place', place);
  if (view === 'active_spec' && commentId) params.set('comment', commentId);
  return `/?${params.toString()}`;
}

function isFactoryCommentNotification(ntf: Pick<WorkflowNotificationRecord, 'eventType'>): boolean {
  return ntf.eventType === 'factory_comment_mentioned' || ntf.eventType === 'factory_comment_added';
}

function extractFactoryCommentIdFromNotification(ntf: WorkflowNotificationRecord): string | null {
  try {
    const parsed = new URL(ntf.actionUrl, 'http://localhost');
    const comment = parsed.searchParams.get('comment');
    if (comment) return comment;
  } catch {
    // Ignore malformed URL and fall back to submissionId
  }
  return ntf.submissionId || null;
}

function resolveInitialNavFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const page = params.get('view');
  const reviewPath = window.location.pathname.match(/^\/review-queue\/([^/]+)\/?$/);
  const submissionPath = window.location.pathname.match(/^\/projects\/([^/]+)\/submissions\/([^/]+)\/?$/);
  let nav = (Object.keys(viewRoutes) as TopNavView[]).find((key) => viewRoutes[key] === page) ?? 'workspace';
  if (reviewPath) nav = 'review_queue';
  if (submissionPath) nav = 'active_spec';
  if (page === 'template-library') nav = 'templates';
  return {
    nav,
    projectId: submissionPath?.[1] ?? params.get('project'),
    submissionId: reviewPath?.[1] ?? submissionPath?.[2] ?? params.get('submission'),
    place: params.get('place'),
    commentId: params.get('comment'),
  };
}

function isTypingSearchOnly(prev: ProjectListFilter | null, next: ProjectListFilter): boolean {
  if (!prev) return false;
  const prevSearch = prev.searchQuery ?? '';
  const nextSearch = next.searchQuery ?? '';
  if (prevSearch === nextSearch || nextSearch === '') return false;
  return (
    prev.categoryId === next.categoryId &&
    prev.lifecycleState === next.lifecycleState &&
    prev.folder === next.folder &&
    prev.onlyFavorites === next.onlyFavorites &&
    prev.sortBy === next.sortBy
  );
}

export default function App() {
  const guestShareToken = resolveGuestShareTokenFromUrl();
  if (guestShareToken) {
    return (
      <AppErrorBoundary scope="view" label="the shared tech pack" resetKeys={[guestShareToken]}>
        <React.Suspense fallback={<SkeletonViewport label="Opening shared tech pack…" />}>
          <GuestSharePage token={guestShareToken} />
        </React.Suspense>
      </AppErrorBoundary>
    );
  }
  return <StudioApp />;
}

function StudioApp() {
  const initialRoute = resolveInitialNavFromUrl();
  const [activeNav, setNavigationState] = useState<TopNavView>(initialRoute.nav);
  const [routeProjectId, setRouteProjectId] = useState(initialRoute.projectId);
  const [routeSubmissionId, setRouteSubmissionId] = useState(initialRoute.submissionId);
  const [routePlace, setRoutePlace] = useState<string | null>(initialRoute.place);
  const [routeCommentId, setRouteCommentId] = useState<string | null>(initialRoute.commentId);
  const [reviewOpenRequest, setReviewOpenRequest] = useState(0);
  const [commentFocusRequest, setCommentFocusRequest] = useState(initialRoute.commentId ? 1 : 0);
  const activeNavRef = useRef<TopNavView>(initialRoute.nav);
  const routeProjectIdRef = useRef<string | null>(initialRoute.projectId);
  const lastCommittedHrefRef = useRef<string>(window.location.href);
  activeNavRef.current = activeNav;
  routeProjectIdRef.current = routeProjectId;

  const setActiveNav = useCallback(
    (
      view: TopNavView,
      projectId?: string,
      submissionId?: string,
      options?: { place?: string | null; commentId?: string | null },
    ) => {
      const id = view === 'active_spec' ? (projectId ?? projectDraftRef.current?.id ?? null) : null;
      const nextPlace = view === 'active_spec' ? (options?.place ?? null) : null;
      const nextCommentId = view === 'active_spec' ? (options?.commentId ?? null) : null;
      const href = navigationHref(view, id, submissionId, nextPlace, nextCommentId);
      const url = new URL(href, window.location.href);
      if (url.href !== window.location.href) {
        window.history.pushState({}, '', url);
        window.scrollTo(0, 0);
        setStatusBanner(null);
      }
      lastCommittedHrefRef.current = url.href;
      setNavigationState(view);
      setRouteProjectId(id);
      setRouteSubmissionId(submissionId ?? null);
      setRoutePlace(nextPlace);
      setRouteCommentId(nextCommentId);
      if (submissionId) setReviewOpenRequest((request) => request + 1);
      if (nextPlace || nextCommentId) setCommentFocusRequest((request) => request + 1);
    },
    [],
  );

  useEffect(() => {
    const applyRoute = (next: ReturnType<typeof resolveInitialNavFromUrl>, targetHref: string) => {
      const targetUrl = new URL(targetHref, window.location.href);
      if (targetUrl.href !== window.location.href) {
        window.history.pushState({}, '', targetUrl);
        window.scrollTo(0, 0);
        setStatusBanner(null);
      }
      lastCommittedHrefRef.current = targetUrl.href;
      setNavigationState(next.nav);
      setRouteProjectId(next.projectId);
      setRouteSubmissionId(next.submissionId);
      setRoutePlace(next.place);
      setRouteCommentId(next.commentId);
      if (next.submissionId) setReviewOpenRequest((request) => request + 1);
      if (next.place || next.commentId) setCommentFocusRequest((request) => request + 1);
    };

    const update = () => {
      const nextHref = window.location.href;
      const next = resolveInitialNavFromUrl();
      handlePopstateWithUnsavedGuard({
        currentNav: activeNavRef.current,
        currentProjectId: projectDraftRef.current?.id ?? routeProjectIdRef.current,
        currentHref: lastCommittedHrefRef.current,
        nextHref,
        nextRoute: next,
        autosaveStatus: autosaveStatusRef.current,
        costingDirty: costingDirtyRef.current,
        isSavePending: isLeavingSavePendingRef.current,
        restoreHref: (href) => {
          if (href !== window.location.href) {
            window.history.pushState({}, '', href);
          }
        },
        applyRoute,
        requestLeaveConfirmation: (confirmAction) => {
          setLeaveSaveError(null);
          setPendingLeaveAction(() => confirmAction);
        },
      });
    };
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  const [activeFixtureKey, setActiveFixtureKeyState] = useState<string>(() => getActiveFixtureKey());
  const [activeActor, setActiveActor] = useState<ActorIdentity | null>(null);
  const [authMode, setAuthMode] = useState<'session_cookie' | 'development_fixture_preview' | 'unauthenticated'>(
    'unauthenticated',
  );
  const [devAuthFixturesEnabled, setDevAuthFixturesEnabled] = useState<boolean>(false);
  const [selfServeSignupEnabled, setSelfServeSignupEnabled] = useState<boolean>(true);
  const [emailDeliveryMode, setEmailDeliveryMode] = useState<'email' | 'development_outbox' | 'unavailable'>(
    'unavailable',
  );
  const [bootstrapStatus, setBootstrapStatus] = useState<{
    isBootstrapped: boolean;
    adminCount?: number;
    bootstrapTokenConfigured: boolean;
  }>({
    isBootstrapped: false,
    bootstrapTokenConfigured: true,
  });
  const [availableFixtures, setAvailableFixtures] = useState<Array<ActorIdentity & { key: string }>>([]);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [authModalInitialTab, setAuthModalInitialTab] = useState<AuthModalTab>('login');
  const [authModalInviteToken, setAuthModalInviteToken] = useState<string | undefined>(undefined);
  const [authModalRecoveryEmail, setAuthModalRecoveryEmail] = useState<string | undefined>(undefined);
  const [authModalRecoveryToken, setAuthModalRecoveryToken] = useState<string | undefined>(undefined);
  const [signInNotice, setSignInNotice] = useState<string | null>(null);

  // Project Dashboard State
  const [projects, setProjects] = useState<ProjectListEntry[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState<boolean>(true);
  const [workspace, setWorkspace] = useState<WorkspaceModule | null>(workspaceModule);
  const [workspaceLoadFailed, setWorkspaceLoadFailed] = useState(false);
  useEffect(() => {
    if (workspace || workspaceLoadFailed || activeNav !== 'active_spec') return;
    let current = true;
    loadProjectWorkspace().then(
      (module) => {
        if (current) setWorkspace(module);
      },
      () => {
        if (current) setWorkspaceLoadFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [activeNav, workspace, workspaceLoadFailed]);
  const [home, setHome] = useState<HomeModule | null>(homeModule);
  const [homeLoadFailed, setHomeLoadFailed] = useState(false);
  useEffect(() => {
    if (home || homeLoadFailed || activeNav !== 'workspace') return;
    let current = true;
    const start = () =>
      loadProjectsHome().then(
        (module) => {
          if (current) setHome(module);
        },
        () => {
          if (current) setHomeLoadFailed(true);
        },
      );
    // Asked for once the browser is idle after painting the title: requested any
    // earlier, a phone speed check charged this file to the largest paint whenever
    // that paint came a few milliseconds after the first (measured 4 Dec 2026).
    const idle =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback(start, { timeout: 300 })
        : undefined;
    const timer = idle === undefined ? window.setTimeout(start, 50) : undefined;
    return () => {
      current = false;
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeNav, home, homeLoadFailed]);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [filter, setProjectFilter] = useState<ProjectListFilter>({
    searchQuery: '',
    categoryId: 'all',
    lifecycleState: 'all_active',
    folder: 'all',
    onlyFavorites: false,
    sortBy: 'updated_desc',
  });

  const filterRef = useRef(filter);
  const lastRequestedFilter = useRef<ProjectListFilter | null>(null);
  const listRequestRef = useRef(0);
  const accountRequestRef = useRef(0);
  const currentActorRef = useRef<ActorIdentity | null>(null);
  const projectsLoadedActorIdRef = useRef<string | null>(null);

  const setFilter = (nextFilter: ProjectListFilter) => {
    listRequestRef.current++;
    filterRef.current = nextFilter;
    if (currentActorRef.current && !isTypingSearchOnly(lastRequestedFilter.current, nextFilter)) {
      setIsLoadingProjects(true);
    }
    setProjectFilter(nextFilter);
  };

  // Active Project Workspace State
  const [activeProject, setProjectState] = useState<TechPackProject | null>(null);
  const projectDraftRef = useRef<TechPackProject | null>(null);
  const savedProjectRef = useRef<TechPackProject | null>(null);
  const latestBufferRef = useRef<BufferedDraftEnvelope | null>(null);
  const validationSchedulerRef = useRef<ReturnType<
    typeof createDebouncedTaskScheduler<{ draft: TechPackProject; editVersion: number }>
  > | null>(null);
  const browserDraftSchedulerRef = useRef<ReturnType<
    typeof createDebouncedTaskScheduler<{ draft: TechPackProject; base?: TechPackProject; editVersion: number }>
  > | null>(null);
  const currentSaveRef = useRef<Promise<boolean> | null>(null);
  const draftEditVersionRef = useRef(0);

  const cancelPendingDraftTasks = useCallback(() => {
    validationSchedulerRef.current?.cancel();
    browserDraftSchedulerRef.current?.cancel();
  }, []);

  const showProjectDraft = useCallback((project: TechPackProject | null) => {
    projectDraftRef.current = project;
    setProjectState(project);
  }, []);

  const setActiveProject = useCallback(
    (project: TechPackProject | null) => {
      draftEditVersionRef.current++;
      autosaveSchedulerRef.current?.cancel();
      cancelPendingDraftTasks();
      savedProjectRef.current = project;
      latestBufferRef.current = null;
      setDraftCopyUnavailable(false);
      showProjectDraft(project);
    },
    [cancelPendingDraftTasks, showProjectDraft],
  );
  const [activeRevisions, setActiveRevisions] = useState<ProjectRevisionSummary[]>([]);
  const [activeSubmissions, setActiveSubmissions] = useState<SubmissionSnapshotSummary[]>([]);
  const activeSubmissionsRef = useRef<SubmissionSnapshotSummary[]>(activeSubmissions);
  activeSubmissionsRef.current = activeSubmissions;
  const [activeValidation, setActiveValidation] = useState<ValidationReadinessReport | null>(null);
  const [autosaveStatus, setAutosaveStatus] = useState<'saved' | 'unsaved_changes' | 'saving' | 'error'>('saved');
  const [recoverableDraft, setRecoverableDraft] = useState<BufferedDraftEnvelope | null>(null);
  const [draftCopyUnavailable, setDraftCopyUnavailable] = useState(false);
  const [costingDirty, setCostingDirty] = useState(false);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<(() => void) | null>(null);
  const [isLeavingSavePending, setIsLeavingSavePending] = useState(false);
  const [leaveSaveError, setLeaveSaveError] = useState<string | null>(null);
  const autosaveStatusRef = useRef(autosaveStatus);
  const costingDirtyRef = useRef(costingDirty);
  const costingFlushRef = useRef<CostingFlushHandle | null>(null);
  const handleRegisterCostingFlush = useCallback((handle: CostingFlushHandle | null) => {
    costingFlushRef.current = handle;
  }, []);
  const isLeavingSavePendingRef = useRef(isLeavingSavePending);
  const lastSaveFailureMessageRef = useRef<string | null>(null);
  autosaveStatusRef.current = autosaveStatus;
  costingDirtyRef.current = costingDirty;
  isLeavingSavePendingRef.current = isLeavingSavePending;
  const [sessionExpiredOpen, setSessionExpiredOpen] = useState(false);
  const autosaveSchedulerRef = useRef<ReturnType<typeof createDebouncedAutosaveScheduler> | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [draftConflict, setDraftConflict] = useState<{
    base: TechPackProject;
    latest: Awaited<ReturnType<typeof techPackApiClient.getProjectDetail>>;
    fields: DraftConflict[];
  } | null>(null);

  // Modals & Notifications
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newPackTemplateContext, setNewPackTemplateContext] = useState<NewPackTemplateSelection | null>(null);
  const [projectToRename, setProjectToRename] = useState<ProjectListEntry | null>(null);
  const [statusBanner, setStatusBanner] = useState<ToastMessage | null>(null);
  const dismissStatusBanner = useCallback(() => setStatusBanner(null), []);

  // Milestone 9: Staff Review Workspace & Tenant-Isolated Workflow Notifications
  const [notifications, setNotifications] = useState<WorkflowNotificationRecord[]>([]);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState<number>(0);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState<boolean>(false);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);
  const [helpTab, setHelpTab] = useState<HelpTab>('guides');
  const openHelp = useCallback((tab: HelpTab = 'guides') => {
    setHelpTab(tab);
    setIsHelpOpen(true);
  }, []);
  // Each dialog is mounted from its first opening onwards (state adjusted during render, as React's
  // "You Might Not Need an Effect" guide describes), so its code stays out of the first download.
  const [isImportNewPackOpen, setIsImportNewPackOpen] = useState<boolean>(false);
  const [pendingOnboardingImport, setPendingOnboardingImport] = useState<PendingOnboardingImportFile | null>(null);
  const [openedDialogs, setOpenedDialogs] = useState({
    create: false,
    importPack: false,
    rename: false,
    alerts: false,
    help: false,
    sessionReauth: false,
    unsavedChanges: false,
  });
  if (
    (isCreateModalOpen && !openedDialogs.create) ||
    (isImportNewPackOpen && !openedDialogs.importPack) ||
    (projectToRename && !openedDialogs.rename) ||
    (isNotificationsOpen && !openedDialogs.alerts) ||
    (isHelpOpen && !openedDialogs.help) ||
    (sessionExpiredOpen && !openedDialogs.sessionReauth) ||
    (pendingLeaveAction !== null && !openedDialogs.unsavedChanges)
  ) {
    setOpenedDialogs({
      create: openedDialogs.create || isCreateModalOpen,
      importPack: openedDialogs.importPack || isImportNewPackOpen,
      rename: openedDialogs.rename || Boolean(projectToRename),
      alerts: openedDialogs.alerts || isNotificationsOpen,
      help: openedDialogs.help || isHelpOpen,
      sessionReauth: openedDialogs.sessionReauth || sessionExpiredOpen,
      unsavedChanges: openedDialogs.unsavedChanges || pendingLeaveAction !== null,
    });
  }

  useEffect(() => {
    const handleHelpHotkey = (event: KeyboardEvent) => {
      if (shouldIgnoreHelpHotkey(event, { hasOpenDialog: isHelpOpen })) return;
      event.preventDefault();
      openHelp('shortcuts');
    };
    window.addEventListener('keydown', handleHelpHotkey);
    return () => window.removeEventListener('keydown', handleHelpHotkey);
  }, [isHelpOpen, openHelp]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState(false);
  const [nextAlertPage, setNextAlertPage] = useState<string | null>(null);
  const [olderAlertsLoading, setOlderAlertsLoading] = useState(false);
  const [olderAlertsError, setOlderAlertsError] = useState(false);
  const alertsRequest = useRef(0);
  const olderAlertRequest = useRef<number | null>(null);
  const alertsReadVersion = useRef(0);

  const loadNotifications = useCallback(async () => {
    if (!currentActorRef.current) return;
    const request = ++alertsRequest.current;
    const accountRequest = accountRequestRef.current;
    const readVersion = alertsReadVersion.current;
    const isCurrent = () => request === alertsRequest.current && accountRequest === accountRequestRef.current;
    olderAlertRequest.current = null;
    setOlderAlertsLoading(false);
    setOlderAlertsError(false);
    setAlertsLoading(true);
    setAlertsError(false);
    try {
      const res = await techPackApiClient.listWorkflowNotifications({ limit: 40 });
      if (!isCurrent()) return;
      setNotifications((current) => {
        const alreadyRead = new Set(current.filter((alert) => alert.isRead).map((alert) => alert.id));
        return res.notifications.map((alert) => (alreadyRead.has(alert.id) ? { ...alert, isRead: true } : alert));
      });
      setNextAlertPage(res.nextBefore);
      if (readVersion === alertsReadVersion.current) setUnreadNotificationsCount(res.unreadCount);
    } catch {
      if (isCurrent()) setAlertsError(true);
    } finally {
      if (isCurrent()) setAlertsLoading(false);
    }
  }, []);

  const loadOlderNotifications = async () => {
    if (!currentActorRef.current || !nextAlertPage || alertsLoading || olderAlertRequest.current !== null) return;
    const request = alertsRequest.current;
    const account = accountRequestRef.current;
    const isCurrent = () =>
      request === alertsRequest.current &&
      account === accountRequestRef.current &&
      olderAlertRequest.current === request;
    olderAlertRequest.current = request;
    setOlderAlertsLoading(true);
    setOlderAlertsError(false);
    try {
      const res = await techPackApiClient.listWorkflowNotifications({ limit: 40, before: nextAlertPage });
      if (!isCurrent()) return;
      setNotifications((current) => {
        const shownIds = new Set(current.map((alert) => alert.id));
        return [...current, ...res.notifications.filter((alert) => !shownIds.has(alert.id))];
      });
      setNextAlertPage(res.nextBefore);
    } catch {
      if (isCurrent()) setOlderAlertsError(true);
    } finally {
      if (isCurrent()) {
        olderAlertRequest.current = null;
        setOlderAlertsLoading(false);
      }
    }
  };

  const markAlertsRead = async (notificationId?: string) => {
    const account = accountRequestRef.current;
    const { unreadCount } = notificationId
      ? await techPackApiClient.markWorkflowNotificationRead(notificationId)
      : await techPackApiClient.markAllWorkflowNotificationsRead();
    if (account !== accountRequestRef.current) return;
    alertsReadVersion.current++;
    setNotifications((current) =>
      current.map((alert) => (!notificationId || alert.id === notificationId ? { ...alert, isRead: true } : alert)),
    );
    setUnreadNotificationsCount(unreadCount);
  };

  const loadProjects = useCallback(async () => {
    const actor = currentActorRef.current;
    if (!actor) return;
    const request = ++listRequestRef.current;
    const requestedFilter = filterRef.current;
    lastRequestedFilter.current = requestedFilter;
    projectsLoadedActorIdRef.current = actor.userId;
    setIsLoadingProjects(true);
    setDashboardError(null);
    try {
      const response = await techPackApiClient.listProjects(requestedFilter);
      if (request === listRequestRef.current) setProjects(response.projects);
    } catch (err) {
      if (request === listRequestRef.current) {
        if (projectsLoadedActorIdRef.current === actor.userId) {
          projectsLoadedActorIdRef.current = null;
        }
        setDashboardError(err instanceof Error ? err.message : 'Could not load projects.');
      }
    } finally {
      if (request === listRequestRef.current) setIsLoadingProjects(false);
    }
  }, []);

  // Nothing with text is drawn until the first account answer (Plan 2, Task 8).
  // Drawn before it, the header and "Opening your workspace…" became a first
  // paint of their own, a frame before the home's title; a phone speed check
  // then charged the title for every file asked for in between (median 90–91
  // against 95, measured 4 Dec 2026). On this Mac the answer is local and
  // index.html has already asked for it.
  const [accountKnown, setAccountKnown] = useState(false);
  const refreshAccount = useCallback(async () => {
    const request = ++accountRequestRef.current;
    listRequestRef.current++;
    currentActorRef.current = null;
    projectsLoadedActorIdRef.current = null;
    setIsLoadingProjects(activeNavRef.current === 'workspace');
    setDashboardError(null);
    setProjects([]);
    setNotifications([]);
    setUnreadNotificationsCount(0);
    olderAlertRequest.current = null;
    setNextAlertPage(null);
    setOlderAlertsLoading(false);
    setOlderAlertsError(false);
    setAlertsError(false);
    setAlertsLoading(false);
    try {
      const status = await techPackApiClient.getSystemStatus();
      if (request !== accountRequestRef.current) return;
      setInMemoryCsrfToken(status.csrfToken || null);
      currentActorRef.current = status.activeActor;
      setActiveActor(status.activeActor);
      setAccountKnown(true);
      setAuthMode(status.authMode || (status.activeActor ? 'session_cookie' : 'unauthenticated'));
      setDevAuthFixturesEnabled(Boolean(status.devAuthFixturesEnabled));
      setSelfServeSignupEnabled(status.selfServeSignupEnabled !== false);
      setEmailDeliveryMode(status.emailDeliveryMode ?? 'unavailable');
      if (status.bootstrapStatus) setBootstrapStatus(status.bootstrapStatus);
      setAvailableFixtures(status.availableDevFixtures || []);
      if (status.activeActor) {
        void loadNotifications();
        if (activeNavRef.current === 'workspace') {
          await loadProjects();
        } else {
          setIsLoadingProjects(false);
        }
      } else {
        autosaveSchedulerRef.current?.cancel();
        cancelPendingDraftTasks();
        savedProjectRef.current = null;
        projectDraftRef.current = null;
        latestBufferRef.current = null;
        setProjectState(null);
        setIsLoadingProjects(false);
      }
    } catch (err) {
      if (request !== accountRequestRef.current) return;
      setDashboardError(err instanceof Error ? err.message : 'Failed to load workspace status.');
      setIsLoadingProjects(false);
      setAccountKnown(true);
    }
  }, [cancelPendingDraftTasks, loadNotifications, loadProjects]);

  // A safety cap: a slow answer never leaves the page blank for long.
  useEffect(() => {
    const timer = window.setTimeout(() => setAccountKnown(true), 1500);
    return () => window.clearTimeout(timer);
  }, []);

  const lastRefreshedFixtureRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastRefreshedFixtureRef.current !== activeFixtureKey) {
      lastRefreshedFixtureRef.current = activeFixtureKey;
    }
    void refreshAccount();
  }, [activeFixtureKey, refreshAccount]);

  useEffect(() => {
    if (activeNav !== 'workspace' || !activeActor) return;
    if (projectsLoadedActorIdRef.current === activeActor.userId) return;
    void loadProjects();
  }, [activeNav, activeActor, loadProjects]);

  useEffect(() => {
    if (lastRequestedFilter.current === filter) return;
    if (!isTypingSearchOnly(lastRequestedFilter.current, filter)) {
      void loadProjects();
      return;
    }
    const timer = window.setTimeout(() => {
      if (lastRequestedFilter.current !== filter) void loadProjects();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filter, loadProjects]);

  const handleSwitchFixture = (nextKey: string) => {
    listRequestRef.current++;
    accountRequestRef.current++;
    currentActorRef.current = null;
    projectsLoadedActorIdRef.current = null;
    setActiveActor(null);
    setActiveFixtureKey(nextKey);
    setActiveFixtureKeyState(nextKey);
    setActiveProject(null);
    setRecoverableDraft(null);
    setConflictError(null);
    setDraftConflict(null);
    setActiveNav('workspace');
    setStatusBanner({
      type: 'success',
      message: `Switched development identity fixture to ${DEV_FIXTURE_IDENTITIES[nextKey]?.displayName || nextKey}.`,
    });
  };

  const projectOpenRef = useRef(0);
  const handleOpenProject = useCallback(
    async (projectId: string, navigate = true, forceReload = false, openChanges = false) => {
      const changesSubmissionId = (list: typeof activeSubmissionsRef.current) =>
        list.find((sub) => sub.reviewStatus === 'revision_requested')?.id ?? list[0]?.id;

      if (!forceReload && navigate && projectDraftRef.current?.id === projectId) {
        setActiveNav(
          'active_spec',
          projectId,
          openChanges ? changesSubmissionId(activeSubmissionsRef.current) : undefined,
        );
        return;
      }
      void loadProjectWorkspace().catch(() => undefined);
      const request = ++projectOpenRef.current;
      const accountToken = accountRequestRef.current;
      try {
        const detail = await techPackApiClient.getProjectDetail(projectId);
        if (request !== projectOpenRef.current || accountToken !== accountRequestRef.current) return;
        setActiveProject(detail.project);
        setActiveRevisions(detail.revisions);
        setActiveSubmissions(detail.submissions);
        setActiveValidation(detail.validationReport);
        setAutosaveStatus('saved');
        setConflictError(null);
        setDraftConflict(null);
        setRecoverableDraft(null);

        if (navigate) {
          setActiveNav('active_spec', projectId, openChanges ? changesSubmissionId(detail.submissions) : undefined);
        }

        if (hasLocalDraftBufferKey(projectId)) {
          const checkRecoverableDraft = () => {
            if (
              request !== projectOpenRef.current ||
              accountToken !== accountRequestRef.current ||
              projectDraftRef.current !== detail.project
            ) {
              return;
            }
            void loadDraftRecovery()
              .then(({ draftRecoveryService, evaluateBufferedDraftStatus }) => {
                if (
                  request !== projectOpenRef.current ||
                  accountToken !== accountRequestRef.current ||
                  projectDraftRef.current !== detail.project
                ) {
                  return;
                }
                const buffered = draftRecoveryService.loadBufferedDraft(projectId, currentActorRef.current?.userId);
                const evalStatus = evaluateBufferedDraftStatus(buffered, detail.project);
                if (evalStatus.status === 'recoverable_same_revision') {
                  setRecoverableDraft(evalStatus.envelope);
                } else if (evalStatus.status === 'stale_conflict_newer_on_server') {
                  setRecoverableDraft(evalStatus.envelope);
                } else {
                  setRecoverableDraft(null);
                }
              })
              .catch(() => undefined);
          };
          if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(checkRecoverableDraft);
          } else {
            checkRecoverableDraft();
          }
        }
      } catch (err) {
        if (request !== projectOpenRef.current || accountToken !== accountRequestRef.current) return;
        if (!navigate) {
          setActiveProject(null);
          setActiveNav('workspace');
        }
        setStatusBanner({
          type: 'error',
          message: err instanceof Error ? err.message : 'Could not open project.',
        });
      }
    },
    [setActiveNav, setActiveProject],
  );

  const routeActorId = activeActor?.userId;

  const mainContentRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (activeNav !== 'active_spec' || !activeProject || !workspace || validationEngineModule) return;
    const container = mainContentRef.current;
    if (!container) return;
    const warmValidation = () => {
      cleanup();
      void loadValidationEngine().catch(() => undefined);
    };
    const cleanup = () => {
      container.removeEventListener('pointerdown', warmValidation, true);
      container.removeEventListener('keydown', warmValidation, true);
      container.removeEventListener('focusin', warmValidation, true);
    };
    container.addEventListener('pointerdown', warmValidation, { once: true, capture: true });
    container.addEventListener('keydown', warmValidation, { once: true, capture: true });
    container.addEventListener('focusin', warmValidation, { once: true, capture: true });
    return cleanup;
  }, [activeNav, activeProject, workspace]);

  useEffect(() => {
    if (
      activeNav !== 'active_spec' ||
      !routeProjectId ||
      !routeActorId ||
      projectDraftRef.current?.id === routeProjectId
    )
      return;
    void handleOpenProject(routeProjectId, false);
    return () => {
      projectOpenRef.current++;
    };
  }, [activeNav, routeProjectId, routeActorId, handleOpenProject]);

  const keepBrowserDraft = useCallback((draft: TechPackProject, base?: TechPackProject, editVersion?: number) => {
    const targetVersion = editVersion ?? draftEditVersionRef.current;
    const actorId = currentActorRef.current?.userId;
    const run = ({ draftRecoveryService }: DraftRecoveryModule) => {
      if (targetVersion !== draftEditVersionRef.current) return;
      const previous = latestBufferRef.current;
      const next = draftRecoveryService.saveDraftToBuffer(draft, base, actorId);
      setDraftCopyUnavailable(next === null);
      if (!next) return;
      latestBufferRef.current = next;
      if (previous && previous.writerId !== next.writerId) {
        draftRecoveryService.clearBufferedDraft(draft.id, previous);
      }
    };
    if (draftRecoveryModule) {
      run(draftRecoveryModule);
      return;
    }
    void loadDraftRecovery()
      .then(run)
      .catch(() => undefined);
  }, []);

  const clearBrowserDraft = (projectId: string, ownDraft?: BufferedDraftEnvelope | null) => {
    if (draftRecoveryModule) {
      draftRecoveryModule.draftRecoveryService.clearBufferedDraft(projectId, ownDraft);
      return;
    }
    void loadDraftRecovery()
      .then(({ draftRecoveryService }) => {
        draftRecoveryService.clearBufferedDraft(projectId, ownDraft);
      })
      .catch(() => undefined);
  };

  const runValidationForEdit = useCallback((draft: TechPackProject, editVersion: number) => {
    if (validationEngineModule) {
      if (editVersion === draftEditVersionRef.current) {
        setActiveValidation(validationEngineModule.validateTechPackProject(draft));
      }
      return;
    }
    void loadValidationEngine()
      .then(({ validateTechPackProject }) => {
        if (editVersion !== draftEditVersionRef.current) return;
        setActiveValidation(validateTechPackProject(draft));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const validationScheduler = createDebouncedTaskScheduler<{ draft: TechPackProject; editVersion: number }>({
      delayMs: 250,
      onRun: ({ draft, editVersion }) => {
        runValidationForEdit(draft, editVersion);
      },
    });
    const browserDraftScheduler = createDebouncedTaskScheduler<{
      draft: TechPackProject;
      base?: TechPackProject;
      editVersion: number;
    }>({
      delayMs: 500,
      onRun: ({ draft, base, editVersion }) => {
        keepBrowserDraft(draft, base, editVersion);
      },
    });
    validationSchedulerRef.current = validationScheduler;
    browserDraftSchedulerRef.current = browserDraftScheduler;
    return () => {
      validationScheduler.cancel();
      browserDraftScheduler.cancel();
      validationSchedulerRef.current = null;
      browserDraftSchedulerRef.current = null;
    };
  }, [keepBrowserDraft, runValidationForEdit]);

  const flushPendingValidation = useCallback(() => {
    validationSchedulerRef.current?.flushNow();
  }, []);

  const flushPendingBrowserDraft = useCallback(() => {
    browserDraftSchedulerRef.current?.flushNow();
  }, []);

  const stageDraft = (draft: TechPackProject, base: TechPackProject) => {
    cancelPendingDraftTasks();
    const editVersion = ++draftEditVersionRef.current;
    showProjectDraft(draft);
    savedProjectRef.current = base;
    runValidationForEdit(draft, editVersion);
    keepBrowserDraft(draft, base, editVersion);
    setAutosaveStatus('unsaved_changes');
  };

  const applyLatestProject = (
    latest: Awaited<ReturnType<typeof techPackApiClient.getProjectDetail>>,
    draft: TechPackProject,
  ) => {
    setActiveRevisions(latest.revisions);
    setActiveSubmissions(latest.submissions);
    stageDraft(draft, latest.project);
    setRecoverableDraft(null);
    setConflictError(null);
    setDraftConflict(null);
  };

  const handleRestoreBufferedDraft = async () => {
    const stored = savedProjectRef.current;
    const draftToRestore = recoverableDraft;
    if (!draftToRestore || !stored) return;
    const { evaluateBufferedDraftStatus } = draftRecoveryModule ?? (await loadDraftRecovery());
    if (savedProjectRef.current !== stored) return;
    latestBufferRef.current = draftToRestore;
    if (evaluateBufferedDraftStatus(draftToRestore, stored).status !== 'stale_conflict_newer_on_server') {
      stageDraft(draftToRestore.projectDraft, stored);
      setRecoverableDraft(null);
      return;
    }

    cancelPendingDraftTasks();
    const editVersion = ++draftEditVersionRef.current;
    showProjectDraft(draftToRestore.projectDraft);
    runValidationForEdit(draftToRestore.projectDraft, editVersion);
    setRecoverableDraft(null);
    setAutosaveStatus('error');

    if (draftToRestore.baseProject) {
      savedProjectRef.current = draftToRestore.baseProject;
    } else {
      savedProjectRef.current = null;
    }
    await handleReviewLatestSave();
  };

  const handleDiscardBufferedDraft = () => {
    if (!activeProject || !recoverableDraft) return;
    clearBrowserDraft(activeProject.id, recoverableDraft);
    setRecoverableDraft(null);
  };

  const handleCreateProject = async (input: CreateProjectInput) => {
    const res = await techPackApiClient.createProject(input);
    // The starting layout chosen in the form becomes this person's Step 2 measurements layout.
    if (input.editingMode && activeActor)
      writeMeasurementLayout(activeActor.userId, measurementLayoutFromMode(input.editingMode));
    await loadProjects();
    await handleOpenProject(res.project.id);
    setStatusBanner({
      type: 'success',
      message: `Created project ${res.project.style.styleCode} (${res.project.style.styleName}).`,
    });
  };

  const handleCreateAndImportProject = async (input: CreateProjectInput, filePayload: OnboardingImportFilePayload) => {
    const res = await techPackApiClient.createProject(input);
    if (input.editingMode && activeActor)
      writeMeasurementLayout(activeActor.userId, measurementLayoutFromMode(input.editingMode));
    setPendingOnboardingImport({
      projectId: res.project.id,
      defaultMeasurementUnit: res.project.baseMeasurementUnit,
      ...filePayload,
    });
    await loadProjects();
    await handleOpenProject(res.project.id);
    setStatusBanner({
      type: 'success',
      message: `Created draft pack ${res.project.style.styleCode}. Opening import mapper for "${filePayload.fileName}".`,
    });
  };

  const handleInstantiateFromTemplate = async (input: InstantiateProjectFromTemplateInput) => {
    const res = await techPackApiClient.instantiateProjectFromTemplate(input);
    if (input.editingMode && activeActor)
      writeMeasurementLayout(activeActor.userId, measurementLayoutFromMode(input.editingMode));
    setNewPackTemplateContext(null);
    await loadProjects();
    await handleOpenProject(res.project.id);
    setStatusBanner({
      type: 'success',
      message: `Created pack ${res.project.style.styleCode} (${res.project.style.styleName}) from template ${res.project.sourceTemplate?.templateName || res.project.sourceTemplate?.templateId || ''}.`,
    });
  };

  const handleChangeProjectDraft = (next: TechPackProject) => {
    const editVersion = ++draftEditVersionRef.current;
    const base = savedProjectRef.current;
    const activeConflict = draftConflict;
    showProjectDraft(next);
    validationSchedulerRef.current?.schedule({ draft: next, editVersion });
    if (activeConflict) {
      const applyConflictCheck = ({ mergeProjectDraft }: MergeProjectDraftModule) => {
        if (editVersion !== draftEditVersionRef.current) return;
        setDraftConflict((current) => {
          if (!current || current.base !== activeConflict.base || current.latest !== activeConflict.latest) {
            return current;
          }
          return {
            ...current,
            fields: mergeProjectDraft(current.base, next, current.latest.project).conflicts,
          };
        });
      };
      if (mergeProjectDraftModule) {
        applyConflictCheck(mergeProjectDraftModule);
      } else {
        void loadMergeProjectDraft()
          .then(applyConflictCheck)
          .catch(() => undefined);
      }
    }
    if (!currentSaveRef.current) setAutosaveStatus('unsaved_changes');
    browserDraftSchedulerRef.current?.schedule({ draft: next, base: base ?? undefined, editVersion });
    autosaveSchedulerRef.current?.schedule();
  };

  const handleReviewLatestSave = async () => {
    flushPendingBrowserDraft();
    const draft = projectDraftRef.current;
    const base = savedProjectRef.current;
    if (!draft) return;
    if (!base) {
      setConflictError(
        'This older browser draft has no comparison copy. Download it before opening the latest saved pack.',
      );
      return;
    }
    try {
      const [latest, { mergeProjectDraft }] = await Promise.all([
        techPackApiClient.getProjectDetail(draft.id),
        loadMergeProjectDraft(),
      ]);
      const currentDraft = projectDraftRef.current;
      if (!currentDraft || currentDraft.id !== draft.id || savedProjectRef.current !== base) return;
      const merged = mergeProjectDraft(base, currentDraft, latest.project);
      if (merged.conflicts.length) {
        setDraftConflict({ base, latest, fields: merged.conflicts });
        setConflictError('Some edits need review before the two versions can be combined.');
      } else {
        applyLatestProject(latest, merged.project);
        setStatusBanner({
          type: 'success',
          message: 'Combined the latest saved values with your edits. Review and save when ready.',
        });
      }
    } catch {
      setConflictError(
        'The latest saved pack could not be opened. Your edits are still here. Try again when connected.',
      );
    }
  };

  const handleResolveDraftConflict = async (preferDraft: boolean) => {
    const draft = projectDraftRef.current;
    const activeConflict = draftConflict;
    if (!activeConflict || !draft || draft.id !== activeConflict.latest.project.id) return;
    const { base, latest } = activeConflict;
    try {
      const { mergeProjectDraft } = mergeProjectDraftModule ?? (await loadMergeProjectDraft());
      const currentDraft = projectDraftRef.current;
      if (!currentDraft || currentDraft.id !== latest.project.id || savedProjectRef.current !== base) return;
      const merged = mergeProjectDraft(base, currentDraft, latest.project, preferDraft);
      applyLatestProject(latest, merged.project);
      if (merged.conflicts.some((conflict) => conflict.formulaCodeProtection)) {
        setStatusBanner({
          type: 'success',
          message: 'The combined draft keeps a code its formulas can use. Review it before saving.',
        });
      } else if (merged.conflicts.some((conflict) => conflict.linkedRemoval)) {
        setStatusBanner({
          type: 'success',
          message: 'The combined draft keeps measurements or parts still in use. Review it before saving.',
        });
      }
    } catch {
      setConflictError('Could not load the conflict resolver. Your edits are still here. Try again.');
    }
  };

  const handleDownloadLocalDraft = async () => {
    flushPendingBrowserDraft();
    const draft = projectDraftRef.current;
    const actor = currentActorRef.current;
    if (!draft || !actor) return;
    let fileName = `${draft.style.styleCode}-unsaved-draft.json`;
    let archive = JSON.stringify(draft, null, 2);
    try {
      const { backupRestoreService } = backupServiceModule ?? (await loadBackupService());
      archive = JSON.stringify(backupRestoreService.createPortableArchive(actor, draft, []), null, 2);
      fileName = `${draft.style.styleCode}-unsaved.runpack.json`;
    } catch {
      setStatusBanner({
        type: 'error',
        message: 'The pack has an incomplete field. This download keeps its values in a plain file for reference.',
      });
    }
    downloadBlob(new Blob([archive], { type: 'application/json' }), fileName);
  };

  const handleSaveProject = (saveRevisionSnapshot: boolean, revisionNotes?: string): Promise<boolean> => {
    autosaveSchedulerRef.current?.cancel();
    flushPendingValidation();
    if (currentSaveRef.current) return currentSaveRef.current;
    const draft = projectDraftRef.current;
    const base = savedProjectRef.current;
    if (!draft || !base || conflictError) {
      lastSaveFailureMessageRef.current = conflictError || 'Your changes could not be saved right now.';
      return Promise.resolve(false);
    }
    lastSaveFailureMessageRef.current = null;
    const bufferedAtStart = latestBufferRef.current;
    setAutosaveStatus('saving');

    const save = async () => {
      try {
        const res = await techPackApiClient.updateProject({
          project: draft,
          expectedRevision: base.revisionNumber,
          expectedUpdatedAt: base.updatedAt,
          saveRevisionSnapshot,
          revisionNotes,
        });
        const latest = projectDraftRef.current;
        if (!latest || latest.id !== draft.id || savedProjectRef.current !== base) {
          lastSaveFailureMessageRef.current = 'Your changes could not be saved because the active pack changed.';
          return false;
        }
        setActiveRevisions(res.revisions);
        setRecoverableDraft(null);
        if (latest !== draft) {
          const { mergeProjectDraft } = mergeProjectDraftModule ?? (await loadMergeProjectDraft());
          const currentLatest = projectDraftRef.current;
          if (!currentLatest || currentLatest.id !== draft.id || savedProjectRef.current !== base) return false;
          const merged = mergeProjectDraft(draft, currentLatest, res.project, true);
          if (merged.conflicts.some((conflict) => conflict.measurementCodeConflict || conflict.formulaCodeProtection)) {
            const conflictMessage =
              'Earlier changes saved. Review the measurement codes before combining them with your latest edits.';
            savedProjectRef.current = draft;
            setDraftConflict({
              base: draft,
              latest: {
                project: res.project,
                revisions: res.revisions,
                submissions: activeSubmissions,
                validationReport: res.validationReport,
              },
              fields: merged.conflicts,
            });
            setConflictError(conflictMessage);
            lastSaveFailureMessageRef.current = conflictMessage;
            setAutosaveStatus('error');
            keepBrowserDraft(currentLatest, draft);
            return false;
          }
          stageDraft(merged.project, res.project);
          const hasLinkedRemoval = merged.conflicts.some((conflict) => conflict.linkedRemoval);
          if (!hasLinkedRemoval) {
            autosaveSchedulerRef.current?.schedule();
          }
          const followUpMessage = hasLinkedRemoval
            ? 'Earlier changes saved. The draft keeps measurements or parts that newer edits still use. Review it before saving.'
            : 'Earlier changes saved. Your latest edits still need saving.';
          lastSaveFailureMessageRef.current = followUpMessage;
          setStatusBanner({
            type: 'success',
            message: followUpMessage,
          });
          return false;
        }
        const bufferToClear = latestBufferRef.current ?? bufferedAtStart;
        setActiveProject(res.project);
        setActiveValidation(res.validationReport);
        setAutosaveStatus('saved');
        lastSaveFailureMessageRef.current = null;
        clearBrowserDraft(res.project.id, bufferToClear);
        void loadProjects();
        setStatusBanner({
          type: 'success',
          message: saveRevisionSnapshot
            ? `Saved new revision ${res.project.revisionLabel}.`
            : `Saved changes to ${res.project.style.styleCode}.`,
        });
        return true;
      } catch (err) {
        if (projectDraftRef.current?.id !== draft.id || savedProjectRef.current !== base) {
          lastSaveFailureMessageRef.current = 'Your changes could not be saved because the active pack changed.';
          return false;
        }
        const message = err instanceof Error ? err.message : 'Failed to save project.';
        lastSaveFailureMessageRef.current = message;
        setAutosaveStatus('error');
        if (err instanceof ApiRequestError && err.code === 'CONFLICT') {
          setConflictError(message);
        }
        setStatusBanner({ type: 'error', message });
        return false;
      } finally {
        currentSaveRef.current = null;
      }
    };

    currentSaveRef.current = save();
    return currentSaveRef.current;
  };

  const handleAdoptProject = async (
    saved: TechPackProject,
    revisions?: ProjectRevisionSummary[],
    validationReport?: ValidationReadinessReport,
  ) => {
    const base = savedProjectRef.current;
    const draft = projectDraftRef.current;
    if (!base || !draft || saved.id !== draft.id) return;
    if (saved.updatedAt < base.updatedAt) return;
    const resolvedValidation =
      validationReport ?? (validationEngineModule ?? (await loadValidationEngine())).validateTechPackProject(saved);
    const currentBase = savedProjectRef.current;
    const currentDraft = projectDraftRef.current;
    if (!currentBase || !currentDraft || saved.id !== currentDraft.id) return;
    if (saved.updatedAt < currentBase.updatedAt) return;
    const mergedRevisions = revisions ?? activeRevisions;
    setActiveRevisions(mergedRevisions);
    if (currentDraft !== currentBase) {
      const { mergeProjectDraft } = mergeProjectDraftModule ?? (await loadMergeProjectDraft());
      const latestBase = savedProjectRef.current;
      const latestDraft = projectDraftRef.current;
      if (!latestBase || !latestDraft || saved.id !== latestDraft.id || saved.updatedAt < latestBase.updatedAt) return;
      const merged = mergeProjectDraft(latestBase, latestDraft, saved);
      if (merged.conflicts.length) {
        setDraftConflict({
          base: latestBase,
          latest: {
            project: saved,
            revisions: mergedRevisions,
            submissions: activeSubmissions,
            validationReport: resolvedValidation,
          },
          fields: merged.conflicts,
        });
        setConflictError('Some edits need review before the two versions can be combined.');
        return;
      }
      stageDraft(merged.project, saved);
      setConflictError(null);
      setDraftConflict(null);
      return;
    }
    setActiveProject(saved);
    setActiveValidation(resolvedValidation);
    setAutosaveStatus('saved');
  };

  const handleRenameProject = async (projectId: string, newStyleCode: string, newStyleName: string) => {
    const res = await techPackApiClient.renameProject(projectId, newStyleCode, newStyleName);
    if (activeProject && activeProject.id === projectId) {
      handleAdoptProject(res.project);
    }
    await loadProjects();
    setStatusBanner({
      type: 'success',
      message: `Renamed project to ${res.project.style.styleCode} — ${res.project.style.styleName}.`,
    });
  };

  const handleDuplicateProject = async (projectId: string) => {
    try {
      const res = await techPackApiClient.duplicateProject(projectId);
      await loadProjects();
      setStatusBanner({
        type: 'success',
        message: `Duplicated project as ${res.project.style.styleCode} (${res.project.style.styleName}).`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to duplicate project.',
      });
    }
  };

  const handleArchiveProject = async (projectId: string) => {
    try {
      const res = await techPackApiClient.archiveProject(projectId);
      if (activeProject?.id === projectId) {
        setActiveProject(res.project);
      }
      await loadProjects();
      setStatusBanner({
        type: 'success',
        message: `Archived project ${res.project.style.styleCode}. View under "Archived" tab to restore.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to archive project.',
      });
    }
  };

  const handleDeleteDraftProject = async (projectId: string) => {
    try {
      await techPackApiClient.deleteDraftProject(projectId);
      if (activeProject?.id === projectId) {
        setActiveProject(null);
        setActiveNav('workspace');
      }
      await loadProjects();
      setStatusBanner({
        type: 'success',
        message: 'Draft tech pack permanently deleted.',
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to delete draft pack.',
      });
    }
  };

  const handleRestoreProject = async (projectId: string) => {
    try {
      const res = await techPackApiClient.restoreProject(projectId);
      if (activeProject?.id === projectId) {
        setActiveProject(res.project);
      }
      await loadProjects();
      setStatusBanner({
        type: 'success',
        message: `Restored project ${res.project.style.styleCode} to active workspace.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to restore project.',
      });
    }
  };

  const handleToggleFavorite = async (project: ProjectListEntry) => {
    try {
      await techPackApiClient.setProjectFavorite(project.id, !project.organization.isFavorite);
      await loadProjects();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update favorite status.',
      });
    }
  };

  const handleExportBackup = async (projectId: string) => {
    try {
      const { archive } = await techPackApiClient.exportBackup(projectId);
      const blob = new Blob([JSON.stringify(archive, null, 2)], {
        type: 'application/json',
      });
      downloadBlob(
        blob,
        `${archive.project.style.styleCode.toLowerCase()}-rev${archive.project.revisionNumber}.runpack.json`,
      );
      setStatusBanner({
        type: 'success',
        message: `Backup ready for ${archive.project.style.styleCode}.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to export backup archive.',
      });
    }
  };

  const handleImportBackupFile = async (rawJson: string) => {
    try {
      const res = await techPackApiClient.importBackup(rawJson);
      await loadProjects();
      setStatusBanner({
        type: 'success',
        message: `Restored portable backup as project ${res.project.style.styleCode}.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to import portable backup archive.',
      });
    }
  };

  const handleRestoreRevision = async (revisionId: string) => {
    if (!activeProject) return;
    try {
      const res = await techPackApiClient.restoreRevision(activeProject.id, revisionId);
      setActiveProject(res.project);
      setActiveRevisions(res.revisions);
      setActiveValidation(res.validationReport);
      setAutosaveStatus('saved');
      clearBrowserDraft(res.project.id);
      await loadProjects();
      setStatusBanner({
        type: 'success',
        message: `Restored historical revision as ${res.project.revisionLabel}.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to restore revision.',
      });
      throw err;
    }
  };

  const canCreatePacks = canCreatePack(activeActor);

  const handleSaveProjectRef = useRef(handleSaveProject);
  handleSaveProjectRef.current = handleSaveProject;

  const canAutosaveNow = useCallback(
    () =>
      Boolean(projectDraftRef.current && savedProjectRef.current) &&
      !conflictError &&
      !currentSaveRef.current &&
      !sessionExpiredOpen &&
      projectDraftRef.current?.lifecycleState !== 'archived' &&
      canMutatePack(currentActorRef.current, projectDraftRef.current),
    [conflictError, sessionExpiredOpen],
  );

  useEffect(() => {
    const scheduler = createDebouncedAutosaveScheduler({
      delayMs: 2500,
      canSave: canAutosaveNow,
      onSave: () => handleSaveProjectRef.current(false),
    });
    autosaveSchedulerRef.current = scheduler;
    return () => {
      scheduler.cancel();
      autosaveSchedulerRef.current = null;
    };
  }, [canAutosaveNow]);

  useEffect(() => {
    return createOnlineAutosaveRecovery({
      canRetry: () => autosaveStatus === 'error' && canAutosaveNow(),
      onRetry: () => handleSaveProjectRef.current(false),
    });
  }, [autosaveStatus, canAutosaveNow]);

  useEffect(() => {
    return registerUnauthorizedHandler(() => {
      if (authMode === 'session_cookie') {
        setSessionExpiredOpen(true);
      }
    });
  }, [authMode]);

  useEffect(() => {
    return createDraftFlushLifecycleListeners({
      onFlush: flushPendingBrowserDraft,
    });
  }, [flushPendingBrowserDraft]);

  useEffect(() => {
    const hasUnsaved = activeNav === 'active_spec' && shouldBlockNavigationForUnsaved(autosaveStatus, costingDirty);
    if (!hasUnsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      flushPendingBrowserDraft();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [activeNav, autosaveStatus, costingDirty, flushPendingBrowserDraft]);

  const navigateWithUnsavedGuard = (action: () => void) => {
    if (activeNav === 'active_spec' && shouldBlockNavigationForUnsaved(autosaveStatus, costingDirty)) {
      if (!isLeavingSavePendingRef.current) {
        setLeaveSaveError(null);
        setPendingLeaveAction(() => action);
      }
      return;
    }
    action();
  };

  const isStaffAuthorized = canReviewSubmissions(activeActor);
  const routeKey = `${activeNav}:${routeProjectId ?? ''}:${routeSubmissionId ?? ''}`;
  const activePackTitleName =
    activeNav === 'active_spec' && activeProject && (!routeProjectId || activeProject.id === routeProjectId)
      ? activeProject.style.styleName.trim() || activeProject.style.styleCode.trim()
      : null;

  useRouteAccessibility({
    activeNav,
    routeKey,
    activePackName: activePackTitleName,
    isStaffAuthorized,
    isAdminAuthorized: activeActor?.role === 'admin',
    isAuthenticated: !accountKnown || Boolean(activeActor),
    hasActiveSubmission: Boolean(routeSubmissionId),
  });

  if (!accountKnown) return <SkeletonShell />;

  return (
    <div className="min-h-screen flex flex-col bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-button focus:bg-surface focus:px-4 focus:py-3 focus:text-text focus:outline-3 focus:outline-solid focus:outline-focus"
      >
        Skip to main content
      </a>
      <AppHeader
        activeNav={activeNav}
        hrefFor={(place) =>
          navigationHref(place, place === 'active_spec' ? (activeProject?.id ?? projects[0]?.id) : undefined)
        }
        onNavigate={(place) => {
          const go = () => {
            if (place !== 'active_spec') setActiveNav(place);
            else if (activeProject) setActiveNav('active_spec');
            else if (projects[0]) void handleOpenProject(projects[0].id);
            else {
              setActiveNav('workspace');
              setStatusBanner({
                type: 'success',
                message: canCreatePacks
                  ? 'Open or create a tech pack first to use the editor.'
                  : 'No tech packs are available to open in the editor yet.',
              });
            }
          };
          if (place !== 'active_spec') navigateWithUnsavedGuard(go);
          else go();
        }}
        canUseTemplates={canUseTemplates(activeActor)}
        canReview={canReviewSubmissions(activeActor)}
        adminLinks={
          canAccessAdminTools(activeActor)
            ? [
                ...(activeActor?.role === 'admin'
                  ? [
                      { place: 'access' as const, label: 'Manage access' },
                      { place: 'audit' as const, label: 'Audit log' },
                    ]
                  : []),
                { place: 'architecture' as const, label: 'System status' },
              ]
            : []
        }
        unreadAlerts={activeActor ? unreadNotificationsCount : null}
        onOpenAlerts={() => {
          loadNotifications();
          setIsNotificationsOpen(true);
        }}
        onOpenHelp={() => openHelp('guides')}
        accountLabel={
          activeActor && authMode === 'session_cookie'
            ? 'Account'
            : activeActor && authMode === 'development_fixture_preview'
              ? `Sample: ${activeActor.displayName.replace(/\s*\(.*\)\s*$/, '')}` // check-up finding 15: not "Sign in"
              : 'Sign in'
        }
        onOpenAccount={() => navigateWithUnsavedGuard(() => setActiveNav(activeActor ? 'account' : 'workspace'))}
        onSignOut={
          authMode === 'session_cookie' && activeActor
            ? () =>
                navigateWithUnsavedGuard(() => {
                  void (async () => {
                    try {
                      await techPackApiClient.logout();
                      setActiveProject(null);
                      setActiveNav('workspace');
                      await refreshAccount();
                      setStatusBanner({ type: 'success', message: 'You’re signed out.' });
                    } catch (err) {
                      setStatusBanner({
                        type: 'error',
                        message: err instanceof Error ? err.message : 'Sign out failed.',
                      });
                    }
                  })();
                })
            : undefined
        }
        onNewPack={
          canCreatePacks &&
          activeNav !== 'active_spec' &&
          activeNav !== 'workspace' &&
          activeNav !== 'access' &&
          !(activeNav === 'review_queue' && Boolean(routeSubmissionId))
            ? () => {
                setNewPackTemplateContext(null);
                setIsCreateModalOpen(true);
              }
            : undefined
        }
      />

      {/* Floating Toast Notification Region */}
      <ToastRegion toast={statusBanner} onDismiss={dismissStatusBanner} />

      {/* Main Content Viewport */}
      <main
        ref={mainContentRef}
        id="main-content"
        tabIndex={-1}
        // The editor brings its own spacing; on phones it uses the full width (Plan 3).
        className={`mx-auto w-full max-w-[1600px] flex-1 outline-hidden ${activeNav === 'active_spec' ? 'sm:px-6 sm:py-6' : 'px-4 py-6 sm:px-6'}`}
      >
        <AppErrorBoundary
          scope="view"
          label={viewLabels[activeNav]}
          resetKeys={[activeNav, routeProjectId, routeSubmissionId]}
          onOpenHelp={() => openHelp('support')}
        >
          <React.Suspense fallback={<SkeletonViewport label="Opening the studio…" />}>
            {(activeNav === 'workspace' ||
              activeNav === 'active_spec' ||
              activeNav === 'review_queue' ||
              activeNav === 'account') &&
              !activeActor &&
              (isLoadingProjects ? (
                <p role="status">Opening your workspace…</p>
              ) : (
                <>
                  {dashboardError && (
                    <p role="alert" className="mx-auto mb-4 max-w-md text-danger">
                      {dashboardError}
                    </p>
                  )}
                  <SignInPage
                    emailDeliveryMode={emailDeliveryMode}
                    bootstrapStatus={bootstrapStatus}
                    selfServeSignupEnabled={selfServeSignupEnabled}
                    notice={signInNotice}
                    onAuthChanged={async () => {
                      setSignInNotice(null);
                      await refreshAccount();
                    }}
                  />
                </>
              ))}

            {activeNav === 'account' && activeActor && (
              <AccountPage
                actor={activeActor}
                authMode={authMode}
                emailDeliveryMode={emailDeliveryMode}
                onActorChanged={refreshAccount}
                onSignedOut={async (notice) => {
                  setActiveProject(null);
                  setSignInNotice(notice ?? null);
                  setActiveNav('workspace');
                  await refreshAccount();
                }}
              />
            )}

            {activeNav === 'workspace' && activeActor && (
              <HomeFrame>
                <HomeTitle
                  organizationName={activeActor.organizationName}
                  onNewPack={
                    canCreatePacks && !isFirstVisit(projects, isLoadingProjects, dashboardError, filter)
                      ? () => {
                          setNewPackTemplateContext(null);
                          setIsCreateModalOpen(true);
                        }
                      : undefined
                  }
                  onImportPack={
                    canCreatePacks && !isFirstVisit(projects, isLoadingProjects, dashboardError, filter)
                      ? () => setIsImportNewPackOpen(true)
                      : undefined
                  }
                />
                {activeActor.billingReadOnly && (
                  <section
                    role="status"
                    data-testid="billing-readonly-banner"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4 text-text sm:p-5"
                  >
                    <p className="text-label">
                      Your trial has ended. You can still view and export tech packs, but editing needs a paid plan.
                    </p>
                    <Button variant="secondary" size="small" onPress={() => setActiveNav('account')}>
                      Upgrade plan
                    </Button>
                  </section>
                )}
                {homeLoadFailed ? (
                  <section
                    role="alert"
                    className="flex flex-col items-start gap-3 rounded-card bg-surface p-5 text-text"
                  >
                    <p>Your tech packs could not open. Check your connection, then try again.</p>
                    <Button onPress={() => setHomeLoadFailed(false)}>Try again</Button>
                  </section>
                ) : !home ? (
                  <div aria-busy="true" className="flex flex-col gap-5">
                    <p role="status" className="text-label text-muted">
                      Opening your tech packs…
                    </p>
                    <SkeletonCardGrid />
                  </div>
                ) : (
                  <home.ProjectsHome
                    projects={projects}
                    isLoading={isLoadingProjects}
                    error={dashboardError}
                    filter={filter}
                    onFilterChange={setFilter}
                    onOpenProject={(projectId, openChanges) =>
                      void handleOpenProject(projectId, true, false, openChanges)
                    }
                    onNewPack={
                      canCreatePacks
                        ? () => {
                            setNewPackTemplateContext(null);
                            setIsCreateModalOpen(true);
                          }
                        : undefined
                    }
                    onImportPack={canCreatePacks ? () => setIsImportNewPackOpen(true) : undefined}
                    onOpenRenameModal={(prj) => setProjectToRename(prj)}
                    onDuplicateProject={handleDuplicateProject}
                    onArchiveProject={handleArchiveProject}
                    onRestoreProject={handleRestoreProject}
                    onDeleteDraftProject={handleDeleteDraftProject}
                    onToggleFavorite={handleToggleFavorite}
                    onExportBackup={handleExportBackup}
                    onImportBackupFile={handleImportBackupFile}
                    activeActor={activeActor}
                    availableFixtures={
                      authMode === 'development_fixture_preview' && devAuthFixturesEnabled ? availableFixtures : []
                    }
                    activeFixtureKey={activeFixtureKey}
                    onSwitchFixture={handleSwitchFixture}
                    onRetryLoad={() => (currentActorRef.current ? loadProjects() : refreshAccount())}
                    onProjectsChanged={() => (currentActorRef.current ? loadProjects() : undefined)}
                  />
                )}
              </HomeFrame>
            )}

            {activeNav === 'templates' && (
              <div className="rounded-panel bg-surface p-2 text-text sm:p-4">
                <TemplateLibraryStudio
                  activeActor={activeActor || DEV_FIXTURE_IDENTITIES.customer_alpha}
                  onUseTemplate={
                    canCreatePacks
                      ? (template, activeComponentIds) => {
                          setNewPackTemplateContext({ template, activeComponentIds });
                          setIsCreateModalOpen(true);
                        }
                      : undefined
                  }
                />
              </div>
            )}

            {activeNav === 'materials' && activeActor && (
              <div className="rounded-panel bg-surface p-2 text-text sm:p-4">
                <MaterialLibraryHub
                  activeActor={activeActor}
                  onOpenProject={(projectId) => {
                    void handleOpenProject(projectId);
                  }}
                />
              </div>
            )}

            {activeNav === 'active_spec' && activeActor && routeProjectId && activeProject?.id !== routeProjectId && (
              <p role="status">Opening the selected pack…</p>
            )}
            {activeNav === 'active_spec' &&
              activeProject &&
              activeValidation &&
              activeActor &&
              (!routeProjectId || activeProject.id === routeProjectId) &&
              (workspaceLoadFailed ? (
                <section
                  role="alert"
                  className="mx-auto flex max-w-lg flex-col items-start gap-3 rounded-card bg-surface p-5 text-text"
                >
                  <p>The editor could not open. Check your connection, then try again.</p>
                  <Button onPress={() => setWorkspaceLoadFailed(false)}>Try again</Button>
                </section>
              ) : !workspace ? (
                <p role="status">Opening the editor…</p>
              ) : (
                <workspace.ProjectWorkspace
                  key={activeProject.id}
                  project={activeProject}
                  revisions={activeRevisions}
                  submissions={activeSubmissions}
                  validationReport={activeValidation}
                  savedProjectUpdatedAt={savedProjectRef.current?.updatedAt}
                  activeActor={activeActor}
                  autosaveStatus={autosaveStatus}
                  recoverableDraft={recoverableDraft}
                  draftCopyUnavailable={draftCopyUnavailable}
                  conflictError={conflictError}
                  draftConflicts={draftConflict?.fields}
                  onResolveDraftConflict={handleResolveDraftConflict}
                  onDownloadLocalDraft={handleDownloadLocalDraft}
                  onReopenSavedPack={() => handleOpenProject(activeProject.id, true, true)}
                  onAdoptProject={handleAdoptProject}
                  initialSelectedSubmissionId={
                    activeSubmissions.some((submission) => submission.id === routeSubmissionId)
                      ? routeSubmissionId
                      : null
                  }
                  reviewOpenRequest={reviewOpenRequest}
                  initialPlace={routePlace === 'samples' ? 'samples' : undefined}
                  focusCommentId={routeCommentId}
                  commentFocusRequest={commentFocusRequest}
                  initialImportFile={
                    pendingOnboardingImport?.projectId === activeProject.id ? pendingOnboardingImport : null
                  }
                  onConsumeInitialImportFile={() => setPendingOnboardingImport(null)}
                  onRestoreBufferedDraft={handleRestoreBufferedDraft}
                  onDiscardBufferedDraft={handleDiscardBufferedDraft}
                  onReloadFromServer={() => void handleReviewLatestSave()}
                  onCostingDirtyChange={setCostingDirty}
                  onRegisterCostingFlush={handleRegisterCostingFlush}
                  onOpenHelp={openHelp}
                  onBackToDashboard={() =>
                    navigateWithUnsavedGuard(() => {
                      setActiveNav('workspace');
                      void loadProjects();
                    })
                  }
                  onChangeProjectDraft={handleChangeProjectDraft}
                  onFlushValidation={flushPendingValidation}
                  onSaveProject={handleSaveProject}
                  onRestoreRevision={handleRestoreRevision}
                  onDuplicateProject={handleDuplicateProject}
                  onCreateSample={async (sample) => {
                    try {
                      const { backupRestoreService } = backupServiceModule ?? (await loadBackupService());
                      const archive = backupRestoreService.createPortableArchive(activeActor, sample, []);
                      const result = await techPackApiClient.importBackup(JSON.stringify(archive));
                      await loadProjects();
                      await handleOpenProject(result.project.id);
                    } catch (error) {
                      setStatusBanner({
                        type: 'error',
                        message: error instanceof Error ? error.message : 'Could not create the sample pack.',
                      });
                    }
                  }}
                  onExportBackup={handleExportBackup}
                  onSubmissionCommitted={async () => {
                    // The Simple or Expert view is each person's own setting, so the saved pack is used as it is.
                    const detail = await techPackApiClient.getProjectDetail(activeProject.id);
                    setActiveProject(detail.project);
                    setActiveRevisions(detail.revisions);
                    setActiveSubmissions(detail.submissions);
                    setActiveValidation(detail.validationReport);
                    await loadProjects();
                    await loadNotifications();
                  }}
                  onStatusMessage={(type, message) => setStatusBanner({ type, message })}
                />
              ))}

            {activeNav === 'review_queue' && activeActor && !canReviewSubmissions(activeActor) && (
              <section className="mx-auto flex max-w-lg flex-col items-start gap-3 rounded-panel bg-surface p-6 font-display text-body text-text">
                <h1 className="text-title font-bold text-text">Staff review page</h1>
                <p className="text-label text-muted">
                  {activeActor.role === 'factory'
                    ? 'Open a shared pack from Projects to view its specs and post factory comments.'
                    : 'Open a pack from Projects to see your sent rounds and notes.'}
                </p>
                <Button onPress={() => setActiveNav('workspace')}>Go to Projects</Button>
              </section>
            )}
            {activeNav === 'review_queue' &&
              activeActor &&
              canReviewSubmissions(activeActor) &&
              (routeSubmissionId ? (
                <StaffReviewWorkspacePage
                  key={routeSubmissionId}
                  submissionId={routeSubmissionId}
                  activeActor={activeActor}
                  onBackToQueue={() => setActiveNav('review_queue')}
                  onStatusMessage={(type, message) => {
                    setStatusBanner({ type, message });
                    loadNotifications();
                  }}
                />
              ) : (
                <StaffReviewQueuePage
                  activeActor={activeActor}
                  onOpenSubmissionWorkspace={(subId) => setActiveNav('review_queue', undefined, subId)}
                  onStatusMessage={(type, message) => {
                    setStatusBanner({ type, message });
                    loadNotifications();
                  }}
                />
              ))}

            {activeNav === 'access' &&
              (activeActor?.role === 'admin' ? (
                <AdminAccessPage
                  actor={activeActor}
                  emailDeliveryMode={emailDeliveryMode}
                  onOpenTestInvitation={(token) => {
                    setAuthModalInviteToken(token);
                    setAuthModalRecoveryEmail(undefined);
                    setAuthModalRecoveryToken(undefined);
                    setAuthModalInitialTab('accept_invite');
                    setIsAuthModalOpen(true);
                  }}
                  onOpenTestRecovery={(email, token) => {
                    setAuthModalInviteToken(undefined);
                    setAuthModalRecoveryEmail(email);
                    setAuthModalRecoveryToken(token);
                    setAuthModalInitialTab('recovery');
                    setIsAuthModalOpen(true);
                  }}
                />
              ) : (
                <section
                  aria-label="Administrator access required"
                  className="mx-auto flex max-w-lg flex-col items-start gap-3 rounded-panel bg-surface p-6 text-text"
                >
                  <h1 className="text-heading font-bold text-text">Administrator access required</h1>
                  <p className="text-label text-muted">
                    Manage access is available to RUN APPAREL workspace administrators only.
                  </p>
                  <Button onPress={() => setActiveNav('workspace')}>Back to your packs</Button>
                </section>
              ))}

            {(activeNav === 'audit' || activeNav === 'architecture') &&
              (canAccessAdminTools(activeActor) ? (
                <div className="rounded-panel bg-surface p-2 text-text sm:p-4">
                  <SystemGovernanceView activeTab={activeNav} activeActor={activeActor} />
                </div>
              ) : (
                <section
                  aria-label="Staff access required"
                  className="mx-auto flex max-w-lg flex-col items-start gap-3 rounded-panel bg-surface p-6 text-text"
                >
                  <h1 className="text-heading font-bold text-text">Staff access required</h1>
                  <p className="text-label text-muted">
                    System status and audit history are available to RUN APPAREL staff and administrators only.
                  </p>
                  <Button onPress={() => setActiveNav('workspace')}>Back to your packs</Button>
                </section>
              ))}
          </React.Suspense>
        </AppErrorBoundary>
      </main>

      {/* Create, Rename & Auth Modals */}
      {openedDialogs.create && (
        <AppErrorBoundary
          scope="dialog"
          label="the new pack form"
          resetKeys={[isCreateModalOpen, activeNav]}
          onOpenHelp={() => openHelp('support')}
          onDismiss={() => {
            setIsCreateModalOpen(false);
            setNewPackTemplateContext(null);
            setOpenedDialogs((prev) => ({ ...prev, create: false }));
          }}
        >
          <React.Suspense
            fallback={
              isCreateModalOpen ? <SkeletonModalOverlay size="wide" label="Opening the new pack form…" /> : null
            }
          >
            <NewPackFlow
              isOpen={isCreateModalOpen}
              onClose={() => {
                setIsCreateModalOpen(false);
                setNewPackTemplateContext(null);
              }}
              onCreate={handleCreateProject}
              onInstantiateFromTemplate={handleInstantiateFromTemplate}
              templateSelection={newPackTemplateContext}
              onOpenTemplateLibrary={() => {
                setIsCreateModalOpen(false);
                setNewPackTemplateContext(null);
                setActiveNav('templates');
              }}
              onImportPack={() => {
                setIsCreateModalOpen(false);
                setIsImportNewPackOpen(true);
              }}
            />
          </React.Suspense>
        </AppErrorBoundary>
      )}

      {openedDialogs.importPack && (
        <AppErrorBoundary
          scope="dialog"
          label="the import form"
          resetKeys={[isImportNewPackOpen, activeNav]}
          onOpenHelp={() => openHelp('support')}
          onDismiss={() => {
            setIsImportNewPackOpen(false);
            setOpenedDialogs((prev) => ({ ...prev, importPack: false }));
          }}
        >
          <React.Suspense
            fallback={
              isImportNewPackOpen ? (
                <p role="status" className="p-3">
                  Opening the import form…
                </p>
              ) : null
            }
          >
            <ImportNewPackDialog
              isOpen={isImportNewPackOpen}
              onClose={() => setIsImportNewPackOpen(false)}
              onCreateAndImport={handleCreateAndImportProject}
              onImportBackupFile={handleImportBackupFile}
            />
          </React.Suspense>
        </AppErrorBoundary>
      )}

      {openedDialogs.rename && (
        <AppErrorBoundary
          scope="dialog"
          label="rename pack"
          resetKeys={[projectToRename?.id ?? null, activeNav]}
          onOpenHelp={() => openHelp('support')}
          onDismiss={() => {
            setProjectToRename(null);
            setOpenedDialogs((prev) => ({ ...prev, rename: false }));
          }}
        >
          <React.Suspense fallback={projectToRename ? <SkeletonModalOverlay label="Opening rename…" /> : null}>
            <RenameDialog
              project={projectToRename}
              onClose={() => setProjectToRename(null)}
              onRename={handleRenameProject}
            />
          </React.Suspense>
        </AppErrorBoundary>
      )}

      {isAuthModalOpen && (
        <AppErrorBoundary
          scope="dialog"
          label="your account"
          resetKeys={[isAuthModalOpen, authModalInitialTab, activeNav]}
          onOpenHelp={() => openHelp('support')}
          onDismiss={() => setIsAuthModalOpen(false)}
        >
          <React.Suspense fallback={<SkeletonModalOverlay size="wide" label="Opening your account…" />}>
            <div className="text-text">
              <AuthWorkspaceModal
                isOpen
                initialTab={authModalInitialTab}
                initialInviteToken={authModalInviteToken}
                initialRecoveryEmail={authModalRecoveryEmail}
                initialRecoveryToken={authModalRecoveryToken}
                onClose={() => {
                  setIsAuthModalOpen(false);
                  setAuthModalInviteToken(undefined);
                  setAuthModalRecoveryEmail(undefined);
                  setAuthModalRecoveryToken(undefined);
                }}
                actor={activeActor}
                authMode={authMode}
                emailDeliveryMode={emailDeliveryMode}
                bootstrapStatus={bootstrapStatus}
                onAuthChanged={async () => {
                  setActiveProject(null);
                  await refreshAccount();
                }}
              />
            </div>
          </React.Suspense>
        </AppErrorBoundary>
      )}

      {openedDialogs.alerts && (
        <AppErrorBoundary
          scope="dialog"
          label="alerts"
          resetKeys={[isNotificationsOpen, activeNav]}
          onOpenHelp={() => openHelp('support')}
          onDismiss={() => {
            setIsNotificationsOpen(false);
            setOpenedDialogs((prev) => ({ ...prev, alerts: false }));
          }}
        >
          <React.Suspense fallback={isNotificationsOpen ? <SkeletonSheetOverlay label="Opening alerts…" /> : null}>
            <AlertsSheet
              isOpen={isNotificationsOpen}
              notifications={notifications}
              unreadCount={unreadNotificationsCount}
              onClose={() => setIsNotificationsOpen(false)}
              loading={alertsLoading}
              loadFailed={alertsError}
              hasOlder={Boolean(nextAlertPage)}
              loadingOlder={olderAlertsLoading}
              olderLoadFailed={olderAlertsError}
              onLoadOlder={loadOlderNotifications}
              onRefresh={loadNotifications}
              staffView={activeActor?.role === 'staff' || activeActor?.role === 'admin'}
              onMarkRead={markAlertsRead}
              onMarkAllRead={markAlertsRead}
              alertHref={(ntf) => {
                if (isFactoryCommentNotification(ntf)) {
                  return navigationHref(
                    'active_spec',
                    ntf.projectId,
                    null,
                    'samples',
                    extractFactoryCommentIdFromNotification(ntf),
                  );
                }
                return activeActor?.role === 'staff' || activeActor?.role === 'admin'
                  ? navigationHref('review_queue', null, ntf.submissionId)
                  : navigationHref('active_spec', ntf.projectId, ntf.submissionId);
              }}
              onNavigateToNotification={(ntf) => {
                const isStaff = activeActor?.role === 'staff' || activeActor?.role === 'admin';
                const isFactoryCommentAlert = isFactoryCommentNotification(ntf);
                const openAlertTarget = () => {
                  if (isFactoryCommentAlert) {
                    const commentId = extractFactoryCommentIdFromNotification(ntf);
                    setActiveNav('active_spec', ntf.projectId, undefined, { place: 'samples', commentId });
                  } else if (isStaff) {
                    setActiveNav('review_queue', undefined, ntf.submissionId);
                  } else {
                    setActiveNav('active_spec', ntf.projectId, ntf.submissionId);
                  }
                  if (!ntf.isRead) {
                    void markAlertsRead(ntf.id).catch(() =>
                      setStatusBanner({
                        type: 'error',
                        message: 'Couldn’t mark the alert as read. You can try again from Alerts.',
                      }),
                    );
                  }
                };

                if (
                  shouldGuardAlertNavigation({
                    activeNav,
                    currentProjectId: projectDraftRef.current?.id ?? routeProjectId,
                    isStaff,
                    notificationProjectId: ntf.projectId,
                    isFactoryCommentAlert,
                  })
                ) {
                  navigateWithUnsavedGuard(openAlertTarget);
                  return;
                }
                openAlertTarget();
              }}
            />
          </React.Suspense>
        </AppErrorBoundary>
      )}
      {openedDialogs.help && (
        <AppErrorBoundary
          scope="dialog"
          label="help and shortcuts"
          resetKeys={[isHelpOpen, helpTab, activeNav]}
          onDismiss={() => {
            setIsHelpOpen(false);
            setOpenedDialogs((prev) => ({ ...prev, help: false }));
          }}
        >
          <React.Suspense fallback={isHelpOpen ? <SkeletonSheetOverlay label="Opening help and shortcuts…" /> : null}>
            <HelpDrawer
              isOpen={isHelpOpen}
              activeTab={helpTab}
              onTabChange={setHelpTab}
              onClose={() => setIsHelpOpen(false)}
              activeViewLabel={viewLabels[activeNav]}
            />
          </React.Suspense>
        </AppErrorBoundary>
      )}
      {openedDialogs.sessionReauth && (
        <React.Suspense fallback={sessionExpiredOpen ? <SkeletonModalOverlay label="Opening sign in…" /> : null}>
          <SessionReauthDialog
            isOpen={sessionExpiredOpen}
            defaultEmail={activeActor?.email ?? ''}
            onDismiss={() => setSessionExpiredOpen(false)}
            onSignedIn={() => {
              setSessionExpiredOpen(false);
              void refreshAccount().then(() => {
                if (autosaveStatus === 'unsaved_changes' || autosaveStatus === 'error') {
                  void handleSaveProjectRef.current(false);
                }
                if (costingDirtyRef.current) {
                  void costingFlushRef.current?.flush();
                }
              });
            }}
          />
        </React.Suspense>
      )}

      {openedDialogs.unsavedChanges && (
        <React.Suspense
          fallback={pendingLeaveAction !== null ? <SkeletonModalOverlay label="Opening unsaved changes…" /> : null}
        >
          <Dialog
            title="You have unsaved changes"
            isOpen={pendingLeaveAction !== null}
            isDismissable={!isLeavingSavePending}
            isKeyboardDismissDisabled={isLeavingSavePending}
            onOpenChange={(open) => {
              if (!open && !isLeavingSavePending) {
                setPendingLeaveAction(null);
                setLeaveSaveError(null);
              }
            }}
          >
            {(close) => (
              <div className="flex flex-col gap-5">
                <p className="text-label text-muted">
                  {costingDirty
                    ? 'Your costing sheet has unsaved changes. Save before leaving or your costing edits will be lost.'
                    : autosaveStatus === 'error'
                      ? 'Your latest edits could not be saved yet. Would you like to try saving before leaving this pack?'
                      : 'Your latest edits are still saving. Would you like to save before leaving this pack?'}
                </p>
                {leaveSaveError && (
                  <p
                    role="alert"
                    className="rounded-card border border-danger bg-surface px-4 py-3 text-compact text-danger"
                  >
                    {leaveSaveError}
                  </p>
                )}
                <div className="flex flex-wrap justify-end gap-3">
                  <Button
                    variant="quiet"
                    isDisabled={isLeavingSavePending}
                    onPress={() => {
                      if (!pendingLeaveAction) return;
                      const next = pendingLeaveAction;
                      setPendingLeaveAction(null);
                      setLeaveSaveError(null);
                      setCostingDirty(false);
                      close();
                      next();
                    }}
                  >
                    Leave without saving
                  </Button>
                  <Button
                    isDisabled={isLeavingSavePending}
                    onPress={() => {
                      setPendingLeaveAction(null);
                      setLeaveSaveError(null);
                      close();
                    }}
                  >
                    Stay here
                  </Button>
                  <Button
                    variant="primary"
                    isDisabled={isLeavingSavePending}
                    onPress={async () => {
                      if (isLeavingSavePendingRef.current || !pendingLeaveAction) return;
                      const next = pendingLeaveAction;
                      setIsLeavingSavePending(true);
                      setLeaveSaveError(null);
                      try {
                        const result = await executeLeaveSave({
                          saveProject: () =>
                            autosaveStatus === 'saved' ? Promise.resolve(true) : handleSaveProject(false),
                          saveCosting: costingDirtyRef.current
                            ? () => costingFlushRef.current?.flush() ?? Promise.resolve(false)
                            : undefined,
                          getFailureMessage: () => lastSaveFailureMessageRef.current || conflictError,
                          getCostingFailureMessage: () => costingFlushRef.current?.getLastError() ?? null,
                        });
                        if (result.status === 'saved') {
                          setPendingLeaveAction(null);
                          setLeaveSaveError(null);
                          close();
                          next?.();
                        } else {
                          setLeaveSaveError(result.errorMessage);
                        }
                      } finally {
                        setIsLeavingSavePending(false);
                      }
                    }}
                  >
                    {isLeavingSavePending ? 'Saving…' : 'Save and leave'}
                  </Button>
                </div>
              </div>
            )}
          </Dialog>
        </React.Suspense>
      )}
    </div>
  );
}
