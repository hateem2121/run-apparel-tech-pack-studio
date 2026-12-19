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
