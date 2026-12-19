import type { Page } from '@playwright/test';
import { recalculateAllProjectPoms } from '../../src/domain/measurementEngine.ts';
import {
  createUserTraceableNumber,
  type PointOfMeasure,
  type SizeEntry,
  type TechPackProject,
} from '../../src/domain/schemas.ts';
import { waitForStillScreen } from './metrics.ts';

/** customer_beta is a second customer workspace with no packs of its own. */
export type DevFixture = 'customer_alpha' | 'customer_beta' | 'run_staff' | 'run_admin';

/** The pack every development studio starts with, owned by customer_alpha. */
export const STARTER_PACK_ID = 'prj_dev_starter_01';

const FIXTURE_STORAGE_KEY = 'run_techpack_dev_actor_fixture';

/** Request headers that make an API call as a development sample account. */
export function devHeaders(fixture: DevFixture): Record<string, string> {
  return { 'x-dev-actor-fixture': fixture };
}

/** Signs the page in as a development sample account, before any page script runs. */
export async function signInAs(page: Page, fixture: DevFixture): Promise<void> {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    FIXTURE_STORAGE_KEY,
    fixture,
  ] as const);
}

/** Opens a pack in the editor and waits until the editor's frame is on screen (Plan 3). */
export async function openPack(page: Page, projectId: string = STARTER_PACK_ID): Promise<void> {
  await page.goto(`/?view=specification&project=${encodeURIComponent(projectId)}`);
  await page.getByTestId('editor-frame').waitFor();
}

/**
 * The global Simple/Expert split was replaced by one unified studio (Task 5).
 * On Step 2 (Measurements), users can still toggle locally between Cards and Table.
 */
export async function setView(page: Page, view: 'simple' | 'expert'): Promise<void> {
  await page.getByTestId('editor-frame').waitFor();
  const targetLabel = view === 'expert' ? 'Table' : 'Cards';
  const localSwitch = page.getByRole('button', { name: targetLabel, exact: true });
  if (await localSwitch.isVisible().catch(() => false)) {
    await localSwitch.click();
  }
}

/**
 * Switches the look and waits until every element has repainted. Under reduced
 * motion src/index.css turns every change into a 0.01ms transition, so a check
 * run at once can still see the old colours (found 3 Dec 2026).
 */
export async function setTheme(page: Page, theme: 'light' | 'dark' | 'high-contrast'): Promise<void> {
  await page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, theme);
  await waitForStillScreen(page);
}

/**
 * Goes to a step of the editor, or to "Check and send" or "Costing". Big
 * screens show the steps as a list of tabs; below 1024px one "Step 2 of 7"
 * menu holds them (Plan 3).
 */
export async function goToStep(page: Page, name: string | RegExp): Promise<void> {
  await page.getByTestId('editor-frame').waitFor();
  const tabs = page.getByRole('tablist', { name: 'Steps' });
  if (await tabs.isVisible()) {
    const tab = tabs.getByRole('tab', { name });
    if (await tab.count()) {
      await tab.first().click();
      return;
    }
    await page.getByTestId('editor-steps').getByRole('button', { name }).first().click();
    return;
  }
  const stepMenu = page.getByTestId('step-menu');
  const item = page.getByRole('menuitem', { name }).first();
  await stepMenu.click();
  if (!(await item.isVisible().catch(() => false))) {
    await item.waitFor({ state: 'visible', timeout: 2500 }).catch(async () => {
      await stepMenu.click();
    });
  }
  await item.click();
}

/**
 * Creates a pack with `rows` measurements over 8 sizes as customer_alpha,
 * built like the 210-row benchmark in
 * src/tests/manufacturing_milestone5.test.ts, and returns its id.
 */
export async function createLargePack(page: Page, rows: number): Promise<string> {
  const headers = devHeaders('customer_alpha');
  const created = await page.request.post('/api/v1/projects', {
    headers,
    data: {
      styleCode: `E2E-${rows}`,
      styleName: `Large pack with ${rows} measurements`,
      categoryId: 'training_apparel',
    },
  });
  if (created.status() !== 201) {
    throw new Error(`Creating the pack failed: ${created.status()} ${await created.text()}`);
  }
  const { project } = (await created.json()) as { project: TechPackProject };

  const actorId = project.ownerUserId;
  const nowIso = new Date().toISOString();
  const sizes: SizeEntry[] = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'].map((code, idx) => ({
    id: `sz_e2e_${idx}`,
    code,
    label: `Size ${code}`,
    sortOrder: idx,
    isBaseSize: code === 'M',
    applicable: true,
  }));
  const poms: PointOfMeasure[] = Array.from({ length: rows }, (_, idx) => ({
    id: `pom_e2e_${idx + 1}`,
    pomCode: `POM_${String(idx + 1).padStart(3, '0')}`,
    name: `Measurement point ${idx + 1}`,
    measurementMethod: 'Standard flat table inspection measurement',
    dimensionType: 'finished_garment',
    unit: 'cm',
    precisionDecimals: 2,
    allowNegativeValues: false,
    sortOrder: idx,
    toleranceMinus: createUserTraceableNumber(-0.5, actorId, nowIso),
    tolerancePlus: createUserTraceableNumber(0.5, actorId, nowIso),
    gradingMethod: idx % 3 === 0 ? 'incremental' : idx % 3 === 1 ? 'asymmetric_per_size' : 'formula',
    stepIncrement: 1.5,
    perSizeStepIncrements: { XXS: -1.5, XS: -1.5, S: -1.5, L: 2.0, XL: 2.0, '2XL': 2.5, '3XL': 2.5 },
    gradingFormula: idx % 3 === 2 ? 'BASE + INDEX * STEP' : undefined,
    baseSizeValue: createUserTraceableNumber(40 + (idx % 30), actorId, nowIso),
    gradedValues: {},
    linkedDrawingAnnotationIds: [],
    notes: '',
  }));
  const graded = recalculateAllProjectPoms(poms, sizes, actorId, project.revisionNumber, nowIso).poms;

  const updated = await page.request.put(`/api/v1/projects/${encodeURIComponent(project.id)}`, {
    headers,
    data: {
      project: {
        ...project,
        sizeSystem: { ...project.sizeSystem, sizes },
        pointsOfMeasure: graded,
      },
      expectedRevision: project.revisionNumber,
      expectedUpdatedAt: project.updatedAt,
    },
  });
  if (!updated.ok()) {
    throw new Error(`Saving ${rows} measurements failed: ${updated.status()} ${await updated.text()}`);
  }
  return project.id;
}

/** Asserts that a value is neither null nor undefined and returns it narrowed. */
export function must<T>(value: T | null | undefined, label = 'value'): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined.`);
  }
  return value;
}
