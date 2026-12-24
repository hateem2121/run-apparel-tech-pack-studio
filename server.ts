import { AutoBackupService } from './src/server/autoBackupService';
import { getScanRecognitionAvailability } from './src/server/scanRecognition';
import { resolveAutoBackupTarget, resolveStudioStorage, studioLockPath } from './src/server/storagePaths';
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import compression from 'compression';
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { BrandCostingSheetSchema, CostingSheetSchema, PurchaseOrderDraftSchema } from './src/domain/costingSchemas';
import {
  buildBomCsv,
  buildCostingExcelWorkbook,
  buildCostSheetExcelWorkbook,
  buildPomCsv,
  buildRfqPacketExcelWorkbook,
  buildTechPackExcelWorkbook,
} from './src/domain/excelExportEngine';
import { FactoryEngineeringOverlaySchema } from './src/domain/factoryOverlaySchemas';
import {
  decodeSpreadsheetText,
  executeNonAiOcr,
  inspectOnboardingImportDocument,
  parseUploadedDocumentBuffer,
  proposeColumnMappings,
} from './src/domain/importEngine';
import {
  BatchImportCommitRequestSchema,
  BatchImportPreviewRequestSchema,
  IMPORT_FORMAT_CAPABILITY_MATRIX,
  ImportCommitRequestSchema,
  ImportMappingConfigurationSchema,
  ImportTargetDomainSchema,
  MAX_IMPORT_FILE_BYTES,
} from './src/domain/importSchemas';
import { LibraryImportDuplicateStrategySchema } from './src/domain/materialLibrarySchemas';
import { exportMaterialsToSpreadsheet, generateMaterialImportTemplate } from './src/domain/materialLibrarySpreadsheet';
import { renderCostSheetPdf, renderPurchaseOrderPdf, renderRfqPacketPdf } from './src/domain/pdfPublishingEngine';
import {
  BUILT_IN_PDF_PRESETS,
  PdfDocumentConfigurationSchema,
  type PdfExportSourceType,
  PdfPublishRequestSchema,
} from './src/domain/pdfPublishingSchemas';
import { MeasurementUnitSchema } from './src/domain/schemas';
import { validateTechPackProject } from './src/domain/validationEngine';
import { buildProjectAssetsZip } from './src/server/artworkBundleService';
import { ProjectAssetStorageService } from './src/server/assetStorageService';
import {
  buildBatchCollectionSummaryExcel,
  buildBatchExportZip,
  buildBatchLineSheetPdf,
} from './src/server/batchExportService';
import { BillingService } from './src/server/billingService';
import {
  EphemeralFilesystemR2Driver,
  type IR2CompatibleObjectStorageDriver,
} from './src/server/cloudStorageAbstraction';
import { type DevelopmentBackupRecoveryService, devBackupRecoveryService } from './src/server/devBackupService';
import {
  type FactoryCommentTranslationProvider,
  FactoryTranslationService,
} from './src/server/factoryTranslationService';
import {
  AccountSessionService,
  DEFAULT_INVITATION_TTL_HOURS,
  DEFAULT_SESSION_TTL_HOURS,
  InviteBaseUrlConfigError,
  parseCookiesHeader,
  resolveCanonicalInviteBaseUrl,
  SESSION_COOKIE_NAME,
  serializeClearSessionCookie,
  serializeSessionCookie,
  verifyCsrfAndOrigin,
} from './src/server/securityService';
import { NotFoundError, OptimisticConcurrencyError, SqliteTechPackStore } from './src/server/sqliteRepository';
import { InvalidWorkflowTransitionError, SubmissionWorkflowService } from './src/server/submissionWorkflowService';
import {
  AuthenticationError,
  AuthorizationError,
  CsrfValidationError,
  DEV_FIXTURE_IDENTITIES,
  identityAccessService,
  isDevAuthFixturesAllowed,
  isSelfServeSignupAllowed,
  RateLimitError,
  resolveDevelopmentActor,
  SeatLimitExceededError,
} from './src/services/authService';
import { backupRestoreService } from './src/services/backupService';
import type {
  ActorIdentity,
  CreateTemplateDraftInput,
  InstantiateProjectFromTemplateInput,
  ProjectListEntry,
  ProjectListFilter,
  TemplateListFilter,
  UpdateTemplateDraftInput,
} from './src/services/contracts';
import { drawingDocumentService } from './src/services/drawingAdapter';

const VECTORCRAFT_VERSION = '0.25.3';
const VECTORCRAFT_CHECKSUM = '5b51e4b63f54f1e624beba2a65ed7570eac5d14998849bddfdf9d2ca398e4e24';

function vectorCraftDirectory(env: NodeJS.ProcessEnv) {
  return path.resolve(env.TECHPACK_VECTORCRAFT_DIR?.trim() || `.data/vendor/vectorcraft-web-${VECTORCRAFT_VERSION}`);
}

function vectorCraftInstalled(directory: string): boolean {
  try {
    return (
      fs.readFileSync(path.join(directory, '.run-verified-release'), 'utf8').trim() === VECTORCRAFT_CHECKSUM &&
      fs.statSync(path.join(directory, 'index.html')).isFile() &&
      fs.readdirSync(directory).some((file) => file.endsWith('.wasm'))
    );
  } catch {
    return false;
  }
}

// 3100, not 3000: Twenty CRM holds 3000 on this Mac (Hateem, 29 Nov 2026).
const PORT = Number(process.env.PORT) || 3100;

const storage = resolveStudioStorage();
const DB_PATH = storage.database;
const R2_DIR = storage.attachments;

export const store = new SqliteTechPackStore(DB_PATH);
export const r2PreviewStore = new EphemeralFilesystemR2Driver(R2_DIR);
const AUTO_BACKUP_TARGET = resolveAutoBackupTarget();
/** Automatic backups (gap list item 11); started only when this file runs as the studio, never on import. */
export const autoBackupService = AUTO_BACKUP_TARGET.enabled
  ? new AutoBackupService({ databasePath: DB_PATH, attachmentsDir: R2_DIR, directory: AUTO_BACKUP_TARGET.directory })
  : null;
export const authAccountService = new AccountSessionService(store.driver);
export const assetStorageService = new ProjectAssetStorageService(store.driver, r2PreviewStore, store);
export const submissionWorkflowService = new SubmissionWorkflowService(store, r2PreviewStore, authAccountService);
if (isDevAuthFixturesAllowed()) store.seedDevelopmentStarterIfEmpty();

export interface ResolvedRequestAuthContext {
  actor: ActorIdentity;
  authMode: 'session_cookie' | 'development_fixture_preview';
  csrfToken?: string;
  sessionId?: string;
}

/**
 * Resolves the authenticated actor for an incoming HTTP request (Prompt 03 §2, §4, §16):
 * 1. Checks `Cookie: run_tp_session=...` against server-side `sessions` table.
 *    - If a session cookie is present and valid, enforces CSRF (`x-csrf-token`) and Origin
 *      validation on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`).
 *    - If a session cookie is present but expired, revoked, or belongs to a suspended user,
 *      immediately rejects with `401 AuthenticationError` (unless explicitly cleared).
 * 2. If no session cookie is present:
 *    - Checks `isDevAuthFixturesAllowed(env)`.
 *    - In production (`NODE_ENV === 'production'`) or when `ALLOW_DEV_AUTH_FIXTURES=false`,
 *      immediately throws `401 AuthenticationError` — development fixtures can NEVER grant
 *      privileges in production.
 *    - In development/preview when `ALLOW_DEV_AUTH_FIXTURES=true`, resolves the isolated
 *      development preview fixture (`x-dev-actor-fixture`).
 */
export async function resolveRequestAuthContext(
  req: Request,
  accountSvc: AccountSessionService = authAccountService,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResolvedRequestAuthContext> {
  const cookies = parseCookiesHeader(req.header('cookie'));
  const rawSessionToken = cookies[SESSION_COOKIE_NAME];

  if (rawSessionToken) {
    const validated = await accountSvc.validateSessionToken(rawSessionToken);
    if (!validated) {
      throw new AuthenticationError(
        'Your session has expired, been revoked, or your account has been suspended. Please sign in again.',
      );
    }

    verifyCsrfAndOrigin({
      method: req.method,
      expectedCsrfToken: validated.csrfToken,
      providedCsrfHeader: req.header('x-csrf-token'),
      originHeader: req.header('origin'),
      hostHeader: req.header('host'),
    });

    return {
      actor: validated.actor,
      authMode: 'session_cookie',
      csrfToken: validated.csrfToken,
      sessionId: validated.sessionId,
    };
  }

  if (!isDevAuthFixturesAllowed(env)) {
    throw new AuthenticationError(
      'Authentication required: please sign in with an active RUN APPAREL Tech Pack Studio account.',
    );
  }

  const fixtureHeader = req.header('x-dev-actor-fixture') || (req.query.actor as string | undefined);
  const devActor = resolveDevelopmentActor(fixtureHeader, env);
  return {
    actor: devActor,
    authMode: 'development_fixture_preview',
  };
}

function isRequestHttps(req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') return true;
  const proto = req.header('x-forwarded-proto');
  return proto === 'https' || req.secure;
}

const LOOPBACK_LISTEN_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const LOOPBACK_PEER_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * A password reset code goes to its owner by a separate channel, never back to whoever asked
 * (OWASP Forgot Password Cheat Sheet). With no email service, the only separate channel is being
 * at this Mac, so a test code may appear on screen only when the studio listens on this Mac alone
 * and the request comes straight from it. Production, a network listening address and any
 * forwarding proxy all keep the code off screen; it then waits in the administrator's test inbox.
 */
function mayShowTestResetCode(req: Request, env: NodeJS.ProcessEnv): boolean {
  if (env.NODE_ENV === 'production') return false;
  const listenHost = (env.TECHPACK_HOST?.trim() || '127.0.0.1').toLowerCase();
  if (!LOOPBACK_LISTEN_HOSTS.has(listenHost)) return false;
  if (req.header('x-forwarded-for') || req.header('forwarded') || req.header('x-real-ip')) return false;
  return LOOPBACK_PEER_ADDRESSES.has(req.socket.remoteAddress ?? '');
}

const INTERNAL_ERROR_CODE_RE = /^(ERR_SQLITE|SQLITE_|ENOENT|EACCES|EPERM|EISDIR|EMFILE|ENOSPC|ECONNREFUSED|ETIMEDOUT)/i;
const INTERNAL_LEAK_MESSAGE_RE =
  /(SQLITE_[A-Z_]+|no such table|no such column|FOREIGN KEY constraint|database is locked|node:sqlite|\/Users\/|\/var\/|\/etc\/|C:\\\\)/i;

function isUnexpectedInternalError(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  if (
    err instanceof TypeError ||
    err instanceof RangeError ||
    err instanceof ReferenceError ||
    err instanceof URIError
  ) {
    return true;
  }
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && INTERNAL_ERROR_CODE_RE.test(code)) {
    return true;
  }
  if (INTERNAL_LEAK_MESSAGE_RE.test(err.message)) {
    return true;
  }
  return false;
}

export function handleApiError(res: Response, err: unknown): void {
  if (err instanceof AuthenticationError) {
    res.status(401).json({ error: err.message, code: 'UNAUTHORIZED' });
    return;
  }
  if (err instanceof CsrfValidationError) {
    res.status(403).json({ error: err.message, code: 'CSRF_INVALID' });
    return;
  }
  if (err instanceof AuthorizationError) {
    res.status(403).json({ error: err.message, code: err.code ?? 'FORBIDDEN' });
    return;
  }
  if (err instanceof RateLimitError) {
    res.setHeader('Retry-After', String(err.retryAfterSeconds));
    res.status(429).json({
      error: err.message,
      code: 'RATE_LIMITED',
      retryAfterSeconds: err.retryAfterSeconds,
    });
    return;
  }
  if (err instanceof NotFoundError) {
    res.status(404).json({ error: err.message, code: 'NOT_FOUND' });
    return;
  }
  if (err instanceof InvalidWorkflowTransitionError) {
    res.status(409).json({ error: err.message, code: err.errorCode });
    return;
  }
  if (err instanceof OptimisticConcurrencyError) {
    res.status(409).json({ error: err.message, code: 'CONFLICT' });
    return;
  }
  if (err instanceof SeatLimitExceededError) {
    res.status(409).json({
      error: err.message,
      code: err.code,
      usedSeats: err.usedSeats,
      seatLimit: err.seatLimit,
      activeMembers: err.activeMembers,
      pendingInvitations: err.pendingInvitations,
    });
    return;
  }
  if (err instanceof InviteBaseUrlConfigError) {
    res.status(503).json({ error: err.message, code: 'INVITE_BASE_URL_UNCONFIGURED' });
    return;
  }
  if (isUnexpectedInternalError(err)) {
    console.error('[RUN Studio API 500]', err);
    res.status(500).json({
      error: 'Something went wrong on our side. Please try again.',
      code: 'INTERNAL_ERROR',
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Invalid request.';
  res.status(400).json({ error: message, code: 'BAD_REQUEST' });
}

function sendSubmissionPdf(
  req: Request,
  res: Response,
  pdf: {
    fileName: string;
    sha256Hex: string;
    sizeBytes: number;
    pageCount: number | null;
    statusLabel?: string | null;
    pdfBytes: Uint8Array;
  },
) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  const bytes = Buffer.from(pdf.pdfBytes);
  if (req.query.format === 'json') {
    res.json({
      fileName: pdf.fileName,
      sha256Hex: pdf.sha256Hex,
      sizeBytes: pdf.sizeBytes,
      pageCount: pdf.pageCount,
      statusLabel: pdf.statusLabel,
      pdfBase64: bytes.toString('base64'),
    });
    return;
  }
  const disposition = req.query.inline === 'true' ? 'inline' : 'attachment';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename="${pdf.fileName}"`);
  res.setHeader('X-Content-SHA256', pdf.sha256Hex);
  res.send(bytes);
}

function sanitizeExportFilenameSegment(value: string, fallback = ''): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_') || fallback;
}

function sendPrivateAttachment(res: Response, contentType: string, fileName: string, body: Buffer): void {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(body);
}

export function createTechPackExpressApp(options?: {
  projectStore?: SqliteTechPackStore;
  r2Driver?: IR2CompatibleObjectStorageDriver;
  accountService?: AccountSessionService;
  billingService?: BillingService;
  assetService?: ProjectAssetStorageService;
  workflowService?: SubmissionWorkflowService;
  translationService?: FactoryTranslationService;
  translationProvider?: FactoryCommentTranslationProvider;
  autoBackup?: AutoBackupService | null;
  devBackup?: DevelopmentBackupRecoveryService;
  env?: NodeJS.ProcessEnv;
}): Express {
  const activeAutoBackup = options && 'autoBackup' in options ? (options.autoBackup ?? null) : autoBackupService;
  const activeDevBackup = options?.devBackup ?? devBackupRecoveryService;
  const activeStore = options?.projectStore ?? store;
  const activeR2 = options?.r2Driver ?? r2PreviewStore;
  const env = options?.env ?? process.env;
  const activeAccountSvc = options?.accountService ?? new AccountSessionService(activeStore.driver, { env });
  const activeBillingSvc = options?.billingService ?? new BillingService(activeStore.driver, { env });
  const emailDeliveryMode = activeAccountSvc.emailAdapter.isProductionProviderVerified
    ? 'email'
    : env.NODE_ENV === 'production'
      ? 'unavailable'
      : 'development_outbox';
  const activeAssetSvc =
    options?.assetService ?? new ProjectAssetStorageService(activeStore.driver, activeR2, activeStore);
  const activeWorkflowSvc =
    options?.workflowService ?? new SubmissionWorkflowService(activeStore, activeR2, activeAccountSvc);
  const activeTranslationSvc =
    options?.translationService ??
    new FactoryTranslationService(activeStore.driver, {
      provider: options?.translationProvider,
      env,
    });

  const app = express();
  app.disable('x-powered-by');
  app.use(compression({ threshold: 1024 }));
  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  // Express 5 leaves req.body undefined when a request has no JSON payload; normalize to {} for route compatibility.
  app.use((req, _res, next) => {
    if (req.body === undefined) req.body = {};
    next();
  });

  // Security headers across all responses (HTML, assets, and API)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Rate-limit API routes to protect authenticated and resource-intensive endpoints from abuse (CWE-770 / CWE-307).
  const configuredApiRateLimitMax = Number.parseInt(
    env.API_RATE_LIMIT_MAX ?? env.TECHPACK_API_RATE_LIMIT_MAX ?? '',
    10,
  );
  const apiRateLimitMax =
    Number.isFinite(configuredApiRateLimitMax) && configuredApiRateLimitMax > 0
      ? configuredApiRateLimitMax
      : env.NODE_ENV === 'production'
        ? 600
        : 10_000;
  const apiRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: apiRateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (_req, res) => {
      res.setHeader('Retry-After', '60');
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: 60,
      });
    },
  });
  app.use('/api/v1', apiRateLimiter);

  const rawBinaryUploadParser = express.raw({
    type: 'application/octet-stream',
    limit: '25mb',
  });
  const parseRawBinaryUpload: RequestHandler = (req, res, next) => {
    rawBinaryUploadParser(req, res, (err) => {
      if (!err) {
        next();
        return;
      }
      const status =
        (err as { status?: number; statusCode?: number }).status ?? (err as { statusCode?: number }).statusCode;
      const type = (err as { type?: string }).type;
      if (status === 413 || type === 'entity.too.large') {
        res.status(413).json({
          error: 'Uploaded file exceeds the 25 MB limit.',
          code: 'PAYLOAD_TOO_LARGE',
        });
        return;
      }
      next(err);
    });
  };

  const decodeUploadHeader = (req: Request, headerName: string): string | undefined => {
    const raw = req.header(headerName);
    if (raw === undefined) return undefined;
    try {
      return decodeURIComponent(raw);
    } catch {
      throw new Error(`Invalid URL encoding in ${headerName} header.`);
    }
  };

  const parseOptionalBooleanHeader = (raw: string | undefined, defaultValue: boolean): boolean => {
    if (raw === undefined || raw === '') return defaultValue;
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'false' || normalized === '0') return false;
    if (normalized === 'true' || normalized === '1') return true;
    return defaultValue;
  };

  const apiRoute =
    (handler: (req: Request<Record<string, string>>, res: Response) => Promise<void> | void) =>
    async (req: Request<Record<string, string>>, res: Response): Promise<void> => {
      try {
        await handler(req, res);
      } catch (err) {
        handleApiError(res, err);
      }
    };

  const authedRoute = (
    handler: (req: Request<Record<string, string>>, res: Response, actor: ActorIdentity) => Promise<void> | void,
  ) =>
    apiRoute(async (req, res) => {
      const { actor } = await resolveRequestAuthContext(req, activeAccountSvc, env);
      await handler(req, res, actor);
    });

  const selfServeSignupRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: 'Too many signup requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED',
    },
  });

  const billingRouteRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: 'Too many billing requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED',
    },
  });

  const sendSessionAuthResponse = (
    req: Request,
    res: Response,
    result: {
      rawSessionToken: string;
      user: unknown;
      csrfToken: string;
      sessionId: string;
    },
    statusCode = 200,
  ): void => {
    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(result.rawSessionToken, {
        isSecureContext: isRequestHttps(req, env),
      }),
    );
    res.status(statusCode).json({
      user: result.user,
      csrfToken: result.csrfToken,
      sessionId: result.sessionId,
    });
  };

  const resolveTemplateViewerActor = async (req: Request): Promise<ActorIdentity> => {
    try {
      const ctx = await resolveRequestAuthContext(req, activeAccountSvc, env);
      return ctx.actor;
    } catch (authErr) {
      if (authErr instanceof AuthenticationError && isDevAuthFixturesAllowed(env)) {
        return DEV_FIXTURE_IDENTITIES.customer_alpha;
      }
      throw authErr;
    }
  };

  const formatBootstrapStatus = (
    status: Awaited<ReturnType<typeof activeAccountSvc.getBootstrapStatus>>,
    includeAdminDetails: boolean,
  ) =>
    includeAdminDetails
      ? status
      : {
          isBootstrapped: status.isBootstrapped,
          bootstrapTokenConfigured: status.bootstrapTokenConfigured,
        };

  // 1. System, Database Abstraction & Authentication Status
  app.get(
    '/api/v1/system/status',
    apiRoute(async (req, res) => {
      const bootstrapStatus = await activeAccountSvc.getBootstrapStatus(env);
      const devFixturesEnabled = isDevAuthFixturesAllowed(env);

      let authMode: 'session_cookie' | 'development_fixture_preview' | 'unauthenticated' = 'unauthenticated';
      let activeActor: ActorIdentity | null = null;
      let csrfToken: string | undefined;

      const cookies = parseCookiesHeader(req.header('cookie'));
      const rawSessionToken = cookies[SESSION_COOKIE_NAME];

      if (rawSessionToken) {
        const validated = await activeAccountSvc.validateSessionToken(rawSessionToken);
        if (validated) {
          authMode = 'session_cookie';
          activeActor = validated.actor;
          csrfToken = validated.csrfToken;
        } else {
          res.setHeader('Set-Cookie', serializeClearSessionCookie(isRequestHttps(req, env)));
        }
      } else if (devFixturesEnabled) {
        const fixtureHeader = req.header('x-dev-actor-fixture') || (req.query.actor as string | undefined);
        activeActor = resolveDevelopmentActor(fixtureHeader, env);
        authMode = 'development_fixture_preview';
      }

      const isAdmin = activeActor?.role === 'admin';
      const baseResponse = {
        product: 'RUN APPAREL Tech Pack Studio',
        emailDeliveryMode,
        selfServeSignupEnabled: isSelfServeSignupAllowed(env),
        authenticated: authMode === 'session_cookie',
        authMode,
        csrfToken,
        devAuthFixturesEnabled: devFixturesEnabled,
        bootstrapStatus: formatBootstrapStatus(bootstrapStatus, isAdmin),
        activeActor,
        availableDevFixtures: devFixturesEnabled
          ? Object.entries(DEV_FIXTURE_IDENTITIES).map(([key, val]) => ({
              key,
              ...val,
            }))
          : [],
      };

      if (!isAdmin) {
        res.json(baseResponse);
        return;
      }

      const diag = activeStore.getDiagnostics();
      const configuredInvitationTtlHours = Math.max(
        1,
        Number.parseInt(env.INVITATION_TTL_HOURS || String(DEFAULT_INVITATION_TTL_HOURS), 10) ||
          DEFAULT_INVITATION_TTL_HOURS,
      );
      const configuredSessionTtlHours = Math.max(
        1,
        Number.parseInt(env.SESSION_TTL_HOURS || String(DEFAULT_SESSION_TTL_HOURS), 10) || DEFAULT_SESSION_TTL_HOURS,
      );
      const vectorCraftWasmReady = vectorCraftInstalled(vectorCraftDirectory(env));

      res.json({
        ...baseResponse,
        milestone:
          'Milestone 9 — Secure Customer Submissions, Technical Review, Structured Feedback & Immutable Snapshots',
        templateLibrarySummary: activeStore.getTemplateCatalogSummarySync(),
        persistenceAdapter: diag.driverName,
        databaseFile: path.basename(diag.storageLocation),
        databasePath: diag.storageLocation,
        isProductionDurable: diag.isProductionDurable,
        persistenceTier: diag.persistenceTier,
        dataLossDisclaimer: diag.dataLossDisclaimer,
        r2AssetAdapter: activeR2.driverName,
        emailDeliveryAdapter: activeAccountSvc.emailAdapter.adapterName,
        invitationTtlHours: configuredInvitationTtlHours,
        sessionTtlHours: configuredSessionTtlHours,
        drawingEngine: {
          ...drawingDocumentService.getEngineStatus(),
          vectorCraftWasmRuntimeMounted: vectorCraftWasmReady,
          vectorCraftMountUrl: '/vendor/vectorcraft/index.html?webgl',
        },
        tablesInitialized: diag.tablesInitialized,
        appliedMigrations: diag.appliedMigrations,
      });
    }),
  );

  // ============================================================================
  // AUTHENTICATION, INVITATIONS, SESSIONS, BOOTSTRAP & ACCOUNT RECOVERY ROUTES
  // ============================================================================

  // Inspect current session state
  app.get(
    '/api/v1/auth/session',
    apiRoute(async (req, res) => {
      const bootstrapStatus = await activeAccountSvc.getBootstrapStatus(env);
      const devFixturesEnabled = isDevAuthFixturesAllowed(env);
      const selfServeSignupEnabled = isSelfServeSignupAllowed(env);
      const cookies = parseCookiesHeader(req.header('cookie'));
      const rawSessionToken = cookies[SESSION_COOKIE_NAME];

      if (rawSessionToken) {
        const validated = await activeAccountSvc.validateSessionToken(rawSessionToken);
        if (!validated) {
          res.setHeader('Set-Cookie', serializeClearSessionCookie(isRequestHttps(req, env)));
          res.status(401).json({
            authenticated: false,
            authMode: 'unauthenticated',
            selfServeSignupEnabled,
            devAuthFixturesEnabled: devFixturesEnabled,
            bootstrapStatus: formatBootstrapStatus(bootstrapStatus, false),
            error: 'Session expired, revoked, or account suspended.',
          });
          return;
        }
        const activeSessions = await activeAccountSvc.listActiveSessionsForUser(validated.actor);
        res.json({
          authenticated: true,
          authMode: 'session_cookie',
          selfServeSignupEnabled,
          actor: validated.actor,
          csrfToken: validated.csrfToken,
          activeSessions,
          devAuthFixturesEnabled: devFixturesEnabled,
          bootstrapStatus: formatBootstrapStatus(bootstrapStatus, validated.actor.role === 'admin'),
        });
        return;
      }

      if (devFixturesEnabled) {
        const fixtureHeader = req.header('x-dev-actor-fixture') || (req.query.actor as string | undefined);
        const actor = resolveDevelopmentActor(fixtureHeader, env);
        res.json({
          authenticated: false,
          authMode: 'development_fixture_preview',
          selfServeSignupEnabled,
          actor,
          devAuthFixturesEnabled: true,
          bootstrapStatus: formatBootstrapStatus(bootstrapStatus, actor.role === 'admin'),
        });
        return;
      }

      res.status(401).json({
        authenticated: false,
        authMode: 'unauthenticated',
        selfServeSignupEnabled,
        devAuthFixturesEnabled: false,
        bootstrapStatus: formatBootstrapStatus(bootstrapStatus, false),
      });
    }),
  );

  // Self-Serve 14-Day Free Trial Signup (gated by ALLOW_SELF_SERVE_SIGNUP + per-IP rate limiting)
  app.post(
    '/api/v1/auth/signup',
    selfServeSignupRateLimiter,
    apiRoute(async (req, res) => {
      const { organizationName, brandName, displayName, email, password } = req.body ?? {};
      const cookies = parseCookiesHeader(req.header('cookie'));
      const result = await activeAccountSvc.signupSelfServeTrial(
        {
          organizationName: String(organizationName ?? brandName ?? ''),
          displayName: String(displayName ?? ''),
          email: String(email ?? ''),
          password: String(password ?? ''),
          ipAddress: req.ip || '127.0.0.1',
          userAgent: req.header('user-agent') || 'unknown',
        },
        env,
      );
      if (cookies[SESSION_COOKIE_NAME]) {
        await activeAccountSvc.revokeSessionByRawToken(cookies[SESSION_COOKIE_NAME]);
      }

      sendSessionAuthResponse(req, res, result, 201);
    }),
  );

  // One-Time First-Admin Bootstrap
  app.post(
    '/api/v1/auth/bootstrap-admin',
    apiRoute(async (req, res) => {
      const { bootstrapSecret, email, displayName, password } = req.body ?? {};
      const result = await activeAccountSvc.bootstrapFirstAdmin(
        {
          bootstrapSecret: String(bootstrapSecret ?? ''),
          email: String(email ?? ''),
          displayName: String(displayName ?? ''),
          password: String(password ?? ''),
          ipAddress: req.ip || '127.0.0.1',
          userAgent: req.header('user-agent') || 'unknown',
        },
        env,
      );

      sendSessionAuthResponse(req, res, result, 201);
    }),
  );

  // Password Login (with Session Fixation Rotation)
  app.post(
    '/api/v1/auth/login',
    apiRoute(async (req, res) => {
      const { email, password } = req.body ?? {};
      const cookies = parseCookiesHeader(req.header('cookie'));
      const existingToken = cookies[SESSION_COOKIE_NAME];

      const result = await activeAccountSvc.loginWithPassword({
        email: String(email ?? ''),
        password: String(password ?? ''),
        existingSessionToken: existingToken,
        ipAddress: req.ip || '127.0.0.1',
        userAgent: req.header('user-agent') || 'unknown',
      });

      sendSessionAuthResponse(req, res, result, 200);
    }),
  );

  // Logout & Server Session Invalidation
  app.post(
    '/api/v1/auth/logout',
    apiRoute(async (req, res) => {
      const cookies = parseCookiesHeader(req.header('cookie'));
      const rawSessionToken = cookies[SESSION_COOKIE_NAME];
      if (rawSessionToken) {
        const validated = await activeAccountSvc.validateSessionToken(rawSessionToken);
        if (validated) {
          verifyCsrfAndOrigin({
            method: req.method,
            expectedCsrfToken: validated.csrfToken,
            providedCsrfHeader: req.header('x-csrf-token'),
            originHeader: req.header('origin'),
            hostHeader: req.header('host'),
          });
        }
        await activeAccountSvc.revokeSessionByRawToken(rawSessionToken, validated?.actor);
      }
      res.setHeader('Set-Cookie', serializeClearSessionCookie(isRequestHttps(req, env)));
      res.json({ loggedOut: true });
    }),
  );

  // Inspect Invitation Token (Public read-only metadata check before acceptance)
  app.get(
    '/api/v1/auth/invitations/inspect',
    apiRoute(async (req, res) => {
      const rawToken = String(req.query.token ?? '');
      const invitation = await activeAccountSvc.inspectInvitationByToken(rawToken);
      res.json({ invitation });
    }),
  );

  // Accept Single-Use Invitation & Activate Account
  app.post(
    '/api/v1/auth/invitations/accept',
    apiRoute(async (req, res) => {
      const { token, displayName, password } = req.body ?? {};
      const cookies = parseCookiesHeader(req.header('cookie'));

      const result = await activeAccountSvc.acceptInvitation({
        rawToken: String(token ?? ''),
        displayName: String(displayName ?? ''),
        password: String(password ?? ''),
        ipAddress: req.ip || '127.0.0.1',
        userAgent: req.header('user-agent') || 'unknown',
      });
      if (cookies[SESSION_COOKIE_NAME]) {
        await activeAccountSvc.revokeSessionByRawToken(cookies[SESSION_COOKIE_NAME]);
      }

      sendSessionAuthResponse(req, res, result, 201);
    }),
  );

  // Create Invitation (Admin Only)
  app.post(
    '/api/v1/auth/invitations',
    authedRoute(async (req, res, actor) => {
      if (actor.role === 'admin' && emailDeliveryMode === 'unavailable') {
        res.status(503).json({
          error: 'Invitation email is unavailable. Set up email delivery before inviting someone.',
          code: 'EMAIL_UNAVAILABLE',
        });
        return;
      }
      const { email, role, brandRole, organizationId, organizationName, expiresInHours } = req.body ?? {};
      const requestBaseUrl =
        actor.role === 'admin' ? resolveCanonicalInviteBaseUrl(env.PUBLIC_APP_URL || env.APP_BASE_URL, env) : undefined;
      const result = await activeAccountSvc.createInvitation(actor, {
        email: String(email ?? ''),
        role,
        brandRole,
        organizationId,
        organizationName,
        expiresInHours: expiresInHours !== undefined ? Number(expiresInHours) : undefined,
        inviteBaseUrl: requestBaseUrl,
      });

      res.status(201).json({
        invitation: result.invitation,
        inviteUrl: result.inviteUrl,
        // Only expose rawToken in response when not in production so local testing & preview works seamlessly
        previewInvitationToken: env.NODE_ENV !== 'production' ? result.rawToken : undefined,
      });
    }),
  );

  app.get(
    '/api/v1/auth/customer-workspaces',
    authedRoute(async (_req, res, actor) => {
      if (actor.role !== 'admin') throw new AuthorizationError('Only administrators can browse customer workspaces.');
      const records = await activeStore.driver
        .prepare(
          "SELECT id, name FROM organizations WHERE organization_type = 'customer' AND status = 'active' ORDER BY name, id",
        )
        .all<{ id: string; name: string }>();
      res.json({ workspaces: records });
    }),
  );

  app.get(
    '/api/v1/auth/factory-workspaces',
    authedRoute(async (_req, res, actor) => {
      const workspaces = await activeAccountSvc.listFactoryWorkspacesForActor(actor);
      res.json({ workspaces });
    }),
  );

  // List Invitations (Admin Only)
  app.get(
    '/api/v1/auth/invitations',
    authedRoute(async (_req, res, actor) => {
      const invitations = await activeAccountSvc.listInvitations(actor);
      res.json({ invitations });
    }),
  );

  // Cancel Pending Invitation (Admin Only)
  app.post(
    '/api/v1/auth/invitations/:id/cancel',
    authedRoute(async (req, res, actor) => {
      const invitation = await activeAccountSvc.cancelInvitation(actor, req.params.id);
      res.json({ invitation });
    }),
  );

  // Task 17: Brand-Owner Self-Service Team Management (Strictly Scoped to Own Brand Org & customer role)
  app.get(
    '/api/v1/team/members',
    authedRoute(async (_req, res, actor) => {
      const members = await activeAccountSvc.listOrganizationMembers(actor);
      const activeSeatCount = members.filter((m) => m.status === 'active').length;
      res.json({ members, activeSeatCount });
    }),
  );

  app.patch(
    '/api/v1/team/members/:id/role',
    authedRoute(async (req, res, actor) => {
      const { brandRole } = req.body ?? {};
      const member = await activeAccountSvc.updateBrandMemberRole(actor, req.params.id, String(brandRole ?? ''));
      res.json({ member });
    }),
  );

  app.post(
    '/api/v1/team/members/:id/remove',
    authedRoute(async (req, res, actor) => {
      const member = await activeAccountSvc.removeBrandMember(actor, req.params.id);
      res.json({ member });
    }),
  );

  app.post(
    '/api/v1/team/transfer-ownership',
    authedRoute(async (req, res, actor) => {
      const { targetUserId } = req.body ?? {};
      const result = await activeAccountSvc.transferBrandOwnership(actor, String(targetUserId ?? ''));
      res.json(result);
    }),
  );

  app.get(
    '/api/v1/team/invitations',
    authedRoute(async (_req, res, actor) => {
      const invitations = await activeAccountSvc.listOrganizationInvitations(actor);
      res.json({ invitations });
    }),
  );

  app.post(
    '/api/v1/team/invitations',
    authedRoute(async (req, res, actor) => {
      if (emailDeliveryMode === 'unavailable') {
        res.status(503).json({
          error: 'Invitation email is unavailable. Contact RUN APPAREL support to invite a teammate.',
          code: 'EMAIL_UNAVAILABLE',
        });
        return;
      }
      const { email, role, brandRole, organizationId, expiresInHours } = req.body ?? {};
      const requestBaseUrl = resolveCanonicalInviteBaseUrl(env.PUBLIC_APP_URL || env.APP_BASE_URL, env);
      const result = await activeAccountSvc.createBrandTeamInvitation(actor, {
        email: String(email ?? ''),
        role: role !== undefined ? String(role) : undefined,
        brandRole: brandRole !== undefined ? String(brandRole) : undefined,
        organizationId: organizationId !== undefined ? String(organizationId) : undefined,
        expiresInHours: expiresInHours !== undefined ? Number(expiresInHours) : undefined,
        inviteBaseUrl: requestBaseUrl,
      });
      res.status(201).json({
        invitation: result.invitation,
        inviteUrl: result.inviteUrl,
        previewInvitationToken: env.NODE_ENV !== 'production' ? result.rawToken : undefined,
      });
    }),
  );

  app.post(
    '/api/v1/team/invitations/:id/revoke',
    authedRoute(async (req, res, actor) => {
      const invitation = await activeAccountSvc.revokeBrandTeamInvitation(actor, req.params.id);
      res.json({ invitation });
    }),
  );

  // Workspace Plan & Stripe-Ready Billing Routes
  app.get(
    '/api/v1/billing/summary',
    billingRouteRateLimiter,
    authedRoute(async (_req, res, actor) => {
      const summary = await activeBillingSvc.getBillingSummary(actor);
      res.json({ billing: summary });
    }),
  );

  app.post(
    '/api/v1/billing/checkout',
    billingRouteRateLimiter,
    authedRoute(async (req, res, actor) => {
      const { planTier, billingCycle } = req.body ?? {};
      const requestBaseUrl =
        env.PUBLIC_APP_URL ||
        env.APP_BASE_URL ||
        (req.header('host') ? `${isRequestHttps(req, env) ? 'https' : 'http'}://${req.header('host')}` : undefined);
      const result = await activeBillingSvc.createCheckoutSession(actor, {
        planTier: String(planTier ?? ''),
        billingCycle: billingCycle !== undefined ? String(billingCycle) : undefined,
        returnBaseUrl: requestBaseUrl,
      });
      res.json(result);
    }),
  );

  app.post(
    '/api/v1/billing/portal',
    billingRouteRateLimiter,
    authedRoute(async (req, res, actor) => {
      const requestBaseUrl =
        env.PUBLIC_APP_URL ||
        env.APP_BASE_URL ||
        (req.header('host') ? `${isRequestHttps(req, env) ? 'https' : 'http'}://${req.header('host')}` : undefined);
      const result = await activeBillingSvc.createPortalSession(actor, {
        returnBaseUrl: requestBaseUrl,
      });
      res.json(result);
    }),
  );

  app.post(
    '/api/v1/billing/webhook',
    apiRoute(async (req, res) => {
      const rawBody =
        (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
      const result = await activeBillingSvc.processWebhook(rawBody, req.header('stripe-signature'));
      res.status(200).json(result);
    }),
  );

  // Brand-Owner Factory Partner Invitations (Provisions/Links Factory Workspace & Optional Pre-Share)
  app.post(
    '/api/v1/team/factory-invitations',
    authedRoute(async (req, res, actor) => {
      if (emailDeliveryMode === 'unavailable') {
        res.status(503).json({
          error: 'Invitation email is unavailable. Contact RUN APPAREL support to invite a factory partner.',
          code: 'EMAIL_UNAVAILABLE',
        });
        return;
      }
      const { email, factoryName, factoryOrganizationId, projectId, role, expiresInHours } = req.body ?? {};
      const trimmedProjectId = projectId !== undefined && projectId !== null ? String(projectId).trim() : '';
      let existingProjectSharedIds: string[] | undefined;
      if (trimmedProjectId) {
        const project = await activeStore.getProjectById(actor, trimmedProjectId);
        if (project.organizationId !== actor.organizationId) {
          throw new AuthorizationError('You can only pre-share projects owned by your brand.');
        }
        existingProjectSharedIds = project.sharedWithFactoryOrganizationIds ?? [];
      }

      const result = await activeAccountSvc.createBrandFactoryInvitation(actor, {
        email: String(email ?? ''),
        factoryName: factoryName !== undefined ? String(factoryName) : undefined,
        factoryOrganizationId: factoryOrganizationId !== undefined ? String(factoryOrganizationId) : undefined,
        role: role !== undefined ? String(role) : undefined,
        expiresInHours: expiresInHours !== undefined ? Number(expiresInHours) : undefined,
        inviteBaseUrl: env.PUBLIC_APP_URL || env.APP_BASE_URL,
      });

      let sharedWithFactoryOrganizationIds: string[] | undefined;
      if (trimmedProjectId && existingProjectSharedIds !== undefined) {
        sharedWithFactoryOrganizationIds = await activeStore.setFactorySharing(actor, trimmedProjectId, [
          ...existingProjectSharedIds,
          result.factoryWorkspace.id,
        ]);
      }

      res.status(201).json({
        invitation: result.invitation,
        factoryWorkspace: result.factoryWorkspace,
        inviteUrl: result.inviteUrl,
        sharedWithFactoryOrganizationIds,
        previewInvitationToken: env.NODE_ENV !== 'production' ? result.rawToken : undefined,
      });
    }),
  );

  // Request Single-Use Password Recovery Token
  app.post(
    '/api/v1/auth/recovery/request',
    apiRoute(async (req, res) => {
      if (emailDeliveryMode === 'unavailable') {
        res.status(503).json({
          error: 'Password reset email is unavailable. Contact your workspace administrator for help.',
          code: 'EMAIL_UNAVAILABLE',
        });
        return;
      }
      const { email } = req.body ?? {};
      const result = await activeAccountSvc.requestPasswordRecovery(String(email ?? ''), req.ip || '127.0.0.1');
      res.json({
        accepted: result.accepted,
        message:
          emailDeliveryMode === 'development_outbox'
            ? 'If this account exists, the reset code will appear in the local test inbox.'
            : 'If this account exists, check its inbox for a password reset code.',
        previewRecoveryToken: mayShowTestResetCode(req, env) ? result.devTokenForTestingOnly : undefined,
      });
    }),
  );

  // Reset Password with Single-Use Recovery Token
  app.post(
    '/api/v1/auth/recovery/reset',
    apiRoute(async (req, res) => {
      const { token, newPassword } = req.body ?? {};
      await activeAccountSvc.resetPasswordWithToken({
        rawToken: String(token ?? ''),
        newPassword: String(newPassword ?? ''),
        ipAddress: req.ip || '127.0.0.1',
      });
      res.setHeader('Set-Cookie', serializeClearSessionCookie(isRequestHttps(req, env)));
      res.json({ resetCompleted: true });
    }),
  );

  // List Active Sessions for Current User
  app.get(
    '/api/v1/auth/sessions',
    authedRoute(async (_req, res, actor) => {
      const sessions = await activeAccountSvc.listActiveSessionsForUser(actor);
      res.json({ sessions });
    }),
  );

  // Revoke a Specific Session by ID
  app.post(
    '/api/v1/auth/sessions/:id/revoke',
    authedRoute(async (req, res, actor) => {
      await activeAccountSvc.revokeSessionById(actor, req.params.id);
      res.json({ revoked: true, sessionId: req.params.id });
    }),
  );

  // List User Accounts (Admin Only)
  app.get(
    '/api/v1/auth/users',
    authedRoute(async (_req, res, actor) => {
      const users = await activeAccountSvc.listUsers(actor);
      res.json({ users });
    }),
  );

  // Suspend User Account & Immediately Revoke Active Sessions (Admin Only)
  app.post(
    '/api/v1/auth/users/:id/suspend',
    authedRoute(async (req, res, actor) => {
      const { reason } = req.body ?? {};
      const user = await activeAccountSvc.suspendUserAccount(actor, req.params.id, reason ? String(reason) : undefined);
      res.json({ user });
    }),
  );

  // Reactivate Suspended User Account (Admin Only)
  app.post(
    '/api/v1/auth/users/:id/activate',
    authedRoute(async (req, res, actor) => {
      const user = await activeAccountSvc.reactivateUserAccount(actor, req.params.id);
      res.json({ user });
    }),
  );

  // Inspect Development Email Capture Outbox (Admin + Non-Production Only)
  app.get(
    '/api/v1/auth/dev-outbox',
    authedRoute(async (_req, res, actor) => {
      const messages = await activeAccountSvc.listDevEmailOutbox(actor, env);
      res.json({ messages });
    }),
  );

  // ============================================================================
  // PROJECT WORKSPACE, SUBMISSIONS, ASSETS & BACKUP ROUTES
  // ============================================================================

  // 2. List Projects (with server-side RBAC, search, filter, sort)
  app.get(
    '/api/v1/projects',
    authedRoute(async (req, res, actor) => {
      const filter: ProjectListFilter = {
        searchQuery: (req.query.q as string) || undefined,
        categoryId: ((req.query.category as string) || 'all') as ProjectListFilter['categoryId'],
        lifecycleState: ((req.query.state as string) || 'all_active') as ProjectListFilter['lifecycleState'],
        folder: (req.query.folder as string) || 'all',
        season: (req.query.season as string) || 'all',
        tag: (req.query.tag as string) || 'all',
        onlyFavorites: req.query.favorites === 'true',
        sortBy: ((req.query.sort as string) || 'updated_desc') as ProjectListFilter['sortBy'],
      };
      if (req.query.view === 'summary') {
        const summaryEntries = await activeStore.listProjectSummaries(actor, filter);
        // Batch-fetch the newest submission summary for all returned projects in one query
        // (newest first; empty map with zero queries for factory accounts or empty lists).
        const latestSubmissions = await activeWorkflowSvc.getLatestSubmissionSummariesByProjectIds(
          actor,
          summaryEntries.map((entry) => entry.id),
        );
        const entries: ProjectListEntry[] = summaryEntries.map((entry) => {
          const latest = latestSubmissions.get(entry.id);
          return latest ? { ...entry, latestSubmission: latest } : entry;
        });
        res.json({ projects: entries, actor });
        return;
      }
      const projects = await activeStore.listProjects(actor, filter);
      res.json({ projects, actor });
    }),
  );

  // 3. Get Single Project + Revision Summaries + Submission Summaries + Validation Report
  app.get(
    '/api/v1/projects/:id',
    authedRoute(async (req, res, actor) => {
      const { project, revisions, submissions } = await activeStore.getProjectDetail(actor, req.params.id);
      const validationReport = validateTechPackProject(project);
      res.json({ project, revisions, submissions, validationReport });
    }),
  );

  // 4. Create Project
  app.post(
    '/api/v1/projects',
    authedRoute(async (req, res, actor) => {
      const project = await activeStore.createProject(actor, req.body);
      const validationReport = validateTechPackProject(project);
      res.status(201).json({ project, validationReport });
    }),
  );

  // 5. Update Project (Autosave or Explicit Revision Snapshot)
  app.put(
    '/api/v1/projects/:id',
    authedRoute(async (req, res, actor) => {
      const { project, expectedRevision, expectedUpdatedAt, saveRevisionSnapshot, revisionNotes } = req.body;
      const updated = await activeStore.updateProject(actor, {
        project: { ...project, id: req.params.id },
        expectedRevision,
        expectedUpdatedAt: expectedUpdatedAt ?? project?.updatedAt,
        saveRevisionSnapshot,
        revisionNotes,
      });
      const revisions = await activeStore.listRevisionSummariesForAuthorizedProject(actor, updated);
      const validationReport = validateTechPackProject(updated);
      res.json({ project: updated, revisions, validationReport });
    }),
  );

  app.put(
    '/api/v1/projects/:id/favorite',
    authedRoute(async (req, res, actor) => {
      const { isFavorite } = req.body ?? {};
      if (typeof isFavorite !== 'boolean') {
        res.status(400).json({ error: 'Choose whether to mark this project as a favorite.' });
        return;
      }
      await activeStore.setProjectFavorite(actor, req.params.id, isFavorite);
      res.json({ isFavorite });
    }),
  );

  // 6. Rename Project
  app.post(
    '/api/v1/projects/:id/rename',
    authedRoute(async (req, res, actor) => {
      const { styleCode, styleName } = req.body;
      const updated = await activeStore.renameProject(actor, req.params.id, styleCode, styleName);
      res.json({ project: updated });
    }),
  );

  // 7. Duplicate Project
  app.post(
    '/api/v1/projects/:id/duplicate',
    authedRoute(async (req, res, actor) => {
      const { overrideName } = req.body ?? {};
      const duplicated = await activeStore.duplicateProject(actor, req.params.id, overrideName);
      res.status(201).json({ project: duplicated });
    }),
  );

  // 8. Archive Project
  app.post(
    '/api/v1/projects/:id/archive',
    authedRoute(async (req, res, actor) => {
      const archived = await activeStore.archiveProject(actor, req.params.id);
      res.json({ project: archived });
    }),
  );

  // 9. Restore Archived Project
  app.post(
    '/api/v1/projects/:id/restore',
    authedRoute(async (req, res, actor) => {
      const restored = await activeStore.restoreProject(actor, req.params.id);
      res.json({ project: restored });
    }),
  );

  // 9b. Permanently Delete Unsubmitted Draft Project
  app.delete(
    '/api/v1/projects/:id',
    authedRoute(async (req, res, actor) => {
      const result = await activeStore.deleteDraftProject(actor, req.params.id);
      res.json(result);
    }),
  );

  // 10a. Get Single Full Historical Revision Snapshot On Demand
  app.get(
    '/api/v1/projects/:id/revisions/:revisionId',
    authedRoute(async (req, res, actor) => {
      const revision = await activeStore.getRevisionById(actor, req.params.id, req.params.revisionId);
      res.json({ revision });
    }),
  );

  // 10. Restore Historical Revision
  app.post(
    '/api/v1/projects/:id/revisions/:revisionId/restore',
    authedRoute(async (req, res, actor) => {
      const restored = await activeStore.restoreRevision(actor, req.params.id, req.params.revisionId);
      const revisions = await activeStore.listRevisionSummaries(actor, req.params.id);
      const validationReport = validateTechPackProject(restored);
      res.json({ project: restored, revisions, validationReport });
    }),
  );

  // 10b. Unified Project Version Comparison (draft, revision:<id>, or submission:<id>)
  app.get(
    '/api/v1/projects/:id/compare',
    authedRoute(async (req, res, actor) => {
      const baseRef = typeof req.query.baseRef === 'string' ? req.query.baseRef : '';
      const targetRef = typeof req.query.targetRef === 'string' ? req.query.targetRef : '';
      if (!baseRef || !targetRef) {
        res.status(400).json({
          error: 'Both baseRef and targetRef query parameters are required to compare project versions.',
          code: 'BAD_REQUEST',
        });
        return;
      }
      const comparison = await activeWorkflowSvc.compareProjectVersions(actor, req.params.id, baseRef, targetRef);
      res.json({ comparison });
    }),
  );

  // 11b. Milestone 9 — Create Reliable, Atomic, Idempotent Immutable Submission Snapshot
  app.post(
    '/api/v1/projects/:id/submissions',
    authedRoute(async (req, res, actor) => {
      const created = await activeWorkflowSvc.createSubmission(actor, req.params.id, req.body ?? {});
      const submissions = await activeWorkflowSvc.listProjectSubmissions(actor, req.params.id);
      res.status(created.idempotentReplay ? 200 : 201).json({
        ...created,
        submissions,
      });
    }),
  );

  // 11c. Milestone 9 — List Enriched Submission History for Project
  app.get(
    '/api/v1/projects/:id/submissions',
    authedRoute(async (req, res, actor) => {
      const submissions = await activeWorkflowSvc.listProjectSubmissions(actor, req.params.id);
      res.json({ submissions });
    }),
  );

  // 12a-m9. Milestone 9 — Paginated, Filterable Staff Technical Review Queue
  app.get(
    '/api/v1/review-queue',
    authedRoute(async (req, res, actor) => {
      const queuePage = await activeWorkflowSvc.listStaffReviewQueue(actor, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        state: typeof req.query.state === 'string' ? (req.query.state as never) : 'all',
        organizationId: typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined,
        categoryId: typeof req.query.categoryId === 'string' ? (req.query.categoryId as never) : 'all',
        assignment: typeof req.query.assignment === 'string' ? (req.query.assignment as never) : 'all',
        sortBy: typeof req.query.sortBy === 'string' ? (req.query.sortBy as never) : 'priority_default',
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 25,
      });
      res.json(queuePage);
    }),
  );

  // 12b-compare. Milestone 9 — Deterministic Submission Snapshot Comparison (Registered BEFORE :submissionId!)
  app.get(
    '/api/v1/submissions/compare',
    authedRoute(async (req, res, actor) => {
      const baseId = typeof req.query.baseId === 'string' ? req.query.baseId : '';
      const targetId = typeof req.query.targetId === 'string' ? req.query.targetId : '';
      if (!baseId || !targetId) {
        res.status(400).json({
          error: 'Both baseId and targetId query parameters are required to compare submissions.',
          code: 'BAD_REQUEST',
        });
        return;
      }
      const comparison = await activeWorkflowSvc.compareSubmissions(actor, baseId, targetId);
      res.json({ comparison });
    }),
  );

  // 12b. Inspect Single Immutable Submission Snapshot (Enhanced with Milestone 9 Detail)
  app.get(
    '/api/v1/submissions/:submissionId',
    authedRoute(async (req, res, actor) => {
      const detail = await activeWorkflowSvc.getSubmissionDetail(actor, req.params.submissionId);
      res.json(detail);
    }),
  );

  // 12d. Milestone 9 — Start Technical Review
  app.post(
    '/api/v1/submissions/:submissionId/start-review',
    authedRoute(async (req, res, actor) => {
      const result = await activeWorkflowSvc.startTechnicalReview(actor, req.params.submissionId, req.body ?? {});
      res.json(result);
    }),
  );

  // 12e. Milestone 9 — Assign or Reassign Technical Reviewer
  app.post(
    '/api/v1/submissions/:submissionId/assign',
    authedRoute(async (req, res, actor) => {
      const submission = await activeWorkflowSvc.assignReviewer(actor, req.params.submissionId, req.body ?? {});
      res.json({ submission });
    }),
  );

  // 12f. Milestone 9 — Record Append-Only Technical Review Decision
  app.post(
    '/api/v1/submissions/:submissionId/decisions',
    authedRoute(async (req, res, actor) => {
      const result = await activeWorkflowSvc.recordReviewDecision(actor, req.params.submissionId, req.body ?? {});
      res.status(result.idempotentReplay ? 200 : 201).json(result);
    }),
  );

  // 12g. Milestone 9 — Customer Withdraw Submission (Retains Immutable Audit Trail)
  app.post(
    '/api/v1/submissions/:submissionId/withdraw',
    authedRoute(async (req, res, actor) => {
      const submission = await activeWorkflowSvc.withdrawSubmission(actor, req.params.submissionId, req.body ?? {});
      res.json({ submission });
    }),
  );

  // 12h. Milestone 9 — Staff/Admin Archive Terminal Submission
  app.post(
    '/api/v1/submissions/:submissionId/archive',
    authedRoute(async (req, res, actor) => {
      const submission = await activeWorkflowSvc.archiveSubmission(actor, req.params.submissionId, req.body ?? {});
      res.json({ submission });
    }),
  );

  // 12i. Milestone 9 — Create Structured Technical Feedback (Linked to Entity / Drawing)
  app.post(
    '/api/v1/submissions/:submissionId/feedback',
    authedRoute(async (req, res, actor) => {
      const feedbackItem = await activeWorkflowSvc.createFeedbackItem(actor, req.params.submissionId, req.body ?? {});
      res.status(201).json({ feedbackItem });
    }),
  );

  // 12j. Milestone 9 — Customer Respond to Feedback (Cannot Self-Verify)
  app.post(
    '/api/v1/submissions/:submissionId/feedback/:feedbackId/respond',
    authedRoute(async (req, res, actor) => {
      const feedbackItem = await activeWorkflowSvc.respondToFeedbackItem(
        actor,
        req.params.submissionId,
        req.params.feedbackId,
        req.body ?? {},
      );
      res.json({ feedbackItem });
    }),
  );

  // 12k. Milestone 9 — Staff Verify / Reopen Feedback Item
  app.post(
    '/api/v1/submissions/:submissionId/feedback/:feedbackId/verify',
    authedRoute(async (req, res, actor) => {
      const feedbackItem = await activeWorkflowSvc.verifyFeedbackItem(
        actor,
        req.params.submissionId,
        req.params.feedbackId,
        req.body ?? {},
      );
      res.json({ feedbackItem });
    }),
  );

  // 12l. Milestone 9 — Download Immutable Original Submitted PDF (Private No-Store)
  app.get(
    '/api/v1/submissions/:submissionId/pdf',
    authedRoute(async (req, res, actor) => {
      const result = await activeWorkflowSvc.downloadSubmittedPdf(actor, req.params.submissionId);
      sendSubmissionPdf(req, res, result);
    }),
  );

  app.get(
    '/api/v1/submissions/:submissionId/reading-copy',
    authedRoute(async (req, res, actor) => {
      const result = await activeWorkflowSvc.downloadSubmittedReadingCopy(actor, req.params.submissionId);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json(result);
    }),
  );

  // 12m. Milestone 9 — Generate Separate Technical Review Summary PDF (Never Mutates Original)
  app.get(
    '/api/v1/submissions/:submissionId/review-summary-pdf',
    authedRoute(async (req, res, actor) => {
      const result = await activeWorkflowSvc.generateReviewSummaryPdf(actor, req.params.submissionId);
      sendSubmissionPdf(req, res, result);
    }),
  );

  // 12n. Milestone 9 — Download Immutable Frozen Submission Asset (Private No-Store)
  app.get(
    '/api/v1/submissions/:submissionId/assets/:frozenAssetId/download',
    authedRoute(async (req, res, actor) => {
      const { asset, bytes } = await activeWorkflowSvc.downloadFrozenAsset(
        actor,
        req.params.submissionId,
        req.params.frozenAssetId,
      );
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

      if (req.query.format === 'json') {
        res.json({
          asset,
          contentBase64: Buffer.from(bytes).toString('base64'),
        });
        return;
      }

      res.setHeader('Content-Type', asset.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${asset.sanitizedName || 'attachment'}"`);
      res.setHeader('X-Content-SHA256', asset.sha256Hex);
      res.send(Buffer.from(bytes));
    }),
  );

  // 12o. Milestone 9 — Tenant-Isolated In-App Workflow Notifications
  app.get(
    '/api/v1/notifications',
    authedRoute(async (req, res, actor) => {
      const unreadOnly = req.query.unreadOnly === 'true';
      const limit = req.query.limit ? Number(req.query.limit) : 40;
      if (req.query.before !== undefined && typeof req.query.before !== 'string') {
        throw new Error('Couldn’t find the next alerts. Refresh the list and try again.');
      }
      const result = await activeWorkflowSvc.listNotifications(actor, { unreadOnly, limit, before: req.query.before });
      res.json(result);
    }),
  );

  app.post(
    '/api/v1/notifications/read-all',
    authedRoute(async (_req, res, actor) => {
      res.json(await activeWorkflowSvc.markAllNotificationsRead(actor));
    }),
  );

  app.post(
    '/api/v1/notifications/:notificationId/read',
    authedRoute(async (req, res, actor) => {
      const unreadCount = await activeWorkflowSvc.markNotificationRead(actor, req.params.notificationId);
      res.json({ ok: true, unreadCount });
    }),
  );

  // ============================================================================
  // R2-COMPATIBLE TECHNICAL ASSET STORAGE ROUTES
  // ============================================================================

  // List Project Assets
  app.get(
    '/api/v1/projects/:id/assets',
    authedRoute(async (req, res, actor) => {
      const assets = await activeAssetSvc.listProjectAssets(actor, req.params.id);
      res.json({ assets });
    }),
  );

  // Upload Project Asset
  app.post(
    '/api/v1/projects/:id/assets',
    parseRawBinaryUpload,
    authedRoute(async (req, res, actor) => {
      if (Buffer.isBuffer(req.body)) {
        const fileName = decodeUploadHeader(req, 'x-file-name') ?? '';
        const mimeType = decodeUploadHeader(req, 'x-file-mime-type') ?? '';
        const rawCategory = decodeUploadHeader(req, 'x-asset-category');
        const assetCategory = rawCategory
          ? (rawCategory as Parameters<ProjectAssetStorageService['uploadProjectAsset']>[1]['assetCategory'])
          : undefined;
        const isSubmissionShared = parseOptionalBooleanHeader(decodeUploadHeader(req, 'x-submission-shared'), true);

        const asset = await activeAssetSvc.uploadProjectAsset(actor, {
          projectId: req.params.id,
          fileName,
          mimeType,
          contentBuffer: req.body,
          assetCategory,
          isSubmissionShared,
        });

        res.status(201).json({ asset });
        return;
      }

      const { fileName, mimeType, contentBase64OrUtf8, encoding, assetCategory, isSubmissionShared } = req.body ?? {};

      const asset = await activeAssetSvc.uploadProjectAsset(actor, {
        projectId: req.params.id,
        fileName: String(fileName ?? ''),
        mimeType: String(mimeType ?? ''),
        contentBase64OrUtf8: String(contentBase64OrUtf8 ?? ''),
        encoding: encoding === 'utf8' ? 'utf8' : 'base64',
        assetCategory,
        isSubmissionShared: isSubmissionShared !== undefined ? Boolean(isSubmissionShared) : true,
      });

      res.status(201).json({ asset });
    }),
  );

  // Download Authorized Asset
  app.get(
    '/api/v1/assets/:assetId/download',
    authedRoute(async (req, res, actor) => {
      const { asset, body, safeHeaders } = await activeAssetSvc.downloadProjectAsset(actor, req.params.assetId);
      for (const [headerName, headerVal] of Object.entries(safeHeaders)) {
        res.setHeader(headerName, headerVal);
      }
      if (req.query.format === 'json') {
        res.setHeader('Content-Type', 'application/json');
        const bytes = Buffer.from(body);
        let contentUtf8: string | undefined;
        if (asset.mimeType === 'text/csv') {
          try {
            contentUtf8 = decodeSpreadsheetText(bytes);
          } catch {
            // Older attachments may have an unlabelled encoding. The original bytes are still downloadable.
          }
        } else if (
          asset.mimeType.startsWith('text/') ||
          asset.mimeType === 'image/svg+xml' ||
          asset.mimeType === 'application/json'
        ) {
          contentUtf8 = bytes.toString('utf8');
        }
        res.json({
          asset,
          contentBase64: bytes.toString('base64'),
          contentUtf8,
        });
        return;
      }
      res.send(Buffer.from(body));
    }),
  );

  // Delete Project Asset
  app.delete(
    '/api/v1/projects/:id/assets/:assetId',
    authedRoute(async (req, res, actor) => {
      const deleted = await activeAssetSvc.deleteProjectAsset(actor, req.params.id, req.params.assetId);
      res.json({
        deleted: true,
        assetId: req.params.assetId,
        ...(deleted.scrubbedProject
          ? { project: deleted.scrubbedProject, projectUpdatedAt: deleted.projectUpdatedAt }
          : {}),
      });
    }),
  );

  // 13. Export Portable Project Archive (.runpack.json)
  app.get(
    '/api/v1/projects/:id/backup',
    authedRoute(async (req, res, actor) => {
      const project = await activeStore.getProjectById(actor, req.params.id);
      const revisions = await activeStore.listRevisions(actor, req.params.id);
      const archive = backupRestoreService.createPortableArchive(actor, project, revisions);
      await activeStore.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'project.backup_exported',
        targetProjectId: project.id,
        summary: `Exported portable backup archive for ${project.style.styleCode}`,
        metadata: { checksum: archive.checksumSha256Hex },
      });
      res.json({ archive });
    }),
  );

  // 14. Import Portable Project Archive (.runpack.json)
  app.post(
    '/api/v1/projects/import-backup',
    authedRoute(async (req, res, actor) => {
      const { rawArchiveJson } = req.body;
      const verifiedArchive = backupRestoreService.parseAndVerifyArchive(
        typeof rawArchiveJson === 'string' ? rawArchiveJson : JSON.stringify(rawArchiveJson),
      );
      const importedProject = await activeStore.importPortableProject(actor, verifiedArchive.project);
      res.status(201).json({ project: importedProject });
    }),
  );

  // 15. List Audit Events
  app.get(
    '/api/v1/audit-events',
    authedRoute(async (req, res, actor) => {
      const { projectId, search, before } = req.query;
      if (
        (projectId !== undefined && typeof projectId !== 'string') ||
        (before !== undefined && typeof before !== 'string') ||
        (search !== undefined && (typeof search !== 'string' || search.length > 160))
      ) {
        throw new Error('Check your search and try again.');
      }
      const requestedLimit = Number(req.query.limit ?? 100);
      const limit = Number.isSafeInteger(requestedLimit) ? Math.max(1, Math.min(100, requestedLimit)) : 100;
      res.json(await activeStore.listEventPage(actor, { projectId: projectId || undefined, search, before, limit }));
    }),
  );

  // 16. Development SQLite Snapshot & Isolated Recovery Verification (Admin Only)
  app.post(
    '/api/v1/system/dev-backup',
    authedRoute(async (req, res, actor) => {
      if (actor.role !== 'admin') {
        throw new AuthorizationError('Only administrators may trigger system development backups.');
      }
      const label = String(req.body?.label ?? 'admin-checkpoint');
      const backupResult = await activeDevBackup.createConsistentDevelopmentBackupAsync(label);
      const restoreReport = await activeDevBackup.verifyIsolatedRestoreAsync(backupResult.sqliteSnapshotPath);
      await activeStore.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'system.dev_backup_created',
        summary: `Created verified development SQLite backup (${backupResult.manifest.sqliteSnapshotSha256Hex.slice(0, 12)})`,
        metadata: {
          sha256: backupResult.manifest.sqliteSnapshotSha256Hex,
          projectsCount: backupResult.manifest.counts.projects,
          isolatedRestoreOk: restoreReport.sqliteIntegrityCheck === 'ok',
        },
      });
      res.status(201).json({
        manifest: backupResult.manifest,
        isolatedRestoreVerification: restoreReport,
      });
    }),
  );

  // Automatic backups (gap list item 11): staff and admins see them; admins can start one.
  app.get(
    '/api/v1/system/backups',
    authedRoute(async (_req, res, actor) => {
      if (actor.role !== 'admin' && actor.role !== 'staff') {
        throw new AuthorizationError('Only RUN APPAREL staff can see the studio backups.');
      }
      if (!activeAutoBackup) {
        res.json({ enabled: false, backups: [] });
        return;
      }
      const backups = await activeAutoBackup.listAsync();
      res.json({
        enabled: true,
        directory: activeAutoBackup.directory,
        due: activeAutoBackup.isDueFromSummaries(backups),
        backups,
      });
    }),
  );

  app.post(
    '/api/v1/system/backups',
    authedRoute(async (_req, res, actor) => {
      if (actor.role !== 'admin') {
        throw new AuthorizationError('Only administrators can start a backup.');
      }
      if (!activeAutoBackup) {
        res.status(409).json({ error: 'Automatic backups are switched off for this studio.' });
        return;
      }
      const manifest = await activeAutoBackup.runBackup('manual');
      await activeStore.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'system.dev_backup_created',
        summary: `Backup ${manifest.folderName}: restore test ${manifest.restoreCheck.passed ? 'passed' : 'failed'}`,
        metadata: {
          folder: manifest.folderName,
          passed: manifest.restoreCheck.passed,
          projectsCount: manifest.restoreCheck.counts.projects,
        },
      });
      res.status(201).json({
        folderName: manifest.folderName,
        passed: manifest.restoreCheck.passed,
        problems: manifest.restoreCheck.problems,
      });
    }),
  );

  // ============================================================================
  // MILESTONE 6: PRODUCT TEMPLATE LIBRARY, INSTANTIATION & GOVERNANCE ROUTES
  // ============================================================================

  // List Product Templates (Customer / public catalog viewer sees only published; Staff/Admin can filter all states)
  app.get(
    '/api/v1/templates',
    apiRoute(async (req, res) => {
      const actor = await resolveTemplateViewerActor(req);
      const filter: TemplateListFilter = {
        search: (req.query.q as string) || undefined,
        familyId: ((req.query.family as string) || 'all') as TemplateListFilter['familyId'],
        categoryId: ((req.query.category as string) || 'all') as TemplateListFilter['categoryId'],
        productType: (req.query.productType as string) || undefined,
        tag: (req.query.tag as string) || undefined,
        lifecycleState: ((req.query.state as string) || 'all') as TemplateListFilter['lifecycleState'],
      };
      const catalog =
        req.query.format === 'summary'
          ? await activeStore.listTemplateSummaries(actor, filter)
          : await activeStore.listTemplates(actor, filter);
      res.json({ templates: catalog, summary: activeStore.getTemplateCatalogSummarySync() });
    }),
  );

  // Get Single Template Blueprint + Version History + 5-Pillar Validation Report
  app.get(
    '/api/v1/templates/:id',
    apiRoute(async (req, res) => {
      const actor = await resolveTemplateViewerActor(req);
      const result = await activeStore.getTemplateById(actor, req.params.id);
      res.json(result);
    }),
  );

  // Create Master Template Draft or Duplicate Existing Template (Staff / Admin Only)
  app.post(
    '/api/v1/templates',
    authedRoute(async (req, res, actor) => {
      const input: CreateTemplateDraftInput = req.body ?? {};
      const template = await activeStore.createTemplateDraft(actor, input);
      res.status(201).json({ template });
    }),
  );

  // Update Master Template Draft or Branch New Draft Version (Staff / Admin Only)
  app.put(
    '/api/v1/templates/:id',
    authedRoute(async (req, res, actor) => {
      const input: UpdateTemplateDraftInput = req.body ?? {};
      const template = await activeStore.updateTemplateDraft(actor, req.params.id, input);
      res.json({ template });
    }),
  );

  // Submit Master Template Draft for Publication Review (Staff / Admin Only)
  app.post(
    '/api/v1/templates/:id/submit-review',
    authedRoute(async (req, res, actor) => {
      const { reviewNotes } = req.body ?? {};
      const template = await activeStore.submitTemplateForReview(
        actor,
        req.params.id,
        reviewNotes ? String(reviewNotes) : undefined,
      );
      res.json({ template });
    }),
  );

  // Publish Master Template Version (Admin Only)
  app.post(
    '/api/v1/templates/:id/publish',
    authedRoute(async (req, res, actor) => {
      const { changeSummary } = req.body ?? {};
      const result = await activeStore.publishTemplate(
        actor,
        req.params.id,
        changeSummary ? String(changeSummary) : undefined,
      );
      res.json(result);
    }),
  );

  // Unpublish Master Template (Admin Only)
  app.post(
    '/api/v1/templates/:id/unpublish',
    authedRoute(async (req, res, actor) => {
      const { reason } = req.body ?? {};
      const template = await activeStore.unpublishTemplate(actor, req.params.id, reason ? String(reason) : undefined);
      res.json({ template });
    }),
  );

  // Archive Master Template (Admin Only)
  app.post(
    '/api/v1/templates/:id/archive',
    authedRoute(async (req, res, actor) => {
      const { reason } = req.body ?? {};
      const template = await activeStore.archiveTemplate(actor, req.params.id, reason ? String(reason) : undefined);
      res.json({ template });
    }),
  );

  // Deprecate Master Template (Admin Only)
  app.post(
    '/api/v1/templates/:id/deprecate',
    authedRoute(async (req, res, actor) => {
      const { reason } = req.body ?? {};
      const template = await activeStore.deprecateTemplate(actor, req.params.id, reason ? String(reason) : undefined);
      res.json({ template });
    }),
  );

  // Instantiate Project from Template Blueprint
  app.post(
    '/api/v1/templates/:id/instantiate',
    authedRoute(async (req, res, actor) => {
      const body: Omit<InstantiateProjectFromTemplateInput, 'templateId'> = req.body ?? {};
      const project = await activeStore.instantiateProjectFromTemplate(actor, {
        ...body,
        templateId: req.params.id,
      });
      const validationReport = validateTechPackProject(project);
      res.status(201).json({ project, validationReport });
    }),
  );

  // Preview Non-Destructive Project Template Version Migration Diff
  app.get(
    '/api/v1/projects/:id/template-migration-preview',
    authedRoute(async (req, res, actor) => {
      const targetTemplateId = (req.query.targetTemplateId as string) || undefined;
      const diff = await activeStore.previewProjectTemplateMigration(actor, req.params.id, targetTemplateId);
      res.json({ diff });
    }),
  );

  // Apply Non-Destructive Project Template Version Migration (Requires User Confirmation)
  app.post(
    '/api/v1/projects/:id/template-migration',
    authedRoute(async (req, res, actor) => {
      const { targetTemplateId, userConfirmedMigration } = req.body ?? {};
      const { project, diff } = await activeStore.migrateProjectToTemplateVersion(
        actor,
        req.params.id,
        String(targetTemplateId ?? ''),
        Boolean(userConfirmedMigration),
      );
      const revisions = await activeStore.listRevisionSummaries(actor, req.params.id);
      const validationReport = validateTechPackProject(project);
      res.json({ project, diff, revisions, validationReport });
    }),
  );

  // ============================================================================
  // MILESTONE 7: DOCUMENT IMPORT STUDIO, TEXT RECOGNITION, MAPPING & RECONCILIATION
  // ============================================================================

  // Format Capability Matrix
  app.get('/api/v1/imports/capability-matrix', async (_req, res) => {
    res.json({
      capabilityMatrix: IMPORT_FORMAT_CAPABILITY_MATRIX,
      scanRecognition: await getScanRecognitionAvailability(),
    });
  });

  // List Saved Organization Mapping Profiles
  app.get(
    '/api/v1/imports/mapping-profiles',
    authedRoute(async (req, res, actor) => {
      const domainRaw = (req.query.targetDomain as string) || undefined;
      const targetDomain = domainRaw ? ImportTargetDomainSchema.parse(domainRaw) : undefined;
      const profiles = await activeStore.listSavedMappingProfiles(actor, targetDomain);
      res.json({ profiles });
    }),
  );

  // Save or Update Organization Mapping Profile
  app.post(
    '/api/v1/imports/mapping-profiles',
    authedRoute(async (req, res, actor) => {
      const { id, name, description, targetDomain, config } = req.body ?? {};
      const profile = await activeStore.saveMappingProfile(actor, {
        id: id ? String(id) : undefined,
        name: String(name ?? ''),
        description: description ? String(description) : '',
        targetDomain: ImportTargetDomainSchema.parse(targetDomain),
        config: ImportMappingConfigurationSchema.parse(config),
      });
      res.status(201).json({ profile });
    }),
  );

  // Delete Organization Mapping Profile
  app.delete(
    '/api/v1/imports/mapping-profiles/:profileId',
    authedRoute(async (req, res, actor) => {
      await activeStore.deleteMappingProfile(actor, req.params.profileId);
      res.json({ deleted: true, profileId: req.params.profileId });
    }),
  );

  // Inspect an uploaded spreadsheet/document during onboarding to prefill draft pack identity
  app.post(
    '/api/v1/imports/inspect-onboarding',
    parseRawBinaryUpload,
    authedRoute(async (req, res, actor) => {
      if (actor.role === 'factory') {
        throw new AuthorizationError('Factory users cannot create new tech packs from imports.');
      }
      const isBinary = Buffer.isBuffer(req.body);
      let fileName = '';
      let mimeType = '';
      let rawBuffer: Buffer;
      if (isBinary) {
        fileName = decodeUploadHeader(req, 'x-file-name') ?? '';
        mimeType = decodeUploadHeader(req, 'x-file-mime-type') ?? '';
        rawBuffer = req.body;
      } else {
        const { fileName: bodyFileName, mimeType: bodyMimeType, contentBase64OrUtf8, encoding } = req.body ?? {};
        fileName = String(bodyFileName ?? '');
        mimeType = String(bodyMimeType ?? '');
        const enc = encoding === 'utf8' ? 'utf8' : 'base64';
        rawBuffer =
          enc === 'utf8'
            ? Buffer.from(String(contentBase64OrUtf8 ?? ''), 'utf8')
            : Buffer.from(String(contentBase64OrUtf8 ?? ''), 'base64');
      }
      if (rawBuffer.byteLength > MAX_IMPORT_FILE_BYTES) {
        throw new Error(`Uploaded file exceeds the ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB limit.`);
      }
      const parsedDoc = await parseUploadedDocumentBuffer({
        importSessionId: `onboard_${Date.now()}`,
        projectId: 'onboarding_draft',
        sourceAssetId: 'onboarding_draft',
        fileName,
        mimeType,
        buffer: rawBuffer,
      });
      const inspection = inspectOnboardingImportDocument(parsedDoc);
      res.json({ inspection });
    }),
  );

  // Upload & Parse Source Document for Import Session
  app.post(
    '/api/v1/projects/:id/imports/upload-and-parse',
    parseRawBinaryUpload,
    authedRoute(async (req, res, actor) => {
      const projectId = req.params.id;
      const project = await activeStore.getProjectById(actor, projectId);
      if (!identityAccessService.canUploadProjectAsset(actor, project)) {
        throw new AuthorizationError('You do not have permission to import documents into this project.');
      }
      const isBinary = Buffer.isBuffer(req.body);
      let fileName = '';
      let mimeType = '';
      let rawBuffer: Buffer;
      let headerRowIndex: number | undefined;
      let assetCategory: Parameters<ProjectAssetStorageService['uploadProjectAsset']>[1]['assetCategory'];
      let enc: 'utf8' | 'base64' = 'base64';
      let contentBase64OrUtf8 = '';
      let defaultMeasurementUnit: unknown;

      if (isBinary) {
        fileName = decodeUploadHeader(req, 'x-file-name') ?? '';
        mimeType = decodeUploadHeader(req, 'x-file-mime-type') ?? '';
        rawBuffer = req.body;
        const rawHeaderRow = decodeUploadHeader(req, 'x-header-row-index');
        if (rawHeaderRow !== undefined && rawHeaderRow !== '') {
          const parsedRow = Number(rawHeaderRow);
          if (Number.isFinite(parsedRow)) {
            headerRowIndex = parsedRow;
          }
        }
        const rawCategory = decodeUploadHeader(req, 'x-asset-category');
        if (rawCategory) {
          assetCategory = rawCategory as Parameters<
            ProjectAssetStorageService['uploadProjectAsset']
          >[1]['assetCategory'];
        }
        defaultMeasurementUnit = decodeUploadHeader(req, 'x-default-measurement-unit');
      } else {
        const body = req.body ?? {};
        fileName = String(body.fileName ?? '');
        mimeType = String(body.mimeType ?? '');
        contentBase64OrUtf8 = String(body.contentBase64OrUtf8 ?? '');
        enc = body.encoding === 'utf8' ? 'utf8' : 'base64';
        rawBuffer =
          enc === 'utf8' ? Buffer.from(contentBase64OrUtf8, 'utf8') : Buffer.from(contentBase64OrUtf8, 'base64');
        headerRowIndex =
          typeof body.headerRowIndex === 'number' && Number.isFinite(body.headerRowIndex)
            ? body.headerRowIndex
            : undefined;
        assetCategory = body.assetCategory;
        defaultMeasurementUnit = body.defaultMeasurementUnit;
      }
      const parsedDefaultUnit = MeasurementUnitSchema.safeParse(defaultMeasurementUnit);

      // Read the file before creating an attachment for the submission picker.
      const importSessionId = `impsess_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const parsedDoc = await parseUploadedDocumentBuffer({
        importSessionId,
        projectId,
        sourceAssetId: importSessionId,
        fileName,
        mimeType,
        buffer: rawBuffer,
        headerRowIndex,
      });

      const resolvedCategory =
        assetCategory ??
        (parsedDoc.detectedFormat === 'svg'
          ? 'technical_drawing'
          : parsedDoc.detectedFormat === 'raster_image'
            ? 'reference_image'
            : parsedDoc.detectedFormat === 'cad_reference_only'
              ? 'pattern_cad'
              : 'specification_doc');

      const asset = await activeAssetSvc.uploadProjectAsset(
        actor,
        isBinary
          ? {
              projectId,
              fileName,
              mimeType: parsedDoc.mimeType,
              contentBuffer: rawBuffer,
              assetCategory: resolvedCategory,
              isSubmissionShared: true,
            }
          : {
              projectId,
              fileName,
              mimeType: parsedDoc.mimeType,
              contentBase64OrUtf8,
              encoding: enc,
              assetCategory: resolvedCategory,
              isSubmissionShared: true,
            },
      );

      const saved = await activeStore.saveImportSession(
        actor,
        projectId,
        { ...parsedDoc, sourceAssetId: asset.id },
        { defaultMeasurementUnit: parsedDefaultUnit.success ? parsedDefaultUnit.data : null },
      );
      res.status(201).json({
        asset,
        parsedDoc: saved.parsedDoc,
        suggestedMapping: saved.suggestedMapping,
        suggestedBatchMappings: saved.suggestedBatchMappings,
        previouslyImportedSameFileCount: saved.previouslyImportedSameFileCount,
        previouslyImportedSheetNames: saved.previouslyImportedSheetNames,
      });
    }),
  );

  // List Project Import Job History
  app.get(
    '/api/v1/projects/:id/imports/history',
    authedRoute(async (req, res, actor) => {
      const history = await activeStore.listImportHistoryForProject(actor, req.params.id);
      res.json({ history });
    }),
  );

  // Get Single Import Session
  app.get(
    '/api/v1/projects/:id/imports/:sessionId',
    authedRoute(async (req, res, actor) => {
      const { parsedDoc, latestPreviewPlan, latestBatchPreviewPlan, status } = await activeStore.getImportSession(
        actor,
        req.params.id,
        req.params.sessionId,
      );
      res.json({ parsedDoc, latestPreviewPlan, latestBatchPreviewPlan, status });
    }),
  );

  app.get(
    '/api/v1/projects/:id/imports/:sessionId/mapping-suggestion',
    authedRoute(async (req, res, actor) => {
      const [session, project] = await Promise.all([
        activeStore.getImportSession(actor, req.params.id, req.params.sessionId),
        activeStore.getProjectById(actor, req.params.id),
      ]);
      const sheet = session.parsedDoc.sheets.find((sheet) => sheet.sheetId === req.query.sheetId);
      if (!sheet) throw new NotFoundError('Choose a sheet from the current file.');
      const targetDomain = req.query.targetDomain ? ImportTargetDomainSchema.parse(req.query.targetDomain) : undefined;
      res.json({ suggestedMapping: proposeColumnMappings({ sheet, project, targetDomain }) });
    }),
  );

  app.post(
    '/api/v1/projects/:id/imports/:sessionId/header-row',
    authedRoute(async (req, res, actor) => {
      const { id: projectId, sessionId } = req.params;
      const [session, project] = await Promise.all([
        activeStore.getImportSession(actor, projectId, sessionId),
        activeStore.getProjectById(actor, projectId),
      ]);
      if (!identityAccessService.canMutateProject(actor, project)) {
        throw new AuthorizationError('You do not have permission to change how this file is read.');
      }
      const { sheetId, rowNumber, targetDomain } = req.body ?? {};
      const original = session.parsedDoc;
      if (original.detectedFormat !== 'csv' && original.detectedFormat !== 'xlsx') {
        throw new Error('Choose an Excel or CSV sheet to change the row with column names.');
      }
      const previous = original.sheets.find((sheet) => sheet.sheetId === sheetId);
      if (!previous) throw new NotFoundError('Choose a sheet from the current file.');
      if (
        !Number.isSafeInteger(rowNumber) ||
        rowNumber < 1 ||
        (previous.sourceRowCount !== undefined && rowNumber > previous.sourceRowCount)
      ) {
        throw new Error('Enter the number of a row in this sheet.');
      }
      const domain = targetDomain ? ImportTargetDomainSchema.parse(targetDomain) : undefined;
      const { body } = await activeAssetSvc.downloadProjectAsset(actor, original.sourceAssetId);
      const headerRowsBySheet = new Map(original.sheets.map((sheet) => [sheet.sheetId, sheet.detectedHeaderRowIndex]));
      headerRowsBySheet.set(previous.sheetId, rowNumber - 1);
      const reparsed = await parseUploadedDocumentBuffer({
        importSessionId: sessionId,
        projectId,
        sourceAssetId: original.sourceAssetId,
        fileName: original.fileName,
        mimeType: original.mimeType,
        buffer: Buffer.from(body),
        headerRowsBySheet,
      });
      const sheet = reparsed.sheets.find((candidate) => candidate.sheetId === sheetId);
      if (reparsed.sha256Hex !== original.sha256Hex) {
        throw new OptimisticConcurrencyError('The attached file changed. Choose the correct file and try again.');
      }
      if (!sheet || sheet.detectedHeaderRowIndex !== rowNumber - 1 || !sheet.sourceRowCount || !sheet.headers.length) {
        throw new Error('Enter the number of a row in this sheet.');
      }
      const parsedDoc = await activeStore.updateImportSessionParsedDoc(
        actor,
        projectId,
        sessionId,
        reparsed,
        session.parsedDocumentJson,
      );
      res.json({ parsedDoc, suggestedMapping: proposeColumnMappings({ sheet, project, targetDomain: domain }) });
    }),
  );

  // Run text recognition or apply a user correction on an import session
  app.post(
    '/api/v1/projects/:id/imports/:sessionId/ocr',
    authedRoute(async (req, res, actor) => {
      const { sourcePageOrRegion, manualOverrideText, pageNumber = 1 } = req.body ?? {};
      const session = await activeStore.getImportSession(actor, req.params.id, req.params.sessionId);
      const project = await activeStore.getProjectById(actor, req.params.id);
      if (!identityAccessService.canMutateProject(actor, project)) {
        throw new AuthorizationError('You do not have permission to update this import session.');
      }

      const { body } = await activeAssetSvc.downloadProjectAsset(actor, session.parsedDoc.sourceAssetId);
      const pageLimit =
        session.parsedDoc.mimeType === 'application/pdf' ? Math.max(1, session.parsedDoc.pdfPages.length) : 1;
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > pageLimit) {
        throw new Error('Choose a page within the uploaded document.');
      }
      const isPdf = session.parsedDoc.mimeType === 'application/pdf';
      if (!isPdf && !['image/png', 'image/jpeg', 'image/webp'].includes(session.parsedDoc.mimeType)) {
        throw new Error('Choose a PDF or chart image to read or paste text for.');
      }
      const { ocrResult, extractedSheet } = await executeNonAiOcr({
        buffer: Buffer.from(body),
        mimeType: session.parsedDoc.mimeType,
        pageNumber,
        sourcePageOrRegion: sourcePageOrRegion ? String(sourcePageOrRegion).slice(0, 120) : undefined,
        manualOverrideText: typeof manualOverrideText === 'string' ? manualOverrideText : undefined,
      });

      const scanSheetId = isPdf ? `ocr_extracted_page_${pageNumber}` : 'ocr_extracted_sheet_1';
      const previousScanPage = session.parsedDoc.ocrResult?.sourcePageOrRegion;
      const updatedSheets = session.parsedDoc.sheets.filter(
        (sheet) =>
          sheet.sheetId !== scanSheetId &&
          !(isPdf && sheet.sheetId === 'ocr_extracted_sheet_1' && previousScanPage === `Page ${pageNumber}`),
      );
      if (extractedSheet) {
        updatedSheets.unshift(extractedSheet);
      }

      const updatedDoc = await activeStore.updateImportSessionParsedDoc(
        actor,
        req.params.id,
        req.params.sessionId,
        {
          ...session.parsedDoc,
          ocrResult,
          sheets: updatedSheets,
        },
        session.parsedDocumentJson,
      );

      await activeStore.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'import.ocr_executed',
        targetProjectId: req.params.id,
        summary: `Ran text recognition on "${session.parsedDoc.fileName}" (${ocrResult.lines.length} lines)`,
        metadata: {
          importSessionId: req.params.sessionId,
          overallConfidencePct: ocrResult.overallConfidencePct,
          lineCount: ocrResult.lines.length,
          manualCorrectionApplied: typeof manualOverrideText === 'string',
        },
      });

      const suggestedMapping = extractedSheet ? proposeColumnMappings({ sheet: extractedSheet, project }) : undefined;

      res.json({ parsedDoc: updatedDoc, ocrResult, suggestedMapping });
    }),
  );

  // Generate Dry-Run Import Reconciliation Preview Plan
  app.post(
    '/api/v1/projects/:id/imports/:sessionId/preview',
    authedRoute(async (req, res, actor) => {
      const mappingConfig = ImportMappingConfigurationSchema.parse(req.body?.mappingConfig ?? req.body);
      const previewPlan = await activeStore.generateAndSaveImportPreview(
        actor,
        req.params.id,
        req.params.sessionId,
        mappingConfig,
      );
      res.json({ previewPlan });
    }),
  );

  // Commit Approved Import Plan Transactionally
  app.post(
    '/api/v1/projects/:id/imports/:sessionId/commit',
    authedRoute(async (req, res, actor) => {
      const commitReq = ImportCommitRequestSchema.parse(req.body ?? {});
      const result = await activeStore.commitImportPlanTransactionally(
        actor,
        req.params.id,
        req.params.sessionId,
        commitReq,
      );
      const revisions = await activeStore.listRevisionSummaries(actor, req.params.id);
      const validationReport = validateTechPackProject(result.project);
      res.json({
        ...result,
        revisions,
        validationReport,
      });
    }),
  );

  // Generate Dry-Run Multi-Sheet Batch Import Preview Plan
  app.post(
    '/api/v1/projects/:id/imports/:sessionId/batch-preview',
    authedRoute(async (req, res, actor) => {
      const { sheetMappings } = BatchImportPreviewRequestSchema.parse(req.body ?? {});
      const batchPreviewPlan = await activeStore.generateAndSaveBatchImportPreview(
        actor,
        req.params.id,
        req.params.sessionId,
        sheetMappings,
      );
      res.json({ batchPreviewPlan });
    }),
  );

  // Commit Approved Multi-Sheet Batch Import Plan Transactionally
  app.post(
    '/api/v1/projects/:id/imports/:sessionId/batch-commit',
    authedRoute(async (req, res, actor) => {
      const commitReq = BatchImportCommitRequestSchema.parse(req.body ?? {});
      const result = await activeStore.commitBatchImportPlanTransactionally(
        actor,
        req.params.id,
        req.params.sessionId,
        commitReq,
      );
      const revisions = await activeStore.listRevisions(actor, req.params.id);
      const validationReport = validateTechPackProject(result.project);
      res.json({
        ...result,
        revisions,
        validationReport,
      });
    }),
  );

  // Non-Overwriting Portable Project Archive Clone Import (.runpack.json)
  app.post(
    '/api/v1/projects/import-backup-clone',
    authedRoute(async (req, res, actor) => {
      const { rawArchiveJson, customStyleCode, customStyleName } = req.body ?? {};
      const result = await activeStore.importPortableArchiveAsNewProject(actor, {
        rawArchiveJson: typeof rawArchiveJson === 'string' ? rawArchiveJson : JSON.stringify(rawArchiveJson),
        customStyleCode: customStyleCode ? String(customStyleCode) : undefined,
        customStyleName: customStyleName ? String(customStyleName) : undefined,
      });
      const validationReport = validateTechPackProject(result.project);
      res.status(201).json({ ...result, validationReport });
    }),
  );

  // ============================================================================
  // MILESTONE 8: FACTORY-GRADE PDF TECH-PACK PUBLISHING ENGINE ROUTES
  // ============================================================================

  // Get Project PDF Configuration
  // Factory accounts (gap list item 9): staff share a submitted pack; factories add comments.
  app.put(
    '/api/v1/projects/:id/factory-sharing',
    authedRoute(async (req, res, actor) => {
      const ids = Array.isArray(req.body?.organizationIds) ? req.body.organizationIds.map(String).slice(0, 50) : [];
      res.json({ sharedWithFactoryOrganizationIds: await activeStore.setFactorySharing(actor, req.params.id, ids) });
    }),
  );

  // Expiring Guest Share Links (Brand owners/editors, staff, admin; read-only for viewers)
  app.get(
    '/api/v1/projects/:id/guest-links',
    authedRoute(async (req, res, actor) => {
      const links = await activeStore.listProjectGuestLinks(actor, req.params.id);
      res.json({ links });
    }),
  );

  app.post(
    '/api/v1/projects/:id/guest-links',
    authedRoute(async (req, res, actor) => {
      const { label, expiresInDays, passcode, allowComments } = req.body ?? {};
      const requestBaseUrl =
        env.PUBLIC_APP_URL ||
        env.APP_BASE_URL ||
        (req.header('host') ? `${isRequestHttps(req, env) ? 'https' : 'http'}://${req.header('host')}` : undefined);
      const created = await activeStore.createProjectGuestLink(actor, req.params.id, {
        label: String(label ?? ''),
        expiresInDays: expiresInDays !== undefined ? Number(expiresInDays) : undefined,
        passcode: passcode !== undefined ? String(passcode) : undefined,
        allowComments: allowComments !== undefined ? Boolean(allowComments) : undefined,
        baseUrl: requestBaseUrl,
      });
      res.status(201).json(created);
    }),
  );

  app.delete(
    '/api/v1/projects/:id/guest-links/:linkId',
    authedRoute(async (req, res, actor) => {
      const link = await activeStore.revokeProjectGuestLink(actor, req.params.id, req.params.linkId);
      res.json({ link, revoked: true });
    }),
  );

  // Token-scoped unauthenticated guest share read & comment endpoints
  app.get(
    '/api/v1/guest-links/:token',
    apiRoute(async (req, res) => {
      const passcodeHeader = req.header('x-guest-passcode');
      if (passcodeHeader) {
        activeAccountSvc.checkGuestLinkRateLimit(`${req.ip || 'local'}:${req.params.token.slice(0, 12)}`);
      }
      const result = await activeStore.inspectGuestShareLink(req.params.token, passcodeHeader ?? undefined);
      res.json(result);
    }),
  );

  app.post(
    '/api/v1/guest-links/:token/comments',
    apiRoute(async (req, res) => {
      activeAccountSvc.checkGuestLinkRateLimit(`comment:${req.ip || 'local'}:${req.params.token.slice(0, 12)}`);
      const passcodeHeader = req.header('x-guest-passcode');
      const { passcode, authorName, companyName, about, text } = req.body ?? {};
      const comment = await activeStore.addGuestLinkComment(req.params.token, {
        passcode: passcodeHeader ?? (passcode !== undefined ? String(passcode) : undefined),
        authorName: String(authorName ?? ''),
        companyName: companyName !== undefined ? String(companyName) : undefined,
        about: about !== undefined ? String(about) : undefined,
        text: String(text ?? ''),
      });
      res.status(201).json({ comment });
    }),
  );

  app.post(
    '/api/v1/projects/:id/factory-comments',
    authedRoute(async (req, res, actor) => {
      const comment = await activeStore.addFactoryAccountComment(actor, req.params.id, {
        about: String(req.body?.about ?? ''),
        text: String(req.body?.text ?? ''),
        mentions: Array.isArray(req.body?.mentions) ? req.body.mentions : undefined,
      });
      await activeWorkflowSvc.notifyFactoryCommentActivity(actor, {
        projectId: req.params.id,
        comment,
      });
      res.status(201).json({ comment });
    }),
  );

  app.post(
    '/api/v1/projects/:id/factory-comments/:commentId/replies',
    authedRoute(async (req, res, actor) => {
      const comment = await activeStore.addFactoryCommentReply(actor, req.params.id, req.params.commentId, {
        text: String(req.body?.text ?? ''),
        mentions: Array.isArray(req.body?.mentions) ? req.body.mentions : undefined,
        status:
          req.body?.status !== undefined ? (String(req.body.status) as 'open' | 'answered' | 'resolved') : undefined,
      });
      const latestReply = comment.replies?.at(-1);
      await activeWorkflowSvc.notifyFactoryCommentActivity(actor, {
        projectId: req.params.id,
        comment,
        reply: latestReply,
      });
      res.status(201).json({ comment });
    }),
  );

  const factoryTranslationRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: 'Too many translation requests. Please wait a minute and try again.',
      code: 'RATE_LIMITED',
    },
  });

  app.post(
    '/api/v1/translations/factory-comment',
    factoryTranslationRateLimiter,
    authedRoute(async (req, res, actor) => {
      const projectId =
        typeof req.body?.projectId === 'string' && req.body.projectId.trim() ? req.body.projectId.trim() : undefined;
      if (projectId) {
        await activeStore.getProjectById(actor, projectId);
      }
      const result = await activeTranslationSvc.translateFactoryComment(actor, {
        text: req.body?.text,
        targetLanguage: req.body?.targetLanguage,
        ...(projectId ? { projectId } : {}),
      });
      res.json(result);
    }),
  );

  app.patch(
    '/api/v1/projects/:id/factory-comments/:commentId/status',
    authedRoute(async (req, res, actor) => {
      const comment = await activeStore.updateFactoryCommentStatus(
        actor,
        req.params.id,
        req.params.commentId,
        String(req.body?.status ?? '') as 'open' | 'answered' | 'resolved',
      );
      res.json({ comment });
    }),
  );

  app.get(
    '/api/v1/projects/:id/factory-comments/mentionables',
    authedRoute(async (req, res, actor) => {
      const members = await activeStore.listMentionableMembersForProject(actor, req.params.id);
      res.json({ members });
    }),
  );

  // Costing (full internal sheet for staff/admin; brand-filtered target costing for customers on owned projects)
  app.get(
    '/api/v1/projects/:id/costing',
    authedRoute(async (req, res, actor) => {
      res.json({ costing: await activeStore.getProjectCosting(actor, req.params.id) });
    }),
  );

  app.get(
    '/api/v1/projects/:id/costing/export/xlsx',
    authedRoute(async (req, res, actor) => {
      const [project, costing] = await Promise.all([
        activeStore.getProjectById(actor, req.params.id),
        activeStore.getProjectCosting(actor, req.params.id),
      ]);
      const audience = costing.audience ?? (actor.role === 'customer' ? 'brand' : 'staff');
      const xlsxBytes = await buildCostingExcelWorkbook(project, costing.sheet, audience);
      const safeStyle = project.style.styleCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'Costing';
      const datePart = new Date().toISOString().slice(0, 10);
      const suffix = audience === 'brand' ? 'TargetCosting_MRP' : 'Costing_MRP';
      const fileName = `${safeStyle}_${suffix}_${datePart}.xlsx`;

      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(Buffer.from(xlsxBytes));
    }),
  );

  app.put(
    '/api/v1/projects/:id/costing',
    authedRoute(async (req, res, actor) => {
      const expected = Number(req.body?.expectedStateVersion);
      if (!Number.isInteger(expected) || expected < 0) {
        res.status(400).json({ error: 'expectedStateVersion must be a whole number.' });
        return;
      }
      const isStaff = actor.role === 'staff' || actor.role === 'admin';
      const sheet = isStaff
        ? CostingSheetSchema.parse(req.body?.sheet ?? {})
        : BrandCostingSheetSchema.parse(req.body?.sheet ?? {});
      res.json({ costing: await activeStore.saveProjectCosting(actor, req.params.id, sheet, expected) });
    }),
  );

  // Commercial document exports from costing workspace (Cost Sheet, RFQ Packet, Purchase Order)
  const commercialExportRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: 'Commercial export rate limit exceeded (20 exports/min). Please wait a moment and try again.',
      code: 'RATE_LIMITED',
    },
  });

  app.post(
    '/api/v1/projects/:id/costing/export/cost-sheet.pdf',
    commercialExportRateLimiter,
    authedRoute(async (req, res, actor) => {
      const [project, costing] = await Promise.all([
        activeStore.getProjectById(actor, req.params.id),
        activeStore.getProjectCosting(actor, req.params.id),
      ]);
      const isStaff = actor.role === 'staff' || actor.role === 'admin';
      const audience = costing.audience ?? (isStaff ? 'staff' : 'brand');
      const pdfBytes = await renderCostSheetPdf({ project, sheet: costing.sheet, audience });
      const safeStyle = project.style.styleCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'Style';
      const datePart = new Date().toISOString().slice(0, 10);
      const fileName = `${safeStyle}_CostSheet_${datePart}.pdf`;
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(Buffer.from(pdfBytes));
    }),
  );

  app.post(
    '/api/v1/projects/:id/costing/export/cost-sheet.xlsx',
    commercialExportRateLimiter,
    authedRoute(async (req, res, actor) => {
      const [project, costing] = await Promise.all([
        activeStore.getProjectById(actor, req.params.id),
        activeStore.getProjectCosting(actor, req.params.id),
      ]);
      const isStaff = actor.role === 'staff' || actor.role === 'admin';
      const audience = costing.audience ?? (isStaff ? 'staff' : 'brand');
      const xlsxBytes = await buildCostSheetExcelWorkbook(project, costing.sheet, audience);
      const safeStyle = project.style.styleCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'Style';
      const datePart = new Date().toISOString().slice(0, 10);
      const fileName = `${safeStyle}_CostSheet_${datePart}.xlsx`;
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(Buffer.from(xlsxBytes));
    }),
  );

  app.post(
    '/api/v1/projects/:id/costing/export/rfq-packet.pdf',
    commercialExportRateLimiter,
    authedRoute(async (req, res, actor) => {
      const [project, costing] = await Promise.all([
        activeStore.getProjectById(actor, req.params.id),
        activeStore.getProjectCosting(actor, req.params.id),
      ]);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const pdfBytes = await renderRfqPacketPdf({
        project,
        sheet: costing.sheet,
        quoteDeadline: typeof body.quoteDeadline === 'string' ? body.quoteDeadline.slice(0, 40) : undefined,
        targetIncoterm: typeof body.targetIncoterm === 'string' ? body.targetIncoterm.slice(0, 80) : undefined,
        notes: typeof body.notes === 'string' ? body.notes.slice(0, 500) : undefined,
      });
      const safeStyle = project.style.styleCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'Style';
      const datePart = new Date().toISOString().slice(0, 10);
      const fileName = `${safeStyle}_RFQ_Packet_${datePart}.pdf`;
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(Buffer.from(pdfBytes));
    }),
  );

  app.post(
    '/api/v1/projects/:id/costing/export/rfq-packet.xlsx',
    commercialExportRateLimiter,
    authedRoute(async (req, res, actor) => {
      const [project, costing] = await Promise.all([
        activeStore.getProjectById(actor, req.params.id),
        activeStore.getProjectCosting(actor, req.params.id),
      ]);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const xlsxBytes = await buildRfqPacketExcelWorkbook(project, costing.sheet, {
        quoteDeadline: typeof body.quoteDeadline === 'string' ? body.quoteDeadline.slice(0, 40) : undefined,
        targetIncoterm: typeof body.targetIncoterm === 'string' ? body.targetIncoterm.slice(0, 80) : undefined,
        notes: typeof body.notes === 'string' ? body.notes.slice(0, 500) : undefined,
      });
      const safeStyle = project.style.styleCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'Style';
      const datePart = new Date().toISOString().slice(0, 10);
      const fileName = `${safeStyle}_RFQ_Packet_${datePart}.xlsx`;
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(Buffer.from(xlsxBytes));
    }),
  );

  app.post(
    '/api/v1/projects/:id/costing/export/purchase-order.pdf',
    commercialExportRateLimiter,
    authedRoute(async (req, res, actor) => {
      const [project, costing] = await Promise.all([
        activeStore.getProjectById(actor, req.params.id),
        activeStore.getProjectCosting(actor, req.params.id),
      ]);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const draftInput =
        body.draft && typeof body.draft === 'object'
          ? PurchaseOrderDraftSchema.parse({ ...(costing.sheet.purchaseOrderDraft ?? {}), ...body.draft })
          : costing.sheet.purchaseOrderDraft;
      const pdfBytes = await renderPurchaseOrderPdf({
        project,
        sheet: costing.sheet,
        draft: draftInput,
        buyerName: actor.displayName || actor.email,
      });
      const safePo = (draftInput?.poNumber || `PO_${project.style.styleCode || 'Draft'}`).replace(
        /[^A-Za-z0-9_-]/g,
        '_',
      );
      const datePart = new Date().toISOString().slice(0, 10);
      const fileName = `${safePo}_${datePart}.pdf`;
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(Buffer.from(pdfBytes));
    }),
  );

  // RUN APPAREL Factory Engineering Overlay (staff & admin only; never mutates customer snapshots)
  app.get(
    '/api/v1/projects/:id/factory-overlay',
    authedRoute(async (req, res, actor) => {
      res.json({ factoryOverlay: await activeStore.getProjectFactoryOverlay(actor, req.params.id) });
    }),
  );

  app.put(
    '/api/v1/projects/:id/factory-overlay',
    authedRoute(async (req, res, actor) => {
      const expected = Number(req.body?.expectedStateVersion);
      if (!Number.isInteger(expected) || expected < 0) {
        res.status(400).json({ error: 'expectedStateVersion must be a whole number.' });
        return;
      }
      const overlay = FactoryEngineeringOverlaySchema.parse(req.body?.overlay ?? {});
      res.json({
        factoryOverlay: await activeStore.saveProjectFactoryOverlay(actor, req.params.id, overlay, expected),
      });
    }),
  );

  // Brand-Scoped Shared Material & Colorway Library (Migration 0013 & 0016)
  app.post(
    '/api/v1/library/assets',
    authedRoute(async (req, res, actor) => {
      const { fileName, mimeType, contentBase64OrUtf8, encoding } = req.body ?? {};
      const asset = await activeAssetSvc.uploadLibraryAsset(actor, {
        fileName: String(fileName ?? ''),
        mimeType: String(mimeType ?? ''),
        contentBase64OrUtf8: String(contentBase64OrUtf8 ?? ''),
        encoding: encoding === 'utf8' ? 'utf8' : 'base64',
        assetKind: 'material_swatch',
      });
      res.status(201).json({ asset });
    }),
  );

  app.get(
    '/api/v1/library/assets/:assetId',
    authedRoute(async (req, res, actor) => {
      const { asset, body, safeHeaders } = await activeAssetSvc.downloadLibraryAsset(actor, req.params.assetId);
      for (const [headerName, headerVal] of Object.entries(safeHeaders)) {
        res.setHeader(headerName, headerVal);
      }
      if (req.query.format === 'json') {
        res.setHeader('Content-Type', 'application/json');
        res.json({
          asset,
          contentBase64: Buffer.from(body).toString('base64'),
        });
        return;
      }
      res.send(Buffer.from(body));
    }),
  );

  app.delete(
    '/api/v1/library/assets/:assetId',
    authedRoute(async (req, res, actor) => {
      await activeAssetSvc.deleteLibraryAsset(actor, req.params.assetId);
      res.json({ deleted: true, assetId: req.params.assetId });
    }),
  );

  app.post(
    '/api/v1/library/materials/import',
    authedRoute(async (req, res, actor) => {
      if (!identityAccessService.canManageLibrary(actor)) {
        res.status(403).json({ error: 'You do not have permission to import into the shared material library.' });
        return;
      }
      const body = req.body ?? {};
      const fileName = String(body.fileName ?? '').trim();
      if (!fileName) {
        res.status(400).json({ error: 'fileName is required.' });
        return;
      }
      const encoding = body.encoding === 'utf8' ? 'utf8' : 'base64';
      const content = String(body.contentBase64OrUtf8 ?? '');
      const buffer = encoding === 'utf8' ? Buffer.from(content, 'utf8') : Buffer.from(content, 'base64');
      if (buffer.byteLength === 0) {
        res.status(400).json({ error: 'Spreadsheet file is empty.' });
        return;
      }
      if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
        res.status(413).json({ error: 'Spreadsheet file exceeds the maximum allowed size.' });
        return;
      }
      const dryRun = body.dryRun !== false;
      const duplicateStrategy = LibraryImportDuplicateStrategySchema.parse(body.duplicateStrategy ?? 'skip');
      const columnMapping =
        body.columnMapping && typeof body.columnMapping === 'object' && !Array.isArray(body.columnMapping)
          ? (body.columnMapping as Record<string, string>)
          : undefined;

      const result = await activeStore.importLibraryMaterials(actor, {
        fileName,
        buffer,
        dryRun,
        duplicateStrategy,
        columnMapping,
      });
      res.status(dryRun ? 200 : 201).json({ result });
    }),
  );

  app.get(
    '/api/v1/library/materials/export',
    authedRoute(async (req, res, actor) => {
      const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
      const isTemplate = req.query.template === 'true';

      if (isTemplate) {
        const exported = await generateMaterialImportTemplate(format);
        res.setHeader('Content-Type', exported.mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="material-library-template.${exported.extension}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(exported.buffer);
        return;
      }

      const rawClass = typeof req.query.materialClass === 'string' ? req.query.materialClass : undefined;
      const materialClass = rawClass === 'fabric' || rawClass === 'trim' ? rawClass : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const includeArchived = req.query.includeArchived === 'true';
      const materials = await activeStore.listLibraryMaterials(actor, {
        materialClass,
        search,
        includeArchived,
      });

      const exported = await exportMaterialsToSpreadsheet(materials, format);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', exported.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="material-library-${stamp}.${exported.extension}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(exported.buffer);
    }),
  );

  app.get(
    '/api/v1/library/materials',
    authedRoute(async (req, res, actor) => {
      const rawClass = typeof req.query.materialClass === 'string' ? req.query.materialClass : undefined;
      const materialClass = rawClass === 'fabric' || rawClass === 'trim' ? rawClass : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const includeArchived = req.query.includeArchived === 'true';
      const materials = await activeStore.listLibraryMaterials(actor, {
        materialClass,
        search,
        includeArchived,
      });
      res.json({ materials });
    }),
  );

  app.post(
    '/api/v1/library/materials',
    authedRoute(async (req, res, actor) => {
      const material = await activeStore.createLibraryMaterial(actor, {
        spec: req.body?.spec ?? req.body,
      });
      res.status(201).json({ material });
    }),
  );

  app.get(
    '/api/v1/library/materials/:id',
    authedRoute(async (req, res, actor) => {
      const material = await activeStore.getLibraryMaterialById(actor, req.params.id);
      res.json({ material });
    }),
  );

  app.put(
    '/api/v1/library/materials/:id',
    authedRoute(async (req, res, actor) => {
      const material = await activeStore.updateLibraryMaterial(actor, req.params.id, {
        spec: req.body?.spec ?? req.body,
      });
      res.json({ material });
    }),
  );

  app.post(
    '/api/v1/library/materials/:id/archive',
    authedRoute(async (req, res, actor) => {
      const archived = req.body?.archived !== false;
      const material = await activeStore.archiveLibraryMaterial(actor, req.params.id, archived);
      res.json({ material });
    }),
  );

  app.get(
    '/api/v1/library/colorways',
    authedRoute(async (req, res, actor) => {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const includeArchived = req.query.includeArchived === 'true';
      const colorways = await activeStore.listLibraryColorways(actor, {
        search,
        includeArchived,
      });
      res.json({ colorways });
    }),
  );

  app.post(
    '/api/v1/library/colorways',
    authedRoute(async (req, res, actor) => {
      const colorway = await activeStore.createLibraryColorway(actor, {
        spec: req.body?.spec ?? req.body,
      });
      res.status(201).json({ colorway });
    }),
  );

  app.get(
    '/api/v1/library/colorways/:id',
    authedRoute(async (req, res, actor) => {
      const colorway = await activeStore.getLibraryColorwayById(actor, req.params.id);
      res.json({ colorway });
    }),
  );

  app.put(
    '/api/v1/library/colorways/:id',
    authedRoute(async (req, res, actor) => {
      const colorway = await activeStore.updateLibraryColorway(actor, req.params.id, {
        spec: req.body?.spec ?? req.body,
      });
      res.json({ colorway });
    }),
  );

  app.post(
    '/api/v1/library/colorways/:id/archive',
    authedRoute(async (req, res, actor) => {
      const archived = req.body?.archived !== false;
      const colorway = await activeStore.archiveLibraryColorway(actor, req.params.id, archived);
      res.json({ colorway });
    }),
  );

  app.get(
    '/api/v1/library/poms',
    authedRoute(async (req, res, actor) => {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const includeArchived = req.query.includeArchived === 'true';
      const poms = await activeStore.listLibraryPoms(actor, {
        search,
        includeArchived,
      });
      res.json({ poms });
    }),
  );

  app.post(
    '/api/v1/library/poms',
    authedRoute(async (req, res, actor) => {
      const pom = await activeStore.createLibraryPom(actor, {
        spec: req.body?.spec ?? req.body,
      });
      res.status(201).json({ pom });
    }),
  );

  app.post(
    '/api/v1/library/poms/htm-assets',
    parseRawBinaryUpload,
    authedRoute(async (req, res, actor) => {
      if (Buffer.isBuffer(req.body)) {
        const fileName = decodeUploadHeader(req, 'x-file-name') ?? '';
        const mimeType = decodeUploadHeader(req, 'x-file-mime-type') ?? '';
        const asset = await activeAssetSvc.uploadLibraryAsset(actor, {
          fileName,
          mimeType,
          contentBuffer: req.body,
          assetKind: 'htm_sketch',
        });
        res.status(201).json({ asset });
        return;
      }

      const { fileName, mimeType, contentBase64OrUtf8, encoding } = req.body ?? {};
      const asset = await activeAssetSvc.uploadLibraryAsset(actor, {
        fileName: String(fileName ?? ''),
        mimeType: String(mimeType ?? ''),
        contentBase64OrUtf8: String(contentBase64OrUtf8 ?? ''),
        encoding: encoding === 'utf8' ? 'utf8' : 'base64',
        assetKind: 'htm_sketch',
      });
      res.status(201).json({ asset });
    }),
  );

  app.get(
    '/api/v1/library/assets/:assetId/download',
    authedRoute(async (req, res, actor) => {
      const { asset, body, safeHeaders } = await activeAssetSvc.downloadLibraryAsset(actor, req.params.assetId);
      for (const [headerName, headerVal] of Object.entries(safeHeaders)) {
        res.setHeader(headerName, headerVal);
      }
      if (req.query.format === 'json') {
        res.setHeader('Content-Type', 'application/json');
        const bytes = Buffer.from(body);
        res.json({
          asset,
          contentBase64: bytes.toString('base64'),
          contentUtf8: asset.mimeType === 'image/svg+xml' ? bytes.toString('utf8') : undefined,
        });
        return;
      }
      res.send(Buffer.from(body));
    }),
  );

  app.get(
    '/api/v1/library/poms/:id',
    authedRoute(async (req, res, actor) => {
      const pom = await activeStore.getLibraryPomById(actor, req.params.id);
      res.json({ pom });
    }),
  );

  app.put(
    '/api/v1/library/poms/:id',
    authedRoute(async (req, res, actor) => {
      const pom = await activeStore.updateLibraryPom(actor, req.params.id, {
        spec: req.body?.spec ?? req.body,
      });
      res.json({ pom });
    }),
  );

  app.post(
    '/api/v1/library/poms/:id/archive',
    authedRoute(async (req, res, actor) => {
      const archived = req.body?.archived !== false;
      const pom = await activeStore.archiveLibraryPom(actor, req.params.id, archived);
      res.json({ pom });
    }),
  );

  app.get(
    '/api/v1/library/items/:id/where-used',
    authedRoute(async (req, res, actor) => {
      const rawType = typeof req.query.itemType === 'string' ? req.query.itemType : undefined;
      const itemType = rawType === 'material' || rawType === 'colorway' || rawType === 'pom' ? rawType : undefined;
      const whereUsed = await activeStore.getLibraryItemWhereUsed(actor, req.params.id, itemType);
      res.json({ whereUsed });
    }),
  );

  app.post(
    '/api/v1/library/items/:id/propagate',
    authedRoute(async (req, res, actor) => {
      const result = await activeStore.propagateLibraryItem(actor, req.params.id, req.body ?? {});
      res.json({ result });
    }),
  );

  app.get(
    '/api/v1/projects/:id/pdf-config',
    authedRoute(async (req, res, actor) => {
      const config = await activeStore.getProjectPdfConfiguration(actor, req.params.id);
      res.json({ config });
    }),
  );

  // Save Project PDF Configuration
  app.put(
    '/api/v1/projects/:id/pdf-config',
    authedRoute(async (req, res, actor) => {
      const parsedConfig = PdfDocumentConfigurationSchema.parse(req.body?.config ?? req.body);
      const config = await activeStore.saveProjectPdfConfiguration(actor, req.params.id, parsedConfig);
      res.json({ config });
    }),
  );

  // List PDF Layout Presets (7 Built-In + Saved Workspace/Shared Presets)
  app.get(
    '/api/v1/pdf-presets',
    authedRoute(async (_req, res, actor) => {
      const savedPresets = await activeStore.listPdfLayoutPresets(actor);
      res.json({
        builtInPresets: BUILT_IN_PDF_PRESETS,
        savedPresets,
      });
    }),
  );

  // Save Custom PDF Layout Preset
  app.post(
    '/api/v1/pdf-presets',
    authedRoute(async (req, res, actor) => {
      const { id, name, description, scope, configuration } = req.body ?? {};
      const preset = await activeStore.savePdfLayoutPreset(actor, {
        id: id ? String(id) : undefined,
        name: String(name ?? ''),
        description: description ? String(description) : '',
        scope: scope === 'system_shared' ? 'system_shared' : 'workspace',
        configuration: PdfDocumentConfigurationSchema.parse(configuration ?? req.body?.config),
      });
      res.status(201).json({ preset });
    }),
  );

  // Delete Custom PDF Layout Preset
  app.delete(
    '/api/v1/pdf-presets/:presetId',
    authedRoute(async (req, res, actor) => {
      await activeStore.deletePdfLayoutPreset(actor, req.params.presetId);
      res.json({ deleted: true, presetId: req.params.presetId });
    }),
  );

  // Workspace Licensed ISO 3758 Care Symbol Pack Slot
  const careSymbolPackRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: 'Too many care symbol pack requests. Please try again shortly.',
      code: 'RATE_LIMITED',
    },
  });

  app.get(
    '/api/v1/workspace/care-symbol-pack',
    careSymbolPackRateLimiter,
    authedRoute(async (_req, res, actor) => {
      const pack = await activeStore.getWorkspaceCareSymbolPack(actor);
      res.json({ pack });
    }),
  );

  app.put(
    '/api/v1/workspace/care-symbol-pack',
    careSymbolPackRateLimiter,
    authedRoute(async (req, res, actor) => {
      const body = req.body ?? {};
      const pack = await activeStore.upsertWorkspaceCareSymbolPack(actor, {
        packName: String(body.packName ?? ''),
        licenseHolder: body.licenseHolder !== undefined ? String(body.licenseHolder) : '',
        licenseReference: body.licenseReference !== undefined ? String(body.licenseReference) : '',
        licenseConfirmed: Boolean(body.licenseConfirmed),
        activeSource: body.activeSource === 'neutral_astm' ? 'neutral_astm' : 'licensed_iso3758',
        glyphs: typeof body.glyphs === 'object' && body.glyphs !== null ? body.glyphs : {},
      });
      res.json({ pack });
    }),
  );

  app.patch(
    '/api/v1/workspace/care-symbol-pack/source',
    careSymbolPackRateLimiter,
    authedRoute(async (req, res, actor) => {
      const source = req.body?.activeSource === 'licensed_iso3758' ? 'licensed_iso3758' : 'neutral_astm';
      const pack = await activeStore.setWorkspaceCareSymbolSource(actor, source);
      res.json({ pack });
    }),
  );

  app.delete(
    '/api/v1/workspace/care-symbol-pack',
    careSymbolPackRateLimiter,
    authedRoute(async (_req, res, actor) => {
      const result = await activeStore.deleteWorkspaceCareSymbolPack(actor);
      res.json(result);
    }),
  );

  // Generate / Publish Project Tech Pack PDF (Preview JSON or Direct Binary Attachment)
  app.post(
    '/api/v1/projects/:id/pdf-publish',
    authedRoute(async (req, res, actor) => {
      const savedConfig = await activeStore.getProjectPdfConfiguration(actor, req.params.id);
      const rawBody = req.body ?? {};
      const requestedConfig = rawBody.configuration ?? savedConfig;
      const effectiveConfig =
        actor.role === 'factory'
          ? {
              ...(typeof requestedConfig === 'object' && requestedConfig !== null ? requestedConfig : savedConfig),
              showSupplierNames: savedConfig.showSupplierNames,
              sections: (Array.isArray(requestedConfig?.sections)
                ? requestedConfig.sections
                : savedConfig.sections
              ).map((section: { sectionId?: string; [key: string]: unknown }) =>
                section?.sectionId === 'revisions'
                  ? { ...section, included: false, forceIncludeIfEmpty: false }
                  : section,
              ),
            }
          : requestedConfig;
      const publishReq = PdfPublishRequestSchema.parse({
        sourceType: rawBody.sourceType ?? 'live_draft',
        sourceReferenceId: rawBody.sourceReferenceId || undefined,
        configuration: effectiveConfig,
        recordAuditEvent: rawBody.recordAuditEvent !== undefined ? Boolean(rawBody.recordAuditEvent) : true,
      });

      const { rendered, auditRecord } = await activeStore.publishProjectTechPackPdf(
        actor,
        req.params.id,
        publishReq,
        async (r2Key) => {
          const obj = await activeR2.get(r2Key);
          return obj ? obj.body : null;
        },
      );

      const safeStyle = sanitizeExportFilenameSegment(rendered.layoutModel.styleCode);
      const safeStatus = sanitizeExportFilenameSegment(auditRecord.documentStatusLabel);
      const datePart = auditRecord.exportedAt.slice(0, 10);
      const fileName = `${safeStyle}_TechPack_Rev${auditRecord.projectRevision}_${safeStatus}_${datePart}.pdf`;

      res.setHeader('X-PDF-SHA256', rendered.fileSha256Hex);
      res.setHeader('X-PDF-Page-Count', String(rendered.pageCount));

      const format = req.query.format || rawBody.format;
      if (format === 'binary') {
        sendPrivateAttachment(res, 'application/pdf', fileName, Buffer.from(rendered.pdfBytes));
        return;
      }

      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json({
        fileName,
        pdfBase64: Buffer.from(rendered.pdfBytes).toString('base64'),
        layoutModel: rendered.layoutModel,
        exportAudit: auditRecord,
        pageSummaries: rendered.pageSummaries,
        tableHeaderLabels: rendered.tableHeaderLabels,
        renderDurationMs: rendered.renderDurationMs,
      });
    }),
  );

  // List Project PDF Export Audit History
  app.get(
    '/api/v1/projects/:id/pdf-exports',
    authedRoute(async (req, res, actor) => {
      const exports = await activeStore.listPdfExportHistoryForProject(actor, req.params.id);
      res.json({ exports });
    }),
  );

  const parseStructuredExportSourceQuery = (
    query: Request['query'],
  ): { sourceType?: PdfExportSourceType; sourceReferenceId?: string } => {
    const rawSourceType = typeof query.sourceType === 'string' ? query.sourceType.trim() : '';
    const rawSourceReferenceId = typeof query.sourceReferenceId === 'string' ? query.sourceReferenceId.trim() : '';
    let sourceType: PdfExportSourceType | undefined;
    if (rawSourceType) {
      if (
        rawSourceType !== 'live_draft' &&
        rawSourceType !== 'revision_snapshot' &&
        rawSourceType !== 'submitted_snapshot'
      ) {
        throw new Error(
          `Invalid export sourceType "${rawSourceType}". Expected live_draft, revision_snapshot, or submitted_snapshot.`,
        );
      }
      sourceType = rawSourceType;
    }
    return {
      sourceType,
      sourceReferenceId: rawSourceReferenceId || undefined,
    };
  };

  // Task 15: Export 6-sheet Excel Spec Workbook (.xlsx)
  app.get(
    '/api/v1/projects/:id/export/xlsx',
    authedRoute(async (req, res, actor) => {
      const source = parseStructuredExportSourceQuery(req.query);
      const { project, factoryOverlay, showSupplierNames, effectiveSourceType, submissionSequence } =
        await activeStore.resolveAuthorizedStructuredExport(actor, req.params.id, source);
      const xlsxBytes = await buildTechPackExcelWorkbook(project, {
        factoryOverlay,
        showSupplierNames,
      });
      const safeStyle = sanitizeExportFilenameSegment(project.style.styleCode, 'TechPack');
      const datePart = new Date().toISOString().slice(0, 10);
      const submissionSuffix =
        effectiveSourceType === 'submitted_snapshot' && submissionSequence !== null ? `_Sub${submissionSequence}` : '';
      const fileName = `${safeStyle}_TechPack_Rev${project.revisionNumber}${submissionSuffix}_${datePart}.xlsx`;

      sendPrivateAttachment(
        res,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName,
        Buffer.from(xlsxBytes),
      );
    }),
  );

  // Task 15: Export RFC-4180 BOM CSV (.csv)
  app.get(
    '/api/v1/projects/:id/export/bom.csv',
    authedRoute(async (req, res, actor) => {
      const source = parseStructuredExportSourceQuery(req.query);
      const { project, factoryOverlay, showSupplierNames, effectiveSourceType, submissionSequence } =
        await activeStore.resolveAuthorizedStructuredExport(actor, req.params.id, source);
      const csvText = buildBomCsv(project, {
        factoryOverlay,
        showSupplierNames,
      });
      const safeStyle = sanitizeExportFilenameSegment(project.style.styleCode, 'TechPack');
      const datePart = new Date().toISOString().slice(0, 10);
      const submissionSuffix =
        effectiveSourceType === 'submitted_snapshot' && submissionSequence !== null ? `_Sub${submissionSequence}` : '';
      const fileName = `${safeStyle}_BOM_Rev${project.revisionNumber}${submissionSuffix}_${datePart}.csv`;

      sendPrivateAttachment(res, 'text/csv; charset=utf-8', fileName, Buffer.from(csvText, 'utf8'));
    }),
  );

  // Export RFC-4180 POM CSV (.csv)
  app.get(
    '/api/v1/projects/:id/export/pom.csv',
    authedRoute(async (req, res, actor) => {
      const source = parseStructuredExportSourceQuery(req.query);
      const { project, factoryOverlay, showSupplierNames, effectiveSourceType, submissionSequence } =
        await activeStore.resolveAuthorizedStructuredExport(actor, req.params.id, source);
      const csvText = buildPomCsv(project, {
        factoryOverlay,
        showSupplierNames,
      });
      const safeStyle = sanitizeExportFilenameSegment(project.style.styleCode, 'TechPack');
      const datePart = new Date().toISOString().slice(0, 10);
      const submissionSuffix =
        effectiveSourceType === 'submitted_snapshot' && submissionSequence !== null ? `_Sub${submissionSequence}` : '';
      const fileName = `${safeStyle}_POM_Rev${project.revisionNumber}${submissionSuffix}_${datePart}.csv`;

      sendPrivateAttachment(res, 'text/csv; charset=utf-8', fileName, Buffer.from(csvText, 'utf8'));
    }),
  );

  // Managed Organization Folders (List, Create, Rename)
  app.get(
    '/api/v1/folders',
    authedRoute(async (_req, res, actor) => {
      const folders = await activeStore.listFolders(actor);
      res.json({ folders });
    }),
  );

  app.post(
    '/api/v1/folders',
    authedRoute(async (req, res, actor) => {
      const folder = await activeStore.createFolder(actor, req.body?.name);
      res.status(201).json({ folder });
    }),
  );

  app.post(
    '/api/v1/folders/rename',
    authedRoute(async (req, res, actor) => {
      const result = await activeStore.renameFolder(actor, req.body?.fromName, req.body?.toName);
      res.json(result);
    }),
  );

  // Transactional Batch Style Mutation (Move folder, Stage update, Season/Tags, Archive/Restore)
  app.post(
    '/api/v1/projects/batch/update',
    authedRoute(async (req, res, actor) => {
      const rawBody = req.body ?? {};
      const projectIds = Array.isArray(rawBody.projectIds)
        ? rawBody.projectIds.filter((id: unknown): id is string => typeof id === 'string')
        : [];
      const latestSubmissions =
        rawBody.lifecycleState !== undefined && projectIds.length > 0
          ? await activeWorkflowSvc.getLatestSubmissionSummariesByProjectIds(actor, projectIds)
          : undefined;
      const result = await activeStore.batchUpdateProjects(actor, rawBody, latestSubmissions);
      res.json(result);
    }),
  );

  // Batch Visual Line Sheet PDF (.pdf)
  app.post(
    '/api/v1/projects/batch/line-sheet.pdf',
    authedRoute(async (req, res, actor) => {
      const rawBody = req.body ?? {};
      const layout = rawBody.layout === 'list' ? 'list' : 'grid';
      const title = typeof rawBody.title === 'string' ? rawBody.title : undefined;
      const result = await buildBatchLineSheetPdf(
        actor,
        rawBody.projectIds,
        { layout, title },
        activeStore,
        activeAssetSvc,
        activeR2,
      );
      sendPrivateAttachment(res, 'application/pdf', result.fileName, Buffer.from(result.pdfBytes));
    }),
  );

  // Batch Collection Overview Excel (.xlsx)
  app.post(
    '/api/v1/projects/batch/summary.xlsx',
    authedRoute(async (req, res, actor) => {
      const rawBody = req.body ?? {};
      const title = typeof rawBody.title === 'string' ? rawBody.title : undefined;
      const result = await buildBatchCollectionSummaryExcel(actor, rawBody.projectIds, { title }, activeStore);
      sendPrivateAttachment(
        res,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        result.fileName,
        Buffer.from(result.xlsxBytes),
      );
    }),
  );

  // Batch Collection Export ZIP (.zip)
  app.post(
    '/api/v1/projects/batch/export.zip',
    authedRoute(async (req, res, actor) => {
      const rawBody = req.body ?? {};
      const includeFactoryPdfs = Boolean(rawBody.includeFactoryPdfs);
      const title = typeof rawBody.title === 'string' ? rawBody.title : undefined;
      const result = await buildBatchExportZip(
        actor,
        rawBody.projectIds,
        { includeFactoryPdfs, title },
        activeStore,
        activeR2,
      );
      sendPrivateAttachment(res, 'application/zip', result.fileName, Buffer.from(result.zipBytes));
    }),
  );

  // Task 15: Export Project Artwork & Uploaded Files ZIP Archive (.zip)
  app.get(
    '/api/v1/projects/:id/export/assets.zip',
    authedRoute(async (req, res, actor) => {
      const source = parseStructuredExportSourceQuery(req.query);
      const bundle = await buildProjectAssetsZip(actor, req.params.id, activeStore, activeAssetSvc, activeR2, source);
      sendPrivateAttachment(
        res,
        'application/zip',
        bundle.fileName,
        Buffer.from(bundle.zipBytes.buffer, bundle.zipBytes.byteOffset, bundle.zipBytes.byteLength),
      );
    }),
  );

  // 17. Mount Verified VectorCraft WebAssembly Runtime (version above) at /vendor/vectorcraft
  const vcRoot = vectorCraftDirectory(env);
  app.get('/api/v1/drawing-tools', (_req, res) => {
    res.json({ vectorCraftAvailable: vectorCraftInstalled(vcRoot) });
  });
  app.use('/vendor/vectorcraft', (req, res, next) => {
    if (!vectorCraftInstalled(vcRoot)) {
      res.status(503).json({
        error: 'The optional drawing editor is unavailable. Use the built-in drawing tools.',
      });
      return;
    }
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (req.path.endsWith('.wasm')) {
      res.setHeader('Content-Type', 'application/wasm');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (req.path.endsWith('.js')) {
      res.setHeader('Content-Type', 'text/javascript');
    } else if (req.path.endsWith('.ttf')) {
      res.setHeader('Content-Type', 'font/ttf');
    }
    next();
  });
  app.use('/vendor/vectorcraft', express.static(vcRoot));

  return app;
}

/** Computes CSP 'sha256-...' tokens for every inline <script> block in built HTML. */
export function computeInlineScriptCspHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) continue;
    const digest = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
}

/** Builds the strict production Content-Security-Policy for the studio HTML shell. */
export function buildStudioHtmlCsp(scriptHashes: string[]): string {
  const scriptSrc = ["'self'", ...scriptHashes, "'wasm-unsafe-eval'"].join(' ');
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

/** Mounts built static assets and SPA catch-all with a dynamically hashed HTML CSP. */
export function attachProductionStaticRoutes(app: Express, distPath: string): void {
  const indexHtmlPath = path.join(distPath, 'index.html');
  const html = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';
  const htmlCsp = buildStudioHtmlCsp(computeInlineScriptCspHashes(html));

  app.use(
    '/assets',
    express.static(path.join(distPath, 'assets'), {
      immutable: true,
      maxAge: '1y',
      fallthrough: false,
    }),
  );
  // index: false ensures '/' always flows through the CSP-protected index.html route below.
  app.use(express.static(distPath, { maxAge: 0, index: false }));
  app.get('/{*splat}', (_req, res) => {
    res.setHeader('Content-Security-Policy', htmlCsp);
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtmlPath);
  });
}

async function startServer() {
  const host = process.env.TECHPACK_HOST?.trim() || '127.0.0.1';
  if (process.env.NODE_ENV === 'production' && !process.env.TECHPACK_DATA_DIR?.trim()) {
    throw new Error('Set TECHPACK_DATA_DIR to the persistent volume before starting the production build.');
  }
  const app = createTechPackExpressApp();
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.TECHPACK_DISABLE_HMR === '1' || process.env.TECHPACK_DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr ? { hmr: false, ws: { server: httpServer } } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    attachProductionStaticRoutes(app, path.join(process.cwd(), 'dist'));
  }

  httpServer.listen(PORT, host, () => {
    console.log(`RUN APPAREL Tech Pack Studio listening on http://${host}:${PORT} · storage ${store.dbPath}`);
    const lockPath = studioLockPath(DB_PATH);
    if (lockPath) {
      fs.writeFileSync(
        lockPath,
        `${JSON.stringify({ pid: process.pid, host, port: PORT, startedAt: new Date().toISOString() })}\n`,
        { mode: 0o600 },
      );
      process.on('exit', () => {
        try {
          if (JSON.parse(fs.readFileSync(lockPath, 'utf8')).pid === process.pid) fs.unlinkSync(lockPath);
        } catch {
          // Already gone.
        }
      });
    }
    if (autoBackupService) {
      console.log(
        `Automatic backups: at start, every 6 hours and at shutdown, 14 kept · ${autoBackupService.directory}`,
      );
      autoBackupService.start();
    } else if (!AUTO_BACKUP_TARGET.enabled) {
      console.log(`Automatic backups are off: ${AUTO_BACKUP_TARGET.reason}.`);
    }
  });

  // At shutdown (Ctrl+C, a stop signal or a closed Terminal window) make the last backup first; a second signal stops at once.
  let stopping = false;
  const stop = (signal: NodeJS.Signals) => {
    if (stopping || !autoBackupService) {
      if (autoBackupService) void autoBackupService.terminate();
      process.exit(signal === 'SIGINT' ? 130 : signal === 'SIGHUP' ? 129 : 143);
    }
    stopping = true;
    console.log('Making the shutdown backup before the studio stops (press Ctrl+C again to skip it)…');
    const deadline = setTimeout(() => {
      void autoBackupService.terminate().finally(() => process.exit(1));
    }, 120_000);
    deadline.unref();
    void autoBackupService.shutdown().finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  // Closing the Terminal window sends SIGHUP.
  process.on('SIGHUP', stop);
}

// Start the server only when executed directly (not when imported by automated tests)
const isMainModule =
  process.argv[1] && (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isMainModule) {
  startServer();
}
