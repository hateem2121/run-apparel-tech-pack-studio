import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { signStripeWebhookPayload } from '../server/billingService';
import { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService, AuthRateLimiter, SESSION_COOKIE_NAME } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(new RegExp(`${SESSION_COOKIE_NAME}=[^;]+`));
  return match ? match[0] : '';
}

async function createTestServer(extraEnv: NodeJS.ProcessEnv = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-trial-billing-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ALLOW_SELF_SERVE_SIGNUP: 'true',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-billing-test-token',
    ...extraEnv,
  };
  const accountSvc = new AccountSessionService(driver, {
    env,
    signupIpRateLimiter: new AuthRateLimiter(5, 60_000, 10_000),
  });
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    accountService: accountSvc,
    autoBackup: null,
    env,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  return { base, driver, store, env, close };
}

test('Self-serve trial signup, seat cap enforcement (409), Stripe webhook upgrade, idempotency, and RBAC', async () => {
  const webhookSecret = 'whsec_test_signing_secret_2026';
  const ctx = await createTestServer({ STRIPE_WEBHOOK_SECRET: webhookSecret });
  const jsonHeaders = { 'Content-Type': 'application/json', Origin: ctx.base };

  try {
    // 1. Legacy /api/v1/auth/register remains 404
    const regRes = await fetch(`${ctx.base}/api/v1/auth/register`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ email: 'nope@example.test', password: 'Password1234!' }),
    });
    assert.equal(regRes.status, 404, 'POST /api/v1/auth/register must remain 404');

    // 2. Self-serve 14-day trial signup provisions org (3 seats) + active Brand owner + HttpOnly cookie
    const signupRes = await fetch(`${ctx.base}/api/v1/auth/signup`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        organizationName: 'Atelier North',
        displayName: 'Maya Lin',
        email: 'maya@ateliernorth.test',
        password: 'TrialPassword2026',
      }),
    });
    assert.equal(signupRes.status, 201);
    const setCookie = signupRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookie.includes(`${SESSION_COOKIE_NAME}=`), 'Must set session cookie');
    assert.ok(setCookie.includes('HttpOnly'), 'Session cookie must be HttpOnly');
    const ownerCookie = extractCookie(signupRes);
    const signupJson = (await signupRes.json()) as {
      user: { organizationId: string; isOrgOwner?: boolean; brandRole?: string; role: string };
      csrfToken: string;
    };
    assert.equal(signupJson.user.role, 'customer');
    assert.equal(signupJson.user.brandRole, 'owner');
    assert.equal(signupJson.user.isOrgOwner, true);
    const orgId = signupJson.user.organizationId;

    // 3. Billing summary reflects 14-day trial and 1 of 3 seats used
    const summaryRes = await fetch(`${ctx.base}/api/v1/billing/summary`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(summaryRes.status, 200);
    const summaryJson = (await summaryRes.json()) as {
      billing: {
        planTier: string;
        subscriptionStatus: string;
        seatLimit: number;
        activeSeatCount: number;
        pendingInvitationCount: number;
        usedSeatCount: number;
        trialDaysRemaining: number | null;
        isReadOnly: boolean;
        canManageBilling: boolean;
      };
    };
    assert.equal(summaryJson.billing.planTier, 'trial');
    assert.equal(summaryJson.billing.subscriptionStatus, 'trialing');
    assert.equal(summaryJson.billing.seatLimit, 3);
    assert.equal(summaryJson.billing.activeSeatCount, 1);
    assert.equal(summaryJson.billing.usedSeatCount, 1);
    assert.ok((summaryJson.billing.trialDaysRemaining ?? 0) >= 13);
    assert.equal(summaryJson.billing.isReadOnly, false);
    assert.equal(summaryJson.billing.canManageBilling, true);

    // 4. Seat limit enforcement: invite 2 teammates (1 active + 2 pending = 3/3), 3rd invite returns 409
    const inv1 = await fetch(`${ctx.base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: ownerCookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({ email: 'editor1@ateliernorth.test', brandRole: 'editor' }),
    });
    assert.equal(inv1.status, 201);
    const inv1Json = (await inv1.json()) as { previewInvitationToken: string };

    const inv2 = await fetch(`${ctx.base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: ownerCookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({ email: 'viewer1@ateliernorth.test', brandRole: 'viewer' }),
    });
    assert.equal(inv2.status, 201);
    const inv2Json = (await inv2.json()) as { invitation: { id: string } };

    const inv3Blocked = await fetch(`${ctx.base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: ownerCookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({ email: 'fourth@ateliernorth.test', brandRole: 'editor' }),
    });
    assert.equal(inv3Blocked.status, 409);
    const inv3Body = (await inv3Blocked.json()) as { code: string; usedSeats: number; seatLimit: number };
    assert.equal(inv3Body.code, 'SEAT_LIMIT_EXCEEDED');
    assert.equal(inv3Body.usedSeats, 3);
    assert.equal(inv3Body.seatLimit, 3);

    // Editor accepts invite -> Editor can read billing summary (canManageBilling=false) but gets 403 on checkout/portal
    const acceptEditor = await fetch(`${ctx.base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        token: inv1Json.previewInvitationToken,
        displayName: 'Samira Patel',
        password: 'EditorPassword2026',
      }),
    });
    assert.equal(acceptEditor.status, 201);
    const editorCookie = extractCookie(acceptEditor);
    const editorJson = (await acceptEditor.json()) as { csrfToken: string };

    const editorSummary = await fetch(`${ctx.base}/api/v1/billing/summary`, {
      headers: { Cookie: editorCookie },
    });
    assert.equal(editorSummary.status, 200);
    const editorSummaryBody = (await editorSummary.json()) as { billing: { canManageBilling: boolean } };
    assert.equal(editorSummaryBody.billing.canManageBilling, false);

    const editorCheckout = await fetch(`${ctx.base}/api/v1/billing/checkout`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: editorCookie, 'x-csrf-token': editorJson.csrfToken },
      body: JSON.stringify({ planTier: 'pro', billingCycle: 'monthly' }),
    });
    assert.equal(editorCheckout.status, 403, 'Non-owner editor must be blocked from starting checkout');

    const editorPortal = await fetch(`${ctx.base}/api/v1/billing/portal`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: editorCookie, 'x-csrf-token': editorJson.csrfToken },
    });
    assert.equal(editorPortal.status, 403, 'Non-owner editor must be blocked from billing portal');

    // Revoking pending invite frees 1 seat (back to 2/3)
    const revokeRes = await fetch(`${ctx.base}/api/v1/team/invitations/${inv2Json.invitation.id}/revoke`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: ownerCookie, 'x-csrf-token': signupJson.csrfToken },
    });
    assert.equal(revokeRes.status, 200);

    // 5. Owner starts checkout and processes signed Stripe webhook -> plan upgraded to Pro (25 seats)
    const checkoutRes = await fetch(`${ctx.base}/api/v1/billing/checkout`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: ownerCookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({ planTier: 'pro', billingCycle: 'annual' }),
    });
    assert.equal(checkoutRes.status, 200);
    const checkoutJson = (await checkoutRes.json()) as { sessionId: string; mode: string; planTier: string };
    assert.equal(checkoutJson.mode, 'local_test');
    assert.equal(checkoutJson.planTier, 'pro');

    const webhookPayload = JSON.stringify({
      id: 'evt_checkout_pro_001',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: checkoutJson.sessionId,
          client_reference_id: orgId,
          customer: 'cus_stripe_001',
          subscription: 'sub_stripe_001',
          metadata: {
            organizationId: orgId,
            planTier: 'pro',
            billingCycle: 'annual',
          },
        },
      },
    });

    // Invalid signature is rejected
    const badSigRes = await fetch(`${ctx.base}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=12345,v1=deadbeef' },
      body: webhookPayload,
    });
    assert.equal(badSigRes.status, 400, 'Invalid Stripe signature must be rejected');

    // Valid signature upgrades org plan
    const validSig = signStripeWebhookPayload(webhookPayload, webhookSecret);
    const goodWebhookRes = await fetch(`${ctx.base}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': validSig },
      body: webhookPayload,
    });
    assert.equal(goodWebhookRes.status, 200);
    const goodWebhookJson = (await goodWebhookRes.json()) as { received: boolean; duplicate: boolean };
    assert.equal(goodWebhookJson.received, true);
    assert.equal(goodWebhookJson.duplicate, false);

    // Duplicate delivery returns 200 with duplicate=true and does not fail
    const dupWebhookRes = await fetch(`${ctx.base}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': validSig },
      body: webhookPayload,
    });
    assert.equal(dupWebhookRes.status, 200);
    const dupWebhookJson = (await dupWebhookRes.json()) as { received: boolean; duplicate: boolean };
    assert.equal(dupWebhookJson.received, true);
    assert.equal(dupWebhookJson.duplicate, true);

    const upgradedSummaryRes = await fetch(`${ctx.base}/api/v1/billing/summary`, {
      headers: { Cookie: ownerCookie },
    });
    const upgradedSummary = (await upgradedSummaryRes.json()) as {
      billing: {
        planTier: string;
        subscriptionStatus: string;
        billingCycle: string;
        seatLimit: number;
        hasStripeCustomer: boolean;
      };
    };
    assert.equal(upgradedSummary.billing.planTier, 'pro');
    assert.equal(upgradedSummary.billing.subscriptionStatus, 'active');
    assert.equal(upgradedSummary.billing.billingCycle, 'annual');
    assert.equal(upgradedSummary.billing.seatLimit, 25);
    assert.equal(upgradedSummary.billing.hasStripeCustomer, true);
  } finally {
    await ctx.close();
  }
});

test('Expired trial locks project mutations to read-only while preserving reads and exports', async () => {
  const ctx = await createTestServer();
  const jsonHeaders = { 'Content-Type': 'application/json', Origin: ctx.base };

  try {
    const signupRes = await fetch(`${ctx.base}/api/v1/auth/signup`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        organizationName: 'Expired Trial Brand',
        displayName: 'Alex Founder',
        email: 'alex@expiredbrand.test',
        password: 'TrialPassword2026',
      }),
    });
    assert.equal(signupRes.status, 201);
    const cookie = extractCookie(signupRes);
    const signupJson = (await signupRes.json()) as {
      user: { organizationId: string };
      csrfToken: string;
    };

    // Create a project while trial is active
    const createRes = await fetch(`${ctx.base}/api/v1/projects`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: cookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({
        styleCode: 'EXP-01',
        styleName: 'Trial Hoodie',
        categoryId: 'hoodies_sweatshirts',
        baseMeasurementUnit: 'cm',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { project: { id: string } };

    // Expire the trial in DB
    const pastIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    await ctx.driver
      .prepare('UPDATE organizations SET trial_ends_at = ? WHERE id = ?')
      .bind(pastIso, signupJson.user.organizationId)
      .run();

    // Reading projects and exporting backup still work (200)
    const listRes = await fetch(`${ctx.base}/api/v1/projects`, { headers: { Cookie: cookie } });
    assert.equal(listRes.status, 200);
    const getRes = await fetch(`${ctx.base}/api/v1/projects/${created.project.id}`, { headers: { Cookie: cookie } });
    assert.equal(getRes.status, 200);
    const exportRes = await fetch(`${ctx.base}/api/v1/projects/${created.project.id}/export/bom.csv`, {
      headers: { Cookie: cookie },
    });
    assert.equal(exportRes.status, 200);

    // Creating a new project or mutating an existing project is blocked (403)
    const blockedCreate = await fetch(`${ctx.base}/api/v1/projects`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: cookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({
        styleCode: 'EXP-02',
        styleName: 'Blocked Tee',
        categoryId: 'tshirts_polos',
        baseMeasurementUnit: 'cm',
      }),
    });
    assert.equal(blockedCreate.status, 403, 'Expired trial must block new project creation');

    const blockedRename = await fetch(`${ctx.base}/api/v1/projects/${created.project.id}/rename`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: cookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({ styleCode: 'EXP-01B', styleName: 'Renamed Hoodie' }),
    });
    assert.equal(blockedRename.status, 403, 'Expired trial must block project mutations');

    const blockedInvite = await fetch(`${ctx.base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...jsonHeaders, Cookie: cookie, 'x-csrf-token': signupJson.csrfToken },
      body: JSON.stringify({ email: 'mate@expiredbrand.test', brandRole: 'editor' }),
    });
    assert.equal(blockedInvite.status, 403, 'Expired trial must block inviting teammates');
  } finally {
    await ctx.close();
  }
});

test('Self-serve signup respects ALLOW_SELF_SERVE_SIGNUP=false and per-IP rate limiting', async () => {
  const disabledCtx = await createTestServer({ ALLOW_SELF_SERVE_SIGNUP: 'false' });
  try {
    const statusRes = await fetch(`${disabledCtx.base}/api/v1/system/status`);
    const statusJson = (await statusRes.json()) as { selfServeSignupEnabled: boolean };
    assert.equal(statusJson.selfServeSignupEnabled, false);

    const signupRes = await fetch(`${disabledCtx.base}/api/v1/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: disabledCtx.base },
      body: JSON.stringify({
        organizationName: 'Blocked Brand',
        displayName: 'Blocked User',
        email: 'blocked@brand.test',
        password: 'TrialPassword2026',
      }),
    });
    assert.equal(signupRes.status, 403);
  } finally {
    await disabledCtx.close();
  }

  const rateCtx = await createTestServer({ ALLOW_SELF_SERVE_SIGNUP: 'true' });
  try {
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${rateCtx.base}/api/v1/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: rateCtx.base },
        body: JSON.stringify({
          organizationName: `Brand ${i}`,
          displayName: `Founder ${i}`,
          email: `founder${i}@ratelimit.test`,
          password: 'TrialPassword2026',
        }),
      });
      assert.equal(res.status, 201);
    }
    const sixth = await fetch(`${rateCtx.base}/api/v1/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: rateCtx.base },
      body: JSON.stringify({
        organizationName: 'Brand 6',
        displayName: 'Founder 6',
        email: 'founder6@ratelimit.test',
        password: 'TrialPassword2026',
      }),
    });
    assert.equal(sixth.status, 429, '6th signup from same IP in window must be rate limited');
  } finally {
    await rateCtx.close();
  }
});
