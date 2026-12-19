import {
  BODY_DIMENSION_LABELS,
  CHILD_SIZE_SCALE,
  type ChildSafety,
  type ChildSize,
  type ComplianceProfile,
  ComplianceProfileSchema,
  PLASTIC_PACKAGING_MATERIALS,
} from './complianceSchemas';
import { resolveFibre } from './fibreNames';
import { labelComponents } from './labelComponents';
import type { TechPackProject } from './schemas';
import { sharedStepName } from './stepNames';

/**
 * Children's wear, flammability, packaging, end-of-life and size-label checks (gap list items 10, 14,
 * 15, 16). Sources are listed on the schemas in complianceSchemas.ts. EN 14682 (EU and UK cords and
 * drawstrings) and ISO 8559-2:2025 are paid standards that were not read; their checks say so.
 */

export interface SafetyFinding {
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

/** Drawstring length limit outside the channel, sizes 2T to 16 (CPSC 3 in; Health Canada 76.2 mm). */
export const WAIST_DRAWSTRING_LIMIT_MM = 76.2;

/** PPWR Article 7(1)(d): post-consumer recycled content for other plastic packaging from 1 January 2030. */
export const PLASTIC_PACKAGING_RECYCLED_2030_PCT = 35;

function sizeIndex(size: ChildSize | undefined): number {
  return size ? CHILD_SIZE_SCALE.indexOf(size) : -1;
}

/** True when the stated children's size range overlaps the band from `from` to `to`. */
export function childRangeOverlaps(child: ChildSafety, from: ChildSize, to: ChildSize): boolean {
  const youngest = sizeIndex(child.youngestSize);
  const oldest = sizeIndex(child.oldestSize);
  if (youngest < 0 || oldest < 0) return true; // unknown range: assume the rule may apply
  return youngest <= sizeIndex(to) && oldest >= sizeIndex(from);
}

export function trackingLabelLines(profile: ComplianceProfile): Array<{ label: string; text: string; ok: boolean }> {
  const order = profile.productionOrders.find((entry) => entry.batchOrLotNumber.trim()) ?? profile.productionOrders[0];
  const maker = profile.manufacturer?.name.trim() || profile.usCompanyName.trim();
  const location = order ? [order.factoryName.trim(), order.factoryCountryCode].filter(Boolean).join(', ') : '';
  const date = order ? [order.productionStartOn, order.productionEndOn].filter(Boolean).join(' to ') : '';
  const batch = order?.batchOrLotNumber.trim() ?? '';
  return [
    { label: 'Manufacturer or private labeler', text: maker || 'Not entered', ok: Boolean(maker) },
    { label: 'Place of production', text: location || 'Not entered', ok: Boolean(location) },
    { label: 'Date of production', text: date || 'Not entered', ok: Boolean(date) },
    { label: 'Batch or run', text: batch || 'Not entered', ok: Boolean(batch) },
  ];
}

export function sizeLabelLines(
  project: TechPackProject,
  profile: ComplianceProfile,
): Array<{ sizeCode: string; text: string; complete: boolean }> {
  const label = profile.sizeLabel;
  if (!label || label.dimensions.length === 0) return [];
  return [...project.sizeSystem.sizes]
    .filter((size) => size.applicable !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((size) => {
      const values = label.valuesBySize[size.code] ?? {};
      let complete = true;
      const parts = label.dimensions.map((dimension) => {
        const range = values[dimension];
        if (!range || (range.min === null && range.max === null)) {
          complete = false;
          return `${BODY_DIMENSION_LABELS[dimension]} —`;
        }
        const text =
          range.min !== null && range.max !== null && range.min !== range.max
            ? `${range.min}–${range.max}`
            : `${range.min ?? range.max}`;
        return `${BODY_DIMENSION_LABELS[dimension]} ${text} cm`;
      });
      return { sizeCode: size.code, text: `${size.code}: ${parts.join(' · ')}`, complete };
    });
}

export interface EndOfLifeSummary {
  totalWeightBySize: Record<string, number>;
  mainFabricMix: string;
  monoMaterial: boolean;
  containsElastane: boolean;
  plasticPackagingGrams: number | null;
}

export function endOfLifeSummary(project: TechPackProject, profile: ComplianceProfile): EndOfLifeSummary {
  const layers = labelComponents(project);
  const main = layers[0]?.material;
  const fibres = [...(main?.compositionFibers ?? [])].sort((a, b) => b.percentage - a.percentage);
  const allLayerFibres = layers.flatMap((layer) => layer.material.compositionFibers);
  const dominantMainId =
    fibres.length > 0 ? (resolveFibre(fibres[0].fiberName)?.id ?? fibres[0].fiberName.trim().toLowerCase()) : null;
  const allLayersMono =
    layers.length > 0 &&
    dominantMainId !== null &&
    layers.every((layer) => {
      const sorted = [...layer.material.compositionFibers].sort((a, b) => b.percentage - a.percentage);
      if (sorted.length === 0 || sorted[0].percentage < 95) return false;
      const topId = resolveFibre(sorted[0].fiberName)?.id ?? sorted[0].fiberName.trim().toLowerCase();
      return topId === dominantMainId;
    });
  const plastics = profile.packagingComponents.filter((component) =>
    PLASTIC_PACKAGING_MATERIALS.has(component.material),
  );
  return {
    totalWeightBySize: profile.garmentWeightsGrams,
    mainFabricMix: fibres.map((fibre) => `${fibre.percentage}% ${fibre.fiberName}`).join(', '),
    monoMaterial: allLayersMono,
    containsElastane: allLayerFibres.some((fibre) => resolveFibre(fibre.fiberName)?.id === 'elastane'),
    plasticPackagingGrams:
      plastics.length > 0 && plastics.every((component) => component.weightGrams !== null)
        ? plastics.reduce((sum, component) => sum + (component.weightGrams ?? 0), 0)
        : null,
  };
}

export function productSafetyFindings(project: TechPackProject): SafetyFinding[] {
  const profile = project.compliance ?? ComplianceProfileSchema.parse({});
  const markets = new Set(profile.targetMarkets);
  const findings: SafetyFinding[] = [];
  let seq = 0;
  const push = (finding: Omit<SafetyFinding, 'id' | 'category' | 'section'>) =>
    findings.push({ id: `kid_${++seq}`, category: 'compliance_gap', section: 'compliance', ...finding });
  const usOrCa = markets.has('US') || markets.has('CA');

  if (markets.has('US') && profile.flammabilityClass === 'class_3') {
    push({
      ruleId: 'FLM-001',
      severity: 'error',
      title: 'Outer fabric is Class 3 (rapid and intense burning)',
      detail: '16 CFR 1610: Class 3 textiles are dangerously flammable and may not be used in clothing sold in the US.',
      remediationHint: 'Change the fabric or its finish and retest.',
    });
  } else if (markets.has('US') && profile.flammabilityClass === 'not_tested') {
    push({
      ruleId: 'FLM-002',
      severity: 'info',
      title: 'No flammability class recorded',
      detail: '16 CFR 1610 classifies clothing textiles; some fabrics are exempt from testing.',
      remediationHint: 'Record the class from the test report, or note why the fabric is exempt.',
    });
  }

  const child = profile.childSafety;
  if (child?.isChildrensProduct) {
    const drawcordParts = project.bomEntries.filter((entry) => entry.componentCategory === 'drawcord_cordlock');
    if (drawcordParts.length > 0 && child.drawstrings.length === 0) {
      push({
        ruleId: 'KID-001',
        severity: 'warning',
        title: 'Drawcord parts in the parts list, but no drawstrings described',
        detail: `${drawcordParts.map((entry) => entry.partCode).join(', ')}: children's drawstring rules depend on where each one sits and how long it is.`,
        remediationHint: `Describe each drawstring in ${sharedStepName('markets')} (children under 14).`,
      });
    }
    for (const drawstring of child.drawstrings) {
      const where =
        drawstring.location === 'hood_neck'
          ? 'hood or neck'
          : drawstring.location === 'waist'
            ? 'waist'
            : drawstring.location === 'bottom_hem'
              ? 'bottom'
              : 'other';
      if (drawstring.location === 'hood_neck' && child.isUpperOuterwear && usOrCa) {
        const usBand = markets.has('US') && childRangeOverlaps(child, '2T', '12');
        const caBand = markets.has('CA') && childRangeOverlaps(child, 'NB', '12');
        if (usBand || caBand) {
          push({
            ruleId: 'KID-002',
            severity: 'error',
            entityId: drawstring.id,
            title: "Hood or neck drawstring on children's upper outerwear",
            detail:
              `${usBand ? 'US: banned in sizes 2T to 12 (16 CFR 1120; ASTM F1816-97). ' : ''}${caBand ? 'Canada: banned from newborn to size 12 (Health Canada, ASTM F1816-18).' : ''}`.trim(),
            remediationHint: 'Remove the hood and neck drawstring; use elastic, snaps or a fixed tab instead.',
          });
        }
      }
      if (
        (drawstring.location === 'waist' || drawstring.location === 'bottom_hem') &&
        child.isUpperOuterwear &&
        usOrCa &&
        childRangeOverlaps(child, '2T', '16')
      ) {
        const problems: string[] = [];
        if (drawstring.lengthOutsideChannelMm === null) problems.push('length outside the channel not recorded');
        else if (drawstring.lengthOutsideChannelMm > WAIST_DRAWSTRING_LIMIT_MM)
          problems.push(
            `${drawstring.lengthOutsideChannelMm} mm outside the channel (limit 76.2 mm, 3 in, with the garment fully expanded)`,
          );
        if (drawstring.hasToggleOrKnot) problems.push('toggle, knot or attachment on a free end');
        if (drawstring.isContinuous && !drawstring.bartacked) problems.push('continuous string not bar-tacked');
        if (problems.length > 0) {
          const onlyUnknownLength = problems.length === 1 && drawstring.lengthOutsideChannelMm === null;
          push({
            ruleId: 'KID-003',
            severity: onlyUnknownLength ? 'warning' : 'error',
            entityId: drawstring.id,
            title: `${where[0].toUpperCase()}${where.slice(1)} drawstring on children's upper outerwear: ${problems.join('; ')}`,
            detail:
              'Sizes 2T to 16 in the US (16 CFR 1120) and Canada (Health Canada): at most 76.2 mm outside the channel, no toggles or knots at the ends, and a continuous string bar-tacked.',
            remediationHint: 'Shorten the drawstring, remove end attachments, and bar-tack continuous strings.',
          });
        }
      }
    }
    if (markets.has('EU') || markets.has('UK')) {
      push({
        ruleId: 'KID-004',
        severity: 'info',
        title: 'Check cords and drawstrings against EN 14682',
        detail:
          "EN 14682 covers cords and drawstrings on children's clothing in the EU and UK. It is a paid standard and was not read for this check.",
        remediationHint: 'Have the design checked against EN 14682 by a test lab before sampling.',
      });
    }
    if (markets.has('US')) {
      const tracking = trackingLabelLines(profile).filter((line) => !line.ok);
      if (tracking.length > 0) {
        push({
          ruleId: 'KID-005',
          severity: 'warning',
          title: `Tracking label incomplete: ${tracking.map((line) => line.label.toLowerCase()).join(', ')}`,
          detail:
            "Children's products sold in the US need permanent tracking marks on the product and its packaging (CPSIA section 103).",
          remediationHint: 'Enter the manufacturer and a production order with factory, dates and batch.',
        });
      }
      if (!child.cpcReference.trim()) {
        push({
          ruleId: 'KID-006',
          severity: 'warning',
          title: "No Children's Product Certificate recorded",
          detail:
            "Children's products need a Children's Product Certificate when other safety rules apply (CPSC tracking-label guidance).",
          remediationHint: 'Record the certificate reference, date and the accepted laboratory.',
        });
      }
      if (child.isSleepwear && !child.isTightFitting && childRangeOverlaps(child, 'NB', '14')) {
        push({
          ruleId: 'KID-007',
          severity: 'warning',
          title: "Children's sleepwear flammability rules apply",
          detail:
            "16 CFR 1615 (sizes up to 6X) and 1616 (sizes 7 to 14) set flammability tests for loose-fitting children's sleepwear; infant garments of 9 months or smaller are exempt under 1615.",
          remediationHint:
            'Record the sleepwear flammability test report on the fabric, or confirm the garment meets the tight-fitting definition.',
        });
      }
    }
    if (!child.youngestSize || !child.oldestSize) {
      push({
        ruleId: 'KID-008',
        severity: 'warning',
        title: "Children's size range not stated",
        detail: 'The drawstring and sleepwear rules depend on the sizes covered, so every rule is assumed to apply.',
        remediationHint: 'Choose the youngest and oldest US-equivalent size.',
      });
    }
  }

  if (markets.has('EU')) {
    for (const component of profile.packagingComponents) {
      if (component.material === 'unknown' || component.weightGrams === null) {
        push({
          ruleId: 'PKG-001',
          severity: 'info',
          entityId: component.id,
          title: `Packaging ${component.kind}: ${component.material === 'unknown' ? 'material' : 'weight'} not recorded`,
          detail:
            'EU packaging rules apply from 12 Aug 2026; material and weight are needed for packaging reports and the harmonised material label due from 12 Aug 2028.',
          remediationHint: 'Enter the material and the weight in grams.',
        });
      }
      if (
        PLASTIC_PACKAGING_MATERIALS.has(component.material) &&
        component.postConsumerRecycledPct < PLASTIC_PACKAGING_RECYCLED_2030_PCT
      ) {
        push({
          ruleId: 'PKG-002',
          severity: 'info',
          entityId: component.id,
          title: `Plastic ${component.kind} has ${component.postConsumerRecycledPct}% post-consumer recycled content`,
          detail:
            'From 1 Jan 2030 (or later, depending on the implementing act) plastic packaging of this kind needs at least 35% post-consumer recycled content (Regulation (EU) 2025/40, Article 7(1)(d)).',
          remediationHint: 'Ask the packaging supplier for recycled film with a certificate.',
        });
      }
    }
  }

  const incompleteSizes = sizeLabelLines(project, profile).filter((line) => !line.complete);
  if (incompleteSizes.length > 0) {
    push({
      ruleId: 'SZL-001',
      severity: 'info',
      title: `Size label values missing for ${incompleteSizes.map((line) => line.sizeCode).join(', ')}`,
      detail: 'Each size label should show the body measurements it is for.',
      remediationHint: `Fill in the body measurements per size in ${sharedStepName('sewing')} (Labels & care).`,
    });
  }
  return findings;
}
