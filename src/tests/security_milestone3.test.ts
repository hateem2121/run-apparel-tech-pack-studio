import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { applyTraceableNumberVerification, updateTraceableNumberWithInvalidation } from '../domain/schemas';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { SESSION_COOKIE_NAME } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { isDevAuthFixturesAllowed } from '../services/authService';
import { must } from './testHelpers';

interface TestResponseBody {
  code: string;
  csrfToken: string;
  previewInvitationToken: string;
  previewRecoveryToken: string;
  invitation: { id: string; email?: string; role?: string };
  messages: Array<{ recipientEmail?: string }>;
  user: { id: string };
  project: {
    id: string;
    style: { styleName: string };
    [key: string]: unknown;
  };
  projects: unknown[];
  asset: { id: string };
  [key: string]: unknown;
}

interface TestHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: TestResponseBody;
  rawText: string;
  cookieHeader?: string;
}

async function sendRequest(
  baseUrl: string,
  method: string,
  urlPath: string,
  options?: {
    body?: unknown;
    cookie?: string;
    csrfToken?: string;
    origin?: string;
    devFixture?: string;
  },
): Promise<TestHttpResponse> {
  const headers: Record<string, string> = {
    connection: 'close',
  };
  if (options?.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options?.cookie) {
    headers['cookie'] = options.cookie;
  }
  if (options?.csrfToken) {
    headers['x-csrf-token'] = options.csrfToken;
  }
  if (options?.origin) {
    headers['origin'] = options.origin;
  }
  if (options?.devFixture) {
    headers['x-dev-actor-fixture'] = options.devFixture;
  }

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await res.text();
  let parsedBody: unknown = null;
  try {
    parsedBody = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsedBody = rawText;
  }

  const setCookie = res.headers.get('set-cookie') || undefined;
  let cookiePair: string | undefined;
  if (setCookie) {
    cookiePair = setCookie.split(';')[0];
  }

  const headerObj: http.IncomingHttpHeaders = {};
  res.headers.forEach((value, key) => {
    headerObj[key.toLowerCase()] = value;
  });

  return {
    status: res.status,
    headers: headerObj,
    body: parsedBody as TestResponseBody,
    rawText,
    cookieHeader: cookiePair,
  };
}

test('Milestone 3.1: First-Admin Bootstrap, Invitation-Only Accounts, Single-Use/Expired/Cancelled Tokens, Password Recovery & Suspension', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m3-auth-'));
  const dbPath = path.join(tmpDir, 'auth.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');

  const testStore = new SqliteTechPackStore(dbPath);
  const testR2 = new EphemeralFilesystemR2Driver(r2Dir);
  const app = createTechPackExpressApp({
    projectStore: testStore,
    r2Driver: testR2,
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: 'boot_secret_test_token_999',
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Verify no public self-registration route exists
    const pubReg = await sendRequest(baseUrl, 'POST', '/api/v1/auth/register', {
      body: { email: 'hacker@example.com', password: 'Password123456!' },
    });
    assert.equal(pubReg.status, 404, 'Public self-registration must not exist');

    // 2. Verify development fixture header is strictly rejected when ALLOW_DEV_AUTH_FIXTURES=false
    const blockedFixture = await sendRequest(baseUrl, 'GET', '/api/v1/projects', {
      devFixture: 'customer_alpha',
    });
    assert.equal(blockedFixture.status, 401);
    assert.equal(blockedFixture.body.code, 'UNAUTHORIZED');

    // 3. Invalid bootstrap token is rejected
    const badBootstrap = await sendRequest(baseUrl, 'POST', '/api/v1/auth/bootstrap-admin', {
      body: {
        bootstrapSecret: 'wrong_token',
        email: 'admin@runapparel.dev',
        displayName: 'Lead Admin',
        password: 'AdminStrongPassword!2026',
      },
    });
    assert.equal(badBootstrap.status, 403);

    // 4. Valid first-admin bootstrap succeeds and sets HttpOnly session cookie
    const goodBootstrap = await sendRequest(baseUrl, 'POST', '/api/v1/auth/bootstrap-admin', {
      body: {
        bootstrapSecret: 'boot_secret_test_token_999',
        email: 'admin@runapparel.dev',
        displayName: 'Lead Admin',
        password: 'AdminStrongPassword!2026',
      },
    });
    assert.equal(goodBootstrap.status, 201);
    assert.ok(goodBootstrap.cookieHeader?.startsWith(`${SESSION_COOKIE_NAME}=`));
    assert.ok(goodBootstrap.headers['set-cookie']?.includes('HttpOnly'), 'Session cookie must be HttpOnly');
    const adminCookie = must(goodBootstrap.cookieHeader, 'admin cookie');
    const adminCsrf = goodBootstrap.body.csrfToken as string;
    assert.ok(adminCsrf.length >= 16);

    // 5. Repeat bootstrap attempt is permanently locked
    const repeatBootstrap = await sendRequest(baseUrl, 'POST', '/api/v1/auth/bootstrap-admin', {
      body: {
        bootstrapSecret: 'boot_secret_test_token_999',
        email: 'admin2@runapparel.dev',
        displayName: 'Second Admin',
        password: 'AdminStrongPassword!2026',
      },
    });
    assert.equal(repeatBootstrap.status, 403);

    // 6. State-changing request without CSRF token is rejected with 403 CSRF_INVALID
    const missingCsrfInvite = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      body: {
        email: 'designer@brand-alpha.example',
        role: 'customer',
        organizationId: 'org_brand_alpha',
        organizationName: 'Brand Alpha Running',
      },
    });
    assert.equal(missingCsrfInvite.status, 403);
    assert.equal(missingCsrfInvite.body.code, 'CSRF_INVALID');

    // 7. Cross-origin state-changing request is rejected with 403 CSRF_INVALID
    const crossOriginInvite = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      origin: 'https://malicious-site.example.com',
      body: {
        email: 'designer@brand-alpha.example',
        role: 'customer',
        organizationId: 'org_brand_alpha',
        organizationName: 'Brand Alpha Running',
      },
    });
    assert.equal(crossOriginInvite.status, 403);
    assert.equal(crossOriginInvite.body.code, 'CSRF_INVALID');

    // 8. Admin creates invitations for Customer A, Cancelled test, and Expired test
    const inviteCustA = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: {
        email: 'alice@brand-alpha.example',
        role: 'customer',
        organizationId: 'org_brand_alpha',
        organizationName: 'Brand Alpha Running',
        expiresInHours: 48,
      },
    });
    assert.equal(inviteCustA.status, 201);
    const tokenCustA = inviteCustA.body.previewInvitationToken as string;
    assert.ok(tokenCustA.startsWith('inv_'));

    // Verify raw token is NOT stored in SQLite invitations table
    const dbInviteRow = await testStore.driver
      .prepare('SELECT token_hash FROM invitations WHERE id = ?')
      .bind(inviteCustA.body.invitation.id)
      .first<{ token_hash: string }>();
    assert.ok(dbInviteRow);
    assert.notEqual(dbInviteRow.token_hash, tokenCustA, 'Invitation token must be hashed at rest');

    // Verify Dev Email Outbox captured the invitation email
    const outboxRes = await sendRequest(baseUrl, 'GET', '/api/v1/auth/dev-outbox', {
      cookie: adminCookie,
    });
    assert.equal(outboxRes.status, 200);
    assert.ok(outboxRes.body.messages.some((e) => e.recipientEmail === 'alice@brand-alpha.example'));

    // Inspect invitation metadata prior to acceptance
    const inspectRes = await sendRequest(
      baseUrl,
      'GET',
      `/api/v1/auth/invitations/inspect?token=${encodeURIComponent(tokenCustA)}`,
    );
    assert.equal(inspectRes.status, 200);
    assert.equal(inspectRes.body.invitation.email, 'alice@brand-alpha.example');
    assert.equal(inspectRes.body.invitation.role, 'customer');

    // Weak password rejected when accepting invitation
    const weakAccept = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: tokenCustA,
        displayName: 'Alice Designer',
        password: 'short',
      },
    });
    assert.equal(weakAccept.status, 400);

    // Valid invitation acceptance activates Customer A
    const acceptCustA = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: tokenCustA,
        displayName: 'Alice Designer',
        password: 'AliceSecurePassword!2026',
      },
    });
    assert.equal(acceptCustA.status, 201);
    const custACookie = must(acceptCustA.cookieHeader, 'custA cookie');
    const custACsrf = acceptCustA.body.csrfToken as string;

    // Reusing single-use invitation token is rejected
    const reuseInvite = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: tokenCustA,
        displayName: 'Alice Clone',
        password: 'AliceSecurePassword!2026',
      },
    });
    assert.equal(reuseInvite.status, 401);

    // Customer A cannot create invitations (Admin-only)
    const unauthorizedInvite = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: custACookie,
      csrfToken: custACsrf,
      body: {
        email: 'friend@brand-alpha.example',
        role: 'customer',
        organizationId: 'org_brand_alpha',
        organizationName: 'Brand Alpha Running',
      },
    });
    assert.equal(unauthorizedInvite.status, 403);

    // Cancelled invitation test
    const inviteToCancel = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: {
        email: 'cancel-me@brand-alpha.example',
        role: 'customer',
        organizationId: 'org_brand_alpha',
        organizationName: 'Brand Alpha Running',
      },
    });
    const cancelRes = await sendRequest(
      baseUrl,
      'POST',
      `/api/v1/auth/invitations/${inviteToCancel.body.invitation.id}/cancel`,
      {
        cookie: adminCookie,
        csrfToken: adminCsrf,
      },
    );
    assert.equal(cancelRes.status, 200);
    const acceptCancelled = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: inviteToCancel.body.previewInvitationToken,
        displayName: 'Cancelled User',
        password: 'CancelledUserPassword!2026',
      },
    });
    assert.equal(acceptCancelled.status, 401);

    // Expired invitation test
    const inviteToExpire = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: {
        email: 'expired@brand-alpha.example',
        role: 'customer',
        organizationId: 'org_brand_alpha',
        organizationName: 'Brand Alpha Running',
      },
    });
    await testStore.driver
      .prepare('UPDATE invitations SET expires_at = ? WHERE id = ?')
      .bind('2020-01-01T00:00:00.000Z', inviteToExpire.body.invitation.id)
      .run();
    const acceptExpired = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: inviteToExpire.body.previewInvitationToken,
        displayName: 'Expired User',
        password: 'ExpiredUserPassword!2026',
      },
    });
    assert.equal(acceptExpired.status, 401);

    // Session fixation protection: logging in while sending an existing session cookie rotates the session ID and invalidates the old session
    const sessionBeforeLogin = await sendRequest(baseUrl, 'GET', '/api/v1/system/status', {
      cookie: custACookie,
    });
    assert.equal(sessionBeforeLogin.status, 200);

    const reloginRes = await sendRequest(baseUrl, 'POST', '/api/v1/auth/login', {
      cookie: custACookie,
      body: {
        email: 'alice@brand-alpha.example',
        password: 'AliceSecurePassword!2026',
      },
    });
    assert.equal(reloginRes.status, 200);
    const rotatedCookie = must(reloginRes.cookieHeader, 'rotated cookie');
    assert.notEqual(rotatedCookie, custACookie, 'Session cookie must rotate upon login');

    // Old session cookie must now be invalid (revoked on rotation)
    const oldCookieAttempt = await sendRequest(baseUrl, 'GET', '/api/v1/projects', {
      cookie: custACookie,
    });
    assert.equal(oldCookieAttempt.status, 401);

    // Password recovery flow: request token -> reset password -> verify old session revoked -> verify token cannot be reused
    const recoveryReq = await sendRequest(baseUrl, 'POST', '/api/v1/auth/recovery/request', {
      body: { email: 'alice@brand-alpha.example' },
    });
    assert.equal(recoveryReq.status, 200);
    const rawRecoveryToken = recoveryReq.body.previewRecoveryToken as string;
    assert.ok(rawRecoveryToken.startsWith('rec_'));

    const recoveryReset = await sendRequest(baseUrl, 'POST', '/api/v1/auth/recovery/reset', {
      body: {
        token: rawRecoveryToken,
        newPassword: 'AliceRotatedPassword!2027',
      },
    });
    assert.equal(recoveryReset.status, 200);

    // Reusing single-use recovery token must fail
    const reuseRecovery = await sendRequest(baseUrl, 'POST', '/api/v1/auth/recovery/reset', {
      body: {
        token: rawRecoveryToken,
        newPassword: 'AliceRotatedPassword!2028',
      },
    });
    assert.equal(reuseRecovery.status, 401);

    // Old session prior to password reset must be revoked
    const postResetOldSession = await sendRequest(baseUrl, 'GET', '/api/v1/projects', {
      cookie: rotatedCookie,
    });
    assert.equal(postResetOldSession.status, 401);

    // Login with new password succeeds
    const loginNewPwd = await sendRequest(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: 'alice@brand-alpha.example',
        password: 'AliceRotatedPassword!2027',
      },
    });
    assert.equal(loginNewPwd.status, 200);
    const activeCustACookie = must(loginNewPwd.cookieHeader, 'activeCustA cookie');

    // Account suspension immediately revokes active sessions and blocks access
    const suspendRes = await sendRequest(baseUrl, 'POST', `/api/v1/auth/users/${acceptCustA.body.user.id}/suspend`, {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: { reason: 'Security audit suspension test' },
    });
    assert.equal(suspendRes.status, 200);

    const suspendedAccess = await sendRequest(baseUrl, 'GET', '/api/v1/projects', {
      cookie: activeCustACookie,
    });
    assert.equal(suspendedAccess.status, 401, 'Suspended user session must be immediately revoked');

    const suspendedLogin = await sendRequest(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: 'alice@brand-alpha.example',
        password: 'AliceRotatedPassword!2027',
      },
    });
    assert.equal(suspendedLogin.status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Milestone 3.2: Multi-Tenant Isolation, Snapshot-Only Staff Access Boundary, Verification Invalidation & R2 Asset Security', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m3-rbac-'));
  const dbPath = path.join(tmpDir, 'rbac.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');

  const testStore = new SqliteTechPackStore(dbPath);
  const testR2 = new EphemeralFilesystemR2Driver(r2Dir);
  const app = createTechPackExpressApp({
    projectStore: testStore,
    r2Driver: testR2,
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: 'boot_rbac_secret',
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Bootstrap Admin
    const adminBoot = await sendRequest(baseUrl, 'POST', '/api/v1/auth/bootstrap-admin', {
      body: {
        bootstrapSecret: 'boot_rbac_secret',
        email: 'admin@runapparel.dev',
        displayName: 'Lead Admin',
        password: 'AdminStrongPassword!2026',
      },
    });
    const adminCookie = must(adminBoot.cookieHeader, 'adminBoot cookie');
    const adminCsrf = adminBoot.body.csrfToken;

    // 2. Invite & Activate Customer A, Customer B, and RUN APPAREL Staff
    const invA = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: {
        email: 'cust-a@alpha.example',
        role: 'customer',
        organizationId: 'org_alpha',
        organizationName: 'Alpha Athletics',
      },
    });
    const accA = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: invA.body.previewInvitationToken,
        displayName: 'Customer Alpha',
        password: 'CustomerAlphaPassword!2026',
      },
    });
    const cookieA = must(accA.cookieHeader, 'cookieA');
    const csrfA = accA.body.csrfToken;

    const invB = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: {
        email: 'cust-b@bravo.example',
        role: 'customer',
        organizationId: 'org_bravo',
        organizationName: 'Bravo Running',
      },
    });
    const accB = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: invB.body.previewInvitationToken,
        displayName: 'Customer Bravo',
        password: 'CustomerBravoPassword!2026',
      },
    });
    const cookieB = must(accB.cookieHeader, 'cookieB');

    const invStaff = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations', {
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: {
        email: 'tech@runapparel.dev',
        role: 'staff',
        organizationId: 'org_run_apparel_internal',
        organizationName: 'RUN APPAREL Technical Development',
      },
    });
    const accStaff = await sendRequest(baseUrl, 'POST', '/api/v1/auth/invitations/accept', {
      body: {
        token: invStaff.body.previewInvitationToken,
        displayName: 'RUN Tech Reviewer',
        password: 'StaffReviewerPassword!2026',
      },
    });
    const cookieStaff = must(accStaff.cookieHeader, 'cookieStaff');
    const csrfStaff = accStaff.body.csrfToken;

    // 3. Customer A creates an unsubmitted draft project
    const createRes = await sendRequest(baseUrl, 'POST', '/api/v1/projects', {
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        styleCode: 'ALP-301',
        styleName: 'Submitted V1 Windbreaker',
        categoryId: 'tshirts_polos',
        seasonOrCollection: 'FW26',
        productSummary: 'Submitted V1 Windbreaker technical package',
        folder: 'FW26 Outerwear',
      },
    });
    assert.equal(createRes.status, 201);
    const projectId = createRes.body.project.id as string;

    // 4. Customer B cannot view, list, or export Customer A's project
    const bView = await sendRequest(baseUrl, 'GET', `/api/v1/projects/${projectId}`, {
      cookie: cookieB,
    });
    assert.equal(bView.status, 403);

    const bList = await sendRequest(baseUrl, 'GET', '/api/v1/projects', {
      cookie: cookieB,
    });
    assert.equal(bList.body.projects.length, 0, 'Customer B must see 0 of Customer A projects');

    const bBackup = await sendRequest(baseUrl, 'GET', `/api/v1/projects/${projectId}/backup`, {
      cookie: cookieB,
    });
    assert.equal(bBackup.status, 403);

    // 5. RUN APPAREL Staff CANNOT view Customer A's unsubmitted working draft!
    const staffViewUnsubmitted = await sendRequest(baseUrl, 'GET', `/api/v1/projects/${projectId}`, {
      cookie: cookieStaff,
    });
    assert.equal(
      staffViewUnsubmitted.status,
      403,
      'Staff must NOT be able to view unsubmitted customer working drafts',
    );

    // 6. R2 Asset Security tests on Customer A's project
    // 6a. Dangerous file extension (.exe) rejected
    const badExtUpload = await sendRequest(baseUrl, 'POST', `/api/v1/projects/${projectId}/assets`, {
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        fileName: 'malware.exe',
        mimeType: 'application/pdf',
        assetCategory: 'reference_spec',
        contentBase64OrUtf8: Buffer.from('MZ-fake').toString('base64'),
        encoding: 'base64',
      },
    });
    assert.equal(badExtUpload.status, 400);

    // 6b. Unsupported MIME type rejected
    const badMimeUpload = await sendRequest(baseUrl, 'POST', `/api/v1/projects/${projectId}/assets`, {
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        fileName: 'archive.zip',
        mimeType: 'application/zip',
        assetCategory: 'reference_spec',
        contentBase64OrUtf8: Buffer.from('PK-fake').toString('base64'),
        encoding: 'base64',
      },
    });
    assert.equal(badMimeUpload.status, 400);

    // 6c. SVG with active <script>, onload=, and <foreignObject> is sanitized on upload
    const maliciousSvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>stealCookies()</script><foreignObject><iframe></iframe></foreignObject><rect width="100" height="100" fill="#141413" onclick="evil()"/></svg>`;
    const svgUpload = await sendRequest(baseUrl, 'POST', `/api/v1/projects/${projectId}/assets`, {
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        fileName: 'front-flat-sketch.svg',
        mimeType: 'image/svg+xml',
        assetCategory: 'technical_drawing',
        isSubmissionShared: true,
        contentBase64OrUtf8: maliciousSvg,
        encoding: 'utf8',
      },
    });
    assert.equal(svgUpload.status, 201);
    const assetId = svgUpload.body.asset.id as string;

    // Download sanitized SVG as Customer A and verify active scripts were stripped + CSP sandbox header present
    const downloadSvgA = await sendRequest(baseUrl, 'GET', `/api/v1/assets/${assetId}/download`, { cookie: cookieA });
    assert.equal(downloadSvgA.status, 200);
    assert.ok(!downloadSvgA.rawText.includes('<script'), 'SVG <script> must be stripped');
    assert.ok(!downloadSvgA.rawText.includes('onload='), 'SVG onload handler must be stripped');
    assert.ok(!downloadSvgA.rawText.includes('<foreignObject'), 'SVG foreignObject must be stripped');
    assert.ok(downloadSvgA.headers['content-security-policy']?.includes('sandbox'));

    // Customer B cannot download Customer A's asset
    const downloadSvgB = await sendRequest(baseUrl, 'GET', `/api/v1/assets/${assetId}/download`, { cookie: cookieB });
    assert.equal(downloadSvgB.status, 403);

    // Staff cannot download Customer A's asset BEFORE the project is submitted
    const downloadSvgStaffBeforeSubmit = await sendRequest(baseUrl, 'GET', `/api/v1/assets/${assetId}/download`, {
      cookie: cookieStaff,
    });
    assert.equal(downloadSvgStaffBeforeSubmit.status, 403);

    // 7. Customer A submits Revision 1 snapshot to RUN APPAREL
    const submitRev1 = await sendRequest(baseUrl, 'POST', `/api/v1/projects/${projectId}/submissions`, {
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        customerNotes: 'Submitting Rev 1 for RUN APPAREL technical review.',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      },
    });
    assert.equal(submitRev1.status, 201);

    // 8. Customer A now edits their working draft with unsubmitted secret changes!
    const afterSubmitRes = await sendRequest(baseUrl, 'GET', `/api/v1/projects/${projectId}`, { cookie: cookieA });
    assert.equal(afterSubmitRes.status, 200);
    const draftAfterSubmit = afterSubmitRes.body.project;
    draftAfterSubmit.style.styleName = 'UNSUBMITTED SECRET WORKING DRAFT V2';
    const saveDraftV2 = await sendRequest(baseUrl, 'PUT', `/api/v1/projects/${projectId}`, {
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        project: draftAfterSubmit,
        saveRevisionSnapshot: false,
      },
    });
    assert.equal(saveDraftV2.status, 200);
    assert.equal(saveDraftV2.body.project.style.styleName, 'UNSUBMITTED SECRET WORKING DRAFT V2');

    // 9. Verify Staff can now read the project, BUT receives ONLY the immutable Revision 1 submitted snapshot ("Submitted V1 Windbreaker"), NEVER the unsubmitted working draft ("UNSUBMITTED SECRET WORKING DRAFT V2")!
    const staffViewSubmitted = await sendRequest(baseUrl, 'GET', `/api/v1/projects/${projectId}`, {
      cookie: cookieStaff,
    });
    assert.equal(staffViewSubmitted.status, 200);
    assert.equal(
      staffViewSubmitted.body.project.style.styleName,
      'Submitted V1 Windbreaker',
      'Staff must only see the immutable submitted snapshot, never subsequent unsubmitted working draft edits',
    );

    // Staff can download the submission-shared technical sketch after submission
    const downloadSvgStaffAfterSubmit = await sendRequest(baseUrl, 'GET', `/api/v1/assets/${assetId}/download`, {
      cookie: cookieStaff,
    });
    assert.equal(downloadSvgStaffAfterSubmit.status, 200);

    // Staff cannot delete Customer A's asset
    const deleteSvgStaff = await sendRequest(baseUrl, 'DELETE', `/api/v1/projects/${projectId}/assets/${assetId}`, {
      cookie: cookieStaff,
      csrfToken: csrfStaff,
    });
    assert.equal(deleteSvgStaff.status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Milestone 3.3: Verification Provenance, Invalidation on Edit, Production Fixture Lock & Path Traversal Prevention', async () => {
  // 1. Production fixture lock unit assertions
  assert.equal(
    isDevAuthFixturesAllowed({ NODE_ENV: 'production', ALLOW_DEV_AUTH_FIXTURES: 'true' }),
    false,
    'Production NODE_ENV must hard-disable dev auth fixtures even if ALLOW_DEV_AUTH_FIXTURES=true',
  );
  assert.equal(isDevAuthFixturesAllowed({ NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'false' }), false);
  assert.equal(isDevAuthFixturesAllowed({ NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' }), true);

  // 2. Verification status & automatic invalidation on value edit
  const baseCell = {
    value: 56,
    origin: 'user_supplied' as const,
    verificationStatus: 'unverified' as const,
    updatedAt: '2026-11-14T00:00:00.000Z',
    updatedBy: 'usr_cust_1',
  };

  // Customer cannot claim factory_pp_sample or staff_technical_review
  assert.throws(() => {
    applyTraceableNumberVerification(
      baseCell,
      { userId: 'usr_cust_1', displayName: 'Customer', role: 'customer' },
      {
        method: 'factory_pp_sample',
        basis: 'Measured physical sample',
        revisionNumber: 1,
      },
    );
  }, /Only authorized RUN APPAREL staff/);

  // Customer can mark customer_checked (isFactoryApproved remains false, status never 'verified')
  const customerChecked = applyTraceableNumberVerification(
    baseCell,
    { userId: 'usr_cust_1', displayName: 'Customer Designer', role: 'customer' },
    {
      method: 'customer_self_check',
      basis: 'Checked against brand size chart S/M/L',
      revisionNumber: 2,
    },
  );
  assert.equal(customerChecked.verificationStatus, 'customer_checked');
  assert.equal(customerChecked.verificationMeta?.isFactoryApproved, false);
  assert.equal(customerChecked.verificationMeta?.verifiedByRole, 'customer');
  assert.equal(customerChecked.verificationMeta?.verifiedRevision, 2);

  // Even when customer selects sample_garment_measure, status remains customer_checked (never manufacturer verified)
  const customerSampleChecked = applyTraceableNumberVerification(
    baseCell,
    { userId: 'usr_cust_1', displayName: 'Customer Designer', role: 'customer' },
    {
      method: 'sample_garment_measure',
      basis: 'Measured proto sample #1 flat on table',
      revisionNumber: 2,
    },
  );
  assert.equal(customerSampleChecked.verificationStatus, 'customer_checked');
  assert.equal(customerSampleChecked.origin, 'reference_derived');
  assert.equal(customerSampleChecked.verificationMeta?.isFactoryApproved, false);

  // Customer cannot verify without a declared verification basis (>= 3 chars)
  assert.throws(() => {
    applyTraceableNumberVerification(
      baseCell,
      { userId: 'usr_cust_1', displayName: 'Customer Designer', role: 'customer' },
      {
        method: 'customer_self_check',
        basis: '  ',
        revisionNumber: 2,
      },
    );
  }, /declared verification basis/);

  // Staff can mark factory_approved via factory_pp_sample
  const factoryApproved = applyTraceableNumberVerification(
    customerChecked,
    { userId: 'usr_staff_1', displayName: 'RUN Pattern Engineer', role: 'staff' },
    {
      method: 'factory_pp_sample',
      basis: 'Approved against DXF production block',
      revisionNumber: 3,
    },
  );
  assert.equal(factoryApproved.verificationStatus, 'factory_approved');
  assert.equal(factoryApproved.verificationMeta?.isFactoryApproved, true);

  // Editing the numeric value automatically invalidates verification back to 'unverified'
  const editedAfterApproval = updateTraceableNumberWithInvalidation(
    factoryApproved,
    57.5,
    'usr_cust_1',
    '2026-11-15T00:00:00.000Z',
  );
  assert.equal(editedAfterApproval.value, 57.5);
  assert.equal(
    editedAfterApproval.verificationStatus,
    'unverified',
    'Editing a verified measurement must automatically reset verificationStatus to unverified',
  );
  assert.equal(editedAfterApproval.verificationMeta?.isFactoryApproved, false);
  assert.ok(editedAfterApproval.verificationMeta?.invalidatedAt);
  assert.ok(editedAfterApproval.verificationMeta?.invalidationReason?.includes('56 to 57.5'));

  // 2b. Server-side repository enforcement of verification permissions, basis, audit events & edit invalidation
  const provStore = new SqliteTechPackStore(':memory:');
  const custActor = {
    userId: 'usr_cust_prov_1',
    displayName: 'Atelier Customer',
    email: 'cust@atelier.example',
    role: 'customer' as const,
    organizationId: 'org_prov_test',
    organizationName: 'Atelier Provenance Test',
    isDevelopmentFixture: false,
    accountStatus: 'active' as const,
  };
  const createdPrj = await provStore.createProject(custActor, {
    styleCode: 'RUN-PROV-01',
    styleName: 'Provenance Enforcement Tee',
    categoryId: 'tshirts_polos',
  });
  const pom0 = createdPrj.pointsOfMeasure[0];

  // Populate base value first
  const withValuePrj = await provStore.updateProject(custActor, {
    project: {
      ...createdPrj,
      pointsOfMeasure: [
        {
          ...pom0,
          baseSizeValue: {
            ...pom0.baseSizeValue,
            value: 54,
            origin: 'user_supplied',
          },
        },
        ...createdPrj.pointsOfMeasure.slice(1),
      ],
    },
  });

  // Server rejects customer attempt to forge verificationStatus='factory_approved' or 'verified'
  await assert.rejects(async () => {
    await provStore.updateProject(custActor, {
      project: {
        ...withValuePrj,
        pointsOfMeasure: [
          {
            ...withValuePrj.pointsOfMeasure[0],
            baseSizeValue: {
              ...withValuePrj.pointsOfMeasure[0].baseSizeValue,
              verificationStatus: 'factory_approved',
              origin: 'verified',
              verifiedAt: new Date().toISOString(),
              verifiedBy: custActor.userId,
              verificationMeta: {
                verifiedBy: custActor.userId,
                verifiedByRole: 'customer',
                verifiedAt: new Date().toISOString(),
                verificationBasis: 'Forged factory approval attempt',
                verificationMethod: 'customer_self_check',
                verifiedRevision: 1,
                isFactoryApproved: true,
              },
            },
          },
          ...withValuePrj.pointsOfMeasure.slice(1),
        ],
      },
    });
  }, /Role "customer" cannot convert measurement/);

  // Server accepts valid customer_checked with basis and records measurement.verified audit event
  const checkedCell = applyTraceableNumberVerification(withValuePrj.pointsOfMeasure[0].baseSizeValue, custActor, {
    method: 'pattern_cad_check',
    basis: 'Checked against Gerber 2D block rev A',
    revisionNumber: 1,
  });
  const afterCheckPrj = await provStore.updateProject(custActor, {
    project: {
      ...withValuePrj,
      pointsOfMeasure: [
        {
          ...withValuePrj.pointsOfMeasure[0],
          baseSizeValue: checkedCell,
        },
        ...withValuePrj.pointsOfMeasure.slice(1),
      ],
    },
  });
  assert.equal(afterCheckPrj.pointsOfMeasure[0].baseSizeValue.verificationStatus, 'customer_checked');

  // Subsequent edit to baseSizeValue.value on server automatically invalidates customer_checked -> unverified and audits it
  const afterEditPrj = await provStore.updateProject(custActor, {
    project: {
      ...afterCheckPrj,
      pointsOfMeasure: [
        {
          ...afterCheckPrj.pointsOfMeasure[0],
          baseSizeValue: {
            ...afterCheckPrj.pointsOfMeasure[0].baseSizeValue,
            value: 55.5,
          },
        },
        ...afterCheckPrj.pointsOfMeasure.slice(1),
      ],
    },
  });
  assert.equal(afterEditPrj.pointsOfMeasure[0].baseSizeValue.verificationStatus, 'unverified');
  const provAudits = await provStore.listEvents(custActor);
  assert.ok(provAudits.some((e) => e.action === 'measurement.verified'));
  assert.ok(provAudits.some((e) => e.action === 'measurement.verification_invalidated'));

  // 3. Path traversal rejection on EphemeralFilesystemR2Driver
  const tmpR2 = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m3-r2-'));
  try {
    const r2Driver = new EphemeralFilesystemR2Driver(tmpR2);
    await assert.rejects(async () => {
      await r2Driver.put('../../etc/passwd', new Uint8Array([1, 2, 3]), {
        contentType: 'text/plain',
      });
    }, /Invalid storage key/);
  } finally {
    fs.rmSync(tmpR2, { recursive: true, force: true });
  }

  // 4. Non-destructive migration of existing foundation database preserves all records
  const tmpMigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m3-mig-'));
  const migDbPath = path.join(tmpMigDir, 'legacy.sqlite');
  try {
    const migStore = new SqliteTechPackStore(migDbPath);
    const diag = migStore.getDiagnostics();
    assert.ok(diag.appliedMigrations.includes('0001_initial_foundation'));
    assert.ok(diag.appliedMigrations.includes('0002_auth_sessions_rbac_assets'));
  } finally {
    fs.rmSync(tmpMigDir, { recursive: true, force: true });
  }
});
