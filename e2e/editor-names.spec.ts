import { expect, test } from '@playwright/test';
import { STEPS, WHOLE_PACK } from '../src/ui/copy/terms.ts';
import { devHeaders, signInAs } from './support/studio.ts';

// Plan 3, Task 1: the review workspace's section picker shows the seven step
// names as its groups, in order (the unit test checks the list; this checks
// what is drawn). Desktop only: the picker is the same at every width.

test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'one width is enough for a list of names');

test('the review workspace groups its sections under the seven step names', async ({ page }) => {
  const created = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `NAMES-${Date.now().toString(36).toUpperCase()}`,
      styleName: 'Names check hoodie',
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { project } = await created.json();
  const sent = await page.request.post(`/api/v1/projects/${project.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: project.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `names-${project.id}`,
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

  await signInAs(page, 'run_staff');
  await page.goto(`/review-queue/${submissionId}`);
  const picker = page.getByRole('combobox', { name: 'Section', exact: true });
  await picker.waitFor();
  const groups = await picker
    .locator('optgroup')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('label')));
  const order = [...STEPS.map((step) => step.name), WHOLE_PACK];
  expect(groups.length).toBeGreaterThan(0);
  for (const name of groups) expect(order, `"${name}" is a step name`).toContain(name);
  expect(groups).toEqual([...groups].sort((a, b) => order.indexOf(a ?? '') - order.indexOf(b ?? '')));
});
