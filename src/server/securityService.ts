import crypto from 'node:crypto';
import {
  type AuditAction,
  type AuditEvent,
  AuditEventSchema,
  type BrandRole,
  BrandRoleSchema,
  type WorkspaceRole,
  WorkspaceRoleSchema,
} from '../domain/schemas';
import {
  AuthenticationError,
  AuthorizationError,
  CsrfValidationError,
  isDevAuthFixturesAllowed,
  isSelfServeSignupAllowed,
  RateLimitError,
  SeatLimitExceededError,
} from '../services/authService';
import type {
  AccountProfileRecord,
  ActiveSessionSummary,
  ActorIdentity,
  DevOutboxEmailRecord,
  InvitationRecord,
  TeamMemberSummary,
} from '../services/contracts';
import {
  computeBillingReadOnly,
  normalizePlanTier,
  normalizeSubscriptionStatus,
  TRIAL_DURATION_DAYS,
  TRIAL_SEAT_LIMIT,
} from './billingService';
import type { ID1CompatibleSqlDriver } from './cloudStorageAbstraction';

export const SESSION_COOKIE_NAME = 'run_tp_session';
export const DEFAULT_SESSION_TTL_HOURS = Math.max(1, Number.parseInt(process.env.SESSION_TTL_HOURS || '24', 10) || 24);
export const DEFAULT_SESSION_LAST_ACTIVE_THROTTLE_MS = 5 * 60 * 1000;
export const DEFAULT_INVITATION_TTL_HOURS = Math.max(
  1,
  Number.parseInt(process.env.INVITATION_TTL_HOURS || '72', 10) || 72,
);
const DEFAULT_RECOVERY_TTL_MINUTES = 30;
const DEFAULT_INVITE_BASE_URL = 'http://127.0.0.1:3100';

export class InviteBaseUrlConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InviteBaseUrlConfigError';
  }
}

/**
 * Resolves and validates the canonical origin used for invitation links.
 * Never trusts HTTP request headers: only accepts a server-configured origin
 * (`PUBLIC_APP_URL` or `APP_BASE_URL`), failing closed in production when
 * neither is configured as a valid `https://` origin.
 */
export function resolveCanonicalInviteBaseUrl(baseUrl?: string | null, env: NodeJS.ProcessEnv = process.env): string {
  const isProduction = env.NODE_ENV === 'production';
  const configured = (baseUrl ?? '').trim() || (env.PUBLIC_APP_URL ?? '').trim() || (env.APP_BASE_URL ?? '').trim();

  if (!configured) {
    if (isProduction) {
      throw new InviteBaseUrlConfigError(
        'Invitation links require PUBLIC_APP_URL or APP_BASE_URL to be configured with a valid https:// origin in production.',
      );
    }
    return DEFAULT_INVITE_BASE_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch {
    throw new InviteBaseUrlConfigError(
      'Configured invitation base URL (PUBLIC_APP_URL or APP_BASE_URL) must be a valid URL.',
    );
  }

  if (parsed.username || parsed.password) {
    throw new InviteBaseUrlConfigError(
      'Configured invitation base URL (PUBLIC_APP_URL or APP_BASE_URL) must not contain embedded credentials.',
    );
  }

  if (isProduction) {
    if (parsed.protocol !== 'https:') {
      throw new InviteBaseUrlConfigError(
        'Configured invitation base URL (PUBLIC_APP_URL or APP_BASE_URL) must use the https:// protocol in production.',
      );
    }
  } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InviteBaseUrlConfigError(
      'Configured invitation base URL (PUBLIC_APP_URL or APP_BASE_URL) must use http:// or https://.',
    );
  }

  if (!parsed.origin || parsed.origin === 'null') {
    throw new InviteBaseUrlConfigError(
      'Configured invitation base URL (PUBLIC_APP_URL or APP_BASE_URL) must have a valid origin.',
    );
  }

  return parsed.origin;
}

/**
 * Builds a full magic invite URL containing `?invite={rawToken}` from a validated canonical origin.
 */
export function buildInviteUrl(
  rawToken: string,
  baseUrl?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const normalizedBase = resolveCanonicalInviteBaseUrl(baseUrl, env);
  return `${normalizedBase}/?invite=${encodeURIComponent(rawToken)}`;
}

/**
 * Normalizes a persisted `brand_role` value for `customer` accounts, keeping legacy rows backward compatible.
 */
function normalizeBrandRole(
  role: WorkspaceRole,
  brandRole?: string | null,
  isOrgOwner?: number | boolean | null,
): BrandRole | undefined {
  if (role !== 'customer') return undefined;
  if (Number(isOrgOwner ?? 0) === 1 || isOrgOwner === true) return 'owner';
  if (brandRole === 'owner' || brandRole === 'editor' || brandRole === 'viewer') {
    return brandRole;
  }
  return 'editor';
}

type InvitationStatus = 'pending' | 'accepted' | 'cancelled' | 'expired';

interface InvitationSqlRow {
  id: string;
  email: string;
  role: WorkspaceRole;
  brand_role?: string | null;
  organization_id: string;
  organization_name: string;
  invited_by_user_id: string;
  status: InvitationStatus;
  expires_at: string;
  accepted_at: string | null;
  accepted_by_user_id: string | null;
  created_at: string;
}

type InspectedInvitationSqlRow = Pick<
  InvitationSqlRow,
  'id' | 'email' | 'role' | 'brand_role' | 'organization_id' | 'organization_name' | 'status' | 'expires_at'
>;

type BrandMemberRow = {
  id: string;
  email: string;
  display_name: string;
  role: WorkspaceRole;
  brand_role?: string | null;
  status: 'active' | 'suspended' | 'pending_activation';
  is_org_owner?: number;
  created_at: string;
  last_login_at: string | null;
  organization_id: string;
};

const INVITATION_SELECT_COLUMNS =
  'id, email, role, brand_role, organization_id, organization_name, invited_by_user_id, status, expires_at, accepted_at, accepted_by_user_id, created_at';

function isPendingInvitationExpired(
  row: Pick<InvitationSqlRow, 'status' | 'expires_at'>,
  nowMs: number = Date.now(),
): boolean {
  return row.status === 'pending' && new Date(row.expires_at).getTime() <= nowMs;
}

function mapInvitationRow(
  row: InvitationSqlRow,
  options?: { status?: InvitationStatus; nowMs?: number },
): InvitationRecord {
  const status: InvitationStatus =
    options?.status ??
    (options?.nowMs !== undefined && isPendingInvitationExpired(row, options.nowMs) ? 'expired' : row.status);
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    brandRole: normalizeBrandRole(row.role, row.brand_role, false),
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    invitedByUserId: row.invited_by_user_id,
    status,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
    acceptedByUserId: row.accepted_by_user_id,
    createdAt: row.created_at,
  };
}

/**
 * Generates a cryptographically secure random base64url token (default 32 bytes = 256 bits).
 */
export function generateSecureOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

/**
 * Computes SHA-256 hex digest of an opaque token so raw session/invitation/recovery
 * tokens are never persisted in SQLite or Cloudflare D1.
 */
export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Constant-time string comparison using `crypto.timingSafeEqual`.
 */
function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.byteLength !== bufB.byteLength) {
    // Perform dummy comparison of equal lengths to avoid leaking length timing
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Validates password strength requirements.
 */
function validatePasswordStrength(password: string): void {
  if (typeof password !== 'string' || password.length < 10) {
    throw new Error('Password must be at least 10 characters long.');
  }
  if (password.length > 128) {
    throw new Error('Password must not exceed 128 characters.');
  }
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('Password must contain at least one letter and one number.');
  }
}

/**
 * Hashes a password with a per-user 16-byte cryptographic salt using `crypto.scrypt`.
 */
export async function hashPasswordScrypt(
  password: string,
  existingSaltHex?: string,
): Promise<{ passwordHashHex: string; saltHex: string }> {
  const saltHex = existingSaltHex || crypto.randomBytes(16).toString('hex');
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return {
    passwordHashHex: derivedKey.toString('hex'),
    saltHex,
  };
}

/**
 * Verifies a password against a stored `scrypt` hex hash and salt in constant time.
 */
export async function verifyPasswordScrypt(
  password: string,
  storedHashHex: string,
  storedSaltHex: string,
): Promise<boolean> {
  const { passwordHashHex } = await hashPasswordScrypt(password, storedSaltHex);
  return timingSafeStringEqual(passwordHashHex, storedHashHex);
}

/**
 * Serializes the `run_tp_session` HTTP-only cookie with explicit security attributes.
 */
export function serializeSessionCookie(
  rawSessionToken: string,
  options: { maxAgeSeconds?: number; isSecureContext?: boolean } = {},
): string {
  const maxAge = options.maxAgeSeconds ?? DEFAULT_SESSION_TTL_HOURS * 3600;
  const isSecure = options.isSecureContext ?? process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawSessionToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Serializes an expired cookie header to clear `run_tp_session` on logout or invalidation.
 */
export function serializeClearSessionCookie(isSecureContext = process.env.NODE_ENV === 'production'): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (isSecureContext) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Parses a raw `Cookie` header string into key-value pairs.
 */
export function parseCookiesHeader(cookieHeader?: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

const MAX_RATE_LIMIT_KEY_LENGTH = 128;

/**
 * Hashes a caller-controlled rate-limit key component (such as an email address)
 * into a fixed-length SHA-256 hex digest so oversized inputs cannot inflate heap usage.
 */
function hashRateLimitKeyPart(value: string): string {
  const normalized = value.toLowerCase().trim();
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Bounded sliding-window in-memory rate limiter (Prompt 03 §4 & §18).
 *
 * - Normalizes and hashes oversized bucket keys so large payloads cannot inflate memory.
 * - Lazily prunes expired buckets past `windowMs` on writes.
 * - Enforces a hard `maxEntries` cap using oldest-entry eviction.
 */
export class AuthRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private lastPruneAtMs: number | null = null;

  constructor(
    private readonly maxAttempts = 6,
    private readonly windowMs = 60_000,
    private readonly maxEntries = 10_000,
    private readonly formatLimitError?: (retrySeconds: number, maxAttempts: number) => string,
  ) {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new RangeError('maxAttempts must be a positive integer.');
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new RangeError('windowMs must be a positive number.');
    }
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError('maxEntries must be a positive integer.');
    }
  }

  public get size(): number {
    return this.buckets.size;
  }

  private normalizeKey(bucketKey: string): string {
    const normalized = bucketKey.toLowerCase().trim();
    if (normalized.length <= MAX_RATE_LIMIT_KEY_LENGTH) {
      return normalized;
    }
    return `sha256:${crypto.createHash('sha256').update(normalized, 'utf8').digest('hex')}`;
  }

  public pruneExpired(nowMs = Date.now()): number {
    const cutoff = nowMs - this.windowMs;
    let evicted = 0;
    for (const [key, timestamps] of this.buckets) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
        this.buckets.delete(key);
        evicted++;
      }
    }
    this.lastPruneAtMs = nowMs;
    return evicted;
  }

  public checkAndRecordAttempt(bucketKey: string, nowMs = Date.now(), maxAttemptsOverride?: number): void {
    const key = this.normalizeKey(bucketKey);
    const effectiveMaxAttempts =
      maxAttemptsOverride !== undefined && Number.isInteger(maxAttemptsOverride) && maxAttemptsOverride >= 1
        ? maxAttemptsOverride
        : this.maxAttempts;

    if (this.buckets.size > 0 && this.lastPruneAtMs !== null && nowMs - this.lastPruneAtMs >= this.windowMs) {
      this.pruneExpired(nowMs);
    }

    const existing = this.buckets.get(key) ?? [];
    const cutoff = nowMs - this.windowMs;
    const recent = existing.filter((ts) => ts > cutoff);
    if (recent.length >= effectiveMaxAttempts) {
      this.buckets.delete(key);
      this.buckets.set(key, recent);
      const retrySeconds = Math.max(1, Math.ceil((recent[0] + this.windowMs - nowMs) / 1000));
      const message = this.formatLimitError
        ? this.formatLimitError(retrySeconds, effectiveMaxAttempts)
        : `Too many authentication attempts. Please wait ${retrySeconds} seconds before retrying.`;
      throw new RateLimitError(message, retrySeconds);
    }

    if (!this.buckets.has(key) && this.buckets.size >= this.maxEntries) {
      this.pruneExpired(nowMs);
      while (this.buckets.size >= this.maxEntries) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
      }
    }

    recent.push(nowMs);
    this.buckets.delete(key);
    this.buckets.set(key, recent);
    if (this.lastPruneAtMs === null) {
      this.lastPruneAtMs = nowMs;
    }
  }

  public resetBucket(bucketKey: string): void {
    this.buckets.delete(this.normalizeKey(bucketKey));
  }

  public clear(): void {
    this.buckets.clear();
    this.lastPruneAtMs = null;
  }
}

/**
 * Email Delivery Adapter Interface (Prompt 03 §3).
 *
 * - In local/dev preview without external SMTP/API credentials, `SqliteDevEmailCaptureAdapter`
 *   captures outgoing invitation and recovery emails in `dev_email_outbox` so developers and
 *   automated tests can inspect and accept invitations without external paid email keys.
 * - In production (`NODE_ENV === 'production'`), raw tokens are NEVER stored in `dev_email_outbox`
 *   or logged to console.
 */
export interface IEmailDeliveryAdapter {
  readonly adapterName: string;
  readonly isProductionProviderVerified: boolean;
  sendInvitationEmail(params: {
    recipientEmail: string;
    organizationName: string;
    role: WorkspaceRole;
    brandRole?: BrandRole;
    rawToken: string;
    inviteUrl?: string;
    expiresAt: string;
  }): Promise<void>;
  sendPasswordRecoveryEmail(params: { recipientEmail: string; rawToken: string; expiresAt: string }): Promise<void>;
  sendWorkflowNotificationEmail(params: { recipientEmail: string; subject: string; bodyText: string }): Promise<void>;
}

class SqliteDevEmailCaptureAdapter implements IEmailDeliveryAdapter {
  public readonly adapterName =
    'SqliteDevEmailCaptureAdapter (Development Outbox Only — No External Provider Verified)';
  public readonly isProductionProviderVerified = false as const;

  constructor(
    private readonly driver: ID1CompatibleSqlDriver,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  async sendInvitationEmail(params: {
    recipientEmail: string;
    organizationName: string;
    role: WorkspaceRole;
    brandRole?: BrandRole;
    rawToken: string;
    inviteUrl?: string;
    expiresAt: string;
  }): Promise<void> {
    if (this.env.NODE_ENV === 'production') {
      // Never persist or log raw authentication tokens in production mode
      return;
    }
    const id = `eml_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const subject = `RUN APPAREL Tech Pack Studio — Workspace Invitation (${params.organizationName})`;
    const roleLabel =
      params.role === 'customer' && params.brandRole ? `${params.role} (${params.brandRole})` : params.role;
    const inviteUrl =
      params.inviteUrl || buildInviteUrl(params.rawToken, this.env.PUBLIC_APP_URL || this.env.APP_BASE_URL, this.env);
    const body = `You have been invited to join ${params.organizationName} as "${roleLabel}". Open your invite link to join: ${inviteUrl} (expires at ${params.expiresAt}).`;
    await this.driver
      .prepare(
        `INSERT INTO dev_email_outbox (
          id, recipient_email, subject, template_type, preview_body_text, action_token_preview_only, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        params.recipientEmail.toLowerCase().trim(),
        subject,
        'invitation',
        body,
        params.rawToken,
        new Date().toISOString(),
      )
      .run();
  }

  async sendPasswordRecoveryEmail(params: {
    recipientEmail: string;
    rawToken: string;
    expiresAt: string;
  }): Promise<void> {
    if (this.env.NODE_ENV === 'production') {
      return;
    }
    const id = `eml_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const subject = 'RUN APPAREL Tech Pack Studio — Single-Use Password Recovery';
    const body = `A password reset was requested for ${params.recipientEmail}. Single-use recovery token expires at ${params.expiresAt}.`;
    await this.driver
      .prepare(
        `INSERT INTO dev_email_outbox (
          id, recipient_email, subject, template_type, preview_body_text, action_token_preview_only, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        params.recipientEmail.toLowerCase().trim(),
        subject,
        'password_recovery',
        body,
        params.rawToken,
        new Date().toISOString(),
      )
      .run();
  }

  /**
   * Captures safe workflow notification email previews in local/dev outbox only.
   * Contains NO confidential BOM/POM payload values and NO raw auth tokens.
   * No external email provider is configured or claimed.
   */
  async sendWorkflowNotificationEmail(params: {
    recipientEmail: string;
    subject: string;
    bodyText: string;
  }): Promise<void> {
    if (this.env.NODE_ENV === 'production') {
      return;
    }
    const id = `eml_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    await this.driver
      .prepare(
        `INSERT INTO dev_email_outbox (
          id, recipient_email, subject, template_type, preview_body_text, action_token_preview_only, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        params.recipientEmail.toLowerCase().trim(),
        params.subject.slice(0, 220),
        'workflow_notification',
        params.bodyText.slice(0, 800),
        null,
        new Date().toISOString(),
      )
      .run();
  }
}

/**
 * Validates CSRF token and optional Origin/Referer header on state-changing requests.
 */
export function verifyCsrfAndOrigin(params: {
  method: string;
  expectedCsrfToken: string;
  providedCsrfHeader?: string | null;
  originHeader?: string | null;
  hostHeader?: string | null;
}): void {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (safeMethods.has(params.method.toUpperCase())) {
    return;
  }

  if (!params.providedCsrfHeader || !timingSafeStringEqual(params.providedCsrfHeader, params.expectedCsrfToken)) {
    throw new CsrfValidationError('CSRF token validation failed: missing or invalid x-csrf-token header.');
  }

  if (params.originHeader && params.hostHeader) {
    try {
      const parsedOrigin = new URL(params.originHeader);
      const expectedHost = params.hostHeader.split(',')[0].trim();
      if (parsedOrigin.host !== expectedHost) {
        throw new CsrfValidationError(
          `Cross-origin state-changing request rejected: Origin "${parsedOrigin.host}" does not match Host "${expectedHost}".`,
        );
      }
    } catch (err) {
      if (err instanceof CsrfValidationError) throw err;
      throw new CsrfValidationError('Malformed Origin header on state-changing request.');
    }
  }
}

/**
 * Production-Grade Invitation, Account, Session & Bootstrap Service (Prompt 03 §3, §4, §5, §13).
 */
export class AccountSessionService {
  public readonly emailAdapter: IEmailDeliveryAdapter;
  public readonly rateLimiter: AuthRateLimiter;
  public readonly ipRateLimiter: AuthRateLimiter;
  public readonly signupIpRateLimiter: AuthRateLimiter;
  private readonly env: NodeJS.ProcessEnv;
  private readonly lastActiveThrottleMs: number;

  constructor(
    private readonly driver: ID1CompatibleSqlDriver,
    options?: {
      emailAdapter?: IEmailDeliveryAdapter;
      rateLimiter?: AuthRateLimiter;
      ipRateLimiter?: AuthRateLimiter;
      signupIpRateLimiter?: AuthRateLimiter;
      env?: NodeJS.ProcessEnv;
      lastActiveThrottleMs?: number;
    },
  ) {
    this.env = options?.env ?? process.env;
    this.emailAdapter = options?.emailAdapter ?? new SqliteDevEmailCaptureAdapter(driver, this.env);
    this.rateLimiter = options?.rateLimiter ?? new AuthRateLimiter(6, 60_000, 10_000);
    this.ipRateLimiter = options?.ipRateLimiter ?? new AuthRateLimiter(20, 60_000, 10_000);
    this.signupIpRateLimiter = options?.signupIpRateLimiter ?? new AuthRateLimiter(5, 60_000, 10_000);
    const rawThrottleMs = options?.lastActiveThrottleMs;
    this.lastActiveThrottleMs =
      typeof rawThrottleMs === 'number' && Number.isFinite(rawThrottleMs)
        ? Math.max(0, rawThrottleMs)
        : DEFAULT_SESSION_LAST_ACTIVE_THROTTLE_MS;
  }

  private async recordAudit(event: {
    actorUserId: string;
    actorRole: WorkspaceRole;
    organizationId: string;
    action: AuditAction;
    summary: string;
    metadata?: Record<string, unknown>;
  }): Promise<AuditEvent> {
    const fullEvent: AuditEvent = AuditEventSchema.parse({
      id: `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorUserId: event.actorUserId,
      actorRole: event.actorRole,
      organizationId: event.organizationId,
      action: event.action,
      summary: event.summary,
      metadata: event.metadata ?? {},
    });

    await this.driver
      .prepare(
        `INSERT INTO audit_events (
          id, timestamp, actor_user_id, actor_role, organization_id,
          action, target_project_id, summary, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        fullEvent.id,
        fullEvent.timestamp,
        fullEvent.actorUserId,
        fullEvent.actorRole,
        fullEvent.organizationId,
        fullEvent.action,
        null,
        fullEvent.summary,
        JSON.stringify(fullEvent.metadata),
      )
      .run();

    return fullEvent;
  }

  /**
   * Checks whether First-Admin Bootstrap is available or permanently locked.
   */
  async getBootstrapStatus(env: NodeJS.ProcessEnv = process.env): Promise<{
    isBootstrapped: boolean;
    adminCount: number;
    bootstrapTokenConfigured: boolean;
  }> {
    const adminRow = await this.driver
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'")
      .first<{ cnt: number }>();
    const settingRow = await this.driver
      .prepare("SELECT value_json FROM system_settings WHERE key = 'admin_bootstrap_completed'")
      .first<{ value_json: string }>();

    const adminCount = Number(adminRow?.cnt ?? 0);
    const isBootstrapped = adminCount > 0 || Boolean(settingRow);
    const configuredSecret = (env.ADMIN_BOOTSTRAP_TOKEN ?? '').trim();

    return {
      isBootstrapped,
      adminCount,
      bootstrapTokenConfigured: configuredSecret.length > 0,
    };
  }

  /**
   * One-time guarded First-Admin Bootstrap (Prompt 03 §5).
   * Permanently locks once the first administrator account is provisioned.
   */
  async bootstrapFirstAdmin(
    input: {
      bootstrapSecret: string;
      email: string;
      displayName: string;
      password: string;
      ipAddress?: string;
      userAgent?: string;
    },
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<{
    user: AccountProfileRecord;
    rawSessionToken: string;
    csrfToken: string;
    sessionId: string;
  }> {
    this.rateLimiter.checkAndRecordAttempt(`bootstrap:${input.ipAddress || 'local'}`);

    const status = await this.getBootstrapStatus(env);
    if (status.isBootstrapped) {
      throw new AuthorizationError(
        'First-admin bootstrap is permanently locked because an administrator account has already been initialized.',
      );
    }

    const configuredSecret = (env.ADMIN_BOOTSTRAP_TOKEN ?? '').trim();
    if (!configuredSecret) {
      throw new AuthorizationError(
        'First-admin bootstrap requires ADMIN_BOOTSTRAP_TOKEN to be configured in the server environment.',
      );
    }

    if (!input.bootstrapSecret || !timingSafeStringEqual(input.bootstrapSecret.trim(), configuredSecret)) {
      await this.recordAudit({
        actorUserId: 'anonymous_bootstrap',
        actorRole: 'customer',
        organizationId: 'org_run_apparel_internal',
        action: 'auth.unauthorized_rejected',
        summary: 'Rejected first-admin bootstrap attempt with invalid ADMIN_BOOTSTRAP_TOKEN.',
        metadata: { ipAddress: input.ipAddress || '127.0.0.1' },
      });
      throw new AuthorizationError('Invalid ADMIN_BOOTSTRAP_TOKEN secret.');
    }

    const email = input.email.trim().toLowerCase();
    const displayName = input.displayName.trim();
    if (!email.includes('@') || displayName.length < 2) {
      throw new Error('Valid administrator email and display name are required.');
    }
    validatePasswordStrength(input.password);

    const { passwordHashHex, saltHex } = await hashPasswordScrypt(input.password);
    const nowIso = new Date().toISOString();
    const userId = `usr_admin_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const orgId = 'org_run_apparel_internal';
    const orgName = 'RUN APPAREL Operations & Governance';

    await this.driver.batch([
      this.driver
        .prepare(
          `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
           VALUES (?, ?, 'run-apparel-internal', 'internal', 'active', ?, ?)
           ON CONFLICT(id) DO NOTHING`,
        )
        .bind(orgId, orgName, nowIso, nowIso),
      this.driver
        .prepare(
          `INSERT INTO users (
            id, email, display_name, password_hash, password_salt, role,
            organization_id, organization_name, status, created_at, updated_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, 'admin', ?, ?, 'active', ?, ?, ?)`,
        )
        .bind(userId, email, displayName, passwordHashHex, saltHex, orgId, orgName, nowIso, nowIso, nowIso),
      this.driver
        .prepare(
          `INSERT INTO system_settings (key, value_json, updated_at)
           VALUES ('admin_bootstrap_completed', ?, ?)`,
        )
        .bind(JSON.stringify({ bootstrappedByUserId: userId, completedAt: nowIso }), nowIso),
    ]);

    await this.recordAudit({
      actorUserId: userId,
      actorRole: 'admin',
      organizationId: orgId,
      action: 'auth.admin_bootstrapped',
      summary: `First administrator account (${email}) bootstrapped and one-time bootstrap permanently locked.`,
      metadata: { userId, email },
    });

    const session = await this.createSessionInternal({
      userId,
      role: 'admin',
      organizationId: orgId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    return {
      user: {
        id: userId,
        email,
        displayName,
        role: 'admin',
        organizationId: orgId,
        organizationName: orgName,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
        lastLoginAt: nowIso,
      },
      ...session,
    };
  }

  /**
   * Creates a single-use, time-limited invitation (Prompt 03 §3).
   * Only Administrators may issue invitations or assign `staff` / `admin` roles.
   */
  async createInvitation(
    actor: ActorIdentity,
    input: {
      email: string;
      role: WorkspaceRole;
      brandRole?: BrandRole;
      organizationId?: string;
      organizationName?: string;
      expiresInHours?: number;
      inviteBaseUrl?: string;
    },
  ): Promise<{ invitation: InvitationRecord; rawToken: string; inviteUrl: string }> {
    if (actor.role !== 'admin') {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected unauthorized invitation creation attempt by ${actor.userId} (${actor.role})`,
        metadata: { requestedRole: input.role, targetEmail: input.email },
      });
      throw new AuthorizationError('Only Administrators are authorized to issue account invitations.');
    }

    const parsedRole = WorkspaceRoleSchema.parse(input.role);
    const email = input.email.trim().toLowerCase();
    if (!email.includes('@')) {
      throw new Error('A valid recipient email address is required.');
    }

    const isInternalRole = parsedRole === 'staff' || parsedRole === 'admin';
    const workspaceType = isInternalRole ? 'internal' : parsedRole === 'factory' ? 'factory' : 'customer';
    const targetOrgId = isInternalRole
      ? 'org_run_apparel_internal'
      : input.organizationId?.trim() || `org_cust_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const existingOrganization = await this.driver
      .prepare('SELECT name, organization_type, status FROM organizations WHERE id = ?')
      .bind(targetOrgId)
      .first<{ name: string; organization_type: string; status: string }>();
    if (
      !isInternalRole &&
      existingOrganization &&
      (existingOrganization.organization_type !== workspaceType || existingOrganization.status !== 'active')
    ) {
      throw new Error(`Choose an active ${workspaceType} workspace.`);
    }
    const requestedOrgName = input.organizationName?.trim();
    if (!isInternalRole && !existingOrganization && !requestedOrgName) {
      throw new Error(`Enter a name for the new ${workspaceType} workspace.`);
    }
    const targetOrgName =
      existingOrganization?.name ?? (isInternalRole ? 'RUN APPAREL Technical Development' : (requestedOrgName ?? ''));

    const expiresInHours = input.expiresInHours ?? DEFAULT_INVITATION_TTL_HOURS;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + expiresInHours * 3600 * 1000).toISOString();

    const rawToken = `inv_${generateSecureOpaqueToken(32)}`;
    const tokenHash = hashOpaqueToken(rawToken);
    const invitationId = `invrec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const slug = targetOrgId.replace(/[^a-z0-9-]/gi, '-').toLowerCase();
    const resolvedBrandRole: BrandRole | undefined =
      parsedRole === 'customer' ? (input.brandRole ? BrandRoleSchema.parse(input.brandRole) : 'editor') : undefined;
    const inviteUrl = buildInviteUrl(
      rawToken,
      input.inviteBaseUrl || this.env.PUBLIC_APP_URL || this.env.APP_BASE_URL,
      this.env,
    );

    await this.driver.batch([
      this.driver
        .prepare(
          `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, ?)
           ON CONFLICT(id) DO NOTHING`,
        )
        .bind(targetOrgId, targetOrgName, slug, workspaceType, nowIso, nowIso),
      this.driver
        .prepare(
          `INSERT INTO invitations (
            id, token_hash, email, role, brand_role, organization_id, organization_name,
            invited_by_user_id, status, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        )
        .bind(
          invitationId,
          tokenHash,
          email,
          parsedRole,
          resolvedBrandRole ?? null,
          targetOrgId,
          targetOrgName,
          actor.userId,
          expiresAtIso,
          nowIso,
        ),
    ]);

    await this.emailAdapter.sendInvitationEmail({
      recipientEmail: email,
      organizationName: targetOrgName,
      role: parsedRole,
      brandRole: resolvedBrandRole,
      rawToken,
      inviteUrl,
      expiresAt: expiresAtIso,
    });

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.invitation_created',
      summary: `Issued ${parsedRole} invitation to ${email} for organization ${targetOrgName}`,
      metadata: {
        invitationId,
        role: parsedRole,
        brandRole: resolvedBrandRole,
        targetOrganizationId: targetOrgId,
        expiresAt: expiresAtIso,
      },
    });

    return {
      invitation: {
        id: invitationId,
        email,
        role: parsedRole,
        brandRole: resolvedBrandRole,
        organizationId: targetOrgId,
        organizationName: targetOrgName,
        invitedByUserId: actor.userId,
        status: 'pending',
        expiresAt: expiresAtIso,
        acceptedAt: null,
        acceptedByUserId: null,
        createdAt: nowIso,
      },
      rawToken,
      inviteUrl,
    };
  }

  /**
   * Inspects an invitation token without consuming it.
   */
  async inspectInvitationByToken(rawToken: string): Promise<{
    id: string;
    email: string;
    role: WorkspaceRole;
    brandRole?: BrandRole;
    organizationId: string;
    organizationName: string;
    status: 'pending' | 'accepted' | 'cancelled' | 'expired';
    expiresAt: string;
  }> {
    if (!rawToken || rawToken.trim().length < 10) {
      throw new AuthenticationError('Invalid or missing invitation token.');
    }
    const tokenHash = hashOpaqueToken(rawToken.trim());
    const row = await this.driver
      .prepare(
        `SELECT id, email, role, brand_role, organization_id, organization_name, status, expires_at
         FROM invitations WHERE token_hash = ?`,
      )
      .bind(tokenHash)
      .first<InspectedInvitationSqlRow>();

    if (!row) {
      throw new AuthenticationError('Invitation token is invalid or does not exist.');
    }

    let status: InvitationStatus = row.status;
    if (isPendingInvitationExpired(row)) {
      status = 'expired';
      await this.driver.prepare("UPDATE invitations SET status = 'expired' WHERE id = ?").bind(row.id).run();
    }

    return {
      id: row.id,
      email: row.email,
      role: row.role,
      brandRole: normalizeBrandRole(row.role, row.brand_role, false),
      organizationId: row.organization_id,
      organizationName: row.organization_name,
      status,
      expiresAt: row.expires_at,
    };
  }

  /**
   * Accepts a single-use invitation, activates the user account, and establishes an authenticated session.
   * Any client-supplied role parameter is ignored; the role and organization come strictly from the server invitation row.
   */
  async acceptInvitation(input: {
    rawToken: string;
    displayName: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{
    user: AccountProfileRecord;
    rawSessionToken: string;
    csrfToken: string;
    sessionId: string;
  }> {
    this.rateLimiter.checkAndRecordAttempt(`invite-accept:${input.ipAddress || 'local'}`);

    const inspected = await this.inspectInvitationByToken(input.rawToken);
    if (inspected.status === 'expired') {
      await this.recordAudit({
        actorUserId: 'anonymous_invitee',
        actorRole: inspected.role,
        organizationId: inspected.organizationId,
        action: 'auth.invitation_rejected',
        summary: `Rejected expired invitation acceptance for ${inspected.email}`,
        metadata: { invitationId: inspected.id, reason: 'expired' },
      });
      throw new AuthenticationError(
        'This invitation has expired. Please request a new invitation from an administrator.',
      );
    }
    if (inspected.status === 'accepted') {
      await this.recordAudit({
        actorUserId: 'anonymous_invitee',
        actorRole: inspected.role,
        organizationId: inspected.organizationId,
        action: 'auth.invitation_rejected',
        summary: `Rejected reused single-use invitation for ${inspected.email}`,
        metadata: { invitationId: inspected.id, reason: 'already_used' },
      });
      throw new AuthenticationError('This single-use invitation has already been accepted and cannot be reused.');
    }
    if (inspected.status === 'cancelled') {
      await this.recordAudit({
        actorUserId: 'anonymous_invitee',
        actorRole: inspected.role,
        organizationId: inspected.organizationId,
        action: 'auth.invitation_rejected',
        summary: `Rejected cancelled invitation for ${inspected.email}`,
        metadata: { invitationId: inspected.id, reason: 'cancelled' },
      });
      throw new AuthenticationError('This invitation was cancelled by an administrator.');
    }

    const displayName = input.displayName.trim();
    if (displayName.length < 2 || displayName.length > 120) {
      throw new Error('Display name must be between 2 and 120 characters.');
    }
    validatePasswordStrength(input.password);

    const existingUser = await this.driver
      .prepare('SELECT id FROM users WHERE email = ?')
      .bind(inspected.email)
      .first<{ id: string }>();
    if (existingUser) {
      throw new Error('An active account with this email address already exists.');
    }

    // Preserve predetermined fixture userId if email matches a known starter owner so existing project ownership links seamlessly
    const knownEmailUserIdMap: Record<string, string> = {
      'elena@atelier-nord.example': 'usr_cust_alpha_01',
      'marcus@vertextrack.example': 'usr_cust_beta_01',
      'sora.takahashi@wear-run.example': 'usr_run_staff_01',
    };
    const userId = knownEmailUserIdMap[inspected.email] || `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const { passwordHashHex, saltHex } = await hashPasswordScrypt(input.password);
    const nowIso = new Date().toISOString();

    // First customer in a brand organization becomes that brand's owner (`is_org_owner = 1`, `brand_role = 'owner'`).
    let isOrgOwnerFlag = 0;
    let effectiveBrandRole: BrandRole | undefined;
    if (inspected.role === 'customer') {
      const existingOrgCustomer = await this.driver
        .prepare("SELECT COUNT(*) as cnt FROM users WHERE organization_id = ? AND role = 'customer'")
        .bind(inspected.organizationId)
        .first<{ cnt: number }>();
      if (Number(existingOrgCustomer?.cnt ?? 0) === 0) {
        isOrgOwnerFlag = 1;
        effectiveBrandRole = 'owner';
      } else {
        effectiveBrandRole = inspected.brandRole === 'viewer' ? 'viewer' : 'editor';
      }
    }

    await this.driver.batch([
      this.driver
        .prepare(
          `INSERT INTO users (
            id, email, display_name, password_hash, password_salt, role, brand_role,
            organization_id, organization_name, status, is_org_owner, created_at, updated_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        )
        .bind(
          userId,
          inspected.email,
          displayName,
          passwordHashHex,
          saltHex,
          inspected.role,
          effectiveBrandRole ?? null,
          inspected.organizationId,
          inspected.organizationName,
          isOrgOwnerFlag,
          nowIso,
          nowIso,
          nowIso,
        ),
      this.driver
        .prepare(
          `UPDATE invitations
           SET status = 'accepted', accepted_at = ?, accepted_by_user_id = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .bind(nowIso, userId, inspected.id),
      ...(inspected.role === 'factory'
        ? [
            this.driver
              .prepare(
                `UPDATE brand_factory_links
                 SET status = 'active', updated_at = ?
                 WHERE factory_organization_id = ? AND status = 'invited'`,
              )
              .bind(nowIso, inspected.organizationId),
          ]
        : []),
    ]);

    await this.recordAudit({
      actorUserId: userId,
      actorRole: inspected.role,
      organizationId: inspected.organizationId,
      action: 'auth.invitation_accepted',
      summary: `Accepted invitation and activated ${inspected.role} account for ${inspected.email}`,
      metadata: {
        invitationId: inspected.id,
        isOrgOwner: isOrgOwnerFlag === 1,
        brandRole: effectiveBrandRole,
      },
    });

    const session = await this.createSessionInternal({
      userId,
      role: inspected.role,
      organizationId: inspected.organizationId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    return {
      user: {
        id: userId,
        email: inspected.email,
        displayName,
        role: inspected.role,
        brandRole: effectiveBrandRole,
        organizationId: inspected.organizationId,
        organizationName: inspected.organizationName,
        isOrgOwner: isOrgOwnerFlag === 1,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
        lastLoginAt: nowIso,
      },
      ...session,
    };
  }

  /**
   * Provisions a new self-serve customer brand workspace on a 14-day free trial
   * with a default 3-seat cap and an active Brand owner user.
   */
  async signupSelfServeTrial(
    input: {
      organizationName: string;
      displayName: string;
      email: string;
      password: string;
      ipAddress?: string;
      userAgent?: string;
    },
    env: NodeJS.ProcessEnv = this.env,
  ): Promise<{
    user: AccountProfileRecord;
    rawSessionToken: string;
    csrfToken: string;
    sessionId: string;
    trialEndsAt: string;
    seatLimit: number;
  }> {
    if (!isSelfServeSignupAllowed(env)) {
      throw new AuthorizationError('Self-serve workspace signup is currently disabled.');
    }

    const ip = (input.ipAddress || 'local').trim() || 'local';
    this.signupIpRateLimiter.checkAndRecordAttempt(`signup-ip:${ip}`);

    const organizationName = (input.organizationName ?? '').trim();
    if (organizationName.length < 2 || organizationName.length > 80) {
      throw new Error('Brand name must be between 2 and 80 characters.');
    }

    const displayName = (input.displayName ?? '').trim();
    if (displayName.length < 2 || displayName.length > 80) {
      throw new Error('Full name must be between 2 and 80 characters.');
    }

    const email = (input.email ?? '').trim().toLowerCase();
    if (!email.includes('@') || /\s/.test(email) || email.split('@')[1]?.indexOf('.') === -1) {
      throw new Error('Enter a valid email address.');
    }

    validatePasswordStrength(input.password);

    const existingUser = await this.driver
      .prepare('SELECT id FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string }>();
    if (existingUser) {
      throw new Error('An account with that email address already exists. Sign in or reset your password instead.');
    }

    const { passwordHashHex, saltHex } = await hashPasswordScrypt(input.password);
    const now = new Date();
    const nowIso = now.toISOString();
    const trialEndsAt = new Date(now.getTime() + TRIAL_DURATION_DAYS * 24 * 3600 * 1000).toISOString();
    const organizationId = `org_trial_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const slugBase = organizationName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    const slug = `${slugBase || 'brand'}-${crypto.randomBytes(4).toString('hex')}`;
    const userId = `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    await this.driver.batch([
      this.driver
        .prepare(
          `INSERT INTO organizations (
            id, name, slug, organization_type, status,
            plan_tier, subscription_status, trial_ends_at, seat_limit, billing_cycle,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'customer', 'active', 'trial', 'trialing', ?, ?, 'monthly', ?, ?)`,
        )
        .bind(organizationId, organizationName, slug, trialEndsAt, TRIAL_SEAT_LIMIT, nowIso, nowIso),
      this.driver
        .prepare(
          `INSERT INTO users (
            id, email, display_name, password_hash, password_salt, role, brand_role,
            organization_id, organization_name, status, is_org_owner, created_at, updated_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, 'customer', 'owner', ?, ?, 'active', 1, ?, ?, ?)`,
        )
        .bind(
          userId,
          email,
          displayName,
          passwordHashHex,
          saltHex,
          organizationId,
          organizationName,
          nowIso,
          nowIso,
          nowIso,
        ),
    ]);

    await this.recordAudit({
      actorUserId: userId,
      actorRole: 'customer',
      organizationId,
      action: 'auth.self_serve_signup',
      summary: `Self-serve 14-day trial workspace created for ${organizationName} (${email})`,
      metadata: { planTier: 'trial', seatLimit: TRIAL_SEAT_LIMIT, trialEndsAt },
    });

    const session = await this.createSessionInternal({
      userId,
      role: 'customer',
      organizationId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    return {
      user: {
        id: userId,
        email,
        displayName,
        role: 'customer',
        brandRole: 'owner',
        organizationId,
        organizationName,
        isOrgOwner: true,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
        lastLoginAt: nowIso,
      },
      ...session,
      trialEndsAt,
      seatLimit: TRIAL_SEAT_LIMIT,
    };
  }

  /**
   * Cancels a pending invitation (Admin only).
   */
  async cancelInvitation(actor: ActorIdentity, invitationId: string): Promise<InvitationRecord> {
    if (actor.role !== 'admin') {
      throw new AuthorizationError('Only Administrators can cancel invitations.');
    }

    const row = await this.driver
      .prepare(`SELECT ${INVITATION_SELECT_COLUMNS} FROM invitations WHERE id = ?`)
      .bind(invitationId)
      .first<InvitationSqlRow>();

    if (!row) {
      throw new Error('Invitation not found.');
    }
    if (row.status !== 'pending') {
      throw new Error(`Cannot cancel invitation with status "${row.status}".`);
    }

    await this.driver.prepare("UPDATE invitations SET status = 'cancelled' WHERE id = ?").bind(invitationId).run();

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.invitation_cancelled',
      summary: `Cancelled pending invitation for ${row.email}`,
      metadata: { invitationId },
    });

    return mapInvitationRow(row, { status: 'cancelled' });
  }

  /**
   * Authenticates a user with email & password, rotating any pre-existing session to prevent session fixation.
   */
  async loginWithPassword(input: {
    email: string;
    password: string;
    existingSessionToken?: string | null;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{
    user: AccountProfileRecord;
    rawSessionToken: string;
    csrfToken: string;
    sessionId: string;
  }> {
    const email = (input.email ?? '').trim().toLowerCase();
    const ip = (input.ipAddress || 'local').trim() || 'local';
    const ipRateKey = `login-ip:${ip}`;
    const rateKey = `login:${hashRateLimitKeyPart(email)}:${ip}`;
    this.ipRateLimiter.checkAndRecordAttempt(ipRateKey);
    this.rateLimiter.checkAndRecordAttempt(rateKey);

    const row = await this.driver
      .prepare(
        `SELECT id, email, display_name, password_hash, password_salt, role, brand_role,
                organization_id, organization_name, status, is_org_owner, created_at, updated_at, last_login_at
         FROM users WHERE email = ?`,
      )
      .bind(email)
      .first<{
        id: string;
        email: string;
        display_name: string;
        password_hash: string;
        password_salt: string;
        role: WorkspaceRole;
        brand_role?: string | null;
        organization_id: string;
        organization_name: string;
        status: 'active' | 'suspended' | 'pending_activation';
        is_org_owner?: number;
        created_at: string;
        updated_at: string;
        last_login_at: string | null;
      }>();

    if (!row) {
      // Perform dummy scrypt computation to prevent user enumeration timing leaks
      await hashPasswordScrypt(input.password || 'dummy_password');
      await this.recordAudit({
        actorUserId: 'anonymous',
        actorRole: 'customer',
        organizationId: 'org_run_apparel_internal',
        action: 'auth.login_failed',
        summary: 'Authentication failed: invalid credentials.',
        metadata: { ipAddress: input.ipAddress || '127.0.0.1' },
      });
      throw new AuthenticationError('Invalid email address or password.');
    }

    const passwordValid = await verifyPasswordScrypt(input.password || '', row.password_hash, row.password_salt);

    if (!passwordValid) {
      await this.recordAudit({
        actorUserId: row.id,
        actorRole: row.role,
        organizationId: row.organization_id,
        action: 'auth.login_failed',
        summary: `Failed password login attempt for account ${row.id}`,
        metadata: { ipAddress: input.ipAddress || '127.0.0.1' },
      });
      throw new AuthenticationError('Invalid email address or password.');
    }

    if (row.status === 'suspended') {
      await this.recordAudit({
        actorUserId: row.id,
        actorRole: row.role,
        organizationId: row.organization_id,
        action: 'auth.login_failed',
        summary: `Blocked login attempt for suspended account ${row.id}`,
        metadata: { status: 'suspended' },
      });
      throw new AuthorizationError('This account has been suspended by an administrator.');
    }

    if (row.status !== 'active') {
      throw new AuthorizationError(`Account is not active (current status: ${row.status}).`);
    }

    // Session fixation defense: immediately revoke any pre-existing session cookie token
    if (input.existingSessionToken) {
      await this.revokeSessionByRawToken(input.existingSessionToken);
    }

    this.rateLimiter.resetBucket(rateKey);

    const nowIso = new Date().toISOString();
    await this.driver
      .prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?')
      .bind(nowIso, nowIso, row.id)
      .run();

    const session = await this.createSessionInternal({
      userId: row.id,
      role: row.role,
      organizationId: row.organization_id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    await this.recordAudit({
      actorUserId: row.id,
      actorRole: row.role,
      organizationId: row.organization_id,
      action: 'auth.login_succeeded',
      summary: `User ${row.display_name} (${row.role}) signed in and established session ${session.sessionId}`,
      metadata: { sessionId: session.sessionId },
    });

    return {
      user: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        brandRole: normalizeBrandRole(row.role, row.brand_role, row.is_org_owner),
        organizationId: row.organization_id,
        organizationName: row.organization_name,
        isOrgOwner: Boolean(row.is_org_owner),
        status: row.status,
        createdAt: row.created_at,
        updatedAt: nowIso,
        lastLoginAt: nowIso,
      },
      ...session,
    };
  }

  private async createSessionInternal(params: {
    userId: string;
    role: WorkspaceRole;
    organizationId: string;
    ipAddress?: string;
    userAgent?: string;
    ttlHours?: number;
  }): Promise<{ rawSessionToken: string; csrfToken: string; sessionId: string }> {
    const rawSessionToken = `sess_${generateSecureOpaqueToken(32)}`;
    const tokenHash = hashOpaqueToken(rawSessionToken);
    const csrfToken = `csrf_${generateSecureOpaqueToken(24)}`;
    const sessionId = `sid_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date();
    const nowIso = now.toISOString();
    const ttlHours = params.ttlHours ?? DEFAULT_SESSION_TTL_HOURS;
    const expiresAtIso = new Date(now.getTime() + ttlHours * 3600 * 1000).toISOString();

    await this.driver
      .prepare(
        `INSERT INTO sessions (
          id, token_hash, csrf_token, user_id, organization_id, role,
          ip_address, user_agent, created_at, expires_at, last_active_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        sessionId,
        tokenHash,
        csrfToken,
        params.userId,
        params.organizationId,
        params.role,
        params.ipAddress || '127.0.0.1',
        (params.userAgent || 'unknown').slice(0, 240),
        nowIso,
        expiresAtIso,
        nowIso,
      )
      .run();

    return { rawSessionToken, csrfToken, sessionId };
  }

  /**
   * Validates an opaque session token against the server database.
   * Rejects expired, revoked, or suspended user sessions.
   */
  async validateSessionToken(rawSessionToken?: string | null): Promise<{
    actor: ActorIdentity;
    csrfToken: string;
    sessionId: string;
    expiresAt: string;
  } | null> {
    if (!rawSessionToken?.trim()) {
      return null;
    }

    const tokenHash = hashOpaqueToken(rawSessionToken.trim());
    const row = await this.driver
      .prepare(
        `SELECT
          s.id as session_id,
          s.csrf_token,
          s.expires_at,
          s.revoked_at,
          s.last_active_at,
          u.id as user_id,
          u.email,
          u.display_name,
          u.role,
          u.brand_role,
          u.organization_id,
          u.organization_name,
          u.is_org_owner,
          u.status as user_status,
          o.organization_type as org_type,
          o.plan_tier as org_plan_tier,
          o.subscription_status as org_subscription_status,
          o.trial_ends_at as org_trial_ends_at
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         LEFT JOIN organizations o ON o.id = u.organization_id
         WHERE s.token_hash = ?`,
      )
      .bind(tokenHash)
      .first<{
        session_id: string;
        csrf_token: string;
        expires_at: string;
        revoked_at: string | null;
        last_active_at: string | null;
        user_id: string;
        email: string;
        display_name: string;
        role: WorkspaceRole;
        brand_role?: string | null;
        organization_id: string;
        organization_name: string;
        is_org_owner?: number;
        user_status: 'active' | 'suspended' | 'pending_activation';
        org_type?: string | null;
        org_plan_tier?: string | null;
        org_subscription_status?: string | null;
        org_trial_ends_at?: string | null;
      }>();

    if (!row) {
      return null;
    }

    if (row.revoked_at) {
      return null;
    }

    const nowMs = Date.now();
    if (new Date(row.expires_at).getTime() <= nowMs) {
      await this.driver
        .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?')
        .bind(new Date(nowMs).toISOString(), row.session_id)
        .run();
      return null;
    }

    if (row.user_status !== 'active') {
      return null;
    }

    const lastActiveMs = row.last_active_at ? Date.parse(row.last_active_at) : Number.NaN;
    if (!Number.isFinite(lastActiveMs) || nowMs - lastActiveMs >= this.lastActiveThrottleMs) {
      const nowIso = new Date(nowMs).toISOString();
      await this.driver
        .prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?')
        .bind(nowIso, row.session_id)
        .run();
    }

    const billingReadOnly =
      row.role === 'customer' &&
      computeBillingReadOnly({
        organizationType: row.org_type ?? 'customer',
        subscriptionStatus: row.org_subscription_status,
        trialEndsAt: row.org_trial_ends_at,
      });

    return {
      actor: {
        userId: row.user_id,
        displayName: row.display_name,
        email: row.email,
        role: row.role,
        brandRole: normalizeBrandRole(row.role, row.brand_role, row.is_org_owner),
        organizationId: row.organization_id,
        organizationName: row.organization_name,
        isDevelopmentFixture: false,
        isOrgOwner: Boolean(row.is_org_owner),
        sessionId: row.session_id,
        accountStatus: row.user_status,
        billingReadOnly,
        planTier: row.role === 'customer' ? normalizePlanTier(row.org_plan_tier) : undefined,
        subscriptionStatus:
          row.role === 'customer' ? normalizeSubscriptionStatus(row.org_subscription_status) : undefined,
      },
      csrfToken: row.csrf_token,
      sessionId: row.session_id,
      expiresAt: row.expires_at,
    };
  }

  /**
   * Revokes a session by its raw opaque token (e.g. on logout).
   */
  async revokeSessionByRawToken(rawSessionToken: string, actor?: ActorIdentity): Promise<boolean> {
    const tokenHash = hashOpaqueToken(rawSessionToken.trim());
    const existing = await this.driver
      .prepare('SELECT id, user_id, role, organization_id FROM sessions WHERE token_hash = ?')
      .bind(tokenHash)
      .first<{ id: string; user_id: string; role: WorkspaceRole; organization_id: string }>();

    if (!existing) {
      return false;
    }

    const nowIso = new Date().toISOString();
    await this.driver.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').bind(nowIso, existing.id).run();

    await this.recordAudit({
      actorUserId: actor?.userId || existing.user_id,
      actorRole: actor?.role || existing.role,
      organizationId: actor?.organizationId || existing.organization_id,
      action: 'auth.logout',
      summary: `Ended and invalidated session ${existing.id}`,
      metadata: { sessionId: existing.id },
    });

    return true;
  }

  /**
   * Revokes a specific session by ID (permitted for the session owner or an Administrator).
   */
  async revokeSessionById(actor: ActorIdentity, sessionId: string): Promise<void> {
    const row = await this.driver
      .prepare('SELECT id, user_id, organization_id FROM sessions WHERE id = ?')
      .bind(sessionId)
      .first<{ id: string; user_id: string; organization_id: string }>();

    if (!row) {
      throw new Error('Session not found.');
    }

    if (actor.role !== 'admin' && row.user_id !== actor.userId) {
      throw new AuthorizationError('You can only revoke your own sessions.');
    }

    await this.driver
      .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), sessionId)
      .run();

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.session_revoked',
      summary: `Revoked session ${sessionId} for user ${row.user_id}`,
      metadata: { sessionId, targetUserId: row.user_id },
    });
  }

  /**
   * Lists active (non-revoked, non-expired) sessions for a user.
   */
  async listActiveSessionsForUser(actor: ActorIdentity, targetUserId = actor.userId): Promise<ActiveSessionSummary[]> {
    if (actor.role !== 'admin' && targetUserId !== actor.userId) {
      throw new AuthorizationError('Cannot inspect sessions belonging to another user.');
    }

    const nowIso = new Date().toISOString();
    const rows = await this.driver
      .prepare(
        `SELECT id, user_id, role, organization_id, ip_address, user_agent,
                created_at, expires_at, last_active_at
         FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY last_active_at DESC`,
      )
      .bind(targetUserId, nowIso)
      .all<{
        id: string;
        user_id: string;
        role: WorkspaceRole;
        organization_id: string;
        ip_address: string;
        user_agent: string;
        created_at: string;
        expires_at: string;
        last_active_at: string;
      }>();

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      role: r.role,
      organizationId: r.organization_id,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      lastActiveAt: r.last_active_at,
      isCurrent: r.id === actor.sessionId,
    }));
  }

  /**
   * Suspends a user account and immediately revokes all of its active sessions (Prompt 03 §3 & §18).
   */
  async suspendUserAccount(
    actor: ActorIdentity,
    targetUserId: string,
    reason = 'Administrative suspension',
  ): Promise<AccountProfileRecord> {
    if (actor.role !== 'admin') {
      throw new AuthorizationError('Only Administrators can suspend user accounts.');
    }
    if (targetUserId === actor.userId) {
      throw new Error('Administrators cannot suspend their own currently active account.');
    }

    const nowIso = new Date().toISOString();
    await this.driver.batch([
      this.driver
        .prepare("UPDATE users SET status = 'suspended', updated_at = ? WHERE id = ?")
        .bind(nowIso, targetUserId),
      this.driver
        .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .bind(nowIso, targetUserId),
    ]);

    const updated = await this.getAccountProfile(actor, targetUserId);
    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.account_suspended',
      summary: `Suspended account ${updated.email} and revoked all active sessions`,
      metadata: { targetUserId, reason },
    });

    return updated;
  }

  /**
   * Reactivates a suspended user account (Admin only).
   */
  async reactivateUserAccount(actor: ActorIdentity, targetUserId: string): Promise<AccountProfileRecord> {
    if (actor.role !== 'admin') {
      throw new AuthorizationError('Only Administrators can reactivate user accounts.');
    }

    const nowIso = new Date().toISOString();
    await this.driver
      .prepare("UPDATE users SET status = 'active', updated_at = ? WHERE id = ?")
      .bind(nowIso, targetUserId)
      .run();

    const updated = await this.getAccountProfile(actor, targetUserId);
    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.account_activated',
      summary: `Reactivated user account ${updated.email}`,
      metadata: { targetUserId },
    });

    return updated;
  }

  /**
   * Requests a single-use, time-limited password recovery token.
   * Never discloses whether an email address exists in the database.
   */
  async requestPasswordRecovery(
    email: string,
    ipAddress = '127.0.0.1',
  ): Promise<{ accepted: true; devTokenForTestingOnly?: string }> {
    const cleanEmail = (email ?? '').trim().toLowerCase();
    const ip = (ipAddress || '127.0.0.1').trim() || '127.0.0.1';
    this.ipRateLimiter.checkAndRecordAttempt(`recovery-ip:${ip}`);
    this.rateLimiter.checkAndRecordAttempt(`recovery:${hashRateLimitKeyPart(cleanEmail)}:${ip}`);

    const userRow = await this.driver
      .prepare("SELECT id, email, role, organization_id, status FROM users WHERE email = ? AND status = 'active'")
      .bind(cleanEmail)
      .first<{
        id: string;
        email: string;
        role: WorkspaceRole;
        organization_id: string;
        status: string;
      }>();

    if (!userRow) {
      return { accepted: true };
    }

    const rawToken = `rec_${generateSecureOpaqueToken(32)}`;
    const tokenHash = hashOpaqueToken(rawToken);
    const id = `prt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + DEFAULT_RECOVERY_TTL_MINUTES * 60 * 1000).toISOString();

    await this.driver
      .prepare(
        `INSERT INTO password_recovery_tokens (id, token_hash, user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(id, tokenHash, userRow.id, expiresAtIso, nowIso)
      .run();

    await this.emailAdapter.sendPasswordRecoveryEmail({
      recipientEmail: userRow.email,
      rawToken,
      expiresAt: expiresAtIso,
    });

    await this.recordAudit({
      actorUserId: userRow.id,
      actorRole: userRow.role,
      organizationId: userRow.organization_id,
      action: 'auth.password_recovery_requested',
      summary: `Issued single-use password recovery token for ${userRow.id}`,
      metadata: { expiresAt: expiresAtIso },
    });

    return {
      accepted: true,
      devTokenForTestingOnly: process.env.NODE_ENV !== 'production' ? rawToken : undefined,
    };
  }

  /**
   * Resets a user's password using a valid single-use recovery token and revokes all existing sessions.
   */
  async resetPasswordWithToken(input: { rawToken: string; newPassword: string; ipAddress?: string }): Promise<void> {
    this.rateLimiter.checkAndRecordAttempt(`reset:${input.ipAddress || 'local'}`);
    if (!input.rawToken || input.rawToken.trim().length < 10) {
      throw new AuthenticationError('Invalid or expired password recovery token.');
    }
    validatePasswordStrength(input.newPassword);

    const tokenHash = hashOpaqueToken(input.rawToken.trim());
    const recRow = await this.driver
      .prepare(
        `SELECT id, user_id, expires_at, used_at
         FROM password_recovery_tokens WHERE token_hash = ?`,
      )
      .bind(tokenHash)
      .first<{ id: string; user_id: string; expires_at: string; used_at: string | null }>();

    if (!recRow || recRow.used_at || new Date(recRow.expires_at).getTime() <= Date.now()) {
      throw new AuthenticationError('Invalid, already used, or expired password recovery token.');
    }

    const userRow = await this.driver
      .prepare('SELECT id, role, organization_id, status FROM users WHERE id = ?')
      .bind(recRow.user_id)
      .first<{ id: string; role: WorkspaceRole; organization_id: string; status: string }>();

    if (userRow?.status !== 'active') {
      throw new AuthorizationError('Cannot reset password for an inactive or suspended account.');
    }

    const { passwordHashHex, saltHex } = await hashPasswordScrypt(input.newPassword);
    const nowIso = new Date().toISOString();

    await this.driver.batch([
      this.driver.prepare('UPDATE password_recovery_tokens SET used_at = ? WHERE id = ?').bind(nowIso, recRow.id),
      this.driver
        .prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?')
        .bind(passwordHashHex, saltHex, nowIso, userRow.id),
      this.driver
        .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .bind(nowIso, userRow.id),
    ]);

    await this.recordAudit({
      actorUserId: userRow.id,
      actorRole: userRow.role,
      organizationId: userRow.organization_id,
      action: 'auth.password_reset_completed',
      summary: `Completed single-use password reset and revoked existing sessions for ${userRow.id}`,
      metadata: { recoveryTokenId: recRow.id },
    });
  }

  /**
   * Returns a user's account profile (own profile or Admin inspection).
   */
  async getAccountProfile(actor: ActorIdentity, targetUserId = actor.userId): Promise<AccountProfileRecord> {
    if (actor.role !== 'admin' && targetUserId !== actor.userId) {
      throw new AuthorizationError('You do not have permission to view another user profile.');
    }

    const row = await this.driver
      .prepare(
        `SELECT id, email, display_name, role, organization_id, organization_name,
                status, created_at, updated_at, last_login_at
         FROM users WHERE id = ?`,
      )
      .bind(targetUserId)
      .first<{
        id: string;
        email: string;
        display_name: string;
        role: WorkspaceRole;
        organization_id: string;
        organization_name: string;
        status: 'active' | 'suspended' | 'pending_activation';
        created_at: string;
        updated_at: string;
        last_login_at: string | null;
      }>();

    if (!row) {
      throw new Error(`Account "${targetUserId}" not found.`);
    }

    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      organizationId: row.organization_id,
      organizationName: row.organization_name,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at,
    };
  }

  /**
   * Lists all user accounts (Admin only).
   */
  async listUsers(actor: ActorIdentity): Promise<AccountProfileRecord[]> {
    if (actor.role !== 'admin') {
      throw new AuthorizationError('Only Administrators can list user accounts.');
    }

    const rows = await this.driver
      .prepare(
        `SELECT id, email, display_name, role, organization_id, organization_name,
                status, created_at, updated_at, last_login_at
         FROM users ORDER BY created_at DESC`,
      )
      .all<{
        id: string;
        email: string;
        display_name: string;
        role: WorkspaceRole;
        organization_id: string;
        organization_name: string;
        status: 'active' | 'suspended' | 'pending_activation';
        created_at: string;
        updated_at: string;
        last_login_at: string | null;
      }>();

    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      displayName: r.display_name,
      role: r.role,
      organizationId: r.organization_id,
      organizationName: r.organization_name,
      status: r.status,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      lastLoginAt: r.last_login_at,
    }));
  }

  /**
   * Lists invitations (Admin only).
   */
  async listInvitations(actor: ActorIdentity): Promise<InvitationRecord[]> {
    if (actor.role !== 'admin') {
      throw new AuthorizationError('Only Administrators can list invitations.');
    }

    const rows = await this.driver
      .prepare(
        `SELECT ${INVITATION_SELECT_COLUMNS}
         FROM invitations ORDER BY created_at DESC`,
      )
      .all<InvitationSqlRow>();

    const nowMs = Date.now();
    return rows.map((row) => mapInvitationRow(row, { nowMs }));
  }

  /**
   * Lists captured development emails (Admin or non-production preview only).
   */
  async listDevEmailOutbox(
    actor: ActorIdentity,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<DevOutboxEmailRecord[]> {
    if (env.NODE_ENV === 'production') {
      throw new AuthorizationError('Development email capture outbox is disabled in production.');
    }
    if (actor.role !== 'admin') {
      throw new AuthorizationError('Only Administrators can inspect the development email outbox.');
    }

    const rows = await this.driver
      .prepare(
        `SELECT id, recipient_email, subject, template_type, preview_body_text,
                action_token_preview_only, created_at
         FROM dev_email_outbox ORDER BY created_at DESC LIMIT 50`,
      )
      .all<{
        id: string;
        recipient_email: string;
        subject: string;
        template_type: 'invitation' | 'password_recovery';
        preview_body_text: string;
        action_token_preview_only: string | null;
        created_at: string;
      }>();

    return rows.map((r) => ({
      id: r.id,
      recipientEmail: r.recipient_email,
      subject: r.subject,
      templateType: r.template_type,
      previewBodyText: r.preview_body_text,
      actionTokenPreviewOnly: r.action_token_preview_only ?? undefined,
      createdAt: r.created_at,
    }));
  }

  // ============================================================================
  // TASK 17: BRAND-OWNER SELF-SERVICE TEAM INVITATIONS (STRICT OWN-ORG CUSTOMER SCOPE)
  // ============================================================================

  private async verifyActiveBrandOwner(actor: ActorIdentity): Promise<void> {
    if (actor.role !== 'customer' || actor.accountStatus === 'suspended') {
      throw new AuthorizationError('Only a brand account owner can manage team invitations.');
    }
    const row = await this.driver
      .prepare('SELECT is_org_owner, status, organization_id FROM users WHERE id = ?')
      .bind(actor.userId)
      .first<{ is_org_owner?: number; status: string; organization_id: string }>();

    const isOwner =
      row !== null &&
      row !== undefined &&
      row.status === 'active' &&
      row.organization_id === actor.organizationId &&
      Number(row.is_org_owner ?? 0) === 1;

    if (!isOwner) {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected non-owner team invitation action by ${actor.userId}`,
      });
      throw new AuthorizationError('Only the brand account owner can invite or revoke teammates.');
    }
  }

  async listOrganizationMembers(actor: ActorIdentity): Promise<TeamMemberSummary[]> {
    if (actor.role !== 'customer' || actor.accountStatus === 'suspended') {
      throw new AuthorizationError('Only members of a brand workspace can view their team list.');
    }
    const rows = await this.driver
      .prepare(
        `SELECT id, email, display_name, role, brand_role, status, is_org_owner, created_at, last_login_at
         FROM users
         WHERE organization_id = ? AND role = 'customer'
         ORDER BY is_org_owner DESC, CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, created_at ASC`,
      )
      .bind(actor.organizationId)
      .all<{
        id: string;
        email: string;
        display_name: string;
        role: WorkspaceRole;
        brand_role?: string | null;
        status: 'active' | 'suspended' | 'pending_activation';
        is_org_owner?: number;
        created_at: string;
        last_login_at: string | null;
      }>();

    return rows.map((r) => {
      const isOrgOwner = Number(r.is_org_owner ?? 0) === 1;
      return {
        id: r.id,
        email: r.email,
        displayName: r.display_name,
        role: r.role,
        brandRole: normalizeBrandRole(r.role, r.brand_role, isOrgOwner) ?? 'editor',
        status: r.status,
        isOrgOwner,
        createdAt: r.created_at,
        lastLoginAt: r.last_login_at,
      };
    });
  }

  async listOrganizationInvitations(actor: ActorIdentity): Promise<InvitationRecord[]> {
    await this.verifyActiveBrandOwner(actor);

    const rows = await this.driver
      .prepare(
        `SELECT ${INVITATION_SELECT_COLUMNS}
         FROM invitations
         WHERE organization_id = ? AND role = 'customer'
         ORDER BY created_at DESC`,
      )
      .bind(actor.organizationId)
      .all<InvitationSqlRow>();

    const nowMs = Date.now();
    return rows.map((row) => mapInvitationRow(row, { nowMs }));
  }

  async createBrandTeamInvitation(
    actor: ActorIdentity,
    input: {
      email: string;
      role?: string;
      brandRole?: string;
      organizationId?: string;
      expiresInHours?: number;
      inviteBaseUrl?: string;
    },
  ): Promise<{ invitation: InvitationRecord; rawToken: string; inviteUrl: string }> {
    await this.verifyActiveBrandOwner(actor);

    // Block any privilege-escalation or cross-organization attempt explicitly with 403
    if (input.role !== undefined && input.role !== 'customer') {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected role escalation attempt (${input.role}) in brand team invite by ${actor.userId}`,
        metadata: { requestedRole: input.role },
      });
      throw new AuthorizationError('Brand team invitations are restricted to customer teammates only.');
    }
    if (input.organizationId !== undefined && input.organizationId.trim() !== actor.organizationId) {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected cross-organization team invite attempt (${input.organizationId}) by ${actor.userId}`,
        metadata: { requestedOrganizationId: input.organizationId },
      });
      throw new AuthorizationError('You can only invite teammates into your own brand workspace.');
    }

    const requestedBrandRole = input.brandRole === undefined ? 'editor' : input.brandRole.trim().toLowerCase();
    if (requestedBrandRole !== 'editor' && requestedBrandRole !== 'viewer') {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected invalid or privileged brandRole (${input.brandRole}) in brand team invite by ${actor.userId}`,
        metadata: { requestedBrandRole: input.brandRole },
      });
      throw new AuthorizationError('Teammates can only be invited with the editor or viewer brand role.');
    }
    const brandRole: BrandRole = requestedBrandRole;

    const email = input.email.trim().toLowerCase();
    if (!email.includes('@')) {
      throw new Error('Enter a valid teammate email address.');
    }

    const existingUser = await this.driver
      .prepare('SELECT id FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string }>();
    if (existingUser) {
      throw new Error('An account with that email address already exists.');
    }

    const orgRow = await this.driver
      .prepare(
        `SELECT organization_type, subscription_status, trial_ends_at, seat_limit
         FROM organizations
         WHERE id = ?`,
      )
      .bind(actor.organizationId)
      .first<{
        organization_type: string;
        subscription_status: string | null;
        trial_ends_at: string | null;
        seat_limit: number | null;
      }>();

    if (
      orgRow &&
      computeBillingReadOnly({
        organizationType: orgRow.organization_type,
        subscriptionStatus: orgRow.subscription_status,
        trialEndsAt: orgRow.trial_ends_at,
      })
    ) {
      throw new AuthorizationError('Your trial has ended. Upgrade your plan before inviting more teammates.');
    }

    const seatLimit = Math.max(1, Number(orgRow?.seat_limit ?? 25));
    const seatCheckNowIso = new Date().toISOString();
    const activeMembersRow = await this.driver
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE organization_id = ? AND status = 'active'")
      .bind(actor.organizationId)
      .first<{ cnt: number }>();
    const pendingInvitesRow = await this.driver
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM invitations
         WHERE organization_id = ? AND role = 'customer' AND status = 'pending' AND expires_at > ?`,
      )
      .bind(actor.organizationId, seatCheckNowIso)
      .first<{ cnt: number }>();

    const activeMembers = Number(activeMembersRow?.cnt ?? 0);
    const pendingInvitations = Number(pendingInvitesRow?.cnt ?? 0);
    const usedSeats = activeMembers + pendingInvitations;

    if (usedSeats >= seatLimit) {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'billing.seat_limit_rejected',
        summary: `Rejected teammate invite for ${email}: ${usedSeats} of ${seatLimit} seats used`,
        metadata: { usedSeats, seatLimit, activeMembers, pendingInvitations },
      });
      throw new SeatLimitExceededError({
        message: `Your workspace is using ${usedSeats} of ${seatLimit} seats. Upgrade your plan or revoke a pending invite before inviting another teammate.`,
        usedSeats,
        seatLimit,
        activeMembers,
        pendingInvitations,
      });
    }

    if (input.expiresInHours !== undefined && !Number.isFinite(input.expiresInHours)) {
      throw new Error('Invitation expiry must be a valid number of hours between 1 and 168.');
    }
    const expiresInHours = Math.max(1, Math.min(168, input.expiresInHours ?? DEFAULT_INVITATION_TTL_HOURS));
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + expiresInHours * 3600 * 1000).toISOString();

    const rawToken = `inv_${generateSecureOpaqueToken(32)}`;
    const tokenHash = hashOpaqueToken(rawToken);
    const invitationId = `invrec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const inviteUrl = buildInviteUrl(
      rawToken,
      input.inviteBaseUrl || this.env.PUBLIC_APP_URL || this.env.APP_BASE_URL,
      this.env,
    );

    await this.driver
      .prepare(
        `INSERT INTO invitations (
          id, token_hash, email, role, brand_role, organization_id, organization_name,
          invited_by_user_id, status, expires_at, created_at
        ) VALUES (?, ?, ?, 'customer', ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .bind(
        invitationId,
        tokenHash,
        email,
        brandRole,
        actor.organizationId,
        actor.organizationName,
        actor.userId,
        expiresAtIso,
        nowIso,
      )
      .run();

    await this.emailAdapter.sendInvitationEmail({
      recipientEmail: email,
      organizationName: actor.organizationName,
      role: 'customer',
      brandRole,
      rawToken,
      inviteUrl,
      expiresAt: expiresAtIso,
    });

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.invitation_created',
      summary: `Brand owner ${actor.displayName} invited teammate ${email} (${brandRole}) to ${actor.organizationName}`,
      metadata: { invitationId, role: 'customer', brandRole, targetOrganizationId: actor.organizationId },
    });

    return {
      invitation: {
        id: invitationId,
        email,
        role: 'customer',
        brandRole,
        organizationId: actor.organizationId,
        organizationName: actor.organizationName,
        invitedByUserId: actor.userId,
        status: 'pending',
        expiresAt: expiresAtIso,
        acceptedAt: null,
        acceptedByUserId: null,
        createdAt: nowIso,
      },
      rawToken,
      inviteUrl,
    };
  }

  /**
   * Lists factory workspaces visible to the caller:
   * - `staff` and `admin`: full directory of active factory organizations.
   * - `customer` (owner, editor, viewer): only active factory organizations linked to the caller's own brand org.
   * - `factory` / suspended: rejected with AuthorizationError.
   */
  async listFactoryWorkspacesForActor(
    actor: ActorIdentity,
  ): Promise<Array<{ id: string; name: string; linkStatus?: 'active' | 'invited' }>> {
    if (actor.accountStatus === 'suspended') {
      throw new AuthorizationError('Suspended accounts cannot browse factory workspaces.');
    }
    if (actor.role === 'staff' || actor.role === 'admin') {
      const records = await this.driver
        .prepare(
          "SELECT id, name FROM organizations WHERE organization_type = 'factory' AND status = 'active' ORDER BY name, id",
        )
        .all<{ id: string; name: string }>();
      return records;
    }
    if (actor.role === 'customer') {
      const records = await this.driver
        .prepare(
          `SELECT o.id, o.name, bfl.status AS link_status
           FROM brand_factory_links bfl
           INNER JOIN organizations o ON o.id = bfl.factory_organization_id
           WHERE bfl.brand_organization_id = ?
             AND bfl.status IN ('active', 'invited')
             AND o.organization_type = 'factory'
             AND o.status = 'active'
           ORDER BY o.name, o.id`,
        )
        .bind(actor.organizationId)
        .all<{ id: string; name: string; link_status: 'active' | 'invited' }>();
      return records.map((row) => ({
        id: row.id,
        name: row.name,
        linkStatus: row.link_status,
      }));
    }
    throw new AuthorizationError('Factory accounts cannot browse factory workspaces.');
  }

  /**
   * Brand-owner factory partner invitation:
   * - Strictly restricted to active brand owners (`role = 'customer'`, `is_org_owner = 1`).
   * - Strictly restricted to `role = 'factory'` (never escalates to `staff`, `admin`, or `customer`).
   * - Provisions a new factory workspace (or targets an already-linked factory workspace) and records
   *   a `brand_factory_links` row mapping the brand to the factory workspace.
   */
  async createBrandFactoryInvitation(
    actor: ActorIdentity,
    input: {
      email: string;
      factoryName?: string;
      factoryOrganizationId?: string;
      role?: string;
      expiresInHours?: number;
      inviteBaseUrl?: string;
    },
  ): Promise<{
    invitation: InvitationRecord;
    factoryWorkspace: { id: string; name: string; linkStatus: 'active' | 'invited' };
    rawToken: string;
    inviteUrl: string;
  }> {
    const isAllowedDevFixtureOwner =
      actor.isDevelopmentFixture === true &&
      actor.role === 'customer' &&
      actor.isOrgOwner === true &&
      actor.accountStatus !== 'suspended' &&
      isDevAuthFixturesAllowed(this.env);
    if (!isAllowedDevFixtureOwner) {
      await this.verifyActiveBrandOwner(actor);
    }

    if (input.role !== undefined && input.role !== 'factory') {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected role escalation attempt (${input.role}) in brand factory invite by ${actor.userId}`,
        metadata: { requestedRole: input.role },
      });
      throw new AuthorizationError('Brand factory invitations are restricted to factory partner accounts only.');
    }

    const email = input.email.trim().toLowerCase();
    if (!email.includes('@') || email.length > 254) {
      throw new Error('Enter a valid factory contact email address.');
    }

    const existingUser = await this.driver
      .prepare('SELECT id FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string }>();
    if (existingUser) {
      throw new Error('An account with that email address already exists.');
    }

    if (input.expiresInHours !== undefined && !Number.isFinite(input.expiresInHours)) {
      throw new Error('Invitation expiry must be a valid number of hours between 1 and 168.');
    }
    const expiresInHours = Math.max(1, Math.min(168, input.expiresInHours ?? DEFAULT_INVITATION_TTL_HOURS));
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + expiresInHours * 3600 * 1000).toISOString();

    let targetOrgId = input.factoryOrganizationId?.trim() || '';
    let targetOrgName = '';
    let linkStatus: 'active' | 'invited' = 'invited';

    if (targetOrgId) {
      const linked = await this.driver
        .prepare(
          `SELECT o.id, o.name, bfl.status AS link_status
           FROM brand_factory_links bfl
           INNER JOIN organizations o ON o.id = bfl.factory_organization_id
           WHERE bfl.brand_organization_id = ?
             AND bfl.factory_organization_id = ?
             AND bfl.status IN ('active', 'invited')
             AND o.organization_type = 'factory'
             AND o.status = 'active'`,
        )
        .bind(actor.organizationId, targetOrgId)
        .first<{ id: string; name: string; link_status: 'active' | 'invited' }>();
      if (!linked) {
        await this.recordAudit({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          action: 'auth.unauthorized_rejected',
          summary: `Rejected invite to unlinked factory workspace (${targetOrgId}) by ${actor.userId}`,
          metadata: { requestedFactoryOrganizationId: targetOrgId },
        });
        throw new AuthorizationError('You can only invite contacts into factory workspaces linked to your brand.');
      }
      targetOrgName = linked.name;
      linkStatus = linked.link_status;
    } else {
      const factoryName = (input.factoryName ?? '').trim();
      if (factoryName.length < 2 || factoryName.length > 120) {
        throw new Error('Enter a factory name (2–120 characters).');
      }
      targetOrgId = `org_fac_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      targetOrgName = factoryName;
      linkStatus = 'invited';
    }

    const rawToken = `inv_${generateSecureOpaqueToken(32)}`;
    const tokenHash = hashOpaqueToken(rawToken);
    const invitationId = `invrec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const slug = targetOrgId.replace(/[^a-z0-9-]/gi, '-').toLowerCase();
    const inviteUrl = buildInviteUrl(
      rawToken,
      input.inviteBaseUrl || this.env.PUBLIC_APP_URL || this.env.APP_BASE_URL,
      this.env,
    );

    await this.driver.batch([
      this.driver
        .prepare(
          `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
           VALUES (?, ?, ?, 'factory', 'active', ?, ?)
           ON CONFLICT(id) DO NOTHING`,
        )
        .bind(targetOrgId, targetOrgName, slug, nowIso, nowIso),
      this.driver
        .prepare(
          `INSERT INTO brand_factory_links (
             brand_organization_id, factory_organization_id, status, created_by_user_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(brand_organization_id, factory_organization_id)
           DO UPDATE SET updated_at = excluded.updated_at`,
        )
        .bind(actor.organizationId, targetOrgId, linkStatus, actor.userId, nowIso, nowIso),
      this.driver
        .prepare(
          `INSERT INTO invitations (
             id, token_hash, email, role, brand_role, organization_id, organization_name,
             invited_by_user_id, status, expires_at, created_at
           ) VALUES (?, ?, ?, 'factory', NULL, ?, ?, ?, 'pending', ?, ?)`,
        )
        .bind(invitationId, tokenHash, email, targetOrgId, targetOrgName, actor.userId, expiresAtIso, nowIso),
    ]);

    await this.emailAdapter.sendInvitationEmail({
      recipientEmail: email,
      organizationName: targetOrgName,
      role: 'factory',
      rawToken,
      inviteUrl,
      expiresAt: expiresAtIso,
    });

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'factory.invitation_created',
      summary: `Brand owner invited factory contact ${email} for ${targetOrgName}`,
      metadata: {
        invitationId,
        factoryOrganizationId: targetOrgId,
        factoryOrganizationName: targetOrgName,
        expiresAt: expiresAtIso,
      },
    });

    return {
      invitation: {
        id: invitationId,
        email,
        role: 'factory',
        organizationId: targetOrgId,
        organizationName: targetOrgName,
        invitedByUserId: actor.userId,
        status: 'pending',
        expiresAt: expiresAtIso,
        acceptedAt: null,
        acceptedByUserId: null,
        createdAt: nowIso,
      },
      factoryWorkspace: {
        id: targetOrgId,
        name: targetOrgName,
        linkStatus,
      },
      rawToken,
      inviteUrl,
    };
  }

  checkGuestLinkRateLimit(key: string): void {
    this.rateLimiter.checkAndRecordAttempt(`guest-link:${key}`);
  }

  async revokeBrandTeamInvitation(actor: ActorIdentity, invitationId: string): Promise<InvitationRecord> {
    await this.verifyActiveBrandOwner(actor);

    const row = await this.driver
      .prepare(`SELECT ${INVITATION_SELECT_COLUMNS} FROM invitations WHERE id = ?`)
      .bind(invitationId)
      .first<InvitationSqlRow>();

    if (!row) {
      throw new Error(`Invitation "${invitationId}" not found.`);
    }
    if (row.organization_id !== actor.organizationId || row.role !== 'customer') {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected cross-organization invitation revocation attempt (${invitationId}) by ${actor.userId}`,
      });
      throw new AuthorizationError('You can only revoke invitations belonging to your own brand workspace.');
    }
    if (row.status !== 'pending') {
      throw new Error(`Only pending invitations can be revoked (current status: ${row.status}).`);
    }

    await this.driver.prepare("UPDATE invitations SET status = 'cancelled' WHERE id = ?").bind(invitationId).run();

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.invitation_cancelled',
      summary: `Brand owner ${actor.displayName} revoked teammate invitation ${invitationId} (${row.email})`,
      metadata: { invitationId, email: row.email },
    });

    return mapInvitationRow(row, { status: 'cancelled' });
  }

  private async fetchBrandMemberRow(userId: string): Promise<BrandMemberRow | null> {
    const row = await this.driver
      .prepare(
        `SELECT id, email, display_name, role, brand_role, status, is_org_owner, created_at, last_login_at, organization_id
         FROM users WHERE id = ?`,
      )
      .bind(userId)
      .first<BrandMemberRow>();
    return row ?? null;
  }

  private async assertBrandMemberTarget(
    actor: ActorIdentity,
    targetUserId: string,
    target: BrandMemberRow | null,
    options: {
      crossOrgAuditSummary: string;
      crossOrgErrorMessage: string;
      ownerProtection?: {
        auditSummary: string;
        auditMetadata?: Record<string, unknown>;
        errorMessage: string;
      };
    },
  ): Promise<BrandMemberRow> {
    if (!target) {
      throw new Error(`Team member "${targetUserId}" not found.`);
    }
    if (target.organization_id !== actor.organizationId || target.role !== 'customer') {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: options.crossOrgAuditSummary,
        metadata: { targetUserId },
      });
      throw new AuthorizationError(options.crossOrgErrorMessage);
    }
    if (options.ownerProtection && (target.id === actor.userId || Number(target.is_org_owner ?? 0) === 1)) {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: options.ownerProtection.auditSummary,
        metadata: { targetUserId, ...options.ownerProtection.auditMetadata },
      });
      throw new AuthorizationError(options.ownerProtection.errorMessage);
    }
    return target;
  }

  /**
   * Owner-only: Changes an active non-owner brand teammate's role between `editor` and `viewer`.
   * Blocks self-demotion, owner demotion, and cross-organization changes.
   */
  async updateBrandMemberRole(
    actor: ActorIdentity,
    targetUserId: string,
    nextBrandRoleRaw: string,
  ): Promise<TeamMemberSummary> {
    await this.verifyActiveBrandOwner(actor);

    const requested = (nextBrandRoleRaw ?? '').trim().toLowerCase();
    if (requested !== 'editor' && requested !== 'viewer') {
      await this.recordAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected invalid brand role update (${nextBrandRoleRaw}) for ${targetUserId} by ${actor.userId}`,
        metadata: { targetUserId, requestedBrandRole: nextBrandRoleRaw },
      });
      throw new AuthorizationError(
        requested === 'owner'
          ? 'Use ownership transfer to assign the brand owner role.'
          : 'Brand member role must be either editor or viewer.',
      );
    }
    const nextBrandRole: BrandRole = requested;

    const target = await this.assertBrandMemberTarget(
      actor,
      targetUserId,
      await this.fetchBrandMemberRow(targetUserId),
      {
        crossOrgAuditSummary: `Rejected cross-organization member role change (${targetUserId}) by ${actor.userId}`,
        crossOrgErrorMessage: 'You can only manage teammates within your own brand workspace.',
        ownerProtection: {
          auditSummary: `Blocked brand owner self-demotion attempt by ${actor.userId}`,
          auditMetadata: { requestedBrandRole: nextBrandRole },
          errorMessage: 'You cannot demote the brand owner. Transfer ownership to another active teammate first.',
        },
      },
    );
    if (target.status !== 'active') {
      throw new Error('Only active teammates can have their role changed.');
    }

    const previousBrandRole = normalizeBrandRole(target.role, target.brand_role, target.is_org_owner) ?? 'editor';
    const nowIso = new Date().toISOString();

    await this.driver
      .prepare('UPDATE users SET brand_role = ?, updated_at = ? WHERE id = ? AND organization_id = ?')
      .bind(nextBrandRole, nowIso, target.id, actor.organizationId)
      .run();

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.role_changed',
      summary: `Brand owner ${actor.displayName} changed ${target.email} from ${previousBrandRole} to ${nextBrandRole}`,
      metadata: { targetUserId: target.id, previousBrandRole, newBrandRole: nextBrandRole },
    });

    return {
      id: target.id,
      email: target.email,
      displayName: target.display_name,
      role: target.role,
      brandRole: nextBrandRole,
      status: target.status,
      isOrgOwner: false,
      createdAt: target.created_at,
      lastLoginAt: target.last_login_at,
    };
  }

  /**
   * Owner-only: Removes a brand teammate by marking their account suspended and immediately
   * revoking all active sessions. Blocks self-removal and cross-organization removal.
   */
  async removeBrandMember(actor: ActorIdentity, targetUserId: string): Promise<TeamMemberSummary> {
    await this.verifyActiveBrandOwner(actor);

    const target = await this.assertBrandMemberTarget(
      actor,
      targetUserId,
      await this.fetchBrandMemberRow(targetUserId),
      {
        crossOrgAuditSummary: `Rejected cross-organization member removal (${targetUserId}) by ${actor.userId}`,
        crossOrgErrorMessage: 'You can only remove teammates from your own brand workspace.',
        ownerProtection: {
          auditSummary: `Blocked brand owner self-removal attempt by ${actor.userId}`,
          errorMessage:
            'You cannot remove yourself as brand owner. Transfer ownership to another active teammate first.',
        },
      },
    );

    const nowIso = new Date().toISOString();
    await this.driver.batch([
      this.driver
        .prepare("UPDATE users SET status = 'suspended', updated_at = ? WHERE id = ? AND organization_id = ?")
        .bind(nowIso, target.id, actor.organizationId),
      this.driver
        .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .bind(nowIso, target.id),
    ]);

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.member_removed',
      summary: `Brand owner ${actor.displayName} removed teammate ${target.email} and revoked all active sessions`,
      metadata: { targetUserId: target.id, targetEmail: target.email, sessionsRevoked: true },
    });

    return {
      id: target.id,
      email: target.email,
      displayName: target.display_name,
      role: target.role,
      brandRole: normalizeBrandRole(target.role, target.brand_role, false) ?? 'editor',
      status: 'suspended',
      isOrgOwner: false,
      createdAt: target.created_at,
      lastLoginAt: target.last_login_at,
    };
  }

  /**
   * Owner-only: Atomically transfers brand ownership to another active brand teammate.
   * The previous owner becomes an `editor` and the target becomes the sole `owner`.
   */
  async transferBrandOwnership(
    actor: ActorIdentity,
    targetUserId: string,
  ): Promise<{ previousOwner: TeamMemberSummary; newOwner: TeamMemberSummary }> {
    await this.verifyActiveBrandOwner(actor);

    if (!targetUserId || targetUserId.trim() === actor.userId) {
      throw new Error('Choose another active teammate to transfer brand ownership to.');
    }

    const [currentOwner, targetRow] = await Promise.all([
      this.fetchBrandMemberRow(actor.userId),
      this.fetchBrandMemberRow(targetUserId.trim()),
    ]);

    const target = await this.assertBrandMemberTarget(actor, targetUserId, targetRow, {
      crossOrgAuditSummary: `Rejected cross-organization ownership transfer (${targetUserId}) by ${actor.userId}`,
      crossOrgErrorMessage: 'You can only transfer ownership to an active teammate in your own brand workspace.',
    });
    if (target.status !== 'active') {
      throw new Error('Ownership can only be transferred to an active teammate.');
    }
    if (!currentOwner) {
      throw new AuthorizationError('Current brand owner record could not be verified.');
    }

    const nowIso = new Date().toISOString();
    await this.driver.batch([
      this.driver
        .prepare(
          `UPDATE users
           SET is_org_owner = 0, brand_role = 'editor', updated_at = ?
           WHERE id = ? AND organization_id = ? AND is_org_owner = 1`,
        )
        .bind(nowIso, currentOwner.id, actor.organizationId),
      this.driver
        .prepare(
          `UPDATE users
           SET is_org_owner = 1, brand_role = 'owner', updated_at = ?
           WHERE id = ? AND organization_id = ? AND status = 'active'`,
        )
        .bind(nowIso, target.id, actor.organizationId),
    ]);

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'auth.ownership_transferred',
      summary: `Brand ownership transferred from ${currentOwner.email} to ${target.email}`,
      metadata: {
        previousOwnerUserId: currentOwner.id,
        newOwnerUserId: target.id,
        organizationId: actor.organizationId,
      },
    });

    return {
      previousOwner: {
        id: currentOwner.id,
        email: currentOwner.email,
        displayName: currentOwner.display_name,
        role: currentOwner.role,
        brandRole: 'editor',
        status: currentOwner.status,
        isOrgOwner: false,
        createdAt: currentOwner.created_at,
        lastLoginAt: currentOwner.last_login_at,
      },
      newOwner: {
        id: target.id,
        email: target.email,
        displayName: target.display_name,
        role: target.role,
        brandRole: 'owner',
        status: target.status,
        isOrgOwner: true,
        createdAt: target.created_at,
        lastLoginAt: target.last_login_at,
      },
    };
  }
}
