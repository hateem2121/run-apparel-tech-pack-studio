import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { convertFabricWeight, formatImperialFraction } from '../domain/measurementEngine';
import { summarizeOrderQuantities } from '../domain/orderQuantities';
import { TechPackProjectSchema } from '../domain/schemas';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';

test('formatImperialFraction formats decimals to nearest 1/16 inch cleanly', () => {
  assert.equal(formatImperialFraction(20.5), '20 1/2"');
  assert.equal(formatImperialFraction(0.375), '3/8"');
  assert.equal(formatImperialFraction(22), '22"');
  assert.equal(formatImperialFraction(20.0625), '20 1/16"');
  assert.equal(formatImperialFraction(19.99), '20"');
  assert.equal(formatImperialFraction(-0.5), '-1/2"');
  assert.equal(formatImperialFraction(0), '0"');
});

test('convertFabricWeight converts accurately between oz/yd2 and GSM', () => {
  assert.equal(convertFabricWeight(14, 'oz_yd2', 'gsm'), 475);
  assert.equal(convertFabricWeight(475, 'gsm', 'oz_yd2'), 14);
  assert.equal(convertFabricWeight(180, 'gsm', 'gsm'), 180);
  assert.equal(convertFabricWeight(6, 'oz_yd2', 'gsm'), 203);
});

test('OrderQuantities schema round-trips and summarizeOrderQuantities calculates exact totals', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-po-test-'));
  const store = new SqliteTechPackStore(path.join(dir, 'studio.sqlite'));
  try {
    const project = await store.createProject(DEV_FIXTURE_IDENTITIES.customer_alpha, {
      categoryId: 'tshirts_polos',
      styleCode: 'RUN-PO-01',
      styleName: 'PO Test Tee',
      baseMeasurementUnit: 'in',
    });

    const cwA = 'cw_black';
    const projectWithTwoColors = {
      ...project,
      colorways: [
        {
          id: cwA,
          code: 'CW-01',
          name: 'Jet Black',
          pantoneOrColorRef: {
            value: '19-0303 TCX',
            origin: 'user_supplied' as const,
            verificationStatus: 'unverified' as const,
            updatedBy: 'usr_test',
            updatedAt: '2026-12-17T00:00:00.000Z',
          },
          hexPreview: '#111111',
          status: 'active' as const,
          notes: '',
        },
        {
          id: 'cw_navy',
          code: 'CW-02',
          name: 'Deep Navy',
          pantoneOrColorRef: {
            value: '19-4024 TCX',
            origin: 'user_supplied' as const,
            verificationStatus: 'unverified' as const,
            updatedBy: 'usr_test',
            updatedAt: '2026-12-17T00:00:00.000Z',
          },
          hexPreview: '#1B2845',
          status: 'active' as const,
          notes: '',
        },
      ],
      orderQuantities: {
        byColorwaySize: {
          [cwA]: { S: 50, M: 100, L: 75, STALE_SIZE: 999 },
          cw_navy: { S: 25, M: 50, L: 50 },
          deleted_cw: { M: 500 },
        },
        targetTotalUnits: 350,
        notes: 'Initial pilot PO',
      },
    };

    const parsed = TechPackProjectSchema.parse(projectWithTwoColors);
    const summary = summarizeOrderQuantities(parsed);

    assert.equal(summary.byColorway[cwA], 225);
    assert.equal(summary.byColorway['cw_navy'], 125);
    assert.equal(summary.byColorway['deleted_cw'], undefined);
    assert.equal(summary.bySize['S'], 75);
    assert.equal(summary.bySize['M'], 150);
    assert.equal(summary.bySize['L'], 125);
    assert.equal(summary.bySize['STALE_SIZE'], undefined);
    assert.equal(summary.grandTotal, 350);
  } finally {
    store.driver.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
