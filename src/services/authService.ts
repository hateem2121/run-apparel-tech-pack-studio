import type { ProjectAssetRecord, TechPackProject } from '../domain/schemas';
import type { ActorIdentity, IIdentityAccessService } from './contracts';

export class AuthenticationError extends Error {
  public readonly statusCode = 401;
  constructor(message: string) {
    super(message);
    this.name = 'AuthenticationError';
  }
}

export class AuthorizationError extends Error {
  public readonly statusCode = 403;
  public readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'AuthorizationError';
    this.code = code;
  }
}

export class CsrfValidationError extends Error {
  public readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'CsrfValidationError';
  }
}

export class RateLimitError extends Error {
  public readonly statusCode = 429;
  public readonly retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds = 60) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class SeatLimitExceededError extends Error {
  public readonly statusCode = 409;
  public readonly code = 'SEAT_LIMIT_EXCEEDED';
  public readonly usedSeats: number;
  public readonly seatLimit: number;
  public readonly activeMembers: number;
  public readonly pendingInvitations: number;
  constructor(params: {
    message: string;
    usedSeats: number;
    seatLimit: number;
    activeMembers: number;
    pendingInvitations: number;
  }) {
    super(params.message);
    this.name = 'SeatLimitExceededError';
    this.usedSeats = params.usedSeats;
    this.seatLimit = params.seatLimit;
    this.activeMembers = params.activeMembers;
    this.pendingInvitations = params.pendingInvitations;
  }
}

/**
 * Gates public self-serve brand trial signup behind `ALLOW_SELF_SERVE_SIGNUP`.
 * Enabled by default unless explicitly set to `false` or `0`.
 */
export function isSelfServeSignupAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.ALLOW_SELF_SERVE_SIGNUP;
  if (raw === undefined || raw.trim() === '') {
    return true;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0' && normalized !== 'off';
}

/**
 * Determines whether isolated development identity fixtures are permitted in the current runtime.
 *
 * SECURITY RULE (Prompt 03 §2 & §16):
 * - NEVER allowed when `NODE_ENV === 'production'`, regardless of any other variable or header.
 * - Outside production, can also be explicitly disabled by setting `ALLOW_DEV_AUTH_FIXTURES=false`.
 */
export function isDevAuthFixturesAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') {
    return false;
  }
  const flag = (env.ALLOW_DEV_AUTH_FIXTURES ?? 'false').trim().toLowerCase();
  return flag === 'true' || flag === '1';
}

/**
 * Isolated Development Identity Fixture (Prompt 01 §4 & Prompt 03 §16).
 *
 * Explicit non-production fixture enabling automated tests and local preview of:
 * 1. Customer Alpha (owns private customer workspace `org_customer_alpha`).
 * 2. Customer Beta (owns separate isolated workspace `org_customer_beta` — cannot see Alpha's projects).
 * 3. RUN APPAREL Technical Staff (`org_run_apparel_internal` — can only view/review immutable snapshots formally submitted to RUN APPAREL, never unsubmitted private customer drafts).
 * 4. RUN APPAREL Administrator (`org_run_apparel_internal` — can manage invitations, accounts, and inspect audit logs).
 */
export const DEV_FIXTURE_IDENTITIES: Record<string, ActorIdentity> = {
  customer_alpha: {
    userId: 'usr_cust_alpha_01',
    displayName: 'Elena Vance (Atelier Nord)',
    email: 'elena@atelier-nord.example',
    role: 'customer',
    brandRole: 'owner',
    isOrgOwner: true,
    organizationId: 'org_customer_alpha',
    organizationName: 'Atelier Nord Athletics',
    isDevelopmentFixture: true,
    accountStatus: 'active',
  },
  customer_beta: {
    userId: 'usr_cust_beta_01',
    displayName: 'Marcus Chen (Vertex Track Club)',
    email: 'marcus@vertextrack.example',
    role: 'customer',
    brandRole: 'owner',
    isOrgOwner: true,
    organizationId: 'org_customer_beta',
    organizationName: 'Vertex Track Club',
    isDevelopmentFixture: true,
    accountStatus: 'active',
  },
  run_staff: {
    userId: 'usr_run_staff_01',
    displayName: 'Sora Takahashi (RUN Technical Dev)',
    email: 'sora.takahashi@wear-run.example',
    role: 'staff',
    organizationId: 'org_run_apparel_internal',
    organizationName: 'RUN APPAREL Technical Development',
    isDevelopmentFixture: true,
    accountStatus: 'active',
  },
  run_admin: {
    userId: 'usr_run_admin_01',
    displayName: 'D. K. Mensah (RUN System Admin)',
    email: 'admin@wear-run.example',
    role: 'admin',
    organizationId: 'org_run_apparel_internal',
    organizationName: 'RUN APPAREL Operations & Governance',
    isDevelopmentFixture: true,
    accountStatus: 'active',
  },
};

export function resolveDevelopmentActor(
  fixtureKey?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): ActorIdentity {
  if (!isDevAuthFixturesAllowed(env)) {
    throw new AuthenticationError(
      'Development identity fixtures are disabled in this environment. Authenticate with a valid session cookie.',
    );
  }
  if (fixtureKey && DEV_FIXTURE_IDENTITIES[fixtureKey]) {
    return DEV_FIXTURE_IDENTITIES[fixtureKey];
  }
  return DEV_FIXTURE_IDENTITIES.customer_alpha;
}

/**
 * Deny-by-Default Multi-Tenant Object-Level Authorization Service (Prompt 03 §6 & §12).
 *
 * Rules enforced:
 * - Active Account Gate: Suspended or pending accounts are rejected on all protected operations.
 * - Customer: Full access ONLY to projects, revisions, BOMs, measurements, drawings, and assets
 *   where `resource.organizationId === actor.organizationId`.
 * - RUN APPAREL Staff & Admin:
 *   - Can access projects owned by their own internal organization (`org_run_apparel_internal`).
 *   - Cannot access unsubmitted customer projects (`hasSubmittedSnapshot === false`).
 *   - When a customer project HAS been submitted (`hasSubmittedSnapshot === true`), staff/admin read
 *     access is restricted to the **immutable submitted snapshot(s)** and submission-shared assets,
 *     never the customer's live unsubmitted working draft (`canReadWorkingDraft` is false for external orgs).
 *   - Cannot mutate customer working drafts.
 */
class IdentityAccessService implements IIdentityAccessService {
  isActiveActor(actor: ActorIdentity): boolean {
    if (!actor?.userId || !actor.organizationId) {
      return false;
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      return false;
    }
    return true;
  }

  isBrandViewer(actor: ActorIdentity): boolean {
    return actor.role === 'customer' && actor.brandRole === 'viewer';
  }

  private isBillingReadOnly(actor: ActorIdentity): boolean {
    return actor.role === 'customer' && Boolean(actor.billingReadOnly);
  }

  canCreateProject(actor: ActorIdentity): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory' || this.isBrandViewer(actor) || this.isBillingReadOnly(actor)) {
      return false;
    }
    return true;
  }

  canReadWorkingDraft(actor: ActorIdentity, project: TechPackProject): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory') return false;
    return project.organizationId === actor.organizationId;
  }

  canReadProject(actor: ActorIdentity, project: TechPackProject, hasSubmittedSnapshot: boolean): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'customer') {
      return project.organizationId === actor.organizationId;
    }
    if (actor.role === 'staff' || actor.role === 'admin') {
      if (project.organizationId === actor.organizationId) {
        return true;
      }
      return hasSubmittedSnapshot;
    }
    if (actor.role === 'factory') {
      // A factory reads only a submitted pack that staff shared with its workspace.
      return hasSubmittedSnapshot && (project.sharedWithFactoryOrganizationIds ?? []).includes(actor.organizationId);
    }
    return false;
  }

  canMutateProject(actor: ActorIdentity, project: Pick<TechPackProject, 'organizationId'>): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory' || this.isBrandViewer(actor) || this.isBillingReadOnly(actor)) return false;
    return project.organizationId === actor.organizationId;
  }

  canSubmitProject(actor: ActorIdentity, project: TechPackProject): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (this.isBrandViewer(actor) || this.isBillingReadOnly(actor)) {
      return false;
    }
    return (
      actor.role === 'customer' &&
      project.organizationId === actor.organizationId &&
      project.lifecycleState !== 'archived'
    );
  }

  canReviewSubmission(actor: ActorIdentity): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    return actor.role === 'staff' || actor.role === 'admin';
  }

  canInspectTenantAuditLog(actor: ActorIdentity, targetOrgId: string): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'admin') {
      return true;
    }
    return actor.organizationId === targetOrgId;
  }

  canUploadProjectAsset(actor: ActorIdentity, project: TechPackProject): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory' || this.isBrandViewer(actor) || this.isBillingReadOnly(actor)) {
      return false;
    }
    return project.organizationId === actor.organizationId;
  }

  canUploadLibraryAsset(actor: ActorIdentity): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory' || this.isBrandViewer(actor)) {
      return false;
    }
    return true;
  }

  canDeleteProjectAsset(actor: ActorIdentity, project: TechPackProject): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory' || this.isBrandViewer(actor) || this.isBillingReadOnly(actor)) {
      return false;
    }
    return project.organizationId === actor.organizationId;
  }

  canDownloadProjectAsset(
    actor: ActorIdentity,
    project: Pick<TechPackProject, 'id' | 'organizationId'>,
    asset: ProjectAssetRecord,
    hasSubmittedSnapshot: boolean,
  ): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory') {
      return false;
    }
    if (asset.projectId !== project.id || asset.organizationId !== project.organizationId) {
      return false;
    }
    if (project.organizationId === actor.organizationId) {
      return true;
    }
    if (actor.role === 'staff' || actor.role === 'admin') {
      return hasSubmittedSnapshot && asset.isSubmissionShared;
    }
    return false;
  }

  canManageInvitations(actor: ActorIdentity): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    return actor.role === 'admin';
  }

  canManageAccounts(actor: ActorIdentity): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    return actor.role === 'admin';
  }

  canReadLibrary(actor: ActorIdentity): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    return actor.role !== 'factory';
  }

  canManageLibrary(actor: ActorIdentity): boolean {
    if (!this.isActiveActor(actor)) {
      return false;
    }
    if (actor.role === 'factory' || this.isBrandViewer(actor)) {
      return false;
    }
    return true;
  }
}

export const identityAccessService = new IdentityAccessService();
