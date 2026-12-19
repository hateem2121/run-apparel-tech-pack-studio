import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import {
  createLargePack,
  devHeaders,
  goToStep,
  openPack,
  STARTER_PACK_ID,
  setView,
  signInAs,
} from './support/studio.ts';

// Today's numbers for the screens the redesign rebuilds first, one entry per
// screen size. The file is a record of the "before": it is written when this
// screen size has no entry yet, or when UPDATE_BASELINE=1. Later runs measure
// again and attach the fresh numbers to the report without changing the file.
//
// The file is only written on a fresh studio holding just the starter pack:
// other tests add packs, and every pack adds controls to the projects screen.
const BASELINE_FILE = path.join(import.meta.dirname, 'baseline.json');
const RECORD_COMMAND = `UPDATE_BASELINE=1 npx playwright test -g "records today's numbers"`;

type ScreenRecord = ScreenMetrics & { axe: { id: string; nodes: number }[] };
type BaselineEntry = {
  recordedAt: string;
  viewport: { width: number; height: number };
  screens: Record<string, ScreenRecord>;
};

const SCREENS: { id: string; open: (page: Page) => Promise<void> }[] = [
  {
    id: 'projects',
    open: async (page) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'New Tech Pack' }).first().waitFor();
    },
  },
  {
    id: 'new-pack',
    open: async (page) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'New Tech Pack' }).first().click();
      await page.getByRole('dialog').waitFor();
    },
  },
  {
    id: 'editor-simple',
    open: async (page) => {
      await openPack(page);
      await expect(page.getByTestId('editor-frame')).toHaveAttribute('data-view', 'simple');
    },
  },
  {
    id: 'editor-expert',
    open: async (page) => {
      await openPack(page);
      await setView(page, 'expert');
    },
  },
  {
    id: 'measurements',
    open: async (page) => {
      await openPack(page);
      await goToStep(page, 'Measurements (POM)');
      await page.getByRole('heading', { name: 'Measurements (POM)', level: 2 }).waitFor();
    },
  },
];

function readBaseline(): Record<string, BaselineEntry> {
  return fs.existsSync(BASELINE_FILE) ? JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')) : {};
}

test("records today's numbers", async ({ browser, request }, testInfo) => {
  const listed = await request.get('/api/v1/projects?view=summary', { headers: devHeaders('customer_alpha') });
  expect(listed.status()).toBe(200);
  const packIds = ((await listed.json()) as { projects: { id: string }[] }).projects.map((p) => p.id);

  const screens: Record<string, ScreenRecord> = {};
  for (const screen of SCREENS) {
    // A fresh browser context for each screen, as in the 30 Nov review:
    // nothing one screen does (an unsaved view switch, a draft) leaks into
    // the next.
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await signInAs(page, 'customer_alpha');
      await screen.open(page);
      screens[screen.id] = { ...(await measureScreen(page)), axe: await axeViolations(page) };
    } finally {
      await context.close();
    }
    expect(screens[screen.id].controls, `${screen.id}: controls found`).toBeGreaterThan(0);
  }

  await testInfo.attach('screen-numbers.json', {
    body: JSON.stringify(screens, null, 2),
    contentType: 'application/json',
  });

  const project = testInfo.project.name;
  const baseline = readBaseline();
  if (!baseline[project] || process.env.UPDATE_BASELINE === '1') {
    expect(packIds, `Record the baseline on a fresh studio holding only the starter pack: ${RECORD_COMMAND}`).toEqual([
      STARTER_PACK_ID,
    ]);
    const viewport = testInfo.project.use.viewport ?? { width: 0, height: 0 };
    baseline[project] = { recordedAt: new Date().toISOString(), viewport, screens };
    fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
  }
  expect(Object.keys(readBaseline()[project]?.screens ?? {})).toEqual(SCREENS.map((s) => s.id));
});

test('known bug: Menu button shows at 1024px', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Checked once, at a fixed 1024px width.');
  // Fixed in Task 2: the `.studio-header` rule in src/index.css now sits in
  // the components layer, so the button's `md:hidden` utility wins.
  await page.setViewportSize({ width: 1024, height: 768 });
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  const menu = page.getByRole('button', { name: 'Menu', exact: true, includeHidden: true });
  await expect(menu).toBeAttached();
  await expect(menu).toBeHidden();
});

test('helper: createLargePack makes a pack with 210 measurements', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'An API check; once is enough.');
  const id = await createLargePack(page, 210);
  const response = await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') });
  expect(response.status()).toBe(200);
  const { project } = await response.json();
  expect(project.pointsOfMeasure).toHaveLength(210);
  expect(project.sizeSystem.sizes).toHaveLength(8);
  expect(Object.keys(project.pointsOfMeasure[0].gradedValues)).toHaveLength(8);

  await signInAs(page, 'customer_alpha');
  await openPack(page, id);
  await expect(page.getByTestId('editor-frame')).toHaveAttribute('data-view', 'simple');
});
