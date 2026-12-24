import crypto from 'node:crypto';
import { type AuditAction, AuditEventSchema } from '../domain/schemas';
import { AuthorizationError } from '../services/authService';
import type {
  ActorIdentity,
  BillingCycle,
  BillingPlanOption,
  BillingSummary,
  PlanTier,
  SubscriptionStatus,
} from '../services/contracts';
import type { ID1CompatibleSqlDriver } from './cloudStorageAbstraction';

export const TRIAL_DURATION_DAYS = 14;
export const TRIAL_SEAT_LIMIT = 3;

const BILLING_PLAN_OPTIONS: BillingPlanOption[] = [
  {
    tier: 'starter',
    name: 'Starter',
    seatLimit: 5,
    monthlyPriceUsd: 29,
    annualPriceUsd: 25,
    features: ['Up to 5 seats', 'Unlimited tech packs & PDF exports'],
  },
  {
    tier: 'pro',
    name: 'Pro',
    seatLimit: 25,
    monthlyPriceUsd: 49,
    annualPriceUsd: 42,
    features: ['Up to 25 seats', 'Shared material library & factory review'],
  },
];

const PLAN_SEAT_LIMITS: Record<PlanTier, number> = {
  trial: TRIAL_SEAT_LIMIT,
  starter: 5,
  pro: 25,
  legacy: 25,
};

export function normalizePlanTier(raw?: string | null): PlanTier {
  if (raw === 'trial' || raw === 'starter' || raw === 'pro' || raw === 'legacy') {
    return raw;
  }
  return 'legacy';
}

export function normalizeSubscriptionStatus(raw?: string | null): SubscriptionStatus {
  if (raw === 'trialing' || raw === 'active' || raw === 'past_due' || raw === 'canceled' || raw === 'expired') {
    return raw;
  }
  return 'active';
}

function normalizeBillingCycle(raw?: string | null): BillingCycle {
  return raw === 'annual' ? 'annual' : 'monthly';
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Single source of truth for whether a workspace is locked to read-only access
 * due to an expired trial or canceled subscription.
 * Only applies to `customer` organizations; internal staff/admin and factory workspaces
 * are never billing-locked.
 */
export function computeBillingReadOnly(params: {
  organizationType?: string | null;
  subscriptionStatus?: string | null;
  trialEndsAt?: string | null;
  nowMs?: number;
}): boolean {
  if (params.organizationType && params.organizationType !== 'customer') {
    return false;
  }
  const status = normalizeSubscriptionStatus(params.subscriptionStatus);
  if (status === 'canceled' || status === 'expired') {
    return true;
  }
  if (status === 'trialing' && params.trialEndsAt) {
    const endMs = Date.parse(params.trialEndsAt);
    if (Number.isFinite(endMs) && endMs <= (params.nowMs ?? Date.now())) {
      return true;
    }
  }
  return false;
}

function computeTrialDaysRemaining(trialEndsAt?: string | null, nowMs: number = Date.now()): number | null {
  if (!trialEndsAt) return null;
  const endMs = Date.parse(trialEndsAt);
  if (!Number.isFinite(endMs)) return null;
  const remainingMs = endMs - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / (24 * 3600 * 1000));
}

interface ParsedBillingWebhookEvent {
  id: string;
  type: string;
  organizationId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  planTier?: 'starter' | 'pro';
  billingCycle?: BillingCycle;
  subscriptionStatus?: SubscriptionStatus;
  rawPayloadJson: string;
}

export interface IBillingProviderAdapter {
  readonly providerName: 'stripe' | 'local_test';
  createCheckoutSession(params: {
    organizationId: string;
    organizationName: string;
    customerEmail: string;
    stripeCustomerId: string | null;
    planTier: 'starter' | 'pro';
    billingCycle: BillingCycle;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{
    checkoutUrl: string;
    sessionId: string;
    mode: 'stripe' | 'local_test';
  }>;
  createPortalSession(params: { organizationId: string; stripeCustomerId: string | null; returnUrl: string }): Promise<{
    portalUrl: string;
    mode: 'stripe' | 'local_test';
  }>;
  verifyAndParseWebhook(rawBody: Buffer, signatureHeader?: string): ParsedBillingWebhookEvent;
}

/**
 * Verifies a Stripe `stripe-signature` header (HMAC-SHA256 over `${timestamp}.${rawBody}`)
 * using constant-time comparison and a timestamp tolerance window.
 */
function verifyStripeWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string,
  toleranceSeconds = 300,
): void {
  const header = (signatureHeader ?? '').trim();
  if (!header) {
    throw new Error('Missing Stripe webhook signature.');
  }

  let timestampStr: string | null = null;
  const v1Signatures: string[] = [];

  for (const part of header.split(',')) {
    const [key, value] = part.split('=', 2).map((segment) => segment.trim());
    if (key === 't' && value) {
      timestampStr = value;
    } else if (key === 'v1' && value) {
      v1Signatures.push(value);
    }
  }

  if (!timestampStr || v1Signatures.length === 0) {
    throw new Error('Malformed Stripe webhook signature header.');
  }

  const timestampSec = Number.parseInt(timestampStr, 10);
  if (!Number.isFinite(timestampSec)) {
    throw new Error('Invalid Stripe webhook signature timestamp.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestampSec) > toleranceSeconds) {
    throw new Error('Stripe webhook signature timestamp is outside the allowed tolerance window.');
  }

  const signedPayload = `${timestampStr}.${rawBody.toString('utf8')}`;
  const expectedSig = crypto.createHmac('sha256', webhookSecret).update(signedPayload, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  const matched = v1Signatures.some((candidate) => {
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (candidateBuf.byteLength !== expectedBuf.byteLength) {
      crypto.timingSafeEqual(expectedBuf, expectedBuf);
      return false;
    }
    return crypto.timingSafeEqual(candidateBuf, expectedBuf);
  });

  if (!matched) {
    throw new Error('Stripe webhook signature verification failed.');
  }
}

/**
 * Generates a valid Stripe `stripe-signature` header for tests and local verification.
 * @testonly
 */
export function signStripeWebhookPayload(
  rawBody: string | Buffer,
  webhookSecret: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): string {
  const payloadText = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const sig = crypto.createHmac('sha256', webhookSecret).update(`${timestampSec}.${payloadText}`, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

function parseStripeEventJson(rawBody: Buffer): ParsedBillingWebhookEvent {
  const rawText = rawBody.toString('utf8');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('Webhook payload must be valid JSON.');
  }

  const id = typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : '';
  const type = typeof parsed.type === 'string' && parsed.type.trim() ? parsed.type.trim() : '';
  if (!id || !type) {
    throw new Error('Webhook payload is missing event id or type.');
  }

  const data = (parsed.data as Record<string, unknown> | undefined) ?? {};
  const obj = (data.object as Record<string, unknown> | undefined) ?? {};
  const metadata = (obj.metadata as Record<string, unknown> | undefined) ?? {};

  const organizationId =
    (typeof metadata.organizationId === 'string' && metadata.organizationId.trim()) ||
    (typeof obj.client_reference_id === 'string' && obj.client_reference_id.trim()) ||
    null;

  const stripeCustomerId = typeof obj.customer === 'string' && obj.customer.trim() ? obj.customer.trim() : null;
  const stripeSubscriptionId =
    (typeof obj.subscription === 'string' && obj.subscription.trim()) ||
    (type.startsWith('customer.subscription.') && typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : null);

  const rawPlanTier = typeof metadata.planTier === 'string' ? metadata.planTier.trim().toLowerCase() : undefined;
  const planTier = rawPlanTier === 'starter' || rawPlanTier === 'pro' ? rawPlanTier : undefined;

  const rawCycle = typeof metadata.billingCycle === 'string' ? metadata.billingCycle.trim().toLowerCase() : undefined;
  const billingCycle: BillingCycle | undefined =
    rawCycle === 'annual' ? 'annual' : rawCycle === 'monthly' ? 'monthly' : undefined;

  const rawStatus = typeof obj.status === 'string' ? obj.status.trim().toLowerCase() : undefined;
  let subscriptionStatus: SubscriptionStatus | undefined;
  if (
    rawStatus === 'active' ||
    rawStatus === 'trialing' ||
    rawStatus === 'past_due' ||
    rawStatus === 'canceled' ||
    rawStatus === 'expired'
  ) {
    subscriptionStatus = rawStatus;
  } else if (rawStatus === 'unpaid' || rawStatus === 'incomplete_expired') {
    subscriptionStatus = 'past_due';
  }

  return {
    id,
    type,
    organizationId,
    stripeCustomerId,
    stripeSubscriptionId,
    planTier,
    billingCycle,
    subscriptionStatus,
    rawPayloadJson: rawText,
  };
}

class StripeBillingAdapter implements IBillingProviderAdapter {
  public readonly providerName = 'stripe' as const;

  constructor(private readonly env: NodeJS.ProcessEnv) {}

  private resolvePriceId(planTier: 'starter' | 'pro', billingCycle: BillingCycle): string {
    const key =
      planTier === 'starter'
        ? billingCycle === 'annual'
          ? 'STRIPE_PRICE_STARTER_ANNUAL'
          : 'STRIPE_PRICE_STARTER_MONTHLY'
        : billingCycle === 'annual'
          ? 'STRIPE_PRICE_PRO_ANNUAL'
          : 'STRIPE_PRICE_PRO_MONTHLY';
    const priceId = (this.env[key] ?? '').trim();
    if (!priceId) {
      throw new Error('Plan checkout is not yet configured for this tier. Please contact support.');
    }
    return priceId;
  }

  async createCheckoutSession(params: {
    organizationId: string;
    organizationName: string;
    customerEmail: string;
    stripeCustomerId: string | null;
    planTier: 'starter' | 'pro';
    billingCycle: BillingCycle;
    successUrl: string;
    cancelUrl: string;
  }) {
    const secretKey = (this.env.STRIPE_SECRET_KEY ?? '').trim();
    const priceId = this.resolvePriceId(params.planTier, params.billingCycle);

    const form = new URLSearchParams();
    form.set('mode', 'subscription');
    form.set('success_url', params.successUrl);
    form.set('cancel_url', params.cancelUrl);
    form.set('client_reference_id', params.organizationId);
    form.set('line_items[0][price]', priceId);
    form.set('line_items[0][quantity]', '1');
    form.set('metadata[organizationId]', params.organizationId);
    form.set('metadata[planTier]', params.planTier);
    form.set('metadata[billingCycle]', params.billingCycle);
    form.set('subscription_data[metadata][organizationId]', params.organizationId);
    form.set('subscription_data[metadata][planTier]', params.planTier);
    form.set('subscription_data[metadata][billingCycle]', params.billingCycle);
    if (params.stripeCustomerId) {
      form.set('customer', params.stripeCustomerId);
    } else {
      form.set('customer_email', params.customerEmail);
    }

    let response: globalThis.Response;
    try {
      response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
    } catch {
      throw new Error('We could not reach the payment service right now. Please try again shortly.');
    }

    if (!response.ok) {
      throw new Error('We could not start checkout right now. Please try again shortly.');
    }

    const body = (await response.json()) as { id?: string; url?: string };
    if (!body.id || !body.url) {
      throw new Error('We could not start checkout right now. Please try again shortly.');
    }

    return {
      checkoutUrl: body.url,
      sessionId: body.id,
      mode: 'stripe' as const,
    };
  }

  async createPortalSession(params: { organizationId: string; stripeCustomerId: string | null; returnUrl: string }) {
    const secretKey = (this.env.STRIPE_SECRET_KEY ?? '').trim();
    if (!params.stripeCustomerId) {
      throw new Error('Upgrade to a paid plan first before opening the billing portal.');
    }

    const form = new URLSearchParams();
    form.set('customer', params.stripeCustomerId);
    form.set('return_url', params.returnUrl);

    let response: globalThis.Response;
    try {
      response = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
    } catch {
      throw new Error('We could not open the billing portal right now. Please try again shortly.');
    }

    if (!response.ok) {
      throw new Error('We could not open the billing portal right now. Please try again shortly.');
    }

    const body = (await response.json()) as { url?: string };
    if (!body.url) {
      throw new Error('We could not open the billing portal right now. Please try again shortly.');
    }

    return {
      portalUrl: body.url,
      mode: 'stripe' as const,
    };
  }

  verifyAndParseWebhook(rawBody: Buffer, signatureHeader?: string): ParsedBillingWebhookEvent {
    const webhookSecret = (this.env.STRIPE_WEBHOOK_SECRET ?? '').trim();
    if (!webhookSecret) {
      throw new Error('Stripe webhook signing secret is not configured.');
    }
    verifyStripeWebhookSignature(rawBody, signatureHeader, webhookSecret);
    return parseStripeEventJson(rawBody);
  }
}

class LocalTestBillingAdapter implements IBillingProviderAdapter {
  public readonly providerName = 'local_test' as const;

  constructor(private readonly env: NodeJS.ProcessEnv) {}

  async createCheckoutSession(params: {
    organizationId: string;
    organizationName: string;
    customerEmail: string;
    stripeCustomerId: string | null;
    planTier: 'starter' | 'pro';
    billingCycle: BillingCycle;
    successUrl: string;
    cancelUrl: string;
  }) {
    const sessionId = `cs_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const url = new URL(params.successUrl);
    url.searchParams.set('billing_checkout', 'local_test');
    url.searchParams.set('session_id', sessionId);
    url.searchParams.set('plan', params.planTier);
    url.searchParams.set('cycle', params.billingCycle);
    return {
      checkoutUrl: url.toString(),
      sessionId,
      mode: 'local_test' as const,
    };
  }

  async createPortalSession(params: { organizationId: string; stripeCustomerId: string | null; returnUrl: string }) {
    const url = new URL(params.returnUrl);
    url.searchParams.set('billing_portal', 'local_test');
    return {
      portalUrl: url.toString(),
      mode: 'local_test' as const,
    };
  }

  verifyAndParseWebhook(rawBody: Buffer, signatureHeader?: string): ParsedBillingWebhookEvent {
    const webhookSecret = (this.env.STRIPE_WEBHOOK_SECRET ?? '').trim();
    if (webhookSecret) {
      verifyStripeWebhookSignature(rawBody, signatureHeader, webhookSecret);
    } else if (this.env.NODE_ENV === 'production') {
      throw new Error('Stripe webhook signing secret is required in production.');
    }
    return parseStripeEventJson(rawBody);
  }
}

function createBillingProviderAdapter(env: NodeJS.ProcessEnv = process.env): IBillingProviderAdapter {
  if ((env.STRIPE_SECRET_KEY ?? '').trim().length > 0) {
    return new StripeBillingAdapter(env);
  }
  return new LocalTestBillingAdapter(env);
}

interface OrganizationBillingRow {
  id: string;
  name: string;
  organization_type: string;
  plan_tier: string | null;
  subscription_status: string | null;
  trial_ends_at: string | null;
  seat_limit: number | null;
  billing_cycle: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
}

export class BillingService {
  public readonly provider: IBillingProviderAdapter;
  private readonly env: NodeJS.ProcessEnv;

  constructor(
    private readonly driver: ID1CompatibleSqlDriver,
    options?: {
      provider?: IBillingProviderAdapter;
      env?: NodeJS.ProcessEnv;
    },
  ) {
    this.env = options?.env ?? process.env;
    this.provider = options?.provider ?? createBillingProviderAdapter(this.env);
  }

  private async recordAudit(event: {
    actorUserId: string;
    actorRole: 'customer' | 'staff' | 'admin' | 'factory';
    organizationId: string;
    action: AuditAction;
    summary: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const fullEvent = AuditEventSchema.parse({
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
  }

  private async verifyActiveBrandOwner(actor: ActorIdentity): Promise<void> {
    if (actor.role !== 'customer' || !actor.isOrgOwner) {
      throw new AuthorizationError('Only the brand owner can manage billing and plan upgrades.');
    }
    if (!actor.isDevelopmentFixture) {
      const row = await this.driver
        .prepare('SELECT role, is_org_owner, status, organization_id FROM users WHERE id = ?')
        .bind(actor.userId)
        .first<{ role: string; is_org_owner?: number; status: string; organization_id: string }>();
      if (
        row?.status !== 'active' ||
        row.role !== 'customer' ||
        Number(row.is_org_owner ?? 0) !== 1 ||
        row.organization_id !== actor.organizationId
      ) {
        throw new AuthorizationError('Only an active brand owner can manage billing and plan upgrades.');
      }
    }
  }

  private async loadOrganizationBillingRow(organizationId: string): Promise<OrganizationBillingRow | null> {
    return (
      (await this.driver
        .prepare(
          `SELECT id, name, organization_type, plan_tier, subscription_status, trial_ends_at,
                  seat_limit, billing_cycle, stripe_customer_id, stripe_subscription_id
           FROM organizations
           WHERE id = ?`,
        )
        .bind(organizationId)
        .first<OrganizationBillingRow>()) ?? null
    );
  }

  async getBillingSummary(actor: ActorIdentity): Promise<BillingSummary> {
    if (actor.role !== 'customer') {
      throw new AuthorizationError('Workspace billing is only available for customer brand workspaces.');
    }

    const org = await this.loadOrganizationBillingRow(actor.organizationId);
    const planTier = normalizePlanTier(org?.plan_tier);
    const rawStatus = normalizeSubscriptionStatus(org?.subscription_status);
    const trialEndsAt = org?.trial_ends_at ?? null;
    const isReadOnly = computeBillingReadOnly({
      organizationType: org?.organization_type ?? 'customer',
      subscriptionStatus: rawStatus,
      trialEndsAt,
    });
    const effectiveStatus: SubscriptionStatus = rawStatus === 'trialing' && isReadOnly ? 'expired' : rawStatus;
    const billingCycle = normalizeBillingCycle(org?.billing_cycle);
    const seatLimit = Math.max(1, Number(org?.seat_limit ?? PLAN_SEAT_LIMITS[planTier]));
    const nowIso = new Date().toISOString();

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
      .bind(actor.organizationId, nowIso)
      .first<{ cnt: number }>();

    const activeSeatCount = Math.max(actor.isDevelopmentFixture ? 1 : 0, Number(activeMembersRow?.cnt ?? 0));
    const pendingInvitationCount = Number(pendingInvitesRow?.cnt ?? 0);

    return {
      organizationId: actor.organizationId,
      organizationName: org?.name ?? actor.organizationName,
      planTier,
      subscriptionStatus: effectiveStatus,
      billingCycle,
      trialEndsAt,
      trialDaysRemaining: effectiveStatus === 'trialing' ? computeTrialDaysRemaining(trialEndsAt) : null,
      isReadOnly,
      seatLimit,
      activeSeatCount,
      pendingInvitationCount,
      usedSeatCount: activeSeatCount + pendingInvitationCount,
      hasStripeCustomer: Boolean(org?.stripe_customer_id),
      providerMode: this.provider.providerName,
      canManageBilling: actor.role === 'customer' && Boolean(actor.isOrgOwner),
      plans: BILLING_PLAN_OPTIONS,
    };
  }

  async createCheckoutSession(
    actor: ActorIdentity,
    input: {
      planTier: string;
      billingCycle?: string;
      returnBaseUrl?: string;
    },
  ): Promise<{
    checkoutUrl: string;
    sessionId: string;
    mode: 'stripe' | 'local_test';
    planTier: 'starter' | 'pro';
    billingCycle: BillingCycle;
  }> {
    await this.verifyActiveBrandOwner(actor);

    const normalizedTier = input.planTier.trim().toLowerCase();
    if (normalizedTier !== 'starter' && normalizedTier !== 'pro') {
      throw new Error('Choose either the Starter or Pro plan.');
    }
    const planTier: 'starter' | 'pro' = normalizedTier;
    const billingCycle = normalizeBillingCycle(input.billingCycle?.trim().toLowerCase());

    const org = await this.loadOrganizationBillingRow(actor.organizationId);
    if (!org) {
      throw new Error('Brand workspace not found.');
    }

    const baseUrl = trimTrailingSlashes(
      input.returnBaseUrl ||
        this.env.PUBLIC_APP_URL ||
        this.env.APP_BASE_URL ||
        this.env.APP_URL ||
        'http://127.0.0.1:3100',
    );

    const result = await this.provider.createCheckoutSession({
      organizationId: org.id,
      organizationName: org.name,
      customerEmail: actor.email,
      stripeCustomerId: org.stripe_customer_id,
      planTier,
      billingCycle,
      successUrl: `${baseUrl}/?view=account&billing=success`,
      cancelUrl: `${baseUrl}/?view=account&billing=cancelled`,
    });

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'billing.checkout_started',
      summary: `Brand owner ${actor.displayName} started ${planTier} (${billingCycle}) checkout`,
      metadata: { planTier, billingCycle, sessionId: result.sessionId, mode: result.mode },
    });

    return {
      ...result,
      planTier,
      billingCycle,
    };
  }

  async createPortalSession(
    actor: ActorIdentity,
    input?: { returnBaseUrl?: string },
  ): Promise<{ portalUrl: string; mode: 'stripe' | 'local_test' }> {
    await this.verifyActiveBrandOwner(actor);

    const org = await this.loadOrganizationBillingRow(actor.organizationId);
    if (!org) {
      throw new Error('Brand workspace not found.');
    }

    const baseUrl = trimTrailingSlashes(
      input?.returnBaseUrl ||
        this.env.PUBLIC_APP_URL ||
        this.env.APP_BASE_URL ||
        this.env.APP_URL ||
        'http://127.0.0.1:3100',
    );

    const result = await this.provider.createPortalSession({
      organizationId: org.id,
      stripeCustomerId: org.stripe_customer_id,
      returnUrl: `${baseUrl}/?view=account`,
    });

    await this.recordAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'billing.portal_opened',
      summary: `Brand owner ${actor.displayName} opened billing portal`,
      metadata: { mode: result.mode },
    });

    return result;
  }

  async processWebhook(
    rawBody: Buffer,
    signatureHeader?: string,
  ): Promise<{
    received: true;
    duplicate: boolean;
    eventId: string;
    eventType: string;
    organizationId: string | null;
  }> {
    const event = this.provider.verifyAndParseWebhook(rawBody, signatureHeader);

    const existingEvent = await this.driver
      .prepare('SELECT id, organization_id FROM billing_events WHERE provider_event_id = ?')
      .bind(event.id)
      .first<{ id: string; organization_id: string | null }>();

    if (existingEvent) {
      return {
        received: true,
        duplicate: true,
        eventId: event.id,
        eventType: event.type,
        organizationId: existingEvent.organization_id,
      };
    }

    let org: OrganizationBillingRow | null = null;
    if (event.organizationId) {
      org = await this.loadOrganizationBillingRow(event.organizationId);
    }
    if (!org && event.stripeSubscriptionId) {
      org =
        (await this.driver
          .prepare(
            `SELECT id, name, organization_type, plan_tier, subscription_status, trial_ends_at,
                    seat_limit, billing_cycle, stripe_customer_id, stripe_subscription_id
             FROM organizations WHERE stripe_subscription_id = ?`,
          )
          .bind(event.stripeSubscriptionId)
          .first<OrganizationBillingRow>()) ?? null;
    }
    if (!org && event.stripeCustomerId) {
      org =
        (await this.driver
          .prepare(
            `SELECT id, name, organization_type, plan_tier, subscription_status, trial_ends_at,
                    seat_limit, billing_cycle, stripe_customer_id, stripe_subscription_id
             FROM organizations WHERE stripe_customer_id = ?`,
          )
          .bind(event.stripeCustomerId)
          .first<OrganizationBillingRow>()) ?? null;
    }

    const nowIso = new Date().toISOString();
    const billingEventRowId = `bevt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const statements = [
      this.driver
        .prepare(
          `INSERT INTO billing_events (
            id, provider_event_id, provider, event_type, organization_id, payload_json, processed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          billingEventRowId,
          event.id,
          this.provider.providerName,
          event.type,
          org?.id ?? event.organizationId,
          event.rawPayloadJson,
          nowIso,
        ),
    ];

    if (org) {
      let nextPlanTier = normalizePlanTier(org.plan_tier);
      let nextStatus = normalizeSubscriptionStatus(org.subscription_status);
      let nextSeatLimit = Number(org.seat_limit ?? PLAN_SEAT_LIMITS[nextPlanTier]);
      let nextBillingCycle = normalizeBillingCycle(org.billing_cycle);
      let nextTrialEndsAt = org.trial_ends_at;
      const nextCustomerId = event.stripeCustomerId ?? org.stripe_customer_id;
      const nextSubscriptionId = event.stripeSubscriptionId ?? org.stripe_subscription_id;

      if (event.type === 'checkout.session.completed') {
        if (event.planTier) {
          nextPlanTier = event.planTier;
          nextSeatLimit = PLAN_SEAT_LIMITS[event.planTier];
        }
        if (event.billingCycle) {
          nextBillingCycle = event.billingCycle;
        }
        nextStatus = 'active';
        nextTrialEndsAt = null;
      } else if (event.type === 'customer.subscription.updated') {
        if (event.planTier) {
          nextPlanTier = event.planTier;
          nextSeatLimit = PLAN_SEAT_LIMITS[event.planTier];
        }
        if (event.billingCycle) {
          nextBillingCycle = event.billingCycle;
        }
        if (event.subscriptionStatus) {
          nextStatus = event.subscriptionStatus;
          if (nextStatus === 'active') {
            nextTrialEndsAt = null;
          }
        }
      } else if (event.type === 'customer.subscription.deleted') {
        nextStatus = 'canceled';
      } else if (event.type === 'invoice.payment_failed') {
        nextStatus = 'past_due';
      }

      statements.push(
        this.driver
          .prepare(
            `UPDATE organizations
             SET plan_tier = ?,
                 subscription_status = ?,
                 trial_ends_at = ?,
                 seat_limit = ?,
                 billing_cycle = ?,
                 stripe_customer_id = ?,
                 stripe_subscription_id = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .bind(
            nextPlanTier,
            nextStatus,
            nextTrialEndsAt,
            nextSeatLimit,
            nextBillingCycle,
            nextCustomerId,
            nextSubscriptionId,
            nowIso,
            org.id,
          ),
      );
    }

    try {
      await this.driver.batch(statements);
    } catch (err) {
      if (err instanceof Error && /UNIQUE constraint failed.*provider_event_id/i.test(err.message)) {
        return {
          received: true,
          duplicate: true,
          eventId: event.id,
          eventType: event.type,
          organizationId: org?.id ?? event.organizationId,
        };
      }
      throw err;
    }

    if (org) {
      await this.recordAudit({
        actorUserId: 'billing_webhook',
        actorRole: 'admin',
        organizationId: org.id,
        action: 'billing.webhook_processed',
        summary: `Processed billing webhook ${event.type} (${event.id})`,
        metadata: {
          providerEventId: event.id,
          eventType: event.type,
          planTier: event.planTier,
          billingCycle: event.billingCycle,
        },
      });
    }

    return {
      received: true,
      duplicate: false,
      eventId: event.id,
      eventType: event.type,
      organizationId: org?.id ?? event.organizationId,
    };
  }
}
