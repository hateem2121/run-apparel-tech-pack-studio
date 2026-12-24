import { expect, test } from '@playwright/test';
import { devHeaders, goToStep, openPack, signInAs } from './support/studio.ts';

test.describe('Factory invites, sharing panel, and thread status controls', () => {
  test('FactorySharingPanel empty state references Manage access, disables Save on empty list, and reports clipboard failures honestly', async ({
    page,
  }) => {
    await signInAs(page, 'run_admin');
    await page.route('**/api/v1/auth/factory-workspaces', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ workspaces: [] }),
      });
    });

    const createdRes = await page.request.post('/api/v1/projects', {
      headers: devHeaders('run_admin'),
      data: {
        styleCode: `EMP-${Date.now().toString().slice(-4)}`,
        styleName: 'Empty Factory Sharing Pack',
        categoryId: 'jackets_outerwear',
        baseMeasurementUnit: 'cm',
      },
    });
    expect(createdRes.status()).toBe(201);
    const { project } = (await createdRes.json()) as { project: { id: string } };

    await openPack(page, project.id);
    await goToStep(page, /Check and send/i);

    const panel = page.getByTestId('factory-sharing-panel');
    await expect(panel).toBeVisible();

    const empty = panel.getByTestId('factory-sharing-empty');
    await expect(empty).toBeVisible();
    await expect(empty).toContainText('Manage access');
    await expect(empty).not.toContainText('Admin & Invitations');

    await expect(panel.getByTestId('btn-save-factory-sharing')).toBeDisabled();

    // Simulate clipboard API rejection and execCommand('copy') returning false
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: () => Promise.reject(new Error('Clipboard blocked')),
        },
      });
      document.execCommand = () => false;
    });

    const copyBtn = panel.getByTestId('btn-copy-factory-pack-link');
    await copyBtn.click();
    await expect(copyBtn).not.toContainText('Link copied');
    await expect(panel.getByRole('alert')).toContainText('Could not copy link automatically');
  });

  test('Admin invites factory partner to new and existing workspace, shares pack without raw IDs, and factory reviewer resolves answered threads with shared Select controls', async ({
    browser,
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${Date.now().toString().slice(-5)}`;
    const workspaceName = `Apex Garments ${suffix}`;
    const firstFactoryEmail = `qa1-${suffix}@apex.example`;
    const secondFactoryEmail = `qa2-${suffix}@apex.example`;
    const factoryPassword = 'Factory-pass-2026';

    // 1. Admin opens Manage access -> Invitations and creates a new factory workspace + invite
    await signInAs(page, 'run_admin');
    await page.goto('/?view=access');
    await expect(page.getByRole('heading', { name: 'Invite someone' })).toBeVisible();

    await page.getByTestId('admin-invite-email').fill(firstFactoryEmail);
    await page.getByTestId('admin-invite-role').click();
    await page.getByRole('option', { name: 'Factory partner' }).click();
    await expect(page.getByText('Factory workspace', { exact: true })).toBeVisible();
    await page.getByTestId('admin-invite-workspace').click();
    await page.getByRole('option', { name: 'Create a new workspace' }).click();
    await page.getByTestId('admin-invite-new-workspace').fill(workspaceName);
    await page.getByTestId('btn-create-invitation').click();

    await expect(page.getByText(firstFactoryEmail).first()).toBeVisible();
    await expect(page.getByText(`Factory partner · ${workspaceName}`).first()).toBeVisible();

    // 2. Invite a second factory user into the newly created active factory workspace
    const factoryListRes = await page.request.get('/api/v1/auth/factory-workspaces', {
      headers: devHeaders('run_admin'),
    });
    expect(factoryListRes.ok()).toBe(true);
    const { workspaces } = (await factoryListRes.json()) as { workspaces: Array<{ id: string; name: string }> };
    const createdWorkspace = workspaces.find((ws) => ws.name === workspaceName);
    if (!createdWorkspace) throw new Error(`Expected factory workspace "${workspaceName}" to exist`);

    await page.getByTestId('admin-invite-email').fill(secondFactoryEmail);
    await page.getByTestId('admin-invite-role').click();
    await page.getByRole('option', { name: 'Factory partner' }).click();
    await page.getByTestId('admin-invite-workspace').click();
    await page.getByRole('option', { name: workspaceName }).click();
    await page.getByTestId('btn-create-invitation').click();
    await expect(page.getByText(secondFactoryEmail).first()).toBeVisible();

    // Grab the first invitation token from the dev outbox to accept and create the factory account
    const outboxRes = await page.request.get('/api/v1/auth/dev-outbox', {
      headers: devHeaders('run_admin'),
    });
    expect(outboxRes.ok()).toBe(true);
    const { messages } = (await outboxRes.json()) as {
      messages: Array<{ recipientEmail: string; actionTokenPreviewOnly?: string }>;
    };
    const firstInviteToken = messages.find((m) => m.recipientEmail === firstFactoryEmail)?.actionTokenPreviewOnly;
    if (!firstInviteToken) throw new Error(`Expected invitation token for ${firstFactoryEmail}`);

    // 3. Create and submit a tech pack, then share it in FactorySharingPanel without leaking raw workspace.id
    const custHeaders = devHeaders('customer_alpha');
    const createdProjRes = await page.request.post('/api/v1/projects', {
      headers: custHeaders,
      data: {
        styleCode: `FAC-${Date.now().toString().slice(-4)}`,
        styleName: `Factory Flow Pack ${suffix}`,
        categoryId: 'jackets_outerwear',
        baseMeasurementUnit: 'cm',
      },
    });
    expect(createdProjRes.status()).toBe(201);
    const { project } = (await createdProjRes.json()) as { project: { id: string; revisionNumber: number } };

    const subRes = await page.request.post(`/api/v1/projects/${encodeURIComponent(project.id)}/submissions`, {
      headers: custHeaders,
      data: {
        title: 'Factory Portal Round 1',
        customerNotes: 'Ready for factory review',
        includeSubmissionPdf: false,
        expectedRevision: project.revisionNumber,
        confirmedByUser: true,
        idempotencyKey: `fac-sub-${project.id}`,
      },
    });
    expect(subRes.status(), await subRes.text()).toBe(201);

    await openPack(page, project.id);
    await goToStep(page, /Check and send/i);
    const sharingPanel = page.getByTestId('factory-sharing-panel');
    await expect(sharingPanel).toBeVisible();
    await expect(sharingPanel).toContainText(workspaceName);
    await expect(sharingPanel).not.toContainText(createdWorkspace.id);

    await sharingPanel.getByTestId(`factory-workspace-checkbox-${createdWorkspace.id}`).check();
    await sharingPanel.getByTestId('btn-save-factory-sharing').click();
    await expect(sharingPanel.getByTestId('factory-sharing-saved-notice')).toContainText(/Shared/i);

    // 4. Staff posts a live comment (no factoryOrganizationId) so we can verify the RUN APPAREL staff badge
    const staffCommentRes = await page.request.post(
      `/api/v1/projects/${encodeURIComponent(project.id)}/factory-comments`,
      {
        headers: devHeaders('run_staff'),
        data: {
          about: 'Construction',
          text: 'Please confirm stitch density on shoulder seams.',
        },
      },
    );
    expect(staffCommentRes.status(), await staffCommentRes.text()).toBe(201);
    const { comment: staffComment } = (await staffCommentRes.json()) as { comment: { id: string } };

    // 5. Factory reviewer accepts the invitation in a separate browser context (real session cookie)
    const factoryContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const factoryPage = await factoryContext.newPage();

    const acceptRes = await factoryContext.request.post('/api/v1/auth/invitations/accept', {
      data: {
        token: firstInviteToken,
        displayName: 'Linh Factory QA',
        password: factoryPassword,
      },
    });
    expect(acceptRes.status(), await acceptRes.text()).toBe(201);
    const { csrfToken } = (await acceptRes.json()) as { csrfToken: string };

    // Factory reviewer posts a live comment
    const factoryCommentRes = await factoryContext.request.post(
      `/api/v1/projects/${encodeURIComponent(project.id)}/factory-comments`,
      {
        headers: { 'x-csrf-token': csrfToken },
        data: {
          about: 'Measurements',
          text: 'Chest tolerance confirmed at +/- 1.0 cm.',
        },
      },
    );
    expect(factoryCommentRes.status(), await factoryCommentRes.text()).toBe(201);
    const { comment: factoryComment } = (await factoryCommentRes.json()) as { comment: { id: string } };

    // Staff replies to the factory comment, transitioning it to 'answered'
    const replyRes = await page.request.post(
      `/api/v1/projects/${encodeURIComponent(project.id)}/factory-comments/${encodeURIComponent(factoryComment.id)}/replies`,
      {
        headers: devHeaders('run_staff'),
        data: {
          text: 'Approved, proceed with +/- 1.0 cm tolerance.',
          status: 'answered',
        },
      },
    );
    expect(replyRes.status(), await replyRes.text()).toBe(201);

    // Verify staff live comment badge says "RUN APPAREL staff" on staff/admin view
    await openPack(page, project.id);
    await goToStep(page, /Samples and fit/i);
    const staffCommentsPanel = page.getByTestId('factory-comments-panel');
    await expect(staffCommentsPanel).toBeVisible();
    const staffCard = staffCommentsPanel.getByTestId(`factory-comment-card-${staffComment.id}`);
    await expect(staffCard).toContainText('RUN APPAREL staff');
    await expect(staffCard).not.toContainText('Factory account');

    // 6. Factory reviewer opens the shared pack and verifies language Selects, badges, and unlocked Status Select
    await openPack(factoryPage, project.id);

    const headerLangBtn = factoryPage.getByTestId('factory-portal-language-select');
    await expect(headerLangBtn).toBeVisible();
    await expect(headerLangBtn).toHaveJSProperty('tagName', 'BUTTON');

    await goToStep(factoryPage, /Samples and fit/i);
    const commentsPanel = factoryPage.getByTestId('factory-comments-panel');
    await expect(commentsPanel).toBeVisible();

    const commentsLangBtn = commentsPanel.getByTestId('factory-translation-select');
    await expect(commentsLangBtn).toBeVisible();
    await expect(commentsLangBtn).toHaveJSProperty('tagName', 'BUTTON');

    const factoryCard = commentsPanel.getByTestId(`factory-comment-card-${factoryComment.id}`);
    await expect(factoryCard).toContainText('Factory account');
    await expect(factoryCard).toContainText('Answered');

    // Status Select is ENABLED on answered comment for factory reviewer
    const statusSelectBtn = factoryCard.getByRole('button', { name: /Status/i });
    await expect(statusSelectBtn).toBeEnabled();
    await statusSelectBtn.click();

    // Answered option is disabled; Resolved is selectable
    const answeredOption = factoryPage.getByRole('option', { name: 'Answered' });
    await expect(answeredOption).toHaveAttribute('aria-disabled', 'true');

    await factoryPage.getByRole('option', { name: 'Resolved' }).click();
    await expect(statusSelectBtn).toContainText('Resolved');

    // Can also transition to Open ("Waiting for a reply")
    await statusSelectBtn.click();
    await factoryPage.getByRole('option', { name: 'Waiting for a reply' }).click();
    await expect(statusSelectBtn).toContainText('Waiting for a reply');

    // Switch language via shared Select in comments panel and verify translation activates
    await factoryPage.route('**/api/v1/translations/factory-comment', async (route) => {
      const payload = route.request().postDataJSON() as { text?: string; targetLanguage?: string } | null;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          available: true,
          reason: null,
          translatedText: `Bản dịch: ${payload?.text ?? ''}`,
          targetLanguage: payload?.targetLanguage ?? 'vi',
          detectedSourceLanguage: 'en',
          cached: false,
          provider: 'e2e-mock',
        }),
      });
    });
    await commentsLangBtn.click();
    await factoryPage.getByRole('option', { name: /Tiếng Việt/i }).click();
    await expect(commentsPanel.getByTestId('factory-translation-active-notice')).toBeVisible();

    await factoryContext.close();
  });
});
