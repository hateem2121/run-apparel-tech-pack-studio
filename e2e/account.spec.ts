import { expect, type Page, request as playwrightRequest, test } from '@playwright/test';
import { axeViolations, measureScreen } from './support/metrics.ts';
import { setTheme, signInAs } from './support/studio.ts';

// Plan 2, Task 8: sign in, invitations, password reset, first administrator
// and "Your account", checked against a studio with the sample accounts off
// (the second web server in playwright.config.ts, port 3997). The steps build
// on each other (the first administrator invites a customer, who then resets
// a password), so they run in order, once, on the desktop project; phone
// widths are set inside the tests.

const AUTH = 'http://127.0.0.1:3997';
const SETUP_CODE = 'e2e-one-time-setup-code-2026';
const ADMIN = { email: 'first-admin@example.test', name: 'Ada Admin', password: 'Admin-pass-2026' };
const CUSTOMER = {
  email: 'maker@example.test',
  name: 'Mina Maker',
  password: 'Maker-pass-2026',
  newPassword: 'Maker-new-pass-2026',
};
const SIGN_IN = { name: 'Sign in to Tech Pack Studio', level: 1 } as const;

test.describe.configure({ mode: 'serial', retries: 0 });
test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
  test.skip(
    testInfo.project.name !== 'desktop',
    'One studio, set up once: the steps run once, at the widths they set.',
  );
});

async function signedOut(page: Page, width = 1280) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`${AUTH}/`);
  await page.getByRole('heading', SIGN_IN).waitFor();
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.locator('main').getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function signOutFromHeader(page: Page) {
  await page.goto(`${AUTH}/?view=account`);
  await page.getByRole('button', { name: 'Sign out of this device' }).click();
  await page.getByRole('heading', SIGN_IN).waitFor();
}

async function expectCalmAt390(page: Page, label: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  const m = await measureScreen(page, 'main');
  expect.soft(m.controlsOnFirstScreen, `${label}: controls on a phone's first screen`).toBeLessThanOrEqual(15);
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.sideways, `${label}: sideways scrolling`).toBe(false);
  await page.setViewportSize({ width: 1280, height: 844 });
}

test('a signed-out person sees one calm page, with first-administrator setup while there is none', async ({ page }) => {
  await signedOut(page);
  await expect(page.getByRole('tab')).toHaveCount(0);
  for (const link of ['Forgot your password?', 'I have an invitation', 'Set up the first administrator']) {
    await expect(page.getByRole('button', { name: link })).toBeVisible();
  }
  await expectCalmAt390(page, 'sign in');
  for (const form of ['Forgot your password?', 'I have an invitation', 'Set up the first administrator']) {
    await page.getByRole('button', { name: form }).click();
    await expectCalmAt390(page, form);
    await page.getByRole('button', { name: 'Back to sign in' }).click();
    await page.getByRole('heading', SIGN_IN).waitFor();
  }
});

for (const theme of ['light', 'dark', 'high-contrast'] as const) {
  test(`axe finds nothing on the sign-in forms in ${theme}`, async ({ page }) => {
    await signedOut(page);
    await setTheme(page, theme);
    expect(await axeViolations(page, ['main']), 'sign in').toEqual([]);
    for (const form of ['Forgot your password?', 'I have an invitation', 'Set up the first administrator']) {
      await page.getByRole('button', { name: form }).click();
      expect(await axeViolations(page, ['main']), form).toEqual([]);
      await page.getByRole('button', { name: 'Back to sign in' }).click();
    }
  });
}

test('the first administrator is set up once, and the link then goes away', async ({ page }) => {
  await signedOut(page);
  await page.getByRole('button', { name: 'Set up the first administrator' }).click();
  await page.getByLabel('One-time setup code').fill(SETUP_CODE);
  await page.getByRole('textbox', { name: 'Email' }).fill(ADMIN.email);
  await page.getByRole('textbox', { name: 'Full name' }).fill(ADMIN.name);
  await page.getByLabel('Choose a password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Create administrator account' }).click();
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await expect(page.getByTestId('app-header').getByRole('button', { name: 'Account' })).toBeVisible();

  await signOutFromHeader(page);
  await expect(page.getByRole('button', { name: 'Set up the first administrator' })).toHaveCount(0);
});

test('sign in with a real account; a wrong password says what to do and not whether the email exists', async ({
  page,
}) => {
  await signedOut(page);
  await signIn(page, ADMIN.email, 'Not-the-password-1');
  const signInAlert = page.locator('#main-content').getByRole('alert');
  await expect(signInAlert).toBeVisible();
  const wrongPassword = await signInAlert.innerText();
  await signIn(page, 'nobody-here@example.test', 'Not-the-password-1');
  await expect(signInAlert).toHaveText(wrongPassword);
  expect(wrongPassword).toMatch(/try again|reset/i);
  expect(wrongPassword).not.toMatch(/not found|no account|unknown|exist/i);

  await signIn(page, ADMIN.email, ADMIN.password);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
});

test('accept an invitation', async ({ page }) => {
  await signedOut(page);
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  const { csrfToken } = await (await page.request.get(`${AUTH}/api/v1/system/status`)).json();
  const invited = await page.request.post(`${AUTH}/api/v1/auth/invitations`, {
    headers: { 'x-csrf-token': csrfToken },
    data: { email: CUSTOMER.email, role: 'customer', organizationName: 'Maker Studio' },
  });
  expect(invited.ok(), await invited.text()).toBe(true);
  const code = (await invited.json()).previewInvitationToken as string;
  expect(code).toBeTruthy();
  await signOutFromHeader(page);

  await page.getByRole('button', { name: 'I have an invitation' }).click();
  await page.getByRole('textbox', { name: 'Invitation code' }).fill(code);
  await page.getByRole('button', { name: 'Check the code' }).click();
  await expect(page.getByText(/Join Maker Studio/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Full name' }).fill(CUSTOMER.name);
  await page.getByLabel('Choose a password').fill(CUSTOMER.password);
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await expect(page.getByText('Maker Studio').first()).toBeVisible();
});

test('reset a password with a code', async ({ page }) => {
  await signedOut(page);
  await page.getByRole('button', { name: 'Forgot your password?' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill(CUSTOMER.email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  // In development the test inbox fills in the code; with email it arrives by email.
  await expect(page.getByRole('textbox', { name: 'Reset code' })).not.toHaveValue('');
  await page.getByLabel('New password').fill(CUSTOMER.newPassword);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Your password was changed' })).toBeVisible();
  await page.getByRole('heading', SIGN_IN).waitFor();

  await signIn(page, CUSTOMER.email, CUSTOMER.password);
  await expect(page.locator('#main-content').getByRole('alert')).toBeVisible();
  await signIn(page, CUSTOMER.email, CUSTOMER.newPassword);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
});

test('"Your account" is a page: who you are, where you are signed in, and signing out everywhere', async ({ page }) => {
  await signedOut(page);
  await signIn(page, CUSTOMER.email, CUSTOMER.newPassword);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  // A second device: its own session.
  const otherDevice = await playwrightRequest.newContext({ baseURL: AUTH });
  const login = await otherDevice.post('/api/v1/auth/login', {
    data: { email: CUSTOMER.email, password: CUSTOMER.newPassword },
  });
  expect(login.ok(), await login.text()).toBe(true);

  await page.getByTestId('app-header').getByRole('button', { name: 'Account' }).click();
  const accountMenu = page.getByRole('menu', { name: 'Account' });
  await expect(accountMenu.getByRole('menuitem', { name: 'Sign out', exact: true })).toBeVisible();
  await accountMenu.getByRole('menuitem', { name: 'Account', exact: true }).click();
  await expect(page).toHaveURL(/view=account/);
  await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();
  await expect(page.getByText(CUSTOMER.name).first()).toBeVisible();
  await expect(page.getByText(CUSTOMER.email).first()).toBeVisible();
  const places = page.getByRole('list', { name: 'Where you are signed in' }).getByRole('listitem');
  // The earlier tests' sign-ins are still open on the server too, which is what "Sign out everywhere" is for.
  await expect(places.filter({ hasText: 'Another device' }).first()).toBeVisible();
  expect(await places.count()).toBeGreaterThanOrEqual(2);
  await expect(places.filter({ hasText: 'This device' })).toHaveCount(1);
  await expectCalmAt390(page, 'your account');
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, ['main']), `account in ${theme}`).toEqual([]);
  }
  await setTheme(page, 'light');

  const signOutEverywhereBtn = page.getByRole('button', { name: 'Sign out everywhere' });
  await signOutEverywhereBtn.click();
  const confirmDialog = page.getByRole('dialog', { name: 'Sign out everywhere?' });
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(confirmDialog.getByRole('button', { name: 'Sign out everywhere' })).toHaveAttribute(
    'data-variant',
    'danger',
  );
  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/account-sign-out-everywhere-dialog.png', fullPage: false });
  }
  await page.keyboard.press('Escape');
  await expect(confirmDialog).toBeHidden();
  await expect(signOutEverywhereBtn).toBeFocused();
  await expect(page).toHaveURL(/view=account/);

  await signOutEverywhereBtn.click();
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole('button', { name: 'Sign out everywhere' }).click();
  await page.getByRole('heading', SIGN_IN).waitFor();
  const otherAfter = await (await otherDevice.get('/api/v1/system/status')).json();
  expect(otherAfter.activeActor ?? null).toBeNull();
  await otherDevice.dispose();
});

test('change your password from "Your account"', async ({ page }) => {
  await signedOut(page);
  await signIn(page, CUSTOMER.email, CUSTOMER.newPassword);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await page.goto(`${AUTH}/?view=account`);
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByRole('textbox', { name: 'Reset code' })).not.toHaveValue('');
  await page.getByLabel('New password').fill(CUSTOMER.password);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.getByRole('heading', SIGN_IN).waitFor();
  await expect(page.getByText('Your password was changed')).toBeVisible();
  await signIn(page, CUSTOMER.email, CUSTOMER.password);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
});

test('brand owner invites a viewer with a magic link, manages roles/removal/ownership transfer, and recovers from team load failures', async ({
  page,
}) => {
  await signedOut(page);
  await signIn(page, CUSTOMER.email, CUSTOMER.password);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

  // 1. Simulated failure on /api/v1/team/members renders alert + working Try again button
  let shouldFailTeamLoad = true;
  await page.route('**/api/v1/team/members', async (route) => {
    if (shouldFailTeamLoad) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Temporary outage' }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto(`${AUTH}/?view=account`);
  const teamSection = page.getByTestId('brand-team-section');
  await expect(teamSection.getByTestId('team-load-error')).toBeVisible();
  await expect(teamSection.getByRole('alert')).toContainText(/could not load your team/i);
  shouldFailTeamLoad = false;
  await page.getByTestId('btn-retry-team-load').click();
  await expect(teamSection.getByTestId('active-seat-count')).toContainText('1 active seat');

  // 2. Invite form validates inline with aria-invalid and supports Enter submission
  const inviteInput = page.getByTestId('brand-invite-email-input');
  await inviteInput.fill('not-an-email');
  await inviteInput.press('Enter');
  await expect(inviteInput).toHaveAttribute('aria-invalid', 'true');
  await expect(teamSection.getByText('Enter a valid teammate email address.')).toBeVisible();

  // Invite a Viewer teammate via Enter submission and verify Copy invite link button + magic URL
  await inviteInput.fill('viewer@maker-studio.test');
  await expect(inviteInput).not.toHaveAttribute('aria-invalid', 'true');
  await teamSection.getByRole('button', { name: /Role/ }).click();
  await page.getByRole('option', { name: 'Viewer' }).click();
  await inviteInput.focus();
  await inviteInput.press('Enter');

  await expect(page.getByTestId('btn-copy-invite-link')).toBeVisible();
  const viewerInviteUrl = (await page.getByTestId('latest-invite-url').innerText()).trim();
  expect(viewerInviteUrl).toContain('?invite=');
  await expect(
    teamSection.getByRole('button', { name: 'Revoke invitation for viewer@maker-studio.test', exact: true }),
  ).toBeVisible();

  // Also invite an Editor teammate for ownership transfer
  await inviteInput.fill('lead@maker-studio.test');
  await teamSection.getByRole('button', { name: /Role/ }).click();
  await page.getByRole('option', { name: 'Editor' }).click();
  await page.getByTestId('btn-send-brand-team-invite').click();
  const leadInviteUrl = (await page.getByTestId('latest-invite-url').innerText()).trim();
  expect(leadInviteUrl).toContain('?invite=');
  await expect(
    teamSection.getByRole('button', { name: 'Revoke invitation for lead@maker-studio.test', exact: true }),
  ).toBeVisible();

  // Sign out and open magic link for Viewer
  await signOutFromHeader(page);
  await page.goto(viewerInviteUrl);
  await expect(page.getByText(/Join Maker Studio as a viewer, with viewer@maker-studio\.test/i)).toBeVisible();
  // Verify ?invite= query parameter was stripped from the browser URL
  expect(page.url()).not.toContain('invite=');

  await page.getByRole('textbox', { name: 'Full name' }).fill('Vera Viewer');
  await page.getByLabel('Choose a password').fill('Viewer-pass-2026');
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await signOutFromHeader(page);

  // Open magic link for Lead Editor
  await page.goto(leadInviteUrl);
  await expect(page.getByText(/Join Maker Studio as an editor, with lead@maker-studio\.test/i)).toBeVisible();
  expect(page.url()).not.toContain('invite=');
  await page.getByRole('textbox', { name: 'Full name' }).fill('Leo Lead');
  await page.getByLabel('Choose a password').fill('Leader-pass-2026');
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await signOutFromHeader(page);

  // 3. Brand owner signs back in, sees 3 active seats, removes Vera Viewer, and transfers ownership to Leo Lead
  await signIn(page, CUSTOMER.email, CUSTOMER.password);
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await page.goto(`${AUTH}/?view=account`);
  await expect(teamSection.getByTestId('active-seat-count')).toContainText('3 active seats');

  // Verify contextual accessible names on repeated row buttons
  const veraRow = teamSection.locator('li', { hasText: 'viewer@maker-studio.test' });
  const removeVeraButton = veraRow.getByRole('button', { name: 'Remove Vera Viewer', exact: true });
  await expect(removeVeraButton).toBeVisible();
  await expect(veraRow.getByRole('button', { name: 'Transfer ownership to Vera Viewer', exact: true })).toBeVisible();

  // Dismissing the removal dialog with Cancel restores focus to the trigger button
  await removeVeraButton.click();
  await page.getByRole('dialog', { name: 'Remove teammate?' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(removeVeraButton).toBeFocused();

  // Remove Vera Viewer via confirmation dialog and verify focus moves to #account-team
  await removeVeraButton.click();
  await page.getByTestId('btn-confirm-remove-member').click();
  await expect(teamSection.getByTestId('active-seat-count')).toContainText('2 active seats');
  await expect(veraRow.getByText('Suspended')).toBeVisible();
  await expect(page.locator('#account-team')).toBeFocused();

  // Transfer ownership to Leo Lead via confirmation dialog and verify focus moves to #account-team
  const leoRow = teamSection.locator('li', { hasText: 'lead@maker-studio.test' });
  const transferLeoButton = leoRow.getByRole('button', { name: 'Transfer ownership to Leo Lead', exact: true });
  await expect(transferLeoButton).toBeVisible();
  await transferLeoButton.click();
  await page.getByTestId('btn-confirm-transfer-ownership').click();
  await expect(page.getByRole('status').filter({ hasText: /Ownership transferred to Leo Lead/i })).toBeVisible();
  await expect(leoRow.getByText('Brand owner')).toBeVisible();
  // Former owner no longer sees invite form
  await expect(page.getByTestId('brand-invite-email-input')).toHaveCount(0);
  await expect(page.locator('#account-team')).toBeFocused();
});

// Check-up finding 15, on the development studio with sample accounts on.
test('with a sample account the header says so, instead of "Sign in"', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  const header = page.getByTestId('app-header');
  await expect(header.getByRole('button', { name: 'Sample: Elena Vance' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
});
