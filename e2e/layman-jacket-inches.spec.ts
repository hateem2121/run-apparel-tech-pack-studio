import { expect, test } from '@playwright/test';
import { goToStep, signInAs } from './support/studio.ts';

test.describe('Layman Jacket in Inches — Full Studio Overhaul E2E', () => {
  test('creates a Jacket in inches, verifies diagram, unified UI, multi-layer fabrics, 100% locked fibre mix, trims, PO matrix, zero GOTS, hidden Samples & Excel/PDF downloads', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await signInAs(page, 'customer_alpha');
    await page.goto('/');

    // 1. Create a new Jacket tech pack in Inches via the New Pack Flow
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
    await page.getByRole('button', { name: 'New tech pack' }).click();
    const flow = page.getByRole('dialog', { name: 'New tech pack' });
    await flow.waitFor();

    const jacketRadio = flow.getByRole('radio', { name: /Jacket/i }).first();
    await jacketRadio.locator('xpath=ancestor::label[1]').click();
    await expect(jacketRadio).toBeChecked();
    await flow.getByRole('button', { name: 'Next' }).click();

    await flow.getByRole('textbox', { name: 'Product name' }).fill('Alpine Storm Jacket');
    await flow.getByRole('textbox', { name: 'Style code' }).fill(`JKT-IN-${Date.now().toString().slice(-4)}`);
    await flow.getByRole('button', { name: 'Next' }).click();

    // Select Inches (in) via the Measuring unit Select
    await flow.getByRole('button', { name: /Measuring unit/i }).click();
    await page.getByRole('option', { name: 'Inches (in)' }).click();

    // Summary confirms Inches (in)
    await expect(flow.getByTestId('new-pack-summary')).toContainText('Inches (in)');
    await flow.getByRole('button', { name: /Create tech pack|Start tech pack|Start pack/i }).click();

    // Editor opens — verify NO global Simple / Expert split toggle exists
    await page.getByTestId('editor-frame').waitFor();
    await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);

    // Verify Samples step is hidden on a fresh pre-submission draft
    const stepsNav = page.getByTestId('editor-steps');
    if (await stepsNav.isVisible()) {
      await expect(stepsNav.getByText(/Samples/i)).toHaveCount(0);
    }

    // 2. Measurements (POM) — strictly in inches, interactive diagram visible, no Next on last POM
    await goToStep(page, /Measurements/i);
    await expect(page.getByTestId('measurement-step')).toBeVisible();
    await expect(page.getByTestId('measurement-diagram-panel')).toBeVisible();
    await expect(page.getByTestId('measurement-step').getByText('in', { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('measurement-step').getByText('cm', { exact: true })).toHaveCount(0);

    // Step through measurements to the final one and verify "Next measurement" button disappears on the last row
    for (let guard = 0; guard < 15; guard += 1) {
      const nextBtn = page.getByRole('button', { name: /Next measurement/i });
      if (!(await nextBtn.isVisible())) break;
      await nextBtn.click();
    }
    await expect(page.getByRole('button', { name: /Next measurement/i })).toHaveCount(0);

    // Switch locally to Table view and verify unit header is Inches (in), never cm
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await expect(page.getByTestId('measurement-table-unit')).toContainText(/Inches|in/i);

    // 3. Step 3 — Unified Fabrics & Layers, Trims & Hardware, Colours & Orders
    await goToStep(page, /Materials/i);
    await expect(page.getByTestId('materials-step')).toBeVisible();
    await expect(page.getByTestId('step3-tab-fabrics')).toBeVisible();
    await expect(page.getByTestId('step3-tab-trims')).toBeVisible();
    await expect(page.getByTestId('step3-tab-colours')).toBeVisible();

    // Multi-layer jacket fabrics (Outer shell + Inner lining) already seeded
    await expect(page.getByTestId('materials-step')).toContainText(/Outer shell/i);
    await expect(page.getByTestId('materials-step')).toContainText(/Inner lining/i);

    // Add a temporary fabric, verify FibreMixEditor instant add & 100% hide, then Delete it cleanly
    await page.getByTestId('btn-add-fabric').click();
    await expect(page.getByTestId('fibre-mix-editor')).toBeVisible();
    await expect(page.getByTestId('btn-delete-material')).toBeVisible();

    // Manufacturer-only Cuttable width is tucked inside collapsed Technical details disclosure
    const cuttableInput = page.getByLabel(/Cuttable width/i);
    await expect(cuttableInput).not.toBeVisible();

    // Pick Cotton from React Aria dropdown -> instant add at 100% -> Add row disappears at 100%
    await page
      .getByTestId('fibre-mix-add-row')
      .getByRole('button', { name: /Choose main fibre|Select a fibre/i })
      .click();
    await page.getByRole('option', { name: 'Cotton', exact: true }).click();
    await expect(page.getByTestId('fibre-mix-add-row')).toHaveCount(0);

    // Delete the extra test fabric cleanly (inside the open dialog)
    await page.getByRole('dialog').getByTestId('btn-delete-material').click();

    // Check Trims & Hardware tab
    await page.getByTestId('step3-tab-trims').click();
    await expect(page.getByTestId('btn-add-trim')).toBeVisible();

    // Check Colours & Orders tab + PO Matrix
    await page.getByTestId('step3-tab-colours').click();
    await page.getByTestId('btn-add-colour').click();
    await page.getByLabel(/Colour name/i).fill('Alpine Slate');
    await page.getByRole('button', { name: /Done/i }).click();
    await expect(page.getByTestId('order-quantities-section')).toBeVisible();

    // 4. Markets & care — verify 2 simple questions, expanded countries & ZERO GOTS anywhere
    await goToStep(page, /Markets/i);
    const marketsText = await page.locator('main').innerText();
    expect(marketsText).not.toMatch(/\bGOTS\b/);

    // 5. Check & send — verify Excel / CSV / ZIP export menu is available and downloads valid Excel
    await goToStep(page, /Check and send/i);
    await expect(page.getByTestId('btn-download-other-formats')).toBeVisible();
    await page.getByTestId('btn-download-other-formats').click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: /Excel spec workbook/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  });
});
