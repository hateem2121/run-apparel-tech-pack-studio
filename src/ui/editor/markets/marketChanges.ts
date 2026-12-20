import { isTextileMaterial, normalizeFiberKey } from '../../../domain/complianceEngine';
import {
  type CertificateRecord,
  type ComplianceProfile,
  ComplianceProfileSchema,
  type MaterialCompliance,
  MaterialComplianceSchema,
  type ProductionOrder,
  type SupplyChainEntry,
  type TargetMarket,
  TargetMarketSchema,
  type TestReport,
} from '../../../domain/complianceSchemas';
import type { TechPackProject } from '../../../domain/schemas';

function newId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function readProfile(project: TechPackProject): ComplianceProfile {
  return project.compliance ?? ComplianceProfileSchema.parse({});
}

export type MarketRequirementsSummary = {
  markets: Set<TargetMarket>;
  hasAnyMarket: boolean;
  needsWeights: boolean;
  needsBatches: boolean;
  needsPfas: boolean;
  needsRsl: boolean;
  needsCottonOrigin: boolean;
  needsEuSupplyChain: boolean;
  needsEuPassport: boolean;
};

/**
 * Computes exactly which record sections the chosen markets require, matching
 * `src/domain/complianceEngine.ts` rule-for-rule.
 */
export function requiredMarketRecords(project: TechPackProject): MarketRequirementsSummary {
  const profile = readProfile(project);
  const markets = new Set(profile.targetMarkets);
  const hasAnyMarket = markets.size > 0;
  const sellsInEuOrUs = markets.has('EU') || markets.has('US');
  const materials = project.materials ?? [];
  const hasTextile = materials.length === 0 || materials.some(isTextileMaterial);
  const hasCotton = materials.some((m) => m.compositionFibers.some((f) => /cotton/i.test(f.fiberName)));

  return {
    markets,
    hasAnyMarket,
    needsWeights: markets.has('EU') || markets.has('US') || markets.has('UK') || markets.has('CA'),
    needsBatches: markets.has('EU') || markets.has('SA') || profile.productionOrders.length > 0,
    needsPfas: sellsInEuOrUs && hasTextile,
    needsRsl: hasAnyMarket,
    needsCottonOrigin: markets.has('US') && hasCotton,
    needsEuSupplyChain: markets.has('EU') && hasTextile,
    needsEuPassport: markets.has('EU'),
  };
}

export function patchProfile(
  project: TechPackProject,
  updater: (profile: ComplianceProfile) => ComplianceProfile,
  now = new Date().toISOString(),
): TechPackProject {
  const current = readProfile(project);
  return {
    ...project,
    compliance: updater(current),
    updatedAt: now,
  };
}

export function toggleMarket(
  project: TechPackProject,
  market: TargetMarket,
  selected: boolean,
  now = new Date().toISOString(),
): TechPackProject {
  return patchProfile(
    project,
    (profile) => {
      const next = selected ? [...profile.targetMarkets, market] : profile.targetMarkets.filter((m) => m !== market);
      return {
        ...profile,
        targetMarkets: TargetMarketSchema.options.filter((option) => next.includes(option)),
      };
    },
    now,
  );
}

/** Parses and saves a finished garment weight immediately so Cmd/Ctrl+S never loses a typed value. */
export function setGarmentWeight(
  project: TechPackProject,
  sizeCode: string,
  rawText: string,
  now = new Date().toISOString(),
): TechPackProject {
  const trimmed = rawText.trim();
  const parsed = Number(trimmed.replace(',', '.'));
  return patchProfile(
    project,
    (profile) => {
      const garmentWeightsGrams = { ...profile.garmentWeightsGrams };
      if (!trimmed || !Number.isFinite(parsed) || parsed <= 0) {
        delete garmentWeightsGrams[sizeCode];
      } else {
        garmentWeightsGrams[sizeCode] = Math.round(parsed * 10) / 10;
      }
      return { ...profile, garmentWeightsGrams };
    },
    now,
  );
}

export function addProductionOrder(project: TechPackProject, now = new Date().toISOString()): TechPackProject {
  const order: ProductionOrder = {
    id: newId('po'),
    orderReference: '',
    batchOrLotNumber: '',
    quantity: null,
    factoryName: '',
    factoryCountryCode: '',
    notes: '',
  };
  return patchProfile(
    project,
    (profile) => ({ ...profile, productionOrders: [...profile.productionOrders, order] }),
    now,
  );
}

export function updateProductionOrder(
  project: TechPackProject,
  orderId: string,
  patch: Partial<ProductionOrder>,
  now = new Date().toISOString(),
): TechPackProject {
  return patchProfile(
    project,
    (profile) => ({
      ...profile,
      productionOrders: profile.productionOrders.map((o) => (o.id === orderId ? { ...o, ...patch } : o)),
    }),
    now,
  );
}

export function removeProductionOrder(
  project: TechPackProject,
  orderId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return patchProfile(
    project,
    (profile) => ({
      ...profile,
      productionOrders: profile.productionOrders.filter((o) => o.id !== orderId),
    }),
    now,
  );
}

export function updateMaterialCompliance(
  project: TechPackProject,
  materialId: string,
  updater: (record: MaterialCompliance) => MaterialCompliance,
  now = new Date().toISOString(),
): TechPackProject {
  const materials = project.materials ?? [];
  return {
    ...project,
    materials: materials.map((m) => {
      if (m.id !== materialId) return m;
      const current = m.compliance ?? MaterialComplianceSchema.parse({});
      return { ...m, compliance: updater(current) };
    }),
    updatedAt: now,
  };
}

export function setMaterialFiberSourcing(
  project: TechPackProject,
  materialId: string,
  fiberName: string,
  patch: Partial<MaterialCompliance['fiberSourcing'][number]>,
  now = new Date().toISOString(),
): TechPackProject {
  return updateMaterialCompliance(
    project,
    materialId,
    (record) => {
      const existing = record.fiberSourcing.find(
        (e) => normalizeFiberKey(e.fiberName) === normalizeFiberKey(fiberName),
      );
      const next = {
        fiberName,
        recycledPct: 0,
        recycledSource: 'unknown' as const,
        organicPct: 0,
        ...existing,
        ...patch,
      };
      return {
        ...record,
        fiberSourcing: existing
          ? record.fiberSourcing.map((e) => (e === existing ? next : e))
          : [...record.fiberSourcing, next],
      };
    },
    now,
  );
}

export function addMaterialCertificate(
  project: TechPackProject,
  materialId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const cert: CertificateRecord = {
    id: newId('cert'),
    scheme: 'oeko_tex_standard_100',
    schemeName: '',
    certificateNumber: '',
    holder: '',
    scope: '',
  };
  return updateMaterialCompliance(
    project,
    materialId,
    (record) => ({ ...record, certificates: [...record.certificates, cert] }),
    now,
  );
}

export function addMaterialTestReport(
  project: TechPackProject,
  materialId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const report: TestReport = {
    id: newId('test'),
    scope: 'pfas_total_fluorine',
    laboratory: '',
    reportNumber: '',
    method: '',
    result: 'see_report',
    measuredValue: null,
    unit: 'ppm',
    limitText: '',
  };
  return updateMaterialCompliance(
    project,
    materialId,
    (record) => ({ ...record, testReports: [...record.testReports, report] }),
    now,
  );
}

export function addMaterialSupplier(
  project: TechPackProject,
  materialId: string,
  tier: SupplyChainEntry['tier'] = 'fabric_mill',
  now = new Date().toISOString(),
): TechPackProject {
  const entry: SupplyChainEntry = {
    id: newId('tier'),
    tier,
    name: '',
    countryCode: '',
    region: '',
    notes: '',
    evidenceAssetIds: [],
  };
  return updateMaterialCompliance(
    project,
    materialId,
    (record) => ({ ...record, supplyChain: [...record.supplyChain, entry] }),
    now,
  );
}
