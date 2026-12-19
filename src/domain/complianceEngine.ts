import type { CertificateRecord, TargetMarket } from './complianceSchemas';
import { CERTIFICATE_SCHEME_LABELS, SUPPLY_CHAIN_TIER_LABELS, TEST_SCOPE_LABELS } from './complianceSchemas';
import { greenClaimFindings } from './greenClaimsEngine';
import { labelSheetFindings } from './labelSheetEngine';
import { productSafetyFindings } from './productSafetyEngine';
import type { MaterialSpec, TechPackProject } from './schemas';

export type CertificateState = 'valid' | 'expiring' | 'expired' | 'no_expiry';

export const CERTIFICATE_EXPIRY_WARNING_DAYS = 60;

/** Types that are never textile. Everything else, including "other", is treated as possibly textile. */
const NON_TEXTILE_MATERIAL_TYPES = new Set<MaterialSpec['materialType']>([
  'hardware_metal_plastic',
  'packaging_material',
]);

/** Matches the region names used for the Xinjiang Uyghur Autonomous Region. */
const XUAR_PATTERN = /\b(xinjiang|xuar|uyghur|uighur)\b/i;

export interface ComplianceFinding {
  id: string;
  ruleId: string;
  severity: 'error' | 'warning' | 'info';
  category: 'compliance_gap';
  section: 'compliance';
  entityId?: string;
  title: string;
  detail: string;
  remediationHint: string;
}

function daysBetween(fromIsoDate: string, toIsoDate: string): number {
  return Math.round((Date.parse(`${toIsoDate}T00:00:00Z`) - Date.parse(`${fromIsoDate}T00:00:00Z`)) / 86_400_000);
}

export function certificateState(certificate: CertificateRecord, todayIsoDate: string): CertificateState {
  if (!certificate.validUntil) return 'no_expiry';
  const daysLeft = daysBetween(todayIsoDate, certificate.validUntil);
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= CERTIFICATE_EXPIRY_WARNING_DAYS) return 'expiring';
  return 'valid';
}

export function isTextileMaterial(material: MaterialSpec): boolean {
  return !NON_TEXTILE_MATERIAL_TYPES.has(material.materialType);
}

export function normalizeFiberKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function targetMarkets(project: Pick<TechPackProject, 'compliance'>): Set<TargetMarket> {
  return new Set(project.compliance?.targetMarkets ?? []);
}

export function certificateLabel(certificate: CertificateRecord): string {
  return certificate.scheme === 'other' && certificate.schemeName.trim()
    ? certificate.schemeName.trim()
    : CERTIFICATE_SCHEME_LABELS[certificate.scheme];
}

export function applicableSizeCodes(project: Pick<TechPackProject, 'sizeSystem'>): string[] {
  return [...project.sizeSystem.sizes]
    .filter((size) => size.applicable !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((size) => size.code);
}

export function missingGarmentWeights(project: Pick<TechPackProject, 'sizeSystem' | 'compliance'>): string[] {
  const weights = project.compliance?.garmentWeightsGrams ?? {};
  return applicableSizeCodes(project).filter((code) => !(weights[code] > 0));
}

function materialLabel(material: MaterialSpec): string {
  return `${material.materialCode} ${material.materialName}`.trim();
}

/**
 * Checks for chemical, certificate, sourcing, supply-chain, weight and batch records.
 * Checks tied to a market only run once that market is chosen, so packs without
 * target markets only see the checks on records they already hold.
 */
export function complianceFindings(
  project: TechPackProject,
  evaluatedAt = new Date().toISOString(),
): ComplianceFinding[] {
  const today = evaluatedAt.slice(0, 10);
  const markets = targetMarkets(project);
  const sellsInEuOrUs = markets.has('EU') || markets.has('US');
  const findings: ComplianceFinding[] = [];
  let seq = 0;
  const push = (finding: Omit<ComplianceFinding, 'id' | 'category' | 'section'>) => {
    findings.push({ id: `cmp_${++seq}`, category: 'compliance_gap', section: 'compliance', ...finding });
  };

  const checkCertificates = (certificates: CertificateRecord[], owner: string, entityId?: string) => {
    for (const certificate of certificates) {
      const state = certificateState(certificate, today);
      const name = `${certificateLabel(certificate)}${certificate.certificateNumber ? ` ${certificate.certificateNumber}` : ''}`;
      if (state === 'expired') {
        push({
          ruleId: 'CMP-001',
          severity: 'warning',
          entityId,
          title: `Expired certificate: ${name}`,
          detail: `${owner}: valid until ${certificate.validUntil}.`,
          remediationHint: 'Ask the supplier for the renewed certificate and record its new dates.',
        });
      } else if (state === 'expiring') {
        push({
          ruleId: 'CMP-002',
          severity: 'info',
          entityId,
          title: `Certificate expires soon: ${name}`,
          detail: `${owner}: valid until ${certificate.validUntil}.`,
          remediationHint: 'Ask the supplier for the renewal before bulk production.',
        });
      }
    }
  };

  for (const material of project.materials ?? []) {
    const record = material.compliance;
    const label = materialLabel(material);
    const textile = isTextileMaterial(material);

    if (record) {
      checkCertificates(record.certificates, label, material.id);

      for (const report of record.testReports) {
        if (report.result === 'fail') {
          push({
            ruleId: 'CMP-003',
            severity: 'warning',
            entityId: material.id,
            title: `Failed test: ${TEST_SCOPE_LABELS[report.scope]}`,
            detail: `${label}${report.laboratory ? `, ${report.laboratory}` : ''}${report.reportNumber ? ` report ${report.reportNumber}` : ''}${report.issuedOn ? ` (${report.issuedOn})` : ''}.`,
            remediationHint: 'Replace or retest the material before production.',
          });
        }
      }

      const fiberKeys = new Set(material.compositionFibers.map((fiber) => normalizeFiberKey(fiber.fiberName)));
      const certificateIds = new Set(record.certificates.map((certificate) => certificate.id));
      for (const sourcing of record.fiberSourcing) {
        if (!fiberKeys.has(normalizeFiberKey(sourcing.fiberName))) {
          push({
            ruleId: 'CMP-004',
            severity: 'warning',
            entityId: material.id,
            title: `Recycled or organic share for a fibre not in the mix: ${sourcing.fiberName}`,
            detail: `${label} lists ${sourcing.fiberName} in its sourcing but not in its fibre composition.`,
            remediationHint: 'Rename the sourcing line to match the fibre composition, or remove it.',
          });
        }
        const claimsContent = sourcing.recycledPct > 0 || sourcing.organicPct > 0;
        if (claimsContent && (!sourcing.certificateId || !certificateIds.has(sourcing.certificateId))) {
          push({
            ruleId: 'CMP-005',
            severity: 'info',
            entityId: material.id,
            title: `Recycled or organic share has no certificate: ${sourcing.fiberName}`,
            detail: `${label}: ${sourcing.recycledPct}% recycled, ${sourcing.organicPct}% organic.`,
            remediationHint:
              'Link the GRS, RCS, OCS or Materials Matter certificate that backs this share before claiming it.',
          });
        }
      }

      for (const entry of record.supplyChain) {
        if (XUAR_PATTERN.test(`${entry.region} ${entry.name} ${entry.notes}`)) {
          push({
            ruleId: 'CMP-006',
            severity: markets.has('US') ? 'error' : 'warning',
            entityId: material.id,
            title: `Supply chain in the Xinjiang region: ${SUPPLY_CHAIN_TIER_LABELS[entry.tier]}`,
            detail: `${label}: ${entry.name || 'unnamed supplier'}, ${entry.region}. US imports of goods made wholly or in part there are presumed to use forced labour (UFLPA); the EU forced-labour ban applies from 14 Dec 2027.`,
            remediationHint: 'Source this input elsewhere, or keep evidence able to rebut the presumption.',
          });
        }
      }

      if (record.rslStatus === 'does_not_conform') {
        push({
          ruleId: 'CMP-007',
          severity: markets.size > 0 ? 'error' : 'warning',
          entityId: material.id,
          title: `Does not meet the restricted substances list: ${label}`,
          detail: `Assessed against ${record.rslReference || 'the restricted substances list'}.`,
          remediationHint: 'Replace the material or have it corrected and retested.',
        });
      }
      if (record.pfasStatus === 'contains_pfas' && (sellsInEuOrUs || markets.size === 0)) {
        push({
          ruleId: 'CMP-011',
          severity: sellsInEuOrUs ? 'error' : 'warning',
          entityId: material.id,
          title: `Contains PFAS: ${label}`,
          detail:
            'France bans PFAS in clothing since 1 Jan 2026 (Decree 2025-1376 limits: ≤25 ppb per targeted PFAS, ≤250 ppb sum, ≤50 ppm total fluorine), the EU limits PFHxA in clothing to 25 ppb since 10 Oct 2026, and California restricts PFAS in textiles.',
          remediationHint: 'Use a PFAS-free finish and record the test report.',
        });
      }
    }

    if (markets.size === 0) continue;

    if (textile && sellsInEuOrUs && (record?.pfasStatus ?? 'not_assessed') === 'not_assessed') {
      push({
        ruleId: 'CMP-010',
        severity: 'warning',
        entityId: material.id,
        title: `No PFAS status: ${label}`,
        detail:
          'France bans PFAS in clothing since 1 Jan 2026 (Decree 2025-1376 limits: ≤25 ppb per targeted PFAS, ≤250 ppb sum, ≤50 ppm total fluorine), the EU limits PFHxA in clothing to 25 ppb since 10 Oct 2026, and California restricts PFAS in textiles.',
        remediationHint: 'Record the supplier declaration or a PFAS test report for this material.',
      });
    }
    if ((record?.rslStatus ?? 'not_assessed') === 'not_assessed') {
      push({
        ruleId: 'CMP-012',
        severity: 'info',
        entityId: material.id,
        title: `Restricted substances not assessed: ${label}`,
        detail: 'No assessment against a restricted substances list such as AFIRM RSL 2026 (version 11).',
        remediationHint: 'Record whether the material conforms, with the test report.',
      });
    }
    const hasCotton = material.compositionFibers.some((fiber) => /cotton/i.test(fiber.fiberName));
    if (
      markets.has('US') &&
      hasCotton &&
      !(record?.supplyChain ?? []).some((entry) => entry.tier === 'raw_fibre_origin' && entry.countryCode)
    ) {
      push({
        ruleId: 'CMP-013',
        severity: 'warning',
        entityId: material.id,
        title: `Cotton origin not recorded: ${label}`,
        detail: 'US imports need supply-chain tracing back to the raw cotton under the UFLPA.',
        remediationHint: "Add the raw fibre origin, with its country and region, to this material's supply chain.",
      });
    }
    if (markets.has('EU') && textile && (record?.supplyChain ?? []).length === 0) {
      push({
        ruleId: 'CMP-014',
        severity: 'info',
        entityId: material.id,
        title: `No supply chain recorded: ${label}`,
        detail: 'The EU forced-labour ban applies from 14 Dec 2027; suppliers per stage will be needed as evidence.',
        remediationHint: 'Add the mill, spinner and fibre origin for this material.',
      });
    }
  }

  checkCertificates(project.compliance?.productCertificates ?? [], 'Finished product');

  if (markets.size > 0) {
    const unlinked = project.bomEntries.filter((entry) => !entry.materialId);
    if (unlinked.length > 0) {
      push({
        ruleId: 'CMP-017',
        severity: 'info',
        title: `${unlinked.length} part${unlinked.length === 1 ? ' is' : 's are'} not linked to a material`,
        detail: `Their chemical and certificate records cannot be checked: ${unlinked
          .slice(0, 6)
          .map((entry) => entry.partCode)
          .join(', ')}${unlinked.length > 6 ? ', …' : ''}.`,
        remediationHint: 'Link each part to a material in the materials list.',
      });
    }
    const missingWeights = missingGarmentWeights(project);
    if (
      missingWeights.length > 0 &&
      (markets.has('EU') || markets.has('US') || markets.has('UK') || markets.has('CA'))
    ) {
      push({
        ruleId: 'CMP-015',
        severity: 'info',
        title: `Garment weight missing for ${missingWeights.length === applicableSizeCodes(project).length ? 'every size' : `size ${missingWeights.join(', ')}`}`,
        detail: 'Take-back fees, packaging reports and product passports use the finished garment weight.',
        remediationHint: 'Weigh a finished garment per size and enter it in grams.',
      });
    }
    if (markets.has('EU') || markets.has('SA')) {
      for (const order of project.compliance?.productionOrders ?? []) {
        if (!order.batchOrLotNumber.trim()) {
          push({
            ruleId: 'CMP-016',
            severity: 'warning',
            entityId: order.id,
            title: `Production order without a batch or lot number${order.orderReference ? `: ${order.orderReference}` : ''}`,
            detail:
              'EU product-safety rules and the Saudi labelling draft identify products by batch so a recall can be targeted.',
            remediationHint: 'Give every production order a batch or lot number and print it on the label.',
          });
        }
      }
    }
  }

  for (const finding of [
    ...labelSheetFindings(project),
    ...greenClaimFindings(project),
    ...productSafetyFindings(project),
  ]) {
    findings.push({ ...finding, id: `cmp_${++seq}` });
  }

  return findings;
}

export function hasComplianceRecords(project: TechPackProject): boolean {
  return Boolean(
    (project.compliance &&
      (project.compliance.targetMarkets.length > 0 ||
        Object.keys(project.compliance.garmentWeightsGrams).length > 0 ||
        project.compliance.productionOrders.length > 0 ||
        Boolean(project.compliance.childSafety?.isChildrensProduct) ||
        project.compliance.packagingComponents.length > 0 ||
        Boolean(project.compliance.endOfLife) ||
        (project.compliance.sizeLabel?.dimensions.length ?? 0) > 0)) ||
      (project.materials ?? []).some((material) => material.compliance),
  );
}
