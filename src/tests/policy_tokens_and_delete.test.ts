import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { complianceFindings } from '../domain/complianceEngine';
import {
  CertificateRecordSchema,
  ComplianceProfileSchema,
  SELECTABLE_CERTIFICATE_SCHEMES,
} from '../domain/complianceSchemas';
import { greenClaimFindings } from '../domain/greenClaimsEngine';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
} from '../domain/schemas';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';

function createTempStore() {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-policy-test-'));
  const store = new SqliteTechPackStore(path.join(dir, 'studio.sqlite'));
  return {
    store,
    cleanup() {
      store.driver.close?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('GOTS is excluded from SELECTABLE_CERTIFICATE_SCHEMES and compliance/green-claim UI hints while legacy gots records still parse', async () => {
  assert.equal(SELECTABLE_CERTIFICATE_SCHEMES.includes('gots' as never), false);

  const legacyCert = CertificateRecordSchema.parse({
    id: 'legacy_1',
    scheme: 'gots',
    certificateNumber: 'LEGACY-01',
    holder: 'Old Mill',
  });
  assert.equal(legacyCert.scheme, 'gots');

  const { store, cleanup } = createTempStore();
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.createProject(actor, {
      styleCode: 'RUN-GOTS-01',
      styleName: 'Organic Tee',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'cm',
    });
    const withOrganic = {
      ...project,
      style: { ...project.style, productSummary: '100% organic cotton t-shirt' },
      materials: [
        {
          id: 'mat_1',
          materialCode: 'FAB-01',
          materialName: 'Organic Jersey',
          materialType: 'knit_fabric' as const,
          knitOrWoven: 'knit' as const,
          structureDescription: '',
          compositionFibers: [{ fiberName: 'Cotton', percentage: 100 }],
          compositionSummary: createUserTraceableString('100% Cotton', actor.userId, project.createdAt),
          weightSpec: createUserTraceableNumber(200, actor.userId, project.createdAt),
          weightUnit: 'gsm' as const,
          fullWidth: createMissingTraceableNumber(actor.userId, project.createdAt),
          usableWidth: createMissingTraceableNumber(actor.userId, project.createdAt),
          widthUnit: 'cm' as const,
          colorOrShadeNote: '',
          finishTreatment: '',
          coatingOrLamination: '',
          stretchProperties: '',
          shrinkageRequirement: createMissingTraceableString(actor.userId, project.createdAt),
          performanceProperties: '',
          placementUsage: '',
          supplierRef: '',
          supplierMaterialCode: '',
          approvedAlternatives: [],
          testingRequirements: '',
          supportingAssetIds: [],
          verificationStatus: 'unverified' as const,
          notes: '',
          compliance: {
            pfasStatus: 'not_assessed' as const,
            rslStatus: 'not_assessed' as const,
            rslReference: '',
            certificates: [],
            testReports: [],
            fiberSourcing: [
              { fiberName: 'Cotton', recycledPct: 0, recycledSource: 'unknown' as const, organicPct: 100 },
            ],
            supplyChain: [],
          },
        },
      ],
      compliance: ComplianceProfileSchema.parse({
        targetMarkets: ['EU'],
      }),
    };
    const allHints = [...complianceFindings(withOrganic), ...greenClaimFindings(withOrganic)]
      .map((f) => `${f.title} ${f.detail} ${f.remediationHint}`)
      .join(' ');
    assert.doesNotMatch(allHints, /\bGOTS\b/i, 'Compliance and green-claim hints must not suggest GOTS');
  } finally {
    cleanup();
  }
});

test('deleteDraftProject deletes unsubmitted org draft and rejects cross-org or staff actors', async () => {
  const { store, cleanup } = createTempStore();
  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const otherOrg = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.staff_reviewer;
    const draft = await store.createProject(owner, {
      styleCode: 'RUN-DEL-01',
      styleName: 'Mistake Draft Pack',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'cm',
    });

    await assert.rejects(() => store.deleteDraftProject(otherOrg, draft.id));
    await assert.rejects(() => store.deleteDraftProject(staff, draft.id));

    await store.deleteDraftProject(owner, draft.id);
    const list = await store.listProjects(owner, { lifecycleState: 'all' });
    assert.equal(
      list.some((item) => item.id === draft.id),
      false,
    );
  } finally {
    cleanup();
  }
});
