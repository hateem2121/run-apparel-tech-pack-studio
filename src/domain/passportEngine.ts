import {
  CERTIFICATE_SCHEME_LABELS,
  ComplianceProfileSchema,
  PFAS_STATUS_LABELS,
  SUPPLY_CHAIN_TIER_LABELS,
  TEST_SCOPE_LABELS,
} from './complianceSchemas';
import { euFibreName, resolveFibre } from './fibreNames';
import { careToFtcWords, countryName, labelComponents, originCode } from './labelSheetEngine';
import { endOfLifeSummary } from './productSafetyEngine';
import type { TechPackProject } from './schemas';

/**
 * Product passport data file (gap list item 17). The EU has not fixed the textile passport fields yet
 * (delegated act planned for Q4 2027), so the file follows the elements listed in Annex III of the
 * Ecodesign Regulation (EU) 2024/1781, read 29 Nov 2026, plus the product data the studio holds.
 * Hateem chose a data file now and a QR code later, once the rules and a public web address exist.
 */

export const PASSPORT_FORMAT = 'run-apparel-product-passport-draft-v1' as const;

export interface PassportData {
  format: typeof PASSPORT_FORMAT;
  generatedAt: string;
  notice: string;
  annexIII: {
    b_uniqueProductIdentifier: string;
    c_gtin: string | null;
    d_commodityCode: string | null;
    e_complianceDocumentation: Array<{
      kind: string;
      reference: string;
      issuer: string;
      validUntil: string | null;
      material: string | null;
    }>;
    f_safetyAndCare: { care: string[]; warnings: string[] };
    g_manufacturer: {
      name: string;
      tradeName: string;
      postalAddress: string;
      country: string;
      email: string;
      website: string;
      operatorId: string;
    } | null;
    i_facilities: Array<{ stage: string; name: string; country: string; region: string }>;
    j_importer: { name: string; eori: string } | null;
    k_euResponsibleOperator: { name: string; postalAddress: string; country: string; email: string } | null;
  };
  product: {
    styleCode: string;
    styleName: string;
    category: string;
    revision: string;
    countryOfOrigin: string | null;
    batches: string[];
    weightGramsBySize: Record<string, number>;
    composition: Array<{
      part: string;
      material: string;
      fibres: Array<{ name: string; percentage: number; recycledPct: number; organicPct: number }>;
    }>;
    substances: Array<{ material: string; pfas: string; restrictedSubstances: string }>;
    endOfLife: {
      mainFabricMix: string;
      monoMaterial: boolean;
      containsElastane: boolean;
      trimsRemovable: string;
      durability: string;
      repairInformation: string;
      recyclability: string;
    };
    packaging: Array<{
      part: string;
      material: string;
      weightGrams: number | null;
      postConsumerRecycledPct: number;
      recyclable: string;
    }>;
  };
  missing: string[];
}

/**
 * `showSupplierNames` (Hateem, 29 Nov 2026): supplier, factory and certificate-holder names are
 * written only when staff ask for them; otherwise the file says "withheld" and keeps tier and country.
 */
export function buildPassportData(
  project: TechPackProject,
  nowIso = new Date().toISOString(),
  options: { showSupplierNames?: boolean } = {},
): PassportData {
  const named = (name: string) => (!name.trim() ? name : options.showSupplierNames ? name : 'withheld');
  const profile = project.compliance ?? ComplianceProfileSchema.parse({});
  const ids = profile.passportIdentifiers;
  const missing: string[] = [];
  const origin = originCode(project, profile);
  const materials = project.materials ?? [];

  const documentation: PassportData['annexIII']['e_complianceDocumentation'] = [];
  for (const certificate of profile.productCertificates) {
    documentation.push({
      kind: CERTIFICATE_SCHEME_LABELS[certificate.scheme],
      reference: certificate.certificateNumber,
      issuer: named(certificate.holder),
      validUntil: certificate.validUntil ?? null,
      material: null,
    });
  }
  for (const material of materials) {
    for (const certificate of material.compliance?.certificates ?? []) {
      documentation.push({
        kind: CERTIFICATE_SCHEME_LABELS[certificate.scheme],
        reference: certificate.certificateNumber,
        issuer: named(certificate.holder),
        validUntil: certificate.validUntil ?? null,
        material: material.materialCode,
      });
    }
    for (const report of material.compliance?.testReports ?? []) {
      documentation.push({
        kind: `Test report: ${TEST_SCOPE_LABELS[report.scope]} (${report.result})`,
        reference: report.reportNumber,
        issuer: report.laboratory,
        validUntil: null,
        material: material.materialCode,
      });
    }
  }
  if (profile.childSafety?.cpcReference) {
    documentation.push({
      kind: "Children's Product Certificate",
      reference: profile.childSafety.cpcReference,
      issuer: profile.childSafety.cpcLaboratory,
      validUntil: null,
      material: null,
    });
  }

  const manufacturer = profile.manufacturer?.name.trim()
    ? {
        name: profile.manufacturer.name,
        tradeName: profile.manufacturer.tradeName,
        postalAddress: profile.manufacturer.postalAddress,
        country: profile.manufacturer.countryCode ? countryName(profile.manufacturer.countryCode) : '',
        email: profile.manufacturer.email,
        website: profile.manufacturer.website,
        operatorId: ids?.manufacturerOperatorId ?? '',
      }
    : null;
  const facilities: PassportData['annexIII']['i_facilities'] = [];
  for (const order of profile.productionOrders) {
    if (order.factoryName.trim())
      facilities.push({
        stage: 'Garment making',
        name: named(order.factoryName),
        country: order.factoryCountryCode ? countryName(order.factoryCountryCode) : '',
        region: '',
      });
  }
  for (const material of materials) {
    for (const entry of material.compliance?.supplyChain ?? []) {
      facilities.push({
        stage: `${SUPPLY_CHAIN_TIER_LABELS[entry.tier]} (${material.materialCode})`,
        name: named(entry.name),
        country: entry.countryCode ? countryName(entry.countryCode) : '',
        region: entry.region,
      });
    }
  }
  const eu = profile.euResponsiblePerson?.name.trim()
    ? {
        name: profile.euResponsiblePerson.name,
        postalAddress: profile.euResponsiblePerson.postalAddress,
        country: profile.euResponsiblePerson.countryCode ? countryName(profile.euResponsiblePerson.countryCode) : '',
        email: profile.euResponsiblePerson.email,
      }
    : null;

  const composition = labelComponents(project).map((component) => {
    const sourcing = component.material.compliance?.fiberSourcing ?? [];
    return {
      part: component.name,
      material: `${component.material.materialCode} ${component.material.materialName}`.trim(),
      fibres: [...component.material.compositionFibers]
        .sort((a, b) => b.percentage - a.percentage)
        .map((fiber) => {
          const legal = resolveFibre(fiber.fiberName);
          const source = sourcing.find(
            (entry) => entry.fiberName.trim().toLowerCase() === fiber.fiberName.trim().toLowerCase(),
          );
          return {
            name: (legal && euFibreName(legal, 'en')) || fiber.fiberName,
            percentage: fiber.percentage,
            recycledPct: source?.recycledPct ?? 0,
            organicPct: source?.organicPct ?? 0,
          };
        }),
    };
  });
  const summary = endOfLifeSummary(project, profile);

  if (!ids?.gtin) missing.push('GTIN (Annex III (c))');
  if (!ids?.commodityCode) missing.push('Commodity code, HS or TARIC (Annex III (d))');
  if (!manufacturer) missing.push('Manufacturer (Annex III (g))');
  if (!ids?.manufacturerOperatorId) missing.push('Manufacturer operator identifier (Annex III (g))');
  if (facilities.length === 0) missing.push('Facilities: production orders or supply chain (Annex III (i))');
  if (!ids?.importerName) missing.push('Importer and EORI number (Annex III (j))');
  if (
    !eu &&
    manufacturer &&
    ![
      'AT',
      'BE',
      'BG',
      'HR',
      'CY',
      'CZ',
      'DK',
      'EE',
      'FI',
      'FR',
      'DE',
      'GR',
      'HU',
      'IE',
      'IT',
      'LV',
      'LT',
      'LU',
      'MT',
      'NL',
      'PL',
      'PT',
      'RO',
      'SK',
      'SI',
      'ES',
      'SE',
    ].includes(profile.manufacturer?.countryCode ?? '')
  ) {
    missing.push('EU responsible operator (Annex III (k))');
  }
  if (composition.length === 0) missing.push('Fibre composition');
  if (Object.keys(profile.garmentWeightsGrams).length === 0) missing.push('Garment weight per size');

  return {
    format: PASSPORT_FORMAT,
    generatedAt: nowIso,
    notice:
      'Draft structure. The EU textile passport fields are not fixed yet (delegated act planned for Q4 2027); this file follows Annex III of Regulation (EU) 2024/1781 and holds no QR code.',
    annexIII: {
      b_uniqueProductIdentifier: ids?.uniqueProductIdentifier || project.style.styleCode,
      c_gtin: ids?.gtin || null,
      d_commodityCode: ids?.commodityCode || null,
      e_complianceDocumentation: documentation,
      f_safetyAndCare: {
        care: profile.careInstructions ? careToFtcWords(profile.careInstructions) : [],
        warnings: profile.childSafety?.isChildrensProduct
          ? ["Children's product: see the drawstring and flammability records"]
          : [],
      },
      g_manufacturer: manufacturer,
      i_facilities: facilities,
      j_importer: ids?.importerName ? { name: ids.importerName, eori: ids.importerEori } : null,
      k_euResponsibleOperator: eu,
    },
    product: {
      styleCode: project.style.styleCode,
      styleName: project.style.styleName,
      category: project.style.categoryId,
      revision: project.revisionLabel,
      countryOfOrigin: origin ? countryName(origin) : null,
      batches: profile.productionOrders.map((order) => order.batchOrLotNumber).filter(Boolean),
      weightGramsBySize: profile.garmentWeightsGrams,
      composition,
      substances: materials.map((material) => ({
        material: material.materialCode,
        pfas: PFAS_STATUS_LABELS[material.compliance?.pfasStatus ?? 'not_assessed'],
        restrictedSubstances:
          material.compliance?.rslStatus === 'conforms'
            ? `Conforms to ${material.compliance.rslReference}`
            : material.compliance?.rslStatus === 'does_not_conform'
              ? 'Does not conform'
              : 'Not assessed',
      })),
      endOfLife: {
        mainFabricMix: summary.mainFabricMix,
        monoMaterial: summary.monoMaterial,
        containsElastane: summary.containsElastane,
        trimsRemovable: profile.endOfLife?.trimsRemovable ?? 'unknown',
        durability: profile.endOfLife?.durabilityNote ?? '',
        repairInformation: profile.endOfLife?.repairInformation ?? '',
        recyclability: profile.endOfLife?.recyclabilityNote ?? '',
      },
      packaging: profile.packagingComponents.map((component) => ({
        part: component.kind,
        material: component.material,
        weightGrams: component.weightGrams,
        postConsumerRecycledPct: component.postConsumerRecycledPct,
        recyclable: component.recyclable,
      })),
    },
    missing,
  };
}
