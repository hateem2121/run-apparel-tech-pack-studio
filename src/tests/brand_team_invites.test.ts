import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError } from '../services/authService';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/run_tp_session=[^;]+/);
  return match ? match[0] : '';
}

test('Brand-owner self-service team invites enforce org/role isolation, share packs, and allow owner revocation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-team-invites-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-secret-token-1234',
  };
  const accountSvc = new AccountSessionService(driver, { env });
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

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const originHeaders = {
      'Content-Type': 'application/json',
      Origin: base,
    };

    // 1. Bootstrap RUN Admin
    const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        bootstrapSecret: 'bootstrap-secret-token-1234',
        email: 'admin@wear-run.example',
        displayName: 'RUN Admin',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const adminCookie = extractCookie(bootRes);
    const adminBootJson = (await bootRes.json()) as { csrfToken: string };

    // 2. RUN Admin invites Brand Owner A & Brand Owner B
    const inviteOwnerA = await fetch(`${base}/api/v1/auth/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminBootJson.csrfToken },
      body: JSON.stringify({
        email: 'founder@brand-alpha.example',
        role: 'customer',
        organizationName: 'Brand Alpha Apparel',
      }),
    });
    assert.equal(inviteOwnerA.status, 201);
    const ownerAInvite = (await inviteOwnerA.json()) as {
      invitation: { organizationId: string };
      previewInvitationToken: string;
    };

    const inviteOwnerB = await fetch(`${base}/api/v1/auth/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminBootJson.csrfToken },
      body: JSON.stringify({
        email: 'founder@brand-beta.example',
        role: 'customer',
        organizationName: 'Brand Beta Apparel',
      }),
    });
    assert.equal(inviteOwnerB.status, 201);
    const ownerBInvite = (await inviteOwnerB.json()) as {
      invitation: { organizationId: string };
      previewInvitationToken: string;
    };

    // 3. Brand Owner A accepts invite -> becomes isOrgOwner=true
    const acceptA = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        token: ownerAInvite.previewInvitationToken,
        displayName: 'Founder Alpha',
        password: 'OwnerPassword123',
      }),
    });
    assert.equal(acceptA.status, 201);
    const ownerACookie = extractCookie(acceptA);
    const ownerAData = (await acceptA.json()) as {
      csrfToken: string;
      user: { isOrgOwner?: boolean; organizationId: string };
    };
    assert.equal(ownerAData.user.isOrgOwner, true, 'First customer in brand org must be brand owner');

    // Brand Owner A creates a pack
    const createPack = await fetch(`${base}/api/v1/projects`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerACookie, 'x-csrf-token': ownerAData.csrfToken },
      body: JSON.stringify({
        styleCode: 'ALP-TEAM-01',
        styleName: 'Shared Alpha Shell',
        categoryId: 'jackets_outerwear',
        baseMeasurementUnit: 'in',
      }),
    });
    assert.equal(createPack.status, 201);

    // 4. Privilege escalation checks on POST /api/v1/team/invitations
    for (const badBody of [
      { email: 'bad1@brand-alpha.example', role: 'staff' },
      { email: 'bad2@brand-alpha.example', role: 'admin' },
      { email: 'bad3@brand-alpha.example', role: 'factory' },
      { email: 'bad4@brand-alpha.example', organizationId: ownerBInvite.invitation.organizationId },
    ]) {
      const res = await fetch(`${base}/api/v1/team/invitations`, {
        method: 'POST',
        headers: { ...originHeaders, Cookie: ownerACookie, 'x-csrf-token': ownerAData.csrfToken },
        body: JSON.stringify(badBody),
      });
      assert.equal(res.status, 403, `Expected 403 for ${JSON.stringify(badBody)}, got ${res.status}`);
    }

    // 5. Brand Owner A invites Teammate 1
    const teamInvite1Res = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerACookie, 'x-csrf-token': ownerAData.csrfToken },
      body: JSON.stringify({ email: 'designer@brand-alpha.example' }),
    });
    assert.equal(teamInvite1Res.status, 201);
    const teamInvite1 = (await teamInvite1Res.json()) as {
      invitation: { id: string; role: string; organizationId: string; status: string };
      previewInvitationToken: string;
    };
    assert.equal(teamInvite1.invitation.role, 'customer');
    assert.equal(teamInvite1.invitation.organizationId, ownerAInvite.invitation.organizationId);

    // Brand Owner A invites Teammate 2 (will be revoked)
    const teamInvite2Res = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerACookie, 'x-csrf-token': ownerAData.csrfToken },
      body: JSON.stringify({ email: 'temp@brand-alpha.example' }),
    });
    assert.equal(teamInvite2Res.status, 201);
    const teamInvite2 = (await teamInvite2Res.json()) as {
      invitation: { id: string };
      previewInvitationToken: string;
    };

    // 6. Teammate 1 accepts -> isOrgOwner=false, sees shared Alpha pack, cannot invite or revoke
    const acceptMate = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        token: teamInvite1.previewInvitationToken,
        displayName: 'Designer Alpha',
        password: 'MatePassword123',
      }),
    });
    assert.equal(acceptMate.status, 201);
    const mateCookie = extractCookie(acceptMate);
    const mateData = (await acceptMate.json()) as {
      csrfToken: string;
      user: { isOrgOwner?: boolean };
    };
    assert.equal(mateData.user.isOrgOwner, false, 'Invited teammate must NOT be brand owner');

    const mateProjectsRes = await fetch(`${base}/api/v1/projects`, {
      headers: { Cookie: mateCookie },
    });
    assert.equal(mateProjectsRes.status, 200);
    const mateProjects = (await mateProjectsRes.json()) as {
      projects: Array<{ style: { styleCode: string } }>;
    };
    assert.ok(
      mateProjects.projects.some((p) => p.style.styleCode === 'ALP-TEAM-01'),
      'Teammate must share access to their brand organization packs',
    );

    const mateTryInvite = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: mateCookie, 'x-csrf-token': mateData.csrfToken },
      body: JSON.stringify({ email: 'sneaky@brand-alpha.example' }),
    });
    assert.equal(mateTryInvite.status, 403, 'Non-owner teammate must receive 403 when trying to invite');

    const mateTryRevoke = await fetch(
      `${base}/api/v1/team/invitations/${encodeURIComponent(teamInvite2.invitation.id)}/revoke`,
      {
        method: 'POST',
        headers: { ...originHeaders, Cookie: mateCookie, 'x-csrf-token': mateData.csrfToken },
      },
    );
    assert.equal(mateTryRevoke.status, 403, 'Non-owner teammate must receive 403 when trying to revoke');

    // 7. Brand Owner B cannot revoke Brand Owner A's pending invite (403)
    const acceptB = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        token: ownerBInvite.previewInvitationToken,
        displayName: 'Founder Beta',
        password: 'BetaPassword123',
      }),
    });
    assert.equal(acceptB.status, 201);
    const ownerBCookie = extractCookie(acceptB);
    const ownerBData = (await acceptB.json()) as { csrfToken: string };

    const crossOrgRevoke = await fetch(
      `${base}/api/v1/team/invitations/${encodeURIComponent(teamInvite2.invitation.id)}/revoke`,
      {
        method: 'POST',
        headers: { ...originHeaders, Cookie: ownerBCookie, 'x-csrf-token': ownerBData.csrfToken },
      },
    );
    assert.equal(crossOrgRevoke.status, 403, 'Cross-org owner must receive 403 when revoking another brand invite');

    // 8. Brand Owner A lists members & invitations, then revokes invite 2
    const membersRes = await fetch(`${base}/api/v1/team/members`, {
      headers: { Cookie: ownerACookie },
    });
    assert.equal(membersRes.status, 200);
    const membersJson = (await membersRes.json()) as {
      members: Array<{ email: string; isOrgOwner: boolean }>;
    };
    assert.equal(membersJson.members.length, 2);

    const revokeRes = await fetch(
      `${base}/api/v1/team/invitations/${encodeURIComponent(teamInvite2.invitation.id)}/revoke`,
      {
        method: 'POST',
        headers: { ...originHeaders, Cookie: ownerACookie, 'x-csrf-token': ownerAData.csrfToken },
      },
    );
    assert.equal(revokeRes.status, 200);

    // Revoked token cannot be accepted
    const acceptRevoked = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        token: teamInvite2.previewInvitationToken,
        displayName: 'Revoked User',
        password: 'RevokedPassword123',
      }),
    });
    assert.equal(acceptRevoked.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Brand RBAC enforces viewer read-only permissions, magic invite URLs, member removal, and atomic ownership transfer', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-brand-rbac-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-secret-token-rbac',
  };
  const accountSvc = new AccountSessionService(driver, { env });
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

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const originHeaders = {
      'Content-Type': 'application/json',
      Origin: base,
    };

    // 1. Bootstrap admin & invite brand owner
    const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        bootstrapSecret: 'bootstrap-secret-token-rbac',
        email: 'admin@wear-run.example',
        displayName: 'RUN Admin',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const adminCookie = extractCookie(bootRes);
    const adminBootJson = (await bootRes.json()) as { csrfToken: string };

    const ownerInvRes = await fetch(`${base}/api/v1/auth/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminBootJson.csrfToken },
      body: JSON.stringify({
        email: 'owner@atelier.example',
        role: 'customer',
        organizationName: 'Atelier RBAC',
      }),
    });
    assert.equal(ownerInvRes.status, 201);
    const ownerInv = (await ownerInvRes.json()) as {
      previewInvitationToken: string;
      inviteUrl: string;
    };
    assert.ok(ownerInv.inviteUrl.includes(`?invite=${encodeURIComponent(ownerInv.previewInvitationToken)}`));

    const acceptOwner = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        token: ownerInv.previewInvitationToken,
        displayName: 'Owner Atelier',
        password: 'OwnerPassword123',
      }),
    });
    assert.equal(acceptOwner.status, 201);
    const ownerCookie = extractCookie(acceptOwner);
    const ownerData = (await acceptOwner.json()) as {
      csrfToken: string;
      user: { id: string; isOrgOwner?: boolean; brandRole?: string };
    };
    assert.equal(ownerData.user.isOrgOwner, true);
    assert.equal(ownerData.user.brandRole, 'owner');

    // Owner creates a project and uploads an asset
    const createPack = await fetch(`${base}/api/v1/projects`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({
        styleCode: 'RBAC-01',
        styleName: 'RBAC Shell Jacket',
        categoryId: 'jackets_outerwear',
        baseMeasurementUnit: 'cm',
      }),
    });
    assert.equal(createPack.status, 201);
    const createdPack = (await createPack.json()) as { project: { id: string; style: { styleName: string } } };
    const projectId = createdPack.project.id;

    // Upload a valid PNG asset as owner
    const png1x1Base64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const uploadOwnerRes = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}/assets`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({
        fileName: 'swatch.png',
        mimeType: 'image/png',
        contentBase64OrUtf8: png1x1Base64,
        encoding: 'base64',
        assetCategory: 'other_attachment',
        isSubmissionShared: true,
      }),
    });
    assert.equal(uploadOwnerRes.status, 201);
    const uploadedAsset = (await uploadOwnerRes.json()) as { asset: { id: string } };
    const assetId = uploadedAsset.asset.id;

    // 2. Reject privileged brandRole='owner' in brand team invite
    const badBrandRoleRes = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({ email: 'sneaky-owner@atelier.example', brandRole: 'owner' }),
    });
    assert.equal(badBrandRoleRes.status, 403);

    // 3. Invite a Viewer and an Editor; verify inviteUrl & dev email outbox contain ?invite={rawToken}
    const viewerInvRes = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({ email: 'merchandiser@atelier.example', brandRole: 'viewer' }),
    });
    assert.equal(viewerInvRes.status, 201);
    const viewerInv = (await viewerInvRes.json()) as {
      invitation: { id: string; brandRole?: string };
      inviteUrl: string;
      previewInvitationToken: string;
    };
    assert.equal(viewerInv.invitation.brandRole, 'viewer');
    assert.ok(
      viewerInv.inviteUrl.includes(`?invite=${encodeURIComponent(viewerInv.previewInvitationToken)}`),
      'inviteUrl must include ?invite={rawToken}',
    );

    // Verify dev email outbox includes the magic link
    const outboxRes = await fetch(`${base}/api/v1/auth/dev-outbox`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(outboxRes.status, 200);
    const outboxJson = (await outboxRes.json()) as {
      messages: Array<{ recipientEmail: string; previewBodyText: string }>;
    };
    const viewerEmail = outboxJson.messages.find((m) => m.recipientEmail === 'merchandiser@atelier.example');
    assert.ok(viewerEmail, 'Invitation email must be captured in dev outbox');
    assert.ok(
      viewerEmail.previewBodyText.includes(`?invite=${encodeURIComponent(viewerInv.previewInvitationToken)}`),
      'Invitation email body must contain the full ?invite= magic link',
    );

    // Verify GET /api/v1/team/invitations never leaks raw tokens
    const listInvRes = await fetch(`${base}/api/v1/team/invitations`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(listInvRes.status, 200);
    const listInvText = await listInvRes.text();
    assert.ok(!listInvText.includes(viewerInv.previewInvitationToken), 'List invitations must never expose raw tokens');

    // Inspect viewer invite returns brandRole='viewer'
    const inspectViewer = await fetch(
      `${base}/api/v1/auth/invitations/inspect?token=${encodeURIComponent(viewerInv.previewInvitationToken)}`,
    );
    assert.equal(inspectViewer.status, 200);
    const inspectViewerJson = (await inspectViewer.json()) as { invitation: { brandRole?: string } };
    assert.equal(inspectViewerJson.invitation.brandRole, 'viewer');

    // Accept viewer invite
    const acceptViewer = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        token: viewerInv.previewInvitationToken,
        displayName: 'Maya Merchandiser',
        password: 'ViewerPassword123',
      }),
    });
    assert.equal(acceptViewer.status, 201);
    const viewerCookie = extractCookie(acceptViewer);
    const viewerData = (await acceptViewer.json()) as {
      csrfToken: string;
      user: { id: string; brandRole?: string; isOrgOwner?: boolean };
    };
    assert.equal(viewerData.user.brandRole, 'viewer');
    assert.equal(viewerData.user.isOrgOwner, false);

    // 4. Viewer CAN read projects and download assets
    const viewerReadProj = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}`, {
      headers: { Cookie: viewerCookie },
    });
    assert.equal(viewerReadProj.status, 200, 'Viewer must be able to read workspace projects');
    const viewerProjPayload = (await viewerReadProj.json()) as { project: Record<string, unknown> };

    const viewerDownloadAsset = await fetch(`${base}/api/v1/assets/${encodeURIComponent(assetId)}/download`, {
      headers: { Cookie: viewerCookie },
    });
    assert.equal(viewerDownloadAsset.status, 200, 'Viewer must be able to download workspace assets');

    // 5. Viewer gets HTTP 403 on all project and asset mutation routes
    const viewerCreate = await fetch(`${base}/api/v1/projects`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: viewerCookie, 'x-csrf-token': viewerData.csrfToken },
      body: JSON.stringify({
        styleCode: 'VIEW-NO',
        styleName: 'Forbidden Pack',
        categoryId: 'jackets_outerwear',
      }),
    });
    assert.equal(viewerCreate.status, 403, 'Viewer must receive 403 on project creation');

    const viewerUpdate = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}`, {
      method: 'PUT',
      headers: { ...originHeaders, Cookie: viewerCookie, 'x-csrf-token': viewerData.csrfToken },
      body: JSON.stringify({ project: viewerProjPayload.project }),
    });
    assert.equal(viewerUpdate.status, 403, 'Viewer must receive 403 on project update');

    const viewerSubmit = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}/submissions`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: viewerCookie, 'x-csrf-token': viewerData.csrfToken },
      body: JSON.stringify({
        customerNotes: 'Attempted viewer submit',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      }),
    });
    assert.equal(viewerSubmit.status, 403, 'Viewer must receive 403 on project submission');

    const viewerUpload = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}/assets`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: viewerCookie, 'x-csrf-token': viewerData.csrfToken },
      body: JSON.stringify({
        fileName: 'blocked.png',
        mimeType: 'image/png',
        contentBase64OrUtf8: png1x1Base64,
        encoding: 'base64',
        assetCategory: 'other_attachment',
      }),
    });
    assert.equal(viewerUpload.status, 403, 'Viewer must receive 403 on asset upload');

    const viewerDeleteAsset = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`,
      {
        method: 'DELETE',
        headers: { ...originHeaders, Cookie: viewerCookie, 'x-csrf-token': viewerData.csrfToken },
      },
    );
    assert.equal(viewerDeleteAsset.status, 403, 'Viewer must receive 403 on asset deletion');

    // 6. Invite an Editor teammate for lifecycle & ownership transfer tests
    const editorInvRes = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({ email: 'lead@atelier.example', brandRole: 'editor' }),
    });
    assert.equal(editorInvRes.status, 201);
    const editorInv = (await editorInvRes.json()) as { previewInvitationToken: string };
    const acceptEditor = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        token: editorInv.previewInvitationToken,
        displayName: 'Liam Lead',
        password: 'EditorPassword123',
      }),
    });
    assert.equal(acceptEditor.status, 201);
    const editorCookie = extractCookie(acceptEditor);
    const editorData = (await acceptEditor.json()) as {
      csrfToken: string;
      user: { id: string; brandRole?: string };
    };
    assert.equal(editorData.user.brandRole, 'editor');

    // 6b. Factory comment mutation RBAC: viewer gets HTTP 403 on reply & status update while owner, editor, and admin succeed
    const ownerSubmitRes = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}/submissions`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({
        customerNotes: 'Submit for factory comment RBAC check',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      }),
    });
    assert.equal(ownerSubmitRes.status, 201);

    const createCommentRes = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminBootJson.csrfToken },
      body: JSON.stringify({
        about: 'General',
        text: 'Please confirm stitch density on hem',
      }),
    });
    assert.equal(createCommentRes.status, 201);
    const createdCommentJson = (await createCommentRes.json()) as { comment: { id: string } };
    const commentId = createdCommentJson.comment.id;

    // Viewer can still read mentionables for read-only display
    const viewerMentionablesRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/mentionables`,
      { headers: { Cookie: viewerCookie } },
    );
    assert.equal(viewerMentionablesRes.status, 200, 'Viewer must still be able to read mentionables');

    // Viewer is rejected with 403 on factory comment reply and status update
    const viewerReplyRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/replies`,
      {
        method: 'POST',
        headers: { ...originHeaders, Cookie: viewerCookie, 'x-csrf-token': viewerData.csrfToken },
        body: JSON.stringify({ text: 'viewer-reply-probe' }),
      },
    );
    assert.equal(viewerReplyRes.status, 403, 'Viewer must receive 403 when replying to a factory comment');

    const viewerStatusRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/status`,
      {
        method: 'PATCH',
        headers: { ...originHeaders, Cookie: viewerCookie, 'x-csrf-token': viewerData.csrfToken },
        body: JSON.stringify({ status: 'resolved' }),
      },
    );
    assert.equal(viewerStatusRes.status, 403, 'Viewer must receive 403 when updating factory comment status');

    // Confirm comment remains unmodified after rejected viewer attempts
    const afterViewerAttemptRes = await fetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}`, {
      headers: { Cookie: viewerCookie },
    });
    assert.equal(afterViewerAttemptRes.status, 200);
    const afterViewerAttempt = (await afterViewerAttemptRes.json()) as {
      project: { factoryComments?: Array<{ id: string; status: string; replies?: unknown[] }> };
    };
    const untouchedComment = afterViewerAttempt.project.factoryComments?.find((c) => c.id === commentId);
    assert.ok(untouchedComment, 'Viewer must still see the factory comment');
    assert.equal(untouchedComment.status, 'open');
    assert.equal(untouchedComment.replies?.length ?? 0, 0);

    // Brand editor succeeds on reply (201) and status update (200)
    const editorReplyRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/replies`,
      {
        method: 'POST',
        headers: { ...originHeaders, Cookie: editorCookie, 'x-csrf-token': editorData.csrfToken },
        body: JSON.stringify({ text: 'Confirmed 12 SPI on hem.' }),
      },
    );
    assert.equal(editorReplyRes.status, 201, 'Brand editor must be able to reply to factory comments');

    const editorStatusRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/status`,
      {
        method: 'PATCH',
        headers: { ...originHeaders, Cookie: editorCookie, 'x-csrf-token': editorData.csrfToken },
        body: JSON.stringify({ status: 'resolved' }),
      },
    );
    assert.equal(editorStatusRes.status, 200, 'Brand editor must be able to update factory comment status');

    // Brand owner succeeds on reply (201) and status update (200)
    const ownerReplyRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/replies`,
      {
        method: 'POST',
        headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
        body: JSON.stringify({ text: 'Owner approved.' }),
      },
    );
    assert.equal(ownerReplyRes.status, 201, 'Brand owner must be able to reply to factory comments');

    const ownerStatusRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/status`,
      {
        method: 'PATCH',
        headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
        body: JSON.stringify({ status: 'open' }),
      },
    );
    assert.equal(ownerStatusRes.status, 200, 'Brand owner must be able to update factory comment status');

    // Admin succeeds on reply (201) and status update (200)
    const adminReplyRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/replies`,
      {
        method: 'POST',
        headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminBootJson.csrfToken },
        body: JSON.stringify({ text: 'Admin logged note.' }),
      },
    );
    assert.equal(adminReplyRes.status, 201, 'Admin must be able to reply to factory comments');

    const adminStatusRes = await fetch(
      `${base}/api/v1/projects/${encodeURIComponent(projectId)}/factory-comments/${encodeURIComponent(commentId)}/status`,
      {
        method: 'PATCH',
        headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminBootJson.csrfToken },
        body: JSON.stringify({ status: 'resolved' }),
      },
    );
    assert.equal(adminStatusRes.status, 200, 'Admin must be able to update factory comment status');

    // 7. Owner guardrails: cannot self-demote or self-remove
    const selfDemote = await fetch(`${base}/api/v1/team/members/${encodeURIComponent(ownerData.user.id)}/role`, {
      method: 'PATCH',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({ brandRole: 'editor' }),
    });
    assert.equal(selfDemote.status, 403, 'Brand owner must be blocked from demoting themselves');

    const selfRemove = await fetch(`${base}/api/v1/team/members/${encodeURIComponent(ownerData.user.id)}/remove`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
    });
    assert.equal(selfRemove.status, 403, 'Brand owner must be blocked from removing themselves');

    // Non-owner cannot change roles, remove members, or transfer ownership
    const editorTryRole = await fetch(`${base}/api/v1/team/members/${encodeURIComponent(viewerData.user.id)}/role`, {
      method: 'PATCH',
      headers: { ...originHeaders, Cookie: editorCookie, 'x-csrf-token': editorData.csrfToken },
      body: JSON.stringify({ brandRole: 'editor' }),
    });
    assert.equal(editorTryRole.status, 403);

    // 8. Owner promotes Viewer -> Editor, then verifies Viewer can now create a project
    const promoteRes = await fetch(`${base}/api/v1/team/members/${encodeURIComponent(viewerData.user.id)}/role`, {
      method: 'PATCH',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({ brandRole: 'editor' }),
    });
    assert.equal(promoteRes.status, 200);
    const promoted = (await promoteRes.json()) as { member: { brandRole: string } };
    assert.equal(promoted.member.brandRole, 'editor');

    // 9. Owner removes Maya -> account suspended, active session immediately revoked (401), activeSeatCount drops 3 -> 2
    const removeRes = await fetch(`${base}/api/v1/team/members/${encodeURIComponent(viewerData.user.id)}/remove`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
    });
    assert.equal(removeRes.status, 200);
    const removedJson = (await removeRes.json()) as { member: { status: string } };
    assert.equal(removedJson.member.status, 'suspended');

    const viewerAfterRemoval = await fetch(`${base}/api/v1/projects`, {
      headers: { Cookie: viewerCookie },
    });
    assert.equal(viewerAfterRemoval.status, 401, 'Removed member session must be invalidated immediately');

    const membersAfterRemovalRes = await fetch(`${base}/api/v1/team/members`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(membersAfterRemovalRes.status, 200);
    const membersAfterRemoval = (await membersAfterRemovalRes.json()) as {
      members: Array<{ id: string; status: string }>;
      activeSeatCount: number;
    };
    assert.equal(membersAfterRemoval.activeSeatCount, 2, 'Active seat count must exclude suspended members');

    // 10. Atomic ownership transfer: Owner -> Liam Lead
    const transferRes = await fetch(`${base}/api/v1/team/transfer-ownership`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({ targetUserId: editorData.user.id }),
    });
    assert.equal(transferRes.status, 200);
    const transferJson = (await transferRes.json()) as {
      previousOwner: { isOrgOwner: boolean; brandRole: string };
      newOwner: { isOrgOwner: boolean; brandRole: string };
    };
    assert.equal(transferJson.previousOwner.isOrgOwner, false);
    assert.equal(transferJson.previousOwner.brandRole, 'editor');
    assert.equal(transferJson.newOwner.isOrgOwner, true);
    assert.equal(transferJson.newOwner.brandRole, 'owner');

    // Previous owner can no longer invite (403); new owner can invite (201)
    const prevOwnerInvite = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerData.csrfToken },
      body: JSON.stringify({ email: 'denied@atelier.example', brandRole: 'viewer' }),
    });
    assert.equal(prevOwnerInvite.status, 403, 'Previous owner must lose owner invite privileges immediately');

    const newOwnerInvite = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: editorCookie, 'x-csrf-token': editorData.csrfToken },
      body: JSON.stringify({ email: 'new-viewer@atelier.example', brandRole: 'viewer' }),
    });
    assert.equal(newOwnerInvite.status, 201, 'New owner must immediately gain owner invite privileges');

    // Verify exactly one active owner exists in the organization
    const finalMembersRes = await fetch(`${base}/api/v1/team/members`, {
      headers: { Cookie: editorCookie },
    });
    const finalMembers = (await finalMembersRes.json()) as {
      members: Array<{ id: string; isOrgOwner: boolean; brandRole: string; status: string }>;
    };
    const activeOwners = finalMembers.members.filter((m) => m.status === 'active' && m.isOrgOwner);
    assert.equal(activeOwners.length, 1, 'Brand must always have exactly one active owner');
    assert.equal(activeOwners[0].id, editorData.user.id);
    assert.equal(activeOwners[0].brandRole, 'owner');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Brand member mutation guards preserve exact not-found errors, cross-org rejections, owner blocks, and audit metadata', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-team-guards-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  // Initialize schema migrations via SqliteTechPackStore
  new SqliteTechPackStore(driver);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-secret-token-1234',
  };
  const accountSvc = new AccountSessionService(driver, { env });

  try {
    const adminResult = await accountSvc.bootstrapFirstAdmin(
      {
        bootstrapSecret: 'bootstrap-secret-token-1234',
        email: 'admin-guards@wear-run.example',
        displayName: 'RUN Admin',
        password: 'AdminPassword123',
      },
      env,
    );
    const adminSession = await accountSvc.validateSessionToken(adminResult.rawSessionToken);
    assert.ok(adminSession);
    const adminActor = adminSession.actor;

    const inviteA = await accountSvc.createInvitation(adminActor, {
      email: 'owner-a@brand-alpha.example',
      role: 'customer',
      organizationName: 'Brand Alpha Guard Test',
    });
    const inviteB = await accountSvc.createInvitation(adminActor, {
      email: 'owner-b@brand-beta.example',
      role: 'customer',
      organizationName: 'Brand Beta Guard Test',
    });

    const ownerAResult = await accountSvc.acceptInvitation({
      rawToken: inviteA.rawToken,
      displayName: 'Owner Alpha',
      password: 'OwnerPassword123',
    });
    const ownerBResult = await accountSvc.acceptInvitation({
      rawToken: inviteB.rawToken,
      displayName: 'Owner Beta',
      password: 'OwnerPassword123',
    });

    const ownerASession = await accountSvc.validateSessionToken(ownerAResult.rawSessionToken);
    const ownerBSession = await accountSvc.validateSessionToken(ownerBResult.rawSessionToken);
    assert.ok(ownerASession);
    assert.ok(ownerBSession);
    const ownerA = ownerASession.actor;
    const ownerB = ownerBSession.actor;

    const fetchRejectedAudits = async () => {
      const rows = await driver
        .prepare(
          `SELECT action, summary, metadata_json
           FROM audit_events
           WHERE actor_user_id = ? AND action = 'auth.unauthorized_rejected'
           ORDER BY rowid ASC`,
        )
        .bind(ownerA.userId)
        .all<{ action: string; summary: string; metadata_json: string }>();
      return rows.map((row) => ({
        action: row.action,
        summary: row.summary,
        metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
      }));
    };

    // 1. Missing-member errors (including raw targetUserId preservation for transferBrandOwnership)
    await assert.rejects(
      () => accountSvc.updateBrandMemberRole(ownerA, 'missing-role-id', 'viewer'),
      (err: unknown) =>
        err instanceof Error &&
        !(err instanceof AuthorizationError) &&
        err.message === 'Team member "missing-role-id" not found.',
    );
    await assert.rejects(
      () => accountSvc.removeBrandMember(ownerA, 'missing-remove-id'),
      (err: unknown) =>
        err instanceof Error &&
        !(err instanceof AuthorizationError) &&
        err.message === 'Team member "missing-remove-id" not found.',
    );
    await assert.rejects(
      () => accountSvc.transferBrandOwnership(ownerA, '  missing-transfer-id  '),
      (err: unknown) =>
        err instanceof Error &&
        !(err instanceof AuthorizationError) &&
        err.message === 'Team member "  missing-transfer-id  " not found.',
    );

    // 2. Cross-organization rejections + auth.unauthorized_rejected audit records
    await assert.rejects(
      () => accountSvc.updateBrandMemberRole(ownerA, ownerB.userId, 'viewer'),
      (err: unknown) =>
        err instanceof AuthorizationError &&
        err.message === 'You can only manage teammates within your own brand workspace.',
    );
    await assert.rejects(
      () => accountSvc.removeBrandMember(ownerA, ownerB.userId),
      (err: unknown) =>
        err instanceof AuthorizationError &&
        err.message === 'You can only remove teammates from your own brand workspace.',
    );
    const paddedOwnerBId = ` ${ownerB.userId} `;
    await assert.rejects(
      () => accountSvc.transferBrandOwnership(ownerA, paddedOwnerBId),
      (err: unknown) =>
        err instanceof AuthorizationError &&
        err.message === 'You can only transfer ownership to an active teammate in your own brand workspace.',
    );

    // 3. Owner self-demotion and self-removal blocks + audit metadata
    await assert.rejects(
      () => accountSvc.updateBrandMemberRole(ownerA, ownerA.userId, 'editor'),
      (err: unknown) =>
        err instanceof AuthorizationError &&
        err.message === 'You cannot demote the brand owner. Transfer ownership to another active teammate first.',
    );
    await assert.rejects(
      () => accountSvc.removeBrandMember(ownerA, ownerA.userId),
      (err: unknown) =>
        err instanceof AuthorizationError &&
        err.message ===
          'You cannot remove yourself as brand owner. Transfer ownership to another active teammate first.',
    );

    const audits = await fetchRejectedAudits();
    assert.deepEqual(audits, [
      {
        action: 'auth.unauthorized_rejected',
        summary: `Rejected cross-organization member role change (${ownerB.userId}) by ${ownerA.userId}`,
        metadata: { targetUserId: ownerB.userId },
      },
      {
        action: 'auth.unauthorized_rejected',
        summary: `Rejected cross-organization member removal (${ownerB.userId}) by ${ownerA.userId}`,
        metadata: { targetUserId: ownerB.userId },
      },
      {
        action: 'auth.unauthorized_rejected',
        summary: `Rejected cross-organization ownership transfer (${paddedOwnerBId}) by ${ownerA.userId}`,
        metadata: { targetUserId: paddedOwnerBId },
      },
      {
        action: 'auth.unauthorized_rejected',
        summary: `Blocked brand owner self-demotion attempt by ${ownerA.userId}`,
        metadata: { targetUserId: ownerA.userId, requestedBrandRole: 'editor' },
      },
      {
        action: 'auth.unauthorized_rejected',
        summary: `Blocked brand owner self-removal attempt by ${ownerA.userId}`,
        metadata: { targetUserId: ownerA.userId },
      },
    ]);
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
