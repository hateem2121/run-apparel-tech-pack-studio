import type { CareSymbolDomain, CareSymbolSource, WorkspaceCareSymbolPack } from '../domain/careSymbols';
import type { CostingSheetLike, PurchaseOrderDraft, StoredCosting } from '../domain/costingSchemas';
import type { FactoryComment, FactoryCommentMention } from '../domain/factoryCommentSchemas';
import type { FactoryEngineeringOverlay, StoredFactoryOverlayRecord } from '../domain/factoryOverlaySchemas';
import type {
  BatchImportCommitRequest,
  BatchImportPreviewPlan,
  FormatCapabilityMatrixEntry,
  ImportCommitRequest,
  ImportFileFormat,
  ImportHistoryJobRecord,
  ImportMappingConfiguration,
  ImportPreviewPlan,
  ImportTargetDomain,
  OcrExtractionResult,
  OnboardingImportInspection,
  ParsedImportDocument,
  SavedMappingProfile,
  SuggestedWorkbookSheetMapping,
} from '../domain/importSchemas';
import type {
  LibraryAssetRecord,
  LibraryColorwayRecord,
  LibraryColorwaySpec,
  LibraryImportDuplicateStrategy,
  LibraryImportResult,
  LibraryItemType,
  LibraryMaterialRecord,
  LibraryMaterialSpec,
  LibraryPomRecord,
  LibraryPomSpec,
  LibraryWhereUsedEntry,
  PropagateLibraryItemInput,
  PropagateLibraryItemResult,
} from '../domain/materialLibrarySchemas';
import type { PdfDocumentLayoutModel } from '../domain/pdfPublishingEngine';
import type {
  BuiltInPdfPresetDefinition,
  PdfDocumentConfiguration,
  PdfExportAuditRecord,
  PdfExportSourceType,
  PdfPageOrientation,
  PdfSectionId,
  SavedPdfLayoutPresetRecord,
} from '../domain/pdfPublishingSchemas';
import type {
  AuditEvent,
  MeasurementUnit,
  PortableProjectArchive,
  ProjectAssetCategory,
  ProjectAssetRecord,
  ProjectRevisionRecord,
  ProjectRevisionSummary,
  SubmissionSnapshotSummary,
  TechPackProject,
  WorkspaceRole,
} from '../domain/schemas';
import type { SubmissionComparisonReport } from '../domain/submissionComparisonEngine';
import type { SubmissionTransitionTrigger } from '../domain/submissionStateMachine';
import type {
  AssignReviewerRequest,
  CreateFeedbackRequestInput,
  CreateSubmissionRequestInput,
  CustomerRespondFeedbackRequest,
  EnrichedSubmissionSummary,
  RecordReviewDecisionRequest,
  StaffQueueFilterInput,
  StaffVerifyFeedbackRequest,
  StructuredFeedbackItem,
  SubmissionFrozenAsset,
  SubmissionReviewDecisionRecord,
  WithdrawSubmissionRequest,
  WorkflowNotificationRecord,
} from '../domain/submissionWorkflowSchemas';
import type { TemplateMigrationDiffReport } from '../domain/templateEngine';
import type {
  ProductTemplateBlueprint,
  TemplateCatalogEntry,
  TemplateValidationReport,
  TemplateVersionSnapshot,
} from '../domain/templateSchemas';
import type { ValidationReadinessReport } from '../domain/validationEngine';
import type {
  AccountProfileRecord,
  ActiveSessionSummary,
  ActorIdentity,
  BatchUpdateProjectsInput,
  BatchUpdateProjectsResponse,
  BillingCycle,
  BillingSummary,
  CreateProjectInput,
  CreateTemplateDraftInput,
  DevOutboxEmailRecord,
  FactoryWorkspaceSummary,
  GuestShareInspectResult,
  GuestShareLinkSummary,
  InstantiateProjectFromTemplateInput,
  InvitationRecord,
  ManagedFolderSummary,
  ProjectListEntry,
  ProjectListFilter,
  TeamMemberSummary,
  TemplateListFilter,
  UpdateProjectInput,
  UpdateTemplateDraftInput,
} from './contracts';

const ACTOR_STORAGE_KEY = 'run_techpack_dev_actor_fixture';

/**
 * In-memory CSRF token synchronized from the server session (`/api/v1/system/status` or `/api/v1/auth/session`).
 * SECURITY RULE (Prompt 03 §4):
 * Session bearer tokens are stored in HttpOnly cookies (`run_tp_session`), NEVER in localStorage.
 * The CSRF token is held in memory only for the active page lifetime.
 */
let inMemoryCsrfToken: string | null = null;

export function setInMemoryCsrfToken(token: string | null | undefined): void {
  inMemoryCsrfToken = token || null;
}

export function getActiveFixtureKey(): string {
  if (typeof window === 'undefined') return 'customer_alpha';
  return window.localStorage.getItem(ACTOR_STORAGE_KEY) || 'customer_alpha';
}

export function setActiveFixtureKey(key: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(ACTOR_STORAGE_KEY, key);
}

const unauthorizedListeners = new Set<() => void>();

function shouldNotifyUnauthorized(path: string): boolean {
  return (
    !path.startsWith('/api/v1/auth/session') &&
    !path.startsWith('/api/v1/auth/login') &&
    !path.startsWith('/api/v1/auth/signup')
  );
}

export function registerUnauthorizedHandler(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

/** @testonly */
export function notifyUnauthorizedForTest(path: string): void {
  if (!shouldNotifyUnauthorized(path)) return;
  for (const listener of unauthorizedListeners) listener();
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * index.html starts the first requests before this code loads. A plain GET for
 * the same path takes that answer once; anything else makes its own request.
 */
function takeEarlyRequest(path: string, method: string, options: RequestInit): Promise<Response> | undefined {
  if (typeof window === 'undefined' || method !== 'GET' || options.headers) return undefined;
  const early = (window as { __studioEarly?: Record<string, Promise<Response> | undefined> }).__studioEarly;
  const pending = early?.[path];
  if (!pending) return undefined;
  delete early[path];
  return pending;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

function hasIdempotencyKey(headers: Record<string, string>): boolean {
  return Object.entries(headers).some(
    ([key, value]) => /^(x-)?idempotency-key$/i.test(key) && typeof value === 'string' && value.trim().length > 0,
  );
}

function isRetryableMethod(method: string, headers: Record<string, string>): boolean {
  return (
    method === 'GET' ||
    method === 'HEAD' ||
    method === 'PUT' ||
    method === 'DELETE' ||
    method === 'OPTIONS' ||
    hasIdempotencyKey(headers)
  );
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) return reason;
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function sleepWithSignal(delayMs: number, signal?: AbortSignal | null): Promise<void> {
  if (delayMs <= 0) {
    if (signal?.aborted) return Promise.reject(createAbortError(signal.reason));
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError(signal.reason));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal?.reason));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function buildExportSourceQuery(source?: { sourceType?: PdfExportSourceType; sourceReferenceId?: string }): string {
  if (!source?.sourceType && !source?.sourceReferenceId) return '';
  const params = new URLSearchParams();
  if (source.sourceType) {
    params.set('sourceType', source.sourceType);
  }
  if (source.sourceType !== 'live_draft' && source.sourceReferenceId) {
    params.set('sourceReferenceId', source.sourceReferenceId);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

const BINARY_UPLOAD_TIMEOUT_MS = 60_000;

function buildBinaryUploadHeaders(meta: {
  fileName: string;
  mimeType: string;
  assetCategory?: ProjectAssetCategory;
  isSubmissionShared?: boolean;
  headerRowIndex?: number;
  defaultMeasurementUnit?: MeasurementUnit | null;
}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'x-file-name': encodeURIComponent(meta.fileName),
    'x-file-mime-type': encodeURIComponent(meta.mimeType),
  };
  if (meta.assetCategory) {
    headers['x-asset-category'] = encodeURIComponent(meta.assetCategory);
  }
  if (meta.isSubmissionShared !== undefined) {
    headers['x-submission-shared'] = String(meta.isSubmissionShared);
  }
  if (meta.headerRowIndex !== undefined && Number.isFinite(meta.headerRowIndex)) {
    headers['x-header-row-index'] = String(meta.headerRowIndex);
  }
  if (meta.defaultMeasurementUnit) {
    headers['x-default-measurement-unit'] = encodeURIComponent(meta.defaultMeasurementUnit);
  }
  return headers;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const {
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
    signal: callerSignal,
    ...fetchOptions
  } = options;

  const fixtureKey = getActiveFixtureKey();
  const method = (fetchOptions.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-dev-actor-fixture': fixtureKey,
    ...(fetchOptions.headers as Record<string, string>),
  };

  if (inMemoryCsrfToken && method !== 'GET' && method !== 'HEAD') {
    headers['x-csrf-token'] = inMemoryCsrfToken;
  }

  const maxAttempts = 1 + (isRetryableMethod(method, headers) ? Math.max(0, maxRetries) : 0);

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (callerSignal?.aborted) {
      throw createAbortError(callerSignal.reason);
    }

    const attemptController = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => {
      attemptController.abort(callerSignal?.reason);
    };
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

    const timeoutId =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            attemptController.abort(new Error('Request timed out'));
          }, timeoutMs)
        : null;

    let shouldRetry = false;
    try {
      const early = attempt === 0 && !callerSignal ? takeEarlyRequest(path, method, fetchOptions) : undefined;
      const response = await (early ??
        fetch(path, {
          ...fetchOptions,
          credentials: 'same-origin',
          headers,
          signal: attemptController.signal,
        }));

      const data = await response.json().catch(() => {
        if (response.ok) {
          throw new ApiRequestError('The studio received an incomplete reply. Please try again.', response.status);
        }
        return null;
      });
      if (data && typeof data.csrfToken === 'string') {
        inMemoryCsrfToken = data.csrfToken;
      }

      if (!response.ok) {
        if (response.status === 401 && shouldNotifyUnauthorized(path)) {
          for (const listener of unauthorizedListeners) listener();
        }
        const err = new ApiRequestError(
          data?.error || `Request failed with status ${response.status}`,
          response.status,
          data?.code,
        );
        if (response.status >= 500 && response.status < 600 && attempt + 1 < maxAttempts) {
          shouldRetry = true;
        } else {
          throw err;
        }
      } else {
        return data as T;
      }
    } catch (err) {
      if (callerSignal?.aborted) {
        throw err;
      }
      if (timedOut) {
        const timeoutError = new ApiRequestError(
          'The request timed out. Please check your connection and try again.',
          408,
          'TIMEOUT',
        );
        if (attempt + 1 < maxAttempts) {
          shouldRetry = true;
        } else {
          throw timeoutError;
        }
      } else if (err instanceof ApiRequestError) {
        throw err;
      } else if (attempt + 1 < maxAttempts) {
        shouldRetry = true;
      } else {
        throw err;
      }
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }

    if (shouldRetry) {
      await sleepWithSignal(retryBaseDelayMs * (attempt + 1), callerSignal);
    }
  }

  throw new ApiRequestError('Request failed after retries.', 503);
}

async function apiBinaryDownload(
  path: string,
  fallbackFileName: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown },
): Promise<{ blob: Blob; fileName: string }> {
  const fixtureKey = getActiveFixtureKey();
  const method = options?.method ?? 'GET';
  const headers: Record<string, string> = {
    'x-dev-actor-fixture': fixtureKey,
  };
  if (method === 'POST') {
    headers['content-type'] = 'application/json';
    if (inMemoryCsrfToken) headers['x-csrf-token'] = inMemoryCsrfToken;
  }
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers,
    body: method === 'POST' ? JSON.stringify(options?.body ?? {}) : undefined,
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    if (response.status === 401 && shouldNotifyUnauthorized(path)) {
      for (const listener of unauthorizedListeners) listener();
    }
    throw new ApiRequestError(
      errBody?.error || `Download failed with status ${response.status}`,
      response.status,
      errBody?.code,
    );
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const fileName = match?.[1] || fallbackFileName;
  const blob = await response.blob();
  return { blob, fileName };
}

export const techPackApiClient = {
  getDrawingTools() {
    return apiRequest<{ vectorCraftAvailable: boolean }>('/api/v1/drawing-tools');
  },

  getSystemStatus(signal?: AbortSignal) {
    return apiRequest<{
      product: string;
      milestone?: string;
      persistenceAdapter?: string;
      databasePath?: string;
      databaseFile?: string;
      isProductionDurable?: boolean;
      persistenceTier?: string;
      dataLossDisclaimer?: string;
      r2AssetAdapter?: string;
      emailDeliveryAdapter?: string;
      emailDeliveryMode?: 'email' | 'development_outbox' | 'unavailable';
      invitationTtlHours?: number;
      sessionTtlHours?: number;
      drawingEngine?: {
        activeAdapter: string;
        vectorCraftFeasibilityStage: string;
        vectorCraftReleaseVersion: string;
        vectorCraftSha256: string;
        supportsAnnotationLinking: boolean;
        vectorCraftWasmRuntimeMounted: boolean;
        vectorCraftMountUrl: string;
      };
      tablesInitialized?: string[];
      appliedMigrations?: string[];
      selfServeSignupEnabled?: boolean;
      authenticated: boolean;
      authMode: 'session_cookie' | 'development_fixture_preview' | 'unauthenticated';
      csrfToken?: string;
      devAuthFixturesEnabled: boolean;
      bootstrapStatus: {
        isBootstrapped: boolean;
        adminCount?: number;
        bootstrapTokenConfigured: boolean;
      };
      activeActor: ActorIdentity | null;
      availableDevFixtures: Array<ActorIdentity & { key: string }>;
    }>('/api/v1/system/status', { signal });
  },

  // ============================================================================
  // AUTHENTICATION, INVITATION, SESSION & GOVERNANCE CLIENT METHODS
  // ============================================================================

  getSession() {
    return apiRequest<{
      authenticated: boolean;
      authMode: 'session_cookie' | 'development_fixture_preview' | 'unauthenticated';
      selfServeSignupEnabled?: boolean;
      actor: ActorIdentity;
      csrfToken?: string;
      activeSessions?: ActiveSessionSummary[];
      devAuthFixturesEnabled: boolean;
      bootstrapStatus: {
        isBootstrapped: boolean;
        adminCount?: number;
        bootstrapTokenConfigured: boolean;
      };
    }>('/api/v1/auth/session');
  },

  bootstrapFirstAdmin(input: { bootstrapSecret: string; email: string; displayName: string; password: string }) {
    return apiRequest<{
      user: AccountProfileRecord;
      csrfToken: string;
      sessionId: string;
    }>('/api/v1/auth/bootstrap-admin', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  loginWithPassword(input: { email: string; password: string }) {
    return apiRequest<{
      user: AccountProfileRecord;
      csrfToken: string;
      sessionId: string;
    }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  signupSelfServeTrial(input: { organizationName: string; displayName: string; email: string; password: string }) {
    return apiRequest<{
      user: AccountProfileRecord;
      csrfToken: string;
      sessionId: string;
    }>('/api/v1/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getBillingSummary() {
    return apiRequest<{ billing: BillingSummary }>('/api/v1/billing/summary');
  },

  createBillingCheckout(input: { planTier: 'starter' | 'pro'; billingCycle: BillingCycle }) {
    return apiRequest<{
      checkoutUrl: string;
      sessionId: string;
      mode: 'stripe' | 'local_test';
      planTier: 'starter' | 'pro';
      billingCycle: BillingCycle;
    }>('/api/v1/billing/checkout', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  createBillingPortalSession() {
    return apiRequest<{
      portalUrl: string;
      mode: 'stripe' | 'local_test';
    }>('/api/v1/billing/portal', {
      method: 'POST',
    });
  },

  sendBillingWebhookEvent(payload: Record<string, unknown>) {
    return apiRequest<{
      received: true;
      duplicate: boolean;
      eventId: string;
      eventType: string;
      organizationId: string | null;
    }>('/api/v1/billing/webhook', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async logout() {
    const res = await apiRequest<{ loggedOut: boolean }>('/api/v1/auth/logout', {
      method: 'POST',
    });
    inMemoryCsrfToken = null;
    return res;
  },

  inspectInvitation(token: string) {
    return apiRequest<{
      invitation: {
        id: string;
        email: string;
        role: WorkspaceRole;
        brandRole?: 'owner' | 'editor' | 'viewer';
        organizationId: string;
        organizationName: string;
        status: 'pending' | 'accepted' | 'cancelled' | 'expired';
        expiresAt: string;
      };
    }>(`/api/v1/auth/invitations/inspect?token=${encodeURIComponent(token)}`);
  },

  acceptInvitation(input: { token: string; displayName: string; password: string }) {
    return apiRequest<{
      user: AccountProfileRecord;
      csrfToken: string;
      sessionId: string;
    }>('/api/v1/auth/invitations/accept', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  createInvitation(input: {
    email: string;
    role: WorkspaceRole;
    organizationId?: string;
    organizationName?: string;
    expiresInHours?: number;
  }) {
    return apiRequest<{
      invitation: InvitationRecord;
      previewInvitationToken?: string;
    }>('/api/v1/auth/invitations', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listInvitations() {
    return apiRequest<{ invitations: InvitationRecord[] }>('/api/v1/auth/invitations');
  },

  listCustomerWorkspaces() {
    return apiRequest<{ workspaces: Array<{ id: string; name: string }> }>('/api/v1/auth/customer-workspaces');
  },

  listFactoryWorkspaces() {
    return apiRequest<{ workspaces: FactoryWorkspaceSummary[] }>('/api/v1/auth/factory-workspaces');
  },

  createBrandFactoryInvitation(input: {
    email: string;
    factoryName?: string;
    factoryOrganizationId?: string;
    projectId?: string;
    expiresInHours?: number;
  }) {
    return apiRequest<{
      invitation: InvitationRecord;
      factoryWorkspace: FactoryWorkspaceSummary;
      inviteUrl: string;
      sharedWithFactoryOrganizationIds?: string[];
      previewInvitationToken?: string;
    }>('/api/v1/team/factory-invitations', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  setProjectFactorySharing(projectId: string, organizationIds: string[]) {
    return apiRequest<{ sharedWithFactoryOrganizationIds: string[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/factory-sharing`,
      {
        method: 'PUT',
        body: JSON.stringify({ organizationIds }),
      },
    );
  },

  listProjectGuestLinks(projectId: string) {
    return apiRequest<{ links: GuestShareLinkSummary[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/guest-links`,
    );
  },

  createProjectGuestLink(
    projectId: string,
    input: {
      label: string;
      expiresInDays?: number;
      passcode?: string;
      allowComments?: boolean;
    },
  ) {
    return apiRequest<{
      link: GuestShareLinkSummary;
      rawToken: string;
      shareUrl: string;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/guest-links`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  revokeProjectGuestLink(projectId: string, linkId: string) {
    return apiRequest<{ link: GuestShareLinkSummary; revoked: boolean }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/guest-links/${encodeURIComponent(linkId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  inspectGuestShareLink(token: string, passcode?: string) {
    const headers: Record<string, string> = {};
    if (passcode && passcode.trim().length > 0) {
      headers['x-guest-passcode'] = passcode.trim();
    }
    return apiRequest<GuestShareInspectResult>(`/api/v1/guest-links/${encodeURIComponent(token)}`, {
      headers,
    });
  },

  addGuestLinkComment(
    token: string,
    input: {
      passcode?: string;
      authorName: string;
      companyName?: string;
      about?: string;
      text: string;
    },
  ) {
    const headers: Record<string, string> = {};
    if (input.passcode && input.passcode.trim().length > 0) {
      headers['x-guest-passcode'] = input.passcode.trim();
    }
    return apiRequest<{ comment: FactoryComment }>(`/api/v1/guest-links/${encodeURIComponent(token)}/comments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        authorName: input.authorName,
        companyName: input.companyName,
        about: input.about,
        text: input.text,
      }),
    });
  },

  addProjectFactoryComment(
    projectId: string,
    input: { about: string; text: string; mentions?: FactoryCommentMention[] },
  ) {
    return apiRequest<{ comment: FactoryComment }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  addProjectFactoryCommentReply(
    projectId: string,
    commentId: string,
    input: { text: string; mentions?: FactoryCommentMention[]; status?: FactoryComment['status'] },
  ) {
    return apiRequest<{ comment: FactoryComment }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/replies`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  updateProjectFactoryCommentStatus(projectId: string, commentId: string, status: FactoryComment['status']) {
    return apiRequest<{ comment: FactoryComment }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      },
    );
  },

  listProjectMentionableMembers(projectId: string) {
    return apiRequest<{
      members: Array<{
        userId: string;
        displayName: string;
        role: WorkspaceRole;
        organizationName: string;
      }>;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/mentionables`);
  },

  translateFactoryComment(input: {
    text: string;
    targetLanguage: 'en' | 'zh' | 'vi' | 'tr' | 'ur' | 'es';
    projectId?: string;
  }) {
    return apiRequest<{
      available: boolean;
      reason: 'unconfigured' | 'provider_error' | null;
      translatedText: string | null;
      targetLanguage: 'en' | 'zh' | 'vi' | 'tr' | 'ur' | 'es';
      detectedSourceLanguage: string | null;
      cached: boolean;
      provider: string;
    }>('/api/v1/translations/factory-comment', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  cancelInvitation(invitationId: string) {
    return apiRequest<{ invitation: InvitationRecord }>(
      `/api/v1/auth/invitations/${encodeURIComponent(invitationId)}/cancel`,
      {
        method: 'POST',
      },
    );
  },

  requestPasswordRecovery(email: string) {
    return apiRequest<{
      accepted: boolean;
      message: string;
      previewRecoveryToken?: string;
    }>('/api/v1/auth/recovery/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  resetPasswordWithToken(input: { token: string; newPassword: string }) {
    return apiRequest<{ resetCompleted: boolean }>('/api/v1/auth/recovery/reset', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listActiveSessions() {
    return apiRequest<{ sessions: ActiveSessionSummary[] }>('/api/v1/auth/sessions');
  },

  revokeSession(sessionId: string) {
    return apiRequest<{ revoked: boolean; sessionId: string }>(
      `/api/v1/auth/sessions/${encodeURIComponent(sessionId)}/revoke`,
      {
        method: 'POST',
      },
    );
  },

  listUsers() {
    return apiRequest<{ users: AccountProfileRecord[] }>('/api/v1/auth/users');
  },

  suspendUser(userId: string, reason?: string) {
    return apiRequest<{ user: AccountProfileRecord }>(`/api/v1/auth/users/${encodeURIComponent(userId)}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  activateUser(userId: string) {
    return apiRequest<{ user: AccountProfileRecord }>(`/api/v1/auth/users/${encodeURIComponent(userId)}/activate`, {
      method: 'POST',
    });
  },

  listDevEmailOutbox() {
    return apiRequest<{ messages: DevOutboxEmailRecord[] }>('/api/v1/auth/dev-outbox');
  },

  listTeamMembers() {
    return apiRequest<{ members: TeamMemberSummary[]; activeSeatCount?: number }>('/api/v1/team/members');
  },

  listTeamInvitations() {
    return apiRequest<{ invitations: InvitationRecord[] }>('/api/v1/team/invitations');
  },

  createTeamInvitation(email: string, brandRole: 'editor' | 'viewer' = 'editor') {
    return apiRequest<{
      invitation: InvitationRecord;
      inviteUrl?: string;
      previewInvitationToken?: string;
    }>('/api/v1/team/invitations', {
      method: 'POST',
      body: JSON.stringify({ email, brandRole }),
    });
  },

  revokeTeamInvitation(invitationId: string) {
    return apiRequest<{ invitation: InvitationRecord }>(
      `/api/v1/team/invitations/${encodeURIComponent(invitationId)}/revoke`,
      { method: 'POST' },
    );
  },

  updateTeamMemberRole(userId: string, brandRole: 'editor' | 'viewer') {
    return apiRequest<{ member: TeamMemberSummary }>(`/api/v1/team/members/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ brandRole }),
    });
  },

  removeTeamMember(userId: string) {
    return apiRequest<{ member: TeamMemberSummary }>(`/api/v1/team/members/${encodeURIComponent(userId)}/remove`, {
      method: 'POST',
    });
  },

  transferBrandOwnership(targetUserId: string) {
    return apiRequest<{ previousOwner: TeamMemberSummary; newOwner: TeamMemberSummary }>(
      '/api/v1/team/transfer-ownership',
      {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      },
    );
  },

  // ============================================================================
  // PROJECT WORKSPACE, SUBMISSIONS, ASSETS & BACKUP CLIENT METHODS
  // ============================================================================

  async listProjects(filter?: ProjectListFilter) {
    const params = new URLSearchParams({ view: 'summary' });
    if (filter?.searchQuery) params.set('q', filter.searchQuery);
    if (filter?.categoryId) params.set('category', filter.categoryId);
    if (filter?.lifecycleState) params.set('state', filter.lifecycleState);
    if (filter?.folder) params.set('folder', filter.folder);
    if (filter?.season) params.set('season', filter.season);
    if (filter?.tag) params.set('tag', filter.tag);
    if (filter?.onlyFavorites) params.set('favorites', 'true');
    if (filter?.sortBy) params.set('sort', filter.sortBy);
    const result = await apiRequest<{ projects: ProjectListEntry[]; actor: ActorIdentity }>(
      `/api/v1/projects?${params}`,
    );
    if (!Array.isArray(result?.projects)) {
      throw new Error('The studio did not receive the project list. Please try again.');
    }
    return result;
  },

  getProjectDetail(projectId: string, signal?: AbortSignal) {
    return apiRequest<{
      project: TechPackProject;
      revisions: ProjectRevisionSummary[];
      submissions: SubmissionSnapshotSummary[];
      validationReport: ValidationReadinessReport;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}`, { signal });
  },

  createProject(input: CreateProjectInput) {
    return apiRequest<{
      project: TechPackProject;
      validationReport: ValidationReadinessReport;
    }>('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateProject(input: UpdateProjectInput) {
    return apiRequest<{
      project: TechPackProject;
      revisions: ProjectRevisionSummary[];
      validationReport: ValidationReadinessReport;
    }>(`/api/v1/projects/${encodeURIComponent(input.project.id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  setProjectFavorite(projectId: string, isFavorite: boolean) {
    return apiRequest<{ isFavorite: boolean }>(`/api/v1/projects/${encodeURIComponent(projectId)}/favorite`, {
      method: 'PUT',
      body: JSON.stringify({ isFavorite }),
    });
  },

  renameProject(projectId: string, styleCode: string, styleName: string) {
    return apiRequest<{ project: TechPackProject }>(`/api/v1/projects/${encodeURIComponent(projectId)}/rename`, {
      method: 'POST',
      body: JSON.stringify({ styleCode, styleName }),
    });
  },

  duplicateProject(projectId: string, overrideName?: string) {
    return apiRequest<{ project: TechPackProject }>(`/api/v1/projects/${encodeURIComponent(projectId)}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ overrideName }),
    });
  },

  archiveProject(projectId: string) {
    return apiRequest<{ project: TechPackProject }>(`/api/v1/projects/${encodeURIComponent(projectId)}/archive`, {
      method: 'POST',
    });
  },

  restoreProject(projectId: string) {
    return apiRequest<{ project: TechPackProject }>(`/api/v1/projects/${encodeURIComponent(projectId)}/restore`, {
      method: 'POST',
    });
  },

  deleteDraftProject(projectId: string) {
    return apiRequest<{ deletedProjectId: string }>(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
  },

  getProjectRevision(projectId: string, revisionId: string, signal?: AbortSignal) {
    return apiRequest<{
      revision: ProjectRevisionRecord;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}`, { signal });
  },

  restoreRevision(projectId: string, revisionId: string) {
    return apiRequest<{
      project: TechPackProject;
      revisions: ProjectRevisionSummary[];
      validationReport: ValidationReadinessReport;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}/restore`, {
      method: 'POST',
    });
  },

  /** Full costing for staff/admin; brand-filtered target costing for customers on owned projects. */
  getProjectCosting(projectId: string) {
    return apiRequest<{ costing: StoredCosting<CostingSheetLike> }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/costing`,
    );
  },

  saveProjectCosting(projectId: string, sheet: CostingSheetLike, expectedStateVersion: number) {
    return apiRequest<{ costing: StoredCosting<CostingSheetLike> }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/costing`,
      {
        method: 'PUT',
        body: JSON.stringify({ sheet, expectedStateVersion }),
      },
    );
  },

  /** RUN Factory Engineering Overlay (staff & admin only; merged cleanly into Factory PDFs). */
  async getProjectFactoryOverlay(projectId: string): Promise<StoredFactoryOverlayRecord> {
    const res = await apiRequest<{ factoryOverlay: StoredFactoryOverlayRecord }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/factory-overlay`,
    );
    return res.factoryOverlay;
  },

  async saveProjectFactoryOverlay(
    projectId: string,
    overlay: FactoryEngineeringOverlay,
    expectedStateVersion: number,
  ): Promise<StoredFactoryOverlayRecord> {
    const res = await apiRequest<{ factoryOverlay: StoredFactoryOverlayRecord }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/factory-overlay`,
      {
        method: 'PUT',
        body: JSON.stringify({ overlay, expectedStateVersion }),
      },
    );
    return res.factoryOverlay;
  },

  listProjectAssets(projectId: string) {
    return apiRequest<{ assets: ProjectAssetRecord[] }>(`/api/v1/projects/${encodeURIComponent(projectId)}/assets`);
  },

  uploadProjectAsset(
    projectId: string,
    input:
      | {
          file: Blob;
          fileName: string;
          mimeType: string;
          assetCategory?: ProjectAssetCategory;
          isSubmissionShared?: boolean;
        }
      | {
          fileName: string;
          mimeType: string;
          contentBase64OrUtf8: string;
          encoding?: 'base64' | 'utf8';
          assetCategory?: ProjectAssetCategory;
          isSubmissionShared?: boolean;
        },
  ) {
    const url = `/api/v1/projects/${encodeURIComponent(projectId)}/assets`;
    if ('file' in input) {
      return apiRequest<{ asset: ProjectAssetRecord }>(url, {
        method: 'POST',
        body: input.file,
        headers: buildBinaryUploadHeaders({
          fileName: input.fileName,
          mimeType: input.mimeType,
          assetCategory: input.assetCategory,
          isSubmissionShared: input.isSubmissionShared,
        }),
        timeoutMs: BINARY_UPLOAD_TIMEOUT_MS,
      });
    }
    return apiRequest<{ asset: ProjectAssetRecord }>(url, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  downloadProjectAssetJson(assetId: string) {
    return apiRequest<{
      asset: ProjectAssetRecord;
      contentBase64: string;
      contentUtf8?: string;
    }>(`/api/v1/assets/${encodeURIComponent(assetId)}/download?format=json`);
  },

  deleteProjectAsset(projectId: string, assetId: string) {
    return apiRequest<{
      deleted: boolean;
      assetId: string;
      projectUpdatedAt?: string;
      project?: TechPackProject;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
    });
  },

  exportBackup(projectId: string) {
    return apiRequest<{ archive: PortableProjectArchive }>(`/api/v1/projects/${encodeURIComponent(projectId)}/backup`);
  },

  importBackup(rawArchiveJson: string) {
    return apiRequest<{ project: TechPackProject }>('/api/v1/projects/import-backup', {
      method: 'POST',
      body: JSON.stringify({ rawArchiveJson }),
    });
  },

  listAuditEvents(options: { search?: string; before?: string; limit?: number; signal?: AbortSignal } = {}) {
    const query = new URLSearchParams();
    if (options.search) query.set('search', options.search);
    if (options.before) query.set('before', options.before);
    if (options.limit) query.set('limit', String(options.limit));
    return apiRequest<{ events: AuditEvent[]; nextBefore: string | null }>(`/api/v1/audit-events?${query}`, {
      signal: options.signal,
    });
  },

  // ============================================================================
  // MILESTONE 6: PRODUCT TEMPLATE LIBRARY, INSTANTIATION & GOVERNANCE
  // ============================================================================
  listTemplateSummaries(filter?: TemplateListFilter) {
    const params = new URLSearchParams({ format: 'summary' });
    if (filter?.search) params.set('q', filter.search);
    if (filter?.familyId && filter.familyId !== 'all') params.set('family', filter.familyId);
    if (filter?.categoryId && filter.categoryId !== 'all') params.set('category', filter.categoryId);
    if (filter?.productType) params.set('productType', filter.productType);
    if (filter?.tag) params.set('tag', filter.tag);
    if (filter?.lifecycleState && filter.lifecycleState !== 'all') {
      params.set('state', filter.lifecycleState);
    }
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{
      templates: TemplateCatalogEntry[];
      summary: {
        totalTemplates: number;
        publishedTemplates: number;
        draftOrPendingTemplates: number;
        byFamily: Record<string, number>;
      };
    }>(`/api/v1/templates${qs}`);
  },

  getTemplateById(templateId: string) {
    return apiRequest<{
      template: ProductTemplateBlueprint;
      versions: TemplateVersionSnapshot[];
      validation: TemplateValidationReport;
    }>(`/api/v1/templates/${encodeURIComponent(templateId)}`);
  },

  createTemplateDraft(input: CreateTemplateDraftInput) {
    return apiRequest<{ template: ProductTemplateBlueprint }>('/api/v1/templates', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateTemplateDraft(templateId: string, input: UpdateTemplateDraftInput) {
    return apiRequest<{ template: ProductTemplateBlueprint }>(`/api/v1/templates/${encodeURIComponent(templateId)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  submitTemplateForReview(templateId: string, reviewNotes?: string) {
    return apiRequest<{ template: ProductTemplateBlueprint }>(
      `/api/v1/templates/${encodeURIComponent(templateId)}/submit-review`,
      {
        method: 'POST',
        body: JSON.stringify({ reviewNotes }),
      },
    );
  },

  publishTemplate(templateId: string, changeSummary?: string) {
    return apiRequest<{
      template: ProductTemplateBlueprint;
      versionSnapshot: TemplateVersionSnapshot;
    }>(`/api/v1/templates/${encodeURIComponent(templateId)}/publish`, {
      method: 'POST',
      body: JSON.stringify({ changeSummary }),
    });
  },

  unpublishTemplate(templateId: string, reason?: string) {
    return apiRequest<{ template: ProductTemplateBlueprint }>(
      `/api/v1/templates/${encodeURIComponent(templateId)}/unpublish`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      },
    );
  },

  archiveTemplate(templateId: string, reason?: string) {
    return apiRequest<{ template: ProductTemplateBlueprint }>(
      `/api/v1/templates/${encodeURIComponent(templateId)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      },
    );
  },

  deprecateTemplate(templateId: string, reason?: string) {
    return apiRequest<{ template: ProductTemplateBlueprint }>(
      `/api/v1/templates/${encodeURIComponent(templateId)}/deprecate`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      },
    );
  },

  instantiateProjectFromTemplate(input: InstantiateProjectFromTemplateInput) {
    const { templateId, ...body } = input;
    return apiRequest<{ project: TechPackProject; validationReport: ValidationReadinessReport }>(
      `/api/v1/templates/${encodeURIComponent(templateId)}/instantiate`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  previewProjectTemplateMigration(projectId: string, targetTemplateId?: string) {
    const qs = targetTemplateId ? `?targetTemplateId=${encodeURIComponent(targetTemplateId)}` : '';
    return apiRequest<{ diff: TemplateMigrationDiffReport }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/template-migration-preview${qs}`,
    );
  },

  migrateProjectToTemplateVersion(projectId: string, targetTemplateId: string, userConfirmedMigration: boolean) {
    return apiRequest<{
      project: TechPackProject;
      diff: TemplateMigrationDiffReport;
      revisions: ProjectRevisionSummary[];
      validationReport: ValidationReadinessReport;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/template-migration`, {
      method: 'POST',
      body: JSON.stringify({ targetTemplateId, userConfirmedMigration }),
    });
  },

  // ============================================================================
  // MILESTONE 7: DOCUMENT IMPORT STUDIO, TEXT RECOGNITION, MAPPING & RECONCILIATION
  // ============================================================================

  getImportCapabilityMatrix(signal?: AbortSignal) {
    return apiRequest<{
      capabilityMatrix: Record<ImportFileFormat, FormatCapabilityMatrixEntry>;
      scanRecognition: { image: boolean; pdf: boolean };
    }>('/api/v1/imports/capability-matrix', { signal });
  },

  suggestImportMapping(projectId: string, sessionId: string, sheetId: string, targetDomain?: ImportTargetDomain) {
    const query = new URLSearchParams({ sheetId });
    if (targetDomain) query.set('targetDomain', targetDomain);
    return apiRequest<{ suggestedMapping: ImportMappingConfiguration }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}/mapping-suggestion?${query}`,
    );
  },

  changeImportHeaderRow(
    projectId: string,
    sessionId: string,
    sheetId: string,
    rowNumber: number,
    targetDomain: ImportTargetDomain,
  ) {
    return apiRequest<{ parsedDoc: ParsedImportDocument; suggestedMapping: ImportMappingConfiguration }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}/header-row`,
      { method: 'POST', body: JSON.stringify({ sheetId, rowNumber, targetDomain }) },
    );
  },

  listSavedMappingProfiles(targetDomain?: ImportTargetDomain) {
    const qs = targetDomain ? `?targetDomain=${encodeURIComponent(targetDomain)}` : '';
    return apiRequest<{ profiles: SavedMappingProfile[] }>(`/api/v1/imports/mapping-profiles${qs}`);
  },

  saveMappingProfile(input: {
    id?: string;
    name: string;
    description?: string;
    targetDomain: ImportTargetDomain;
    config: ImportMappingConfiguration;
  }) {
    return apiRequest<{ profile: SavedMappingProfile }>('/api/v1/imports/mapping-profiles', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  deleteMappingProfile(profileId: string) {
    return apiRequest<{ deleted: boolean; profileId: string }>(
      `/api/v1/imports/mapping-profiles/${encodeURIComponent(profileId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  inspectOnboardingImport(
    input:
      | {
          file: Blob;
          fileName: string;
          mimeType: string;
        }
      | {
          fileName: string;
          mimeType: string;
          contentBase64OrUtf8: string;
          encoding?: 'base64' | 'utf8';
        },
  ) {
    if ('file' in input) {
      return apiRequest<{ inspection: OnboardingImportInspection }>('/api/v1/imports/inspect-onboarding', {
        method: 'POST',
        body: input.file,
        headers: buildBinaryUploadHeaders({
          fileName: input.fileName,
          mimeType: input.mimeType,
        }),
        timeoutMs: BINARY_UPLOAD_TIMEOUT_MS,
      });
    }
    return apiRequest<{ inspection: OnboardingImportInspection }>('/api/v1/imports/inspect-onboarding', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  uploadAndParseImportDocument(
    projectId: string,
    input:
      | {
          file: Blob;
          fileName: string;
          mimeType: string;
          headerRowIndex?: number;
          assetCategory?: ProjectAssetCategory;
          defaultMeasurementUnit?: MeasurementUnit | null;
        }
      | {
          fileName: string;
          mimeType: string;
          contentBase64OrUtf8: string;
          encoding?: 'base64' | 'utf8';
          headerRowIndex?: number;
          assetCategory?: ProjectAssetCategory;
          defaultMeasurementUnit?: MeasurementUnit | null;
        },
  ) {
    const url = `/api/v1/projects/${encodeURIComponent(projectId)}/imports/upload-and-parse`;
    if ('file' in input) {
      return apiRequest<{
        asset: ProjectAssetRecord;
        parsedDoc: ParsedImportDocument;
        suggestedMapping: ImportMappingConfiguration;
        suggestedBatchMappings: SuggestedWorkbookSheetMapping[];
        previouslyImportedSameFileCount: number;
        previouslyImportedSheetNames: string[];
      }>(url, {
        method: 'POST',
        body: input.file,
        headers: buildBinaryUploadHeaders({
          fileName: input.fileName,
          mimeType: input.mimeType,
          headerRowIndex: input.headerRowIndex,
          assetCategory: input.assetCategory,
          defaultMeasurementUnit: input.defaultMeasurementUnit,
        }),
        timeoutMs: BINARY_UPLOAD_TIMEOUT_MS,
      });
    }
    return apiRequest<{
      asset: ProjectAssetRecord;
      parsedDoc: ParsedImportDocument;
      suggestedMapping: ImportMappingConfiguration;
      suggestedBatchMappings: SuggestedWorkbookSheetMapping[];
      previouslyImportedSameFileCount: number;
      previouslyImportedSheetNames: string[];
    }>(url, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listImportHistory(projectId: string) {
    return apiRequest<{ history: ImportHistoryJobRecord[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/imports/history`,
    );
  },

  getImportSession(projectId: string, sessionId: string) {
    return apiRequest<{
      parsedDoc: ParsedImportDocument;
      latestPreviewPlan: ImportPreviewPlan | null;
      latestBatchPreviewPlan?: BatchImportPreviewPlan | null;
      status: string;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}`);
  },

  executeNonAiOcrOnImportSession(
    projectId: string,
    sessionId: string,
    input: {
      sourcePageOrRegion?: string;
      pageNumber?: number;
      manualOverrideText?: string;
    } = {},
  ) {
    return apiRequest<{
      parsedDoc: ParsedImportDocument;
      ocrResult: OcrExtractionResult;
      suggestedMapping?: ImportMappingConfiguration;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}/ocr`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  generateImportPreviewPlan(projectId: string, sessionId: string, mappingConfig: ImportMappingConfiguration) {
    return apiRequest<{ previewPlan: ImportPreviewPlan }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}/preview`,
      {
        method: 'POST',
        body: JSON.stringify({ mappingConfig }),
      },
    );
  },

  commitImportPlan(projectId: string, sessionId: string, commitRequest: ImportCommitRequest) {
    return apiRequest<{
      project: TechPackProject;
      importJob: ImportHistoryJobRecord;
      wasIdempotentReplay: boolean;
      revisions: ProjectRevisionSummary[];
      validationReport: ValidationReadinessReport;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}/commit`, {
      method: 'POST',
      body: JSON.stringify(commitRequest),
    });
  },

  generateBatchImportPreviewPlan(projectId: string, sessionId: string, sheetMappings: ImportMappingConfiguration[]) {
    return apiRequest<{ batchPreviewPlan: BatchImportPreviewPlan }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}/batch-preview`,
      {
        method: 'POST',
        body: JSON.stringify({ sheetMappings }),
      },
    );
  },

  commitBatchImportPlan(projectId: string, sessionId: string, commitRequest: BatchImportCommitRequest) {
    return apiRequest<{
      project: TechPackProject;
      importJob: ImportHistoryJobRecord;
      wasIdempotentReplay: boolean;
      revisions: ProjectRevisionRecord[];
      validationReport: ValidationReadinessReport;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(sessionId)}/batch-commit`, {
      method: 'POST',
      body: JSON.stringify(commitRequest),
    });
  },

  importBackupClone(input: { rawArchiveJson: string; customStyleCode?: string; customStyleName?: string }) {
    return apiRequest<{
      project: TechPackProject;
      remappedEntitiesSummary: {
        originalProjectId: string;
        newProjectId: string;
        remappedPomsCount: number;
        remappedMaterialsCount: number;
        remappedBomCount: number;
        remappedDrawingsCount: number;
        externalBinaryAssetsDisclosedCount: number;
      };
      validationReport: ValidationReadinessReport;
    }>('/api/v1/projects/import-backup-clone', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  // ============================================================================
  // MILESTONE 8: FACTORY-GRADE PDF TECH-PACK PUBLISHING ENGINE
  // ============================================================================

  getProjectPdfConfig(projectId: string) {
    return apiRequest<{ config: PdfDocumentConfiguration }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/pdf-config`,
    );
  },

  saveProjectPdfConfig(projectId: string, config: PdfDocumentConfiguration) {
    return apiRequest<{ config: PdfDocumentConfiguration }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/pdf-config`,
      {
        method: 'PUT',
        body: JSON.stringify({ config }),
      },
    );
  },

  listPdfPresets() {
    return apiRequest<{
      builtInPresets: BuiltInPdfPresetDefinition[];
      savedPresets: SavedPdfLayoutPresetRecord[];
    }>('/api/v1/pdf-presets');
  },

  savePdfPreset(input: {
    id?: string;
    name: string;
    description?: string;
    scope?: 'workspace' | 'system_shared';
    configuration: PdfDocumentConfiguration;
  }) {
    return apiRequest<{ preset: SavedPdfLayoutPresetRecord }>('/api/v1/pdf-presets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  deletePdfPreset(presetId: string) {
    return apiRequest<{ deleted: boolean; presetId: string }>(`/api/v1/pdf-presets/${encodeURIComponent(presetId)}`, {
      method: 'DELETE',
    });
  },

  getCareSymbolPack() {
    return apiRequest<{ pack: WorkspaceCareSymbolPack | null }>('/api/v1/workspace/care-symbol-pack');
  },

  saveCareSymbolPack(input: {
    packName: string;
    licenseHolder?: string;
    licenseReference?: string;
    licenseConfirmed: boolean;
    activeSource?: CareSymbolSource;
    glyphs: Partial<Record<CareSymbolDomain, string>>;
  }) {
    return apiRequest<{ pack: WorkspaceCareSymbolPack }>('/api/v1/workspace/care-symbol-pack', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  setCareSymbolSource(activeSource: CareSymbolSource) {
    return apiRequest<{ pack: WorkspaceCareSymbolPack | null }>('/api/v1/workspace/care-symbol-pack/source', {
      method: 'PATCH',
      body: JSON.stringify({ activeSource }),
    });
  },

  deleteCareSymbolPack() {
    return apiRequest<{ deleted: boolean }>('/api/v1/workspace/care-symbol-pack', {
      method: 'DELETE',
    });
  },

  publishProjectPdf(
    projectId: string,
    options?: {
      sourceType?: PdfExportSourceType;
      sourceReferenceId?: string;
      configuration?: PdfDocumentConfiguration;
      recordAuditEvent?: boolean;
    },
  ) {
    return apiRequest<{
      fileName: string;
      pdfBase64: string;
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
      renderDurationMs: number;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/pdf-publish`, {
      method: 'POST',
      body: JSON.stringify(options ?? {}),
    });
  },

  listPdfExportHistory(projectId: string) {
    return apiRequest<{ exports: PdfExportAuditRecord[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/pdf-exports`,
    );
  },

  // ============================================================================
  // MILESTONE 9: SECURE CUSTOMER SUBMISSIONS, REVIEW QUEUE, FEEDBACK & COMPARISON
  // ============================================================================

  createReliableSubmission(projectId: string, input: CreateSubmissionRequestInput) {
    return apiRequest<{
      submission: EnrichedSubmissionSummary;
      frozenAssets: SubmissionFrozenAsset[];
      idempotentReplay: boolean;
      supersededSubmissionIds: string[];
      notificationWarning: string | null;
      submissions: EnrichedSubmissionSummary[];
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/submissions`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listEnrichedProjectSubmissions(projectId: string) {
    return apiRequest<{ submissions: EnrichedSubmissionSummary[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/submissions`,
    );
  },

  listStaffReviewQueue(filter?: StaffQueueFilterInput) {
    const params = new URLSearchParams();
    if (filter?.search) params.set('search', filter.search);
    if (filter?.state) params.set('state', filter.state);
    if (filter?.organizationId) params.set('organizationId', filter.organizationId);
    if (filter?.categoryId) params.set('categoryId', filter.categoryId);
    if (filter?.assignment) params.set('assignment', filter.assignment);
    if (filter?.sortBy) params.set('sortBy', filter.sortBy);
    if (filter?.page) params.set('page', String(filter.page));
    if (filter?.pageSize) params.set('pageSize', String(filter.pageSize));
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{
      items: EnrichedSubmissionSummary[];
      totalCount: number;
      page: number;
      pageSize: number;
      totalPages: number;
      stateCounts: Record<string, number>;
      organizations: Array<{ organizationId: string; organizationName: string; count: number }>;
      priorityPolicySummary: string;
    }>(`/api/v1/review-queue${qs}`);
  },

  getSubmissionDetail(submissionId: string) {
    return apiRequest<{
      submission: EnrichedSubmissionSummary;
      snapshotProject: TechPackProject;
      frozenAssets: SubmissionFrozenAsset[];
      decisions: SubmissionReviewDecisionRecord[];
      feedbackItems: StructuredFeedbackItem[];
      validationReport: ValidationReadinessReport;
      allowedTransitions: SubmissionTransitionTrigger[];
      siblingSubmissions: EnrichedSubmissionSummary[];
      activeWorkingDraftRevision: number | null;
    }>(`/api/v1/submissions/${encodeURIComponent(submissionId)}`);
  },

  startSubmissionReview(submissionId: string, options?: { expectedStateVersion?: number; idempotencyKey?: string }) {
    return apiRequest<{
      submission: EnrichedSubmissionSummary;
      decision: SubmissionReviewDecisionRecord;
    }>(`/api/v1/submissions/${encodeURIComponent(submissionId)}/start-review`, {
      method: 'POST',
      body: JSON.stringify(options ?? {}),
    });
  },

  assignSubmissionReviewer(submissionId: string, input: AssignReviewerRequest) {
    return apiRequest<{ submission: EnrichedSubmissionSummary }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/assign`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  recordSubmissionDecision(submissionId: string, input: RecordReviewDecisionRequest) {
    return apiRequest<{
      submission: EnrichedSubmissionSummary;
      decision: SubmissionReviewDecisionRecord;
      idempotentReplay: boolean;
    }>(`/api/v1/submissions/${encodeURIComponent(submissionId)}/decisions`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  withdrawSubmission(submissionId: string, input: WithdrawSubmissionRequest) {
    return apiRequest<{ submission: EnrichedSubmissionSummary }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/withdraw`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  archiveSubmission(submissionId: string, input?: { note?: string; expectedStateVersion?: number }) {
    return apiRequest<{ submission: EnrichedSubmissionSummary }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      },
    );
  },

  createSubmissionFeedback(submissionId: string, input: CreateFeedbackRequestInput) {
    return apiRequest<{ feedbackItem: StructuredFeedbackItem }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  respondToSubmissionFeedback(submissionId: string, feedbackId: string, input: CustomerRespondFeedbackRequest) {
    return apiRequest<{ feedbackItem: StructuredFeedbackItem }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/feedback/${encodeURIComponent(feedbackId)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  verifySubmissionFeedback(submissionId: string, feedbackId: string, input: StaffVerifyFeedbackRequest) {
    return apiRequest<{ feedbackItem: StructuredFeedbackItem }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/feedback/${encodeURIComponent(feedbackId)}/verify`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  fetchSubmittedPdfJson(submissionId: string) {
    return apiRequest<{
      fileName: string;
      sha256Hex: string;
      sizeBytes: number;
      pageCount: number | null;
      statusLabel: string | null;
      pdfBase64: string;
    }>(`/api/v1/submissions/${encodeURIComponent(submissionId)}/pdf?format=json`);
  },

  fetchSubmittedReadingCopy(submissionId: string) {
    return apiRequest<{ fileName: string; html: string }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/reading-copy`,
    );
  },

  fetchReviewSummaryPdfJson(submissionId: string) {
    return apiRequest<{
      fileName: string;
      sha256Hex: string;
      sizeBytes: number;
      pageCount: number;
      pdfBase64: string;
    }>(`/api/v1/submissions/${encodeURIComponent(submissionId)}/review-summary-pdf?format=json`);
  },

  fetchFrozenAssetJson(submissionId: string, frozenAssetId: string) {
    return apiRequest<{
      asset: SubmissionFrozenAsset;
      contentBase64: string;
    }>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}/assets/${encodeURIComponent(
        frozenAssetId,
      )}/download?format=json`,
    );
  },

  compareSubmissions(baseSubmissionId: string, targetSubmissionId: string) {
    return apiRequest<{ comparison: SubmissionComparisonReport }>(
      `/api/v1/submissions/compare?baseId=${encodeURIComponent(
        baseSubmissionId,
      )}&targetId=${encodeURIComponent(targetSubmissionId)}`,
    );
  },

  compareProjectVersions(projectId: string, baseRef: string, targetRef: string) {
    return apiRequest<{ comparison: SubmissionComparisonReport }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/compare?baseRef=${encodeURIComponent(
        baseRef,
      )}&targetRef=${encodeURIComponent(targetRef)}`,
    );
  },

  listWorkflowNotifications(options?: { unreadOnly?: boolean; limit?: number; before?: string }) {
    const params = new URLSearchParams();
    if (options?.unreadOnly) params.set('unreadOnly', 'true');
    if (options?.limit) params.set('limit', String(options.limit));
    if (options?.before) params.set('before', options.before);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{
      notifications: WorkflowNotificationRecord[];
      unreadCount: number;
      nextBefore: string | null;
    }>(`/api/v1/notifications${qs}`);
  },

  markWorkflowNotificationRead(notificationId: string) {
    return apiRequest<{ ok: boolean; unreadCount: number }>(
      `/api/v1/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: 'POST' },
    );
  },

  markAllWorkflowNotificationsRead() {
    return apiRequest<{ updatedCount: number; unreadCount: number }>('/api/v1/notifications/read-all', {
      method: 'POST',
    });
  },

  downloadProjectExcel(projectId: string, source?: { sourceType?: PdfExportSourceType; sourceReferenceId?: string }) {
    const qs = buildExportSourceQuery(source);
    return apiBinaryDownload(`/api/v1/projects/${encodeURIComponent(projectId)}/export/xlsx${qs}`, 'TechPack.xlsx');
  },

  downloadCostingExcel(projectId: string, fallbackName = 'Costing_MRP.xlsx') {
    return apiBinaryDownload(`/api/v1/projects/${encodeURIComponent(projectId)}/costing/export/xlsx`, fallbackName);
  },

  downloadCostSheetPdf(projectId: string) {
    return apiBinaryDownload(
      `/api/v1/projects/${encodeURIComponent(projectId)}/costing/export/cost-sheet.pdf`,
      'Cost_Sheet.pdf',
      { method: 'POST', body: {} },
    );
  },

  downloadCostSheetExcel(projectId: string) {
    return apiBinaryDownload(
      `/api/v1/projects/${encodeURIComponent(projectId)}/costing/export/cost-sheet.xlsx`,
      'Cost_Sheet.xlsx',
      { method: 'POST', body: {} },
    );
  },

  downloadRfqPacketPdf(
    projectId: string,
    options?: { quoteDeadline?: string; targetIncoterm?: string; notes?: string },
  ) {
    return apiBinaryDownload(
      `/api/v1/projects/${encodeURIComponent(projectId)}/costing/export/rfq-packet.pdf`,
      'RFQ_Packet.pdf',
      { method: 'POST', body: options ?? {} },
    );
  },

  downloadRfqPacketExcel(
    projectId: string,
    options?: { quoteDeadline?: string; targetIncoterm?: string; notes?: string },
  ) {
    return apiBinaryDownload(
      `/api/v1/projects/${encodeURIComponent(projectId)}/costing/export/rfq-packet.xlsx`,
      'RFQ_Packet.xlsx',
      { method: 'POST', body: options ?? {} },
    );
  },

  downloadPurchaseOrderPdf(projectId: string, draft?: Partial<PurchaseOrderDraft>) {
    return apiBinaryDownload(
      `/api/v1/projects/${encodeURIComponent(projectId)}/costing/export/purchase-order.pdf`,
      'Purchase_Order.pdf',
      { method: 'POST', body: { draft } },
    );
  },

  downloadProjectBomCsv(projectId: string, source?: { sourceType?: PdfExportSourceType; sourceReferenceId?: string }) {
    const qs = buildExportSourceQuery(source);
    return apiBinaryDownload(`/api/v1/projects/${encodeURIComponent(projectId)}/export/bom.csv${qs}`, 'BOM.csv');
  },

  downloadProjectPomCsv(projectId: string, source?: { sourceType?: PdfExportSourceType; sourceReferenceId?: string }) {
    const qs = buildExportSourceQuery(source);
    return apiBinaryDownload(`/api/v1/projects/${encodeURIComponent(projectId)}/export/pom.csv${qs}`, 'POM.csv');
  },

  downloadProjectAssetsZip(
    projectId: string,
    source?: { sourceType?: PdfExportSourceType; sourceReferenceId?: string },
  ) {
    const qs = buildExportSourceQuery(source);
    return apiBinaryDownload(
      `/api/v1/projects/${encodeURIComponent(projectId)}/export/assets.zip${qs}`,
      'Artwork_Files.zip',
    );
  },

  downloadBatchLineSheetPdf(input: { projectIds: string[]; layout?: 'grid' | 'list'; title?: string }) {
    return apiBinaryDownload('/api/v1/projects/batch/line-sheet.pdf', 'Line_Sheet.pdf', {
      method: 'POST',
      body: input,
    });
  },

  downloadBatchCollectionExcel(input: { projectIds: string[]; title?: string }) {
    return apiBinaryDownload('/api/v1/projects/batch/summary.xlsx', 'Collection_Summary.xlsx', {
      method: 'POST',
      body: input,
    });
  },

  downloadBatchExportZip(input: { projectIds: string[]; includeFactoryPdfs?: boolean; title?: string }) {
    return apiBinaryDownload('/api/v1/projects/batch/export.zip', 'Batch_Export.zip', { method: 'POST', body: input });
  },

  listFolders() {
    return apiRequest<{ folders: ManagedFolderSummary[] }>('/api/v1/folders');
  },

  createFolder(name: string) {
    return apiRequest<{ folder: ManagedFolderSummary }>('/api/v1/folders', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  renameFolder(fromName: string, toName: string) {
    return apiRequest<{ fromName: string; toName: string; updatedCount: number }>('/api/v1/folders/rename', {
      method: 'POST',
      body: JSON.stringify({ fromName, toName }),
    });
  },

  batchUpdateProjects(input: BatchUpdateProjectsInput) {
    return apiRequest<BatchUpdateProjectsResponse>('/api/v1/projects/batch/update', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  // Brand-Scoped Shared Material & Colorway Library
  listLibraryMaterials(
    filter?: { materialClass?: 'fabric' | 'trim'; search?: string; includeArchived?: boolean },
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams();
    if (filter?.materialClass) params.set('materialClass', filter.materialClass);
    if (filter?.search?.trim()) params.set('search', filter.search.trim());
    if (filter?.includeArchived) params.set('includeArchived', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{ materials: LibraryMaterialRecord[] }>(`/api/v1/library/materials${qs}`, { signal });
  },

  getLibraryMaterial(id: string) {
    return apiRequest<{ material: LibraryMaterialRecord }>(`/api/v1/library/materials/${encodeURIComponent(id)}`);
  },

  createLibraryMaterial(spec: LibraryMaterialSpec) {
    return apiRequest<{ material: LibraryMaterialRecord }>('/api/v1/library/materials', {
      method: 'POST',
      body: JSON.stringify({ spec }),
    });
  },

  updateLibraryMaterial(id: string, spec: LibraryMaterialSpec) {
    return apiRequest<{ material: LibraryMaterialRecord }>(`/api/v1/library/materials/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ spec }),
    });
  },

  archiveLibraryMaterial(id: string, archived = true) {
    return apiRequest<{ material: LibraryMaterialRecord }>(
      `/api/v1/library/materials/${encodeURIComponent(id)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({ archived }),
      },
    );
  },

  listLibraryColorways(filter?: { search?: string; includeArchived?: boolean }, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (filter?.search?.trim()) params.set('search', filter.search.trim());
    if (filter?.includeArchived) params.set('includeArchived', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{ colorways: LibraryColorwayRecord[] }>(`/api/v1/library/colorways${qs}`, { signal });
  },

  getLibraryColorway(id: string) {
    return apiRequest<{ colorway: LibraryColorwayRecord }>(`/api/v1/library/colorways/${encodeURIComponent(id)}`);
  },

  createLibraryColorway(spec: LibraryColorwaySpec) {
    return apiRequest<{ colorway: LibraryColorwayRecord }>('/api/v1/library/colorways', {
      method: 'POST',
      body: JSON.stringify({ spec }),
    });
  },

  updateLibraryColorway(id: string, spec: LibraryColorwaySpec) {
    return apiRequest<{ colorway: LibraryColorwayRecord }>(`/api/v1/library/colorways/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ spec }),
    });
  },

  archiveLibraryColorway(id: string, archived = true) {
    return apiRequest<{ colorway: LibraryColorwayRecord }>(
      `/api/v1/library/colorways/${encodeURIComponent(id)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({ archived }),
      },
    );
  },

  listLibraryPoms(filter?: { search?: string; includeArchived?: boolean }, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (filter?.search?.trim()) params.set('search', filter.search.trim());
    if (filter?.includeArchived) params.set('includeArchived', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{ poms: LibraryPomRecord[] }>(`/api/v1/library/poms${qs}`, { signal });
  },

  getLibraryPom(id: string) {
    return apiRequest<{ pom: LibraryPomRecord }>(`/api/v1/library/poms/${encodeURIComponent(id)}`);
  },

  createLibraryPom(spec: LibraryPomSpec) {
    return apiRequest<{ pom: LibraryPomRecord }>('/api/v1/library/poms', {
      method: 'POST',
      body: JSON.stringify({ spec }),
    });
  },

  updateLibraryPom(id: string, spec: LibraryPomSpec) {
    return apiRequest<{ pom: LibraryPomRecord }>(`/api/v1/library/poms/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ spec }),
    });
  },

  archiveLibraryPom(id: string, archived = true) {
    return apiRequest<{ pom: LibraryPomRecord }>(`/api/v1/library/poms/${encodeURIComponent(id)}/archive`, {
      method: 'POST',
      body: JSON.stringify({ archived }),
    });
  },

  uploadLibraryHtmAsset(
    input:
      | {
          file: Blob;
          fileName: string;
          mimeType: string;
        }
      | {
          fileName: string;
          mimeType: string;
          contentBase64OrUtf8: string;
          encoding?: 'base64' | 'utf8';
        },
  ) {
    if ('file' in input) {
      return apiRequest<{ asset: LibraryAssetRecord }>('/api/v1/library/poms/htm-assets', {
        method: 'POST',
        body: input.file,
        headers: buildBinaryUploadHeaders({
          fileName: input.fileName,
          mimeType: input.mimeType,
        }),
        timeoutMs: BINARY_UPLOAD_TIMEOUT_MS,
      });
    }
    return apiRequest<{ asset: LibraryAssetRecord }>('/api/v1/library/poms/htm-assets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getLibraryAssetDownloadUrl(assetId: string): string {
    return `/api/v1/library/assets/${encodeURIComponent(assetId)}/download`;
  },

  getLibraryItemWhereUsed(id: string, itemType?: LibraryItemType) {
    const qs = itemType ? `?itemType=${encodeURIComponent(itemType)}` : '';
    return apiRequest<{ whereUsed: LibraryWhereUsedEntry[] }>(
      `/api/v1/library/items/${encodeURIComponent(id)}/where-used${qs}`,
    );
  },

  propagateLibraryItem(id: string, options?: PropagateLibraryItemInput) {
    return apiRequest<{ result: PropagateLibraryItemResult }>(
      `/api/v1/library/items/${encodeURIComponent(id)}/propagate`,
      {
        method: 'POST',
        body: JSON.stringify(options ?? {}),
      },
    );
  },

  uploadLibraryAsset(payload: {
    fileName: string;
    mimeType: string;
    contentBase64OrUtf8: string;
    encoding?: 'base64' | 'utf8';
  }) {
    return apiRequest<{ asset: LibraryAssetRecord }>('/api/v1/library/assets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteLibraryAsset(assetId: string) {
    return apiRequest<{ deleted: true; assetId: string }>(`/api/v1/library/assets/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
    });
  },

  importLibraryMaterials(payload: {
    fileName: string;
    contentBase64OrUtf8: string;
    encoding?: 'base64' | 'utf8';
    dryRun: boolean;
    duplicateStrategy: LibraryImportDuplicateStrategy;
    columnMapping?: Record<string, string>;
  }) {
    return apiRequest<{ result: LibraryImportResult }>('/api/v1/library/materials/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  libraryMaterialsExportUrl(options: {
    format?: 'xlsx' | 'csv';
    materialClass?: 'fabric' | 'trim';
    search?: string;
    includeArchived?: boolean;
    template?: boolean;
  }) {
    const params = new URLSearchParams();
    params.set('format', options.format ?? 'xlsx');
    if (options.template) {
      params.set('template', 'true');
    } else {
      if (options.materialClass) params.set('materialClass', options.materialClass);
      if (options.search?.trim()) params.set('search', options.search.trim());
      if (options.includeArchived) params.set('includeArchived', 'true');
    }
    return `/api/v1/library/materials/export?${params.toString()}`;
  },
};
