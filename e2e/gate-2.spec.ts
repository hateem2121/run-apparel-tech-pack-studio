import { expect, type Page, test } from '@playwright/test';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, setTheme, signInAs } from './support/studio.ts';

// Plan 2, Task 10: the gate. The programme's rules
// (docs/REDESIGN_PROGRAMME_2026-12-03.md) on every screen Plan 2 rebuilt — the
// Projects home, the new-pack flow, alerts, rename, sign-in and "Your account"
// — at six widths and in three looks, with phone first screens at 15 controls
// or fewer. Sign-in and the account page run on the second studio, with the
// sample accounts off (playwright.config.ts). The two studios are never used
// in one browser: cookies on 127.0.0.1 are shared across ports.

const WIDTHS = [320, 390, 640, 768, 1280, 1440];
const THEMES = ['light', 'dark', 'high-contrast'] as const;
const AUTH = 'http://127.0.0.1:3997';
const SETUP_CODE = 'e2e-one-time-setup-code-2026';
// The same first administrator as e2e/account.spec.ts, so the two files can run in either order.
const ADMIN = { email: 'first-admin@example.test', name: 'Ada Admin', password: 'Admin-pass-2026' };
const HOME = '[data-testid="projects-home"]';
const DIALOG = '[role="dialog"]';

function expectCalm(m: ScreenMetrics, label: string, width: number) {
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
  expect.soft(m.sideways, `${label}: page scrolls sideways`).toBe(false);
  if (width <= 390)
    expect.soft(m.controlsOnFirstScreen, `${label}: controls on a phone's first screen`).toBeLessThanOrEqual(15);
}

let counter = 0;
async function makePack(page: Page) {
  counter += 1;
  const code = `GATE2-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: `Gate hoodie ${code.slice(6)}`, categoryId: 'hoodies_sweatshirts' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { project } = await res.json();
  return {
    id: project.id as string,
    name: project.style.styleName as string,
    revision: project.revisionNumber as number,
  };
}

/** A pack with changes requested gives Alpha an unread alert and a "Changes requested" card. */
async function changesRequested(page: Page) {
  const pack = await makePack(page);
  const sent = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revision,
      confirmedByUser: true,
      idempotencyKey: `gate2-${pack.id}`,
    },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  const submissionId = (await sent.json()).submission.id as string;
  expect(
    (
      await page.request.post(`/api/v1/submissions/${submissionId}/start-review`, {
        headers: devHeaders('run_staff'),
        data: {},
      })
    ).ok(),
  ).toBe(true);
  const decided = await page.request.post(`/api/v1/submissions/${submissionId}/decisions`, {
    headers: devHeaders('run_staff'),
    data: {
      decision: 'revision_requested',
      rationale: 'Gate check: please confirm the hood depth.',
      associatedFeedbackIds: [],
    },
  });
  expect(decided.ok(), await decided.text()).toBe(true);
  return pack;
}

async function openHome(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await page.locator(HOME).getByRole('article').first().waitFor();
}

async function openAlerts(page: Page) {
  const header = page.getByTestId('app-header');
  const alerts = header.getByRole('button', { name: /^Alerts/ });
  if (!(await alerts.isVisible())) await header.getByRole('button', { name: 'Menu' }).click();
  await alerts.click();
  await page.getByRole('dialog', { name: 'Alerts', exact: true }).getByRole('listitem').first().waitFor();
}

async function closeDialog(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.locator(DIALOG)).toHaveCount(0);
}

async function openRename(page: Page, name: string) {
  await page.getByRole('button', { name: `More for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('dialog', { name: `Rename ${name}` }).waitFor();
}

async function openNewPack(page: Page) {
  await page.locator(HOME).getByRole('button', { name: 'New tech pack' }).click();
  await page.getByRole('dialog', { name: 'New tech pack' }).waitFor();
}

/** Signs in on the second studio: sets up the first administrator, or signs in if there is one. */
async function realAccount(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  const boot = await page.request.post(`${AUTH}/api/v1/auth/bootstrap-admin`, {
    data: { bootstrapSecret: SETUP_CODE, email: ADMIN.email, displayName: ADMIN.name, password: ADMIN.password },
  });
  if (!boot.ok()) {
    const login = await page.request.post(`${AUTH}/api/v1/auth/login`, {
      data: { email: ADMIN.email, password: ADMIN.password },
    });
    expect(login.ok(), await login.text()).toBe(true);
  }
  await page.goto(`${AUTH}/?view=account`);
  await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();
  await page.getByRole('list', { name: 'Where you are signed in' }).getByRole('listitem').first().waitFor();
}

async function signedOut(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${AUTH}/`);
  await page.getByRole('heading', { name: 'Sign in to Tech Pack Studio', level: 1 }).waitFor();
}

test.describe('gate 2', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here; one project runs the gate.');
  });

  for (const width of WIDTHS) {
    test(`home, new pack, alerts and rename meet the rules at ${width}px`, async ({ page }, testInfo) => {
      const pack = await changesRequested(page);
      await openHome(page, width);
      const home = await measureScreen(page, HOME);
      expectCalm(home, `home ${width}px`, width);
      await page.evaluate(() => window.scrollTo(0, 0));

      await openNewPack(page);
      const newPack = await measureScreen(page, DIALOG);
      expectCalm(newPack, `new pack ${width}px`, width);
      await closeDialog(page);

      await openAlerts(page);
      const alerts = await measureScreen(page, DIALOG);
      expectCalm(alerts, `alerts ${width}px`, width);
      await closeDialog(page);

      await openRename(page, pack.name);
      const rename = await measureScreen(page, DIALOG);
      expectCalm(rename, `rename ${width}px`, width);
      testInfo.annotations.push({ type: `${width}px`, description: JSON.stringify({ home, newPack, alerts, rename }) });
    });

    test(`sign-in and "Your account" meet the rules at ${width}px`, async ({ page }, testInfo) => {
      await signedOut(page, width);
      const signIn = await measureScreen(page, 'main');
      expectCalm(signIn, `sign in ${width}px`, width);
      await realAccount(page, width);
      const account = await measureScreen(page, 'main');
      expectCalm(account, `your account ${width}px`, width);
      testInfo.annotations.push({ type: `${width}px`, description: JSON.stringify({ signIn, account }) });
    });

    for (const theme of THEMES) {
      test(`axe finds nothing on Plan 2's screens at ${width}px, ${theme}`, async ({ page }) => {
        const pack = await changesRequested(page);
        await openHome(page, width);
        await setTheme(page, theme);
        expect(await axeViolations(page, [HOME, '[data-testid="app-header"]']), 'home').toEqual([]);
        await openNewPack(page);
        expect(await axeViolations(page, [DIALOG]), 'new pack').toEqual([]);
        await closeDialog(page);
        await openAlerts(page);
        expect(await axeViolations(page, [DIALOG]), 'alerts').toEqual([]);
        await closeDialog(page);
        await openRename(page, pack.name);
        expect(await axeViolations(page, [DIALOG]), 'rename').toEqual([]);
      });

      test(`axe finds nothing on sign-in and "Your account" at ${width}px, ${theme}`, async ({ page }) => {
        await signedOut(page, width);
        await setTheme(page, theme);
        expect(await axeViolations(page, ['main']), 'sign in').toEqual([]);
        await realAccount(page, width);
        await setTheme(page, theme);
        expect(await axeViolations(page, ['main']), 'your account').toEqual([]);
      });
    }
  }
});
