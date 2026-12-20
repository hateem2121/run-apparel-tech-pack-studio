/**
 * Builds a factory PDF for every built-in layout (plus one with every section) from a pack that
 * fills the newer sections (samples, compliance, label sheets with Arabic), for checking with veraPDF:
 *
 *   node --import tsx scripts/check-pdf-ua.mts [output folder]
 *   verapdf --flavour ua1 --format json <output folder>/*.pdf
 *
 * The output folder defaults to .data/checks/pdf-ua (not committed).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ComplianceProfileSchema, MaterialComplianceSchema } from '../src/domain/complianceSchemas';
import { createFictionalDemoProjectFixture } from '../src/domain/manufacturingEngine';
import {
  captureConsistentExportSource,
  renderTechPackPdfDocument,
  verifyGeneratedPdfBuffer,
} from '../src/domain/pdfPublishingEngine';
import { BUILT_IN_PDF_PRESETS, createDefaultPdfConfigurationForPreset } from '../src/domain/pdfPublishingSchemas';
import { createSampleRound } from '../src/domain/sampleEngine';
import type { TechPackProject } from '../src/domain/schemas';

const NOW = '2026-11-29T10:00:00.000Z';
const out = path.resolve(process.argv[2] ?? '.data/checks/pdf-ua');
fs.mkdirSync(out, { recursive: true });

function richPack(): TechPackProject {
  const base = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    'usr_staff_01',
    'org_customer_alpha',
    NOW,
  );
  const baseMaterials = base.materials ?? [];
  const material = {
    ...baseMaterials[0],
    materialType: 'woven_fabric' as const,
    compositionFibers: [
      { fiberName: 'Recycled Polyester', percentage: 88 },
      { fiberName: 'Elastane', percentage: 12 },
    ],
    compliance: MaterialComplianceSchema.parse({
      pfasStatus: 'tested_below_limits',
      rslStatus: 'conforms',
      fiberSourcing: [{ fiberName: 'Recycled Polyester', recycledPct: 60, recycledSource: 'post_consumer' }],
      certificates: [{ id: 'c1', scheme: 'grs', certificateNumber: 'CU-1', holder: 'Mill', validUntil: '2027-06-30' }],
      supplyChain: [{ id: 's1', tier: 'fabric_mill', name: 'Faisalabad Mill', countryCode: 'PK', region: 'Punjab' }],
    }),
  };
  let project: TechPackProject = {
    ...base,
    materials: [material, ...baseMaterials.slice(1)],
    bomEntries: base.bomEntries.map((entry, index) =>
      index === 0 ? { ...entry, componentCategory: 'shell_fabric' as const, materialId: material.id } : entry,
    ),
    compliance: ComplianceProfileSchema.parse({
      targetMarkets: ['EU', 'US', 'CA', 'SA', 'AE'],
      euMemberStates: ['FR', 'DE'],
      countryOfOriginCode: 'PK',
      usRnNumber: '123456',
      canadaCaNumber: 'CA 12345',
      garmentWeightsGrams: { M: 410 },
      manufacturer: {
        name: 'RUN Apparel (Pvt) Ltd',
        postalAddress: 'Sialkot',
        countryCode: 'PK',
        email: 'info@example.test',
      },
      euResponsiblePerson: {
        name: 'EU Rep GmbH',
        postalAddress: 'Berlin',
        countryCode: 'DE',
        email: 'rep@example.test',
      },
      productionOrders: [
        { id: 'o1', orderReference: 'PO-1', batchOrLotNumber: 'B-1', factoryName: 'Line 2', factoryCountryCode: 'PK' },
      ],
    }),
  };
  let n = 0;
  const round = createSampleRound(
    project,
    { stage: 'fit', sizeCode: 'M', factoryName: 'Line 2' },
    'usr_staff_01',
    NOW,
    (prefix) => `${prefix}_${++n}`,
  );
  round.measurements = round.measurements.map((measurement, index) => ({
    ...measurement,
    measuredValue: (measurement.specValue ?? 50) + (index === 0 ? 1.2 : 0.1),
  }));
  round.comments = [
    {
      id: 'cm1',
      section: 'Chest',
      issue: 'Tight across the back.',
      requestedChange: 'Add 1 cm to chest width.',
      priority: 'high',
      category: 'fit',
      photoAssetIds: [],
      status: 'open',
    },
  ];
  project = { ...project, sampleRounds: [round] };
  return project;
}

const project = richPack();
const source = captureConsistentExportSource({ project, revisions: [], submissions: [] });
const configs: Array<{ name: string; config: ReturnType<typeof createDefaultPdfConfigurationForPreset> }> =
  BUILT_IN_PDF_PRESETS.map((preset) => ({
    name: preset.presetId as string,
    config: createDefaultPdfConfigurationForPreset(preset.presetId),
  }));
const everything = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
everything.sections = everything.sections.map((section) => ({ ...section, included: true }));
configs.push({ name: 'every_section', config: everything });

for (const { name, config } of configs) {
  const rendered = await renderTechPackPdfDocument(source, config);
  const check = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
  if (!check.isValidPdf) throw new Error(`${name}: the studio's own PDF check failed`);
  const file = path.join(out, `${name}.pdf`);
  fs.writeFileSync(file, rendered.pdfBytes);
  const sections = [...new Set(rendered.pageSummaries.flatMap((page) => page.sectionIds))];
  console.log(`${name}: ${rendered.pageSummaries.length} pages, sections ${sections.join(',')} -> ${file}`);
}
