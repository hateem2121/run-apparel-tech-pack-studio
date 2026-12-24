import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { PORTAL_LANGUAGES } from '../src/domain/factoryTranslation.ts';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations } from './support/metrics.ts';
import { devHeaders, goToStep, openPack } from './support/studio.ts';

async function setupFactoryPortalScenario(page: Page, request: APIRequestContext) {
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const custHeaders = devHeaders('customer_alpha');
  const staffHeaders = devHeaders('run_staff');
  const adminHeaders = devHeaders('run_admin');

  // 1. Create and submit a project as customer_alpha
  const createRes = await request.post('/api/v1/projects', {
    headers: custHeaders,
    data: {
      styleCode: `FPA-${suffix.toUpperCase().slice(0, 8)}`,
      styleName: `Factory Portal A11y Jacket ${suffix}`,
      categoryId: 'jackets_outerwear',
    },
  });
  expect(createRes.status(), await createRes.text()).toBe(201);
  const { project } = (await createRes.json()) as { project: TechPackProject };

  const subRes = await request.post(`/api/v1/projects/${encodeURIComponent(project.id)}/submissions`, {
    headers: custHeaders,
    data: {
      title: 'Factory Portal A11y Round 1',
      customerNotes: 'Ready for factory review',
      confirmedByUser: true,
      includeSubmissionPdf: false,
      expectedRevision: project.revisionNumber,
    },
  });
  expect(subRes.status(), await subRes.text()).toBe(201);

  // 2. Invite & accept a real factory user on page.request so the browser session is authenticated as factory
  const inviteRes = await request.post('/api/v1/auth/invitations', {
    headers: adminHeaders,
    data: {
      email: `factory-a11y-${suffix}@example.test`,
      role: 'factory',
      organizationName: `Sialkot Unit ${suffix}`,
    },
  });
  expect(inviteRes.status(), await inviteRes.text()).toBe(201);
  const inviteJson = (await inviteRes.json()) as { previewInvitationToken?: string };
  const rawToken = inviteJson.previewInvitationToken;
  expect(rawToken, 'invitation token returned').toBeTruthy();

  const acceptRes = await page.request.post('/api/v1/auth/invitations/accept', {
    data: {
      token: rawToken,
      displayName: 'Amina QA',
      password: 'FactoryStrongPassword!2026',
    },
  });
  expect(acceptRes.status(), await acceptRes.text()).toBe(201);
  const acceptJson = (await acceptRes.json()) as {
    user: { id: string; organizationId: string; displayName: string };
    csrfToken: string;
  };
  const factoryOrgId = acceptJson.user.organizationId;

  // 3. Share the submitted project with the factory workspace (using staff request context)
  const shareRes = await request.put(`/api/v1/projects/${encodeURIComponent(project.id)}/factory-sharing`, {
    headers: staffHeaders,
    data: { organizationIds: [factoryOrgId] },
  });
  expect(shareRes.status(), await shareRes.text()).toBe(200);

  // 4. Post two factory comments and a staff reply so comments, replies, and multiple mention candidates exist
  const factoryCsrfHeaders = { 'x-csrf-token': acceptJson.csrfToken };
  const firstPom = project.pointsOfMeasure[0];
  const comment1Res = await page.request.post(`/api/v1/projects/${encodeURIComponent(project.id)}/factory-comments`, {
    headers: factoryCsrfHeaders,
    data: {
      about: firstPom ? `${firstPom.pomCode} ${firstPom.name}` : 'Measurements',
      text: 'Please confirm chest width tolerance @amina.qa for sample cut.',
      mentions: [{ userId: acceptJson.user.id, displayName: 'Amina QA', handle: 'amina.qa' }],
    },
  });
  expect(comment1Res.status(), await comment1Res.text()).toBe(201);
  const { comment: comment1 } = (await comment1Res.json()) as { comment: { id: string } };

  const comment2Res = await page.request.post(`/api/v1/projects/${encodeURIComponent(project.id)}/factory-comments`, {
    headers: factoryCsrfHeaders,
    data: {
      about: 'Materials & trims',
      text: 'Please check zipper and fabric colour before sample approval.',
    },
  });
  expect(comment2Res.status(), await comment2Res.text()).toBe(201);
  const { comment: comment2 } = (await comment2Res.json()) as { comment: { id: string } };

  const replyRes = await request.post(
    `/api/v1/projects/${encodeURIComponent(project.id)}/factory-comments/${encodeURIComponent(comment1.id)}/replies`,
    {
      headers: staffHeaders,
      data: {
        text: '@amina.qa chest width tolerance is approved and updated.',
        mentions: [{ userId: acceptJson.user.id, displayName: 'Amina QA', handle: 'amina.qa' }],
      },
    },
  );
  expect(replyRes.status(), await replyRes.text()).toBe(201);

  await page.route('**/api/v1/translations/factory-comment', async (route) => {
    const payload = route.request().postDataJSON() as { text?: string; targetLanguage?: string } | null;
    const targetLanguage = payload?.targetLanguage ?? 'ur';
    const text = payload?.text ?? '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        available: true,
        reason: null,
        translatedText: `[${targetLanguage}] ${text}`,
        targetLanguage,
        detectedSourceLanguage: 'en',
        cached: false,
        provider: 'e2e-mock',
      }),
    });
  });

  return { projectId: project.id, comment1Id: comment1.id, comment2Id: comment2.id };
}

test('Factory Portal sets lang/dir across all six languages with zero axe violations, RTL Urdu, bdi mentions, and per-comment English toggle', async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Factory Portal full language and combobox checks run on desktop');
  test.setTimeout(90_000);

  const { projectId, comment1Id, comment2Id } = await setupFactoryPortalScenario(page, request);

  await openPack(page, projectId);

  // Verify header portal language selector options have lang and dir attributes
  const headerSelect = page.getByTestId('factory-portal-language-select');
  await expect(headerSelect).toBeVisible();
  await headerSelect.click();
  for (const lang of PORTAL_LANGUAGES) {
    const optLabel = page.getByRole('option', { name: lang.nativeLabel, exact: true }).locator('span').first();
    await expect(optLabel).toHaveAttribute('lang', lang.code);
    await expect(optLabel).toHaveAttribute('dir', lang.dir);
  }
  await page.keyboard.press('Escape');

  // Navigate to Samples and fit
  await goToStep(page, 'Samples and fit');
  await expect(page.getByTestId('factory-comments-panel')).toBeVisible();

  // Verify comments panel language selector options have lang and dir attributes
  const commentsSelect = page.getByTestId('factory-translation-select');
  await commentsSelect.click();
  for (const lang of PORTAL_LANGUAGES) {
    const expectedLabel = lang.code === 'en' ? lang.label : `${lang.nativeLabel} — ${lang.label}`;
    const optLabel = page.getByRole('option', { name: expectedLabel, exact: true }).locator('span').first();
    await expect(optLabel).toHaveAttribute('lang', lang.code);
    await expect(optLabel).toHaveAttribute('dir', lang.dir);
  }
  await page.keyboard.press('Escape');

  // Verify zero axe-core violations across all 6 PORTAL_LANGUAGES
  for (const lang of PORTAL_LANGUAGES) {
    await headerSelect.click();
    await page.getByRole('option', { name: lang.nativeLabel, exact: true }).click();
    const violations = await axeViolations(page, ['[data-testid="editor-frame"]']);
    expect(violations, `axe violations for portal language ${lang.code}`).toEqual([]);
  }

  // Switch to Urdu (ur) and verify RTL + lang="ur" attributes + <bdi dir="ltr"> mentions
  const urduOption = PORTAL_LANGUAGES.find((entry) => entry.code === 'ur');
  expect(urduOption).toBeTruthy();
  await headerSelect.click();
  await page.getByRole('option', { name: urduOption?.nativeLabel ?? 'اردو', exact: true }).click();

  // Document root must remain lang="en"
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  // EditorFrame heading and sidebar
  const stepHeading = page.locator('[data-testid="step-panel"] h2').first();
  await expect(stepHeading).toHaveAttribute('lang', 'ur');
  await expect(stepHeading).toHaveAttribute('dir', 'rtl');
  const originalHeading = page.getByTestId('translated-heading-original');
  await expect(originalHeading).toHaveAttribute('lang', 'en');
  await expect(originalHeading).toHaveAttribute('dir', 'ltr');
  const sidebarStepName = page.locator('[data-step-name]').first();
  await expect(sidebarStepName).toHaveAttribute('lang', 'ur');
  await expect(sidebarStepName).toHaveAttribute('dir', 'rtl');

  // FactoryCommentsSection headings, notice, comment card, and replies
  await expect(page.locator('#samples-factory-title')).toHaveAttribute('lang', 'ur');
  await expect(page.locator('#samples-factory-title')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('factory-translation-active-notice')).toHaveAttribute('lang', 'ur');
  await expect(page.getByTestId('factory-translation-active-notice')).toHaveAttribute('dir', 'rtl');

  const card1 = page.getByTestId(`factory-comment-card-${comment1Id}`);
  const card2 = page.getByTestId(`factory-comment-card-${comment2Id}`);
  const body1 = page.getByTestId(`factory-comment-body-${comment1Id}`);
  const body2 = page.getByTestId(`factory-comment-body-${comment2Id}`);

  await expect(card1.locator('span[lang="ur"][dir="rtl"]').first()).toBeVisible();
  await expect(card2.locator('span[lang="ur"][dir="rtl"]').first()).toBeVisible();
  await expect(body1).toHaveAttribute('lang', 'ur');
  await expect(body1).toHaveAttribute('dir', 'rtl');
  await expect(body2).toHaveAttribute('lang', 'ur');
  await expect(body2).toHaveAttribute('dir', 'rtl');

  // @handle chip renders inside <bdi dir="ltr">
  const mentionBdi = body1.locator('bdi[dir="ltr"]', { hasText: '@amina.qa' });
  await expect(mentionBdi).toBeVisible();

  // Threaded reply also has lang="ur" dir="rtl" and <bdi dir="ltr">
  const replyParagraph = card1.locator(`[data-testid="factory-comment-replies-${comment1Id}"] p`).first();
  await expect(replyParagraph).toHaveAttribute('lang', 'ur');
  await expect(replyParagraph).toHaveAttribute('dir', 'rtl');
  await expect(replyParagraph.locator('bdi[dir="ltr"]', { hasText: '@amina.qa' })).toBeVisible();

  // Capture screenshot of Urdu RTL Factory Portal view
  await page.getByTestId('factory-comments-panel').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/factory-portal-urdu-rtl.png', fullPage: false });

  // Toggle Show original English on card 1 only
  await page.getByTestId(`btn-toggle-original-${comment1Id}`).click();
  await expect(body1).toHaveAttribute('lang', 'en');
  await expect(body1).toHaveAttribute('dir', 'ltr');
  await expect(replyParagraph).toHaveAttribute('lang', 'en');
  await expect(replyParagraph).toHaveAttribute('dir', 'ltr');

  // Card 2 stays in Urdu RTL
  await expect(body2).toHaveAttribute('lang', 'ur');
  await expect(body2).toHaveAttribute('dir', 'rtl');
});

test('MentionTextField combobox supports ARIA roles, keyboard navigation, focus restoration, Escape, and live status in both composers', async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Keyboard combobox interactions verified on desktop');
  test.setTimeout(90_000);

  const { projectId, comment1Id } = await setupFactoryPortalScenario(page, request);

  await openPack(page, projectId);
  await goToStep(page, 'Samples and fit');

  // 1. Live comment composer: clicking Mention button focuses textarea and opens combobox listbox
  const liveForm = page.getByTestId('live-factory-comment-form');
  await expect(liveForm).toBeVisible();
  const liveTextarea = liveForm.getByRole('combobox', { name: 'Comment or question' });
  await expect(liveTextarea).toHaveAttribute('aria-autocomplete', 'list');
  await expect(liveTextarea).toHaveAttribute('aria-expanded', 'false');

  await liveForm.getByRole('button', { name: 'Mention' }).click();
  await expect(liveTextarea).toBeFocused();
  await expect(liveTextarea).toHaveAttribute('aria-expanded', 'true');

  const liveListbox = page.getByTestId('live-comment-mention-menu');
  await expect(liveListbox).toBeVisible();
  await expect(liveListbox).toHaveAttribute('role', 'listbox');
  const liveListboxId = await liveListbox.getAttribute('id');
  expect(liveListboxId).toBeTruthy();
  await expect(liveTextarea).toHaveAttribute('aria-controls', liveListboxId ?? '');

  const liveOptions = liveListbox.getByRole('option');
  const liveOptionCount = await liveOptions.count();
  expect(liveOptionCount).toBeGreaterThanOrEqual(2);

  // Live polite status region announces match count
  const liveStatus = liveForm.locator('[role="status"][aria-live="polite"]');
  await expect(liveStatus).toContainText(new RegExp(`${liveOptionCount} mention suggestions available`));

  // First option is active and referenced by aria-activedescendant
  const firstOptId = await liveOptions.nth(0).getAttribute('id');
  const secondOptId = await liveOptions.nth(1).getAttribute('id');
  await expect(liveTextarea).toHaveAttribute('aria-activedescendant', firstOptId ?? '');
  await expect(liveOptions.nth(0)).toHaveAttribute('aria-selected', 'true');

  // ArrowDown moves active option to second item with visible outline
  await page.keyboard.press('ArrowDown');
  await expect(liveTextarea).toHaveAttribute('aria-activedescendant', secondOptId ?? '');
  await expect(liveOptions.nth(1)).toHaveAttribute('aria-selected', 'true');
  const activeOutline = await liveOptions.nth(1).evaluate((el) => {
    const cs = getComputedStyle(el);
    return { width: cs.outlineWidth, style: cs.outlineStyle };
  });
  expect(activeOutline.width).toBe('3px');
  expect(activeOutline.style).toBe('solid');

  // Capture screenshot of open combobox listbox with visible active-option focus ring
  await liveForm.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/factory-portal-mention-combobox.png', fullPage: false });

  // Axe check while mention listbox is open
  expect(await axeViolations(page, ['[data-testid="live-factory-comment-form"]'])).toEqual([]);

  // ArrowUp returns to first option, Enter selects it and keeps focus + caret in textarea
  await page.keyboard.press('ArrowUp');
  await expect(liveTextarea).toHaveAttribute('aria-activedescendant', firstOptId ?? '');
  const firstHandleText = (await liveOptions.nth(0).locator('span').first().textContent())?.trim() ?? '';
  await page.keyboard.press('Enter');

  await expect(liveListbox).toBeHidden();
  await expect(liveTextarea).toHaveAttribute('aria-expanded', 'false');
  await expect(liveTextarea).toBeFocused();
  await expect(liveTextarea).toHaveValue(`${firstHandleText} `);
  const caretAfterEnter = await liveTextarea.evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
  expect(caretAfterEnter).toBe(firstHandleText.length + 1);

  // Typing @ and pressing Escape dismisses listbox while keeping focus in textarea
  await page.keyboard.type('@');
  await expect(liveListbox).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(liveListbox).toBeHidden();
  await expect(liveTextarea).toBeFocused();

  // Zero-match status announcement
  await page.keyboard.type('zzzznomatch');
  await expect(liveStatus).toContainText('No matching teammates found.');

  // 2. Threaded reply composer: Mention button, Tab selection, Escape dismissal
  const card1 = page.getByTestId(`factory-comment-card-${comment1Id}`);
  const replyTextarea = card1.getByRole('combobox', { name: 'Add a reply' });
  await expect(replyTextarea).toHaveAttribute('aria-autocomplete', 'list');

  await card1.getByRole('button', { name: 'Mention' }).click();
  await expect(replyTextarea).toBeFocused();

  const replyListbox = page.getByTestId(`reply-mention-menu-${comment1Id}`);
  await expect(replyListbox).toBeVisible();
  await expect(replyListbox).toHaveAttribute('role', 'listbox');
  const replyOptions = replyListbox.getByRole('option');
  const replySecondHandle = (await replyOptions.nth(1).locator('span').first().textContent())?.trim() ?? '';

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await expect(replyListbox).toBeHidden();
  await expect(replyTextarea).toBeFocused();
  await expect(replyTextarea).toHaveValue(`${replySecondHandle} `);

  await page.keyboard.type('@');
  await expect(replyListbox).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(replyListbox).toBeHidden();
  await expect(replyTextarea).toBeFocused();
});
