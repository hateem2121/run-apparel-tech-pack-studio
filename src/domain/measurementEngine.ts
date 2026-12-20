import { isInvalidDimension } from './measurementBounds';
import {
  createMissingTraceableNumber,
  type MeasurementUnit,
  type PointOfMeasure,
  type SizeEntry,
  type TechPackProject,
  type TraceableNumber,
} from './schemas';

/**
 * Fixed-point scale factor (10,000 micro-units = 1.0000 unit).
 * Prevents IEEE-754 floating-point drift (e.g. 0.1 + 0.2 = 0.30000000000000004)
 * in manufacturing dimensions and grading steps (Prompt 01 §6 & Prompt 05 §6).
 */
export const SCALE_FACTOR = 10_000;
export const MAX_DIMENSION_MAGNITUDE = 100_000;

export function toScaledInt(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid non-finite dimension value: ${value}`);
  }
  if (Math.abs(value) > MAX_DIMENSION_MAGNITUDE) {
    throw new Error(
      `Precision overflow: dimension value ${value} exceeds maximum allowed magnitude (${MAX_DIMENSION_MAGNITUDE}).`,
    );
  }
  return Math.round(value * SCALE_FACTOR);
}

export function fromScaledInt(scaled: number, precisionDecimals = 2): number {
  const raw = scaled / SCALE_FACTOR;
  const clampedPrecision = Math.max(0, Math.min(4, Math.trunc(precisionDecimals)));
  const factor = 10 ** clampedPrecision;
  // Half-away-from-zero deterministic rounding
  const sign = raw < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(raw) * factor + 1e-9)) / factor;
}

/**
 * Distinguishes stored precision (4 decimal places in scaled integer space)
 * from displayed precision (`pom.precisionDecimals`, default 2).
 */
export function formatDimensionDisplay(value: number | null | undefined, precisionDecimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const rounded = fromScaledInt(toScaledInt(value), precisionDecimals);
  return rounded.toFixed(Math.max(0, Math.min(4, Math.trunc(precisionDecimals))));
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Formats a decimal inch measurement as a standard garment-industry fraction
 * rounded to the nearest 1/16" (e.g. 20.5 -> '20 1/2"', 0.375 -> '3/8"', 22 -> '22"').
 */
export function formatImperialFraction(inches: number): string {
  if (!Number.isFinite(inches)) return '—';
  const sign = inches < 0 ? '-' : '';
  const abs = Math.abs(inches);
  const sixteenths = Math.round(abs * 16);
  if (sixteenths === 0) return '0"';
  const whole = Math.floor(sixteenths / 16);
  const rem = sixteenths % 16;
  if (rem === 0) return `${sign}${whole}"`;
  const div = gcd(rem, 16);
  const num = rem / div;
  const den = 16 / div;
  return whole > 0 ? `${sign}${whole} ${num}/${den}"` : `${sign}${num}/${den}"`;
}

/** Exact ASTM D3776 textile area-density factor: 1 oz/yd² = 33.9057474 g/m² (GSM). */
const OZ_YD2_TO_GSM = 33.9057474;

/**
 * Converts fabric weight between GSM (g/m²) and imperial ounces per square yard (oz/yd²).
 * GSM returns whole integers; oz/yd² returns 1 decimal place.
 */
export function convertFabricWeight(value: number, from: 'gsm' | 'oz_yd2', to: 'gsm' | 'oz_yd2'): number {
  if (!Number.isFinite(value)) return 0;
  if (from === to) return from === 'gsm' ? Math.round(value) : Math.round(value * 10) / 10;
  if (from === 'oz_yd2' && to === 'gsm') {
    return Math.round(value * OZ_YD2_TO_GSM);
  }
  return Math.round((value / OZ_YD2_TO_GSM) * 10) / 10;
}

export function safeAddDimensions(a: number, b: number, precisionDecimals = 2): number {
  return fromScaledInt(toScaledInt(a) + toScaledInt(b), precisionDecimals);
}

export function safeMultiplyDimension(value: number, multiplier: number, precisionDecimals = 2): number {
  const scaledResult = Math.round((toScaledInt(value) * toScaledInt(multiplier)) / SCALE_FACTOR);
  return fromScaledInt(scaledResult, precisionDecimals);
}

/**
 * Deterministic unit conversion between cm, mm, and inches.
 * Exact international inch definition: 1 in = 2.54 cm = 25.4 mm (Prompt 05 §6).
 */
export function convertDimensionUnit(
  value: number,
  fromUnit: MeasurementUnit,
  toUnit: MeasurementUnit,
  precisionDecimals = 4,
): number {
  if (fromUnit === toUnit) {
    return fromScaledInt(toScaledInt(value), precisionDecimals);
  }
  // Exact nanometer-scaled integer ratios: 1 mm = 1,000 um, 1 cm = 10,000 um, 1 in = 25,400 um
  const toMicrometers: Record<MeasurementUnit, number> = {
    mm: 1_000,
    cm: 10_000,
    in: 25_400,
  };
  // Use scaled integer math to avoid intermediate IEEE-754 drift
  const scaledInput = toScaledInt(value);
  const totalNanoUnits = scaledInput * toMicrometers[fromUnit];
  const targetScaled = Math.sign(totalNanoUnits) * Math.round(Math.abs(totalNanoUnits) / toMicrometers[toUnit]);
  return fromScaledInt(targetScaled, precisionDecimals);
}

export interface GradingFormulaContext {
  BASE: number | null;
  INDEX: number;
  STEP: number | null;
  ABS_INDEX?: number;
  /**
   * Optional dictionary of normalized POM codes (e.g., `POM_A01` or `POMA01`) for cross-POM formulas.
   */
  POM_VARS?: Record<string, number | null>;
  allowNegativeResult?: boolean;
}

export function normalizePomFormulaToken(pomCode: string): string {
  return pomCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');
}

/**
 * Extracts referenced POM variable tokens (e.g., `POM_A01`, `POM_T02`) from a formula expression.
 */
export function extractReferencedPomTokens(expression: string): string[] {
  const matches = expression.toUpperCase().match(/\b[A-Z][A-Z0-9_]*\b/g) ?? [];
  const reserved = new Set(['BASE', 'INDEX', 'STEP', 'ABS_INDEX']);
  const refs: string[] = [];
  for (const token of matches) {
    if (!reserved.has(token) && !refs.includes(token)) {
      refs.push(token);
    }
  }
  return refs;
}

/**
 * Detects circular dependencies across POM grading formulas (Prompt 05 §6).
 * Returns an array of POM codes participating in a cycle, or an empty array if acyclic.
 */
export function detectPomFormulaCircularDependencies(
  poms: PointOfMeasure[],
): Array<{ pomId: string; pomCode: string; cyclePath: string[] }> {
  const codeToPom = new Map<string, PointOfMeasure>();
  for (const pom of poms) {
    codeToPom.set(normalizePomFormulaToken(pom.pomCode), pom);
  }

  const cycles: Array<{ pomId: string; pomCode: string; cyclePath: string[] }> = [];

  for (const startPom of poms) {
    if (startPom.gradingMethod !== 'formula' || !startPom.gradingFormula) continue;
    const startToken = normalizePomFormulaToken(startPom.pomCode);
    const visited = new Set<string>();
    const stack: string[] = [startToken];

    const dfs = (currentToken: string): string[] | null => {
      visited.add(currentToken);
      const currPom = codeToPom.get(currentToken);
      if (currPom?.gradingMethod !== 'formula' || !currPom.gradingFormula) {
        return null;
      }
      const deps = extractReferencedPomTokens(currPom.gradingFormula);
      for (const dep of deps) {
        const cycleIdx = stack.indexOf(dep);
        if (dep === startToken) {
          return [...stack.slice(cycleIdx), dep];
        }
        if (!visited.has(dep) && codeToPom.has(dep)) {
          stack.push(dep);
          const found = dfs(dep);
          if (found) return found;
          stack.pop();
        }
      }
      return null;
    };

    const cyclePath = dfs(startToken);
    if (cyclePath) {
      cycles.push({
        pomId: startPom.id,
        pomCode: startPom.pomCode,
        cyclePath,
      });
    }
  }

  return cycles;
}

/**
 * Safe, deterministic formula evaluator for grading expressions (Prompt 05 §6).
 * Supports variables:
 * - `BASE` (base size value)
 * - `INDEX` (signed step offset from base size, e.g., -2, -1, 0, 1, 2)
 * - `ABS_INDEX` (absolute step distance from base size)
 * - `STEP` (configured step increment)
 * - Normalized POM codes in `context.POM_VARS` (e.g., `POM_A01`)
 *
 * Uses a recursive descent arithmetic parser — NEVER uses `eval` or `Function`.
 * Detects division by zero, unsupported symbols, invalid syntax, missing inputs,
 * non-finite results, precision overflow, and prohibited negative results.
 */
export function evaluateGradingFormula(
  expression: string,
  context: GradingFormulaContext,
  precisionDecimals = 2,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = expression.trim();
  if (!trimmed) {
    return { ok: false, error: 'Grading formula is empty.' };
  }

  if (context.BASE === null || !Number.isFinite(context.BASE)) {
    return { ok: false, error: 'Missing input: BASE size value is required for formula evaluation.' };
  }

  // Reject any forbidden characters up front (only uppercase/lowercase identifiers, digits, operators, parens, whitespace, decimal point)
  if (/[^A-Za-z0-9_+\-*/().\s]/.test(trimmed)) {
    return {
      ok: false,
      error: `Unsupported symbols in formula "${expression}". Only arithmetic operators (+, -, *, /), parentheses, numbers, and valid variables are allowed.`,
    };
  }

  let missingInputError: string | null = null;
  let unknownVariableError: string | null = null;

  const tokenized = trimmed.replace(/\b([A-Za-z][A-Za-z0-9_]*)\b/g, (identifier) => {
    const norm = identifier.toUpperCase();
    if (norm === 'BASE') {
      return `(${context.BASE})`;
    }
    if (norm === 'INDEX') {
      return `(${context.INDEX})`;
    }
    if (norm === 'ABS_INDEX') {
      return `(${context.ABS_INDEX ?? Math.abs(context.INDEX)})`;
    }
    if (norm === 'STEP') {
      if (context.STEP === null || !Number.isFinite(context.STEP)) {
        missingInputError = 'Enter a step for this measurement.';
        return '(0)';
      }
      return `(${context.STEP})`;
    }

    if (context.POM_VARS && Object.hasOwn(context.POM_VARS, norm)) {
      const refVal = context.POM_VARS[norm];
      if (refVal === null || refVal === undefined || !Number.isFinite(refVal)) {
        missingInputError = `Enter or calculate a value for ${identifier}.`;
        return '(0)';
      }
      return `(${refVal})`;
    }

    unknownVariableError = `Invalid characters or unknown variable "${identifier}" in formula "${expression}". Allowed variables: BASE, INDEX, ABS_INDEX, STEP, or normalized POM codes.`;
    return identifier;
  });

  if (unknownVariableError) {
    return { ok: false, error: unknownVariableError };
  }
  if (missingInputError) {
    return { ok: false, error: missingInputError };
  }

  if (/[^0-9+\-*/().\s]/.test(tokenized)) {
    return {
      ok: false,
      error: `Invalid characters or unknown variables in formula "${expression}". Allowed variables: BASE, INDEX, STEP.`,
    };
  }

  try {
    const result = parseArithmeticExpression(tokenized);
    if (!Number.isFinite(result)) {
      return {
        ok: false,
        error: 'Formula evaluated to a non-finite number (e.g., division by zero).',
      };
    }
    if (Math.abs(result) > MAX_DIMENSION_MAGNITUDE) {
      return {
        ok: false,
        error: `Precision overflow: formula result (${result}) exceeds maximum allowed dimension (${MAX_DIMENSION_MAGNITUDE}).`,
      };
    }
    const rounded = fromScaledInt(toScaledInt(result), precisionDecimals);
    if (context.allowNegativeResult === false && rounded < 0) {
      return {
        ok: false,
        error: `Formula evaluated to negative value (${rounded}), which is prohibited for this Point of Measure.`,
      };
    }
    return { ok: true, value: rounded };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse grading formula.',
    };
  }
}

function parseArithmeticExpression(input: string): number {
  let pos = 0;
  const str = input.replace(/\s+/g, '');

  function parseExpression(): number {
    let left = parseTerm();
    while (pos < str.length && (str[pos] === '+' || str[pos] === '-')) {
      const op = str[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < str.length && (str[pos] === '*' || str[pos] === '/')) {
      const op = str[pos++];
      const right = parseFactor();
      if (op === '/' && right === 0) {
        throw new Error('Division by zero in grading formula.');
      }
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }

  function parseFactor(): number {
    if (str[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (str[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (str[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (str[pos] !== ')') {
        throw new Error('Mismatched parentheses in grading formula.');
      }
      pos++;
      return val;
    }
    const start = pos;
    while (pos < str.length && /[0-9.]/.test(str[pos])) {
      pos++;
    }
    if (start === pos) {
      throw new Error(`Unexpected token at position ${pos} in formula.`);
    }
    const rawNum = str.slice(start, pos);
    if ((rawNum.match(/\./g) ?? []).length > 1) {
      throw new Error(`Invalid number "${rawNum}" in formula.`);
    }
    const num = Number(rawNum);
    if (Number.isNaN(num)) {
      throw new Error(`Invalid number "${rawNum}" in formula.`);
    }
    return num;
  }

  const finalValue = parseExpression();
  if (pos < str.length) {
    throw new Error(`Unexpected trailing characters "${str.slice(pos)}" in formula.`);
  }
  return finalValue;
}

export interface RecalculatePomGradingOptions {
  forceOverwriteManualOverrides?: boolean;
  pomVariablesBySize?: Record<string, Record<string, number | null>>;
  formulaError?: string;
  onIssue?: (sizeCode: string, message: string) => void;
}

export function isSizeMeasurementOverride(pom: PointOfMeasure, sizeCode: string): boolean {
  const cell = Object.hasOwn(pom.gradedValues, sizeCode) ? pom.gradedValues[sizeCode] : undefined;
  return (
    pom.manualSizeOverrides?.[sizeCode] ??
    Boolean(
      pom.gradingMethod !== 'manual' &&
        pom.gradingMethod !== 'not_applicable' &&
        cell?.value != null &&
        cell.origin === 'reference_derived' &&
        cell.importProvenance,
    )
  );
}

/**
 * Recalculates graded size values for a Point of Measure when `gradingMethod` is
 * `'incremental'`, `'asymmetric_per_size'`, or `'formula'`, preserving calculation
 * provenance metadata and protecting explicit manual overrides unless `forceOverwriteManualOverrides` is true.
 */
export function recalculatePomGrading(
  pom: PointOfMeasure,
  sizes: SizeEntry[],
  actorId: string,
  revisionNumber: number,
  nowIso = new Date().toISOString(),
  options: RecalculatePomGradingOptions = {},
): PointOfMeasure {
  const orderedSizes = [...sizes].filter((s) => s.applicable !== false).sort((a, b) => a.sortOrder - b.sortOrder);
  const baseIndex = orderedSizes.findIndex((s) => s.isBaseSize);
  if (baseIndex === -1) return pom;
  const baseVal = pom.baseSizeValue.value;
  const baseSizeCode = orderedSizes[baseIndex].code;
  const updatedGraded: Record<string, TraceableNumber> = { ...pom.gradedValues };
  const updatedManualOverrides: Record<string, boolean> = { ...(pom.manualSizeOverrides ?? {}) };

  // Base size always mirrors baseSizeValue with user_supplied/verified origin
  updatedGraded[baseSizeCode] = pom.baseSizeValue;

  if (pom.gradingMethod === 'manual' || pom.gradingMethod === 'not_applicable') {
    return {
      ...pom,
      gradedValues: updatedGraded,
    };
  }

  // Helper to apply a calculated value to a size code while respecting manual override locks and verification invalidation
  const applyCalculatedSizeValue = (
    sizeCode: string,
    calculatedVal: number | null,
    calcMeta?: TraceableNumber['calculationMeta'],
  ) => {
    const isManualOverride = isSizeMeasurementOverride(pom, sizeCode);
    if (isManualOverride && !options.forceOverwriteManualOverrides) {
      // Preserve explicit manual override (Prompt 05 §6)
      return;
    }
    const prevGraded = pom.gradedValues[sizeCode];
    if (calculatedVal === null && (isManualOverride || prevGraded?.origin !== 'calculated')) return;
    if (isManualOverride) updatedManualOverrides[sizeCode] = false;
    if (
      !isManualOverride &&
      prevGraded?.value === calculatedVal &&
      prevGraded.origin === 'calculated' &&
      prevGraded.calculationMeta?.method === calcMeta?.method &&
      prevGraded.calculationMeta?.formulaExpression === calcMeta?.formulaExpression &&
      JSON.stringify(prevGraded.calculationMeta?.inputs) === JSON.stringify(calcMeta?.inputs)
    )
      return;
    const wasVerifiedAndChanged =
      prevGraded && prevGraded.verificationStatus !== 'unverified' && prevGraded.value !== calculatedVal;

    updatedGraded[sizeCode] = {
      value: calculatedVal,
      origin: calculatedVal === null ? 'missing' : 'calculated',
      verificationStatus:
        prevGraded && prevGraded.value === calculatedVal ? prevGraded.verificationStatus : 'unverified',
      verifiedBy: prevGraded && prevGraded.value === calculatedVal ? prevGraded.verifiedBy : undefined,
      verifiedAt: prevGraded && prevGraded.value === calculatedVal ? prevGraded.verifiedAt : undefined,
      sourceNote: wasVerifiedAndChanged
        ? `Prior ${prevGraded.verificationStatus} status invalidated by grading recalculation`
        : prevGraded?.sourceNote,
      verificationMeta:
        wasVerifiedAndChanged && prevGraded.verificationMeta
          ? {
              ...prevGraded.verificationMeta,
              isFactoryApproved: false,
              invalidatedAt: nowIso,
              invalidatedBy: actorId,
              invalidationReason:
                calculatedVal === null
                  ? 'The previous value could no longer be calculated.'
                  : `Graded value changed from ${prevGraded.value} to ${calculatedVal}`,
            }
          : prevGraded?.verificationMeta,
      calculationMeta: calcMeta,
      updatedAt: nowIso,
      updatedBy: actorId,
    };
  };

  const markIssue = (sizeCode: string, message: string) => {
    if (isSizeMeasurementOverride(pom, sizeCode) && !options.forceOverwriteManualOverrides) return;
    options.onIssue?.(sizeCode, message);
    applyCalculatedSizeValue(sizeCode, null);
  };

  if (baseVal === null || isInvalidDimension(pom, baseVal) || Math.abs(baseVal) > MAX_DIMENSION_MAGNITUDE) {
    for (const size of orderedSizes) {
      if (!size.isBaseSize) markIssue(size.code, 'Enter a valid base size measurement.');
    }
    return { ...pom, gradedValues: updatedGraded, manualSizeOverrides: updatedManualOverrides };
  }

  if (pom.gradingMethod === 'asymmetric_per_size') {
    for (const direction of [-1, 1]) {
      let lastValue: number | null = baseVal;
      for (let i = baseIndex + direction; i >= 0 && i < orderedSizes.length; i += direction) {
        const size = orderedSizes[i];
        const customStep = pom.perSizeStepIncrements?.[size.code];
        const step = customStep ?? (pom.stepIncrement === null ? null : direction * pom.stepIncrement);
        if (lastValue === null || step === null) {
          markIssue(size.code, 'Enter a step for this size and any size between it and the base.');
          lastValue = null;
          continue;
        }
        if (Math.abs(step) > MAX_DIMENSION_MAGNITUDE) {
          markIssue(size.code, 'Check the size step. The number is too large to calculate.');
          lastValue = null;
          continue;
        }
        const result = safeAddDimensions(lastValue, step, 4);
        if (isInvalidDimension(pom, result) || Math.abs(result) > MAX_DIMENSION_MAGNITUDE) {
          markIssue(size.code, 'Check the size step. The result is outside the allowed range.');
          lastValue = null;
          continue;
        }
        lastValue = result;
        applyCalculatedSizeValue(size.code, result, {
          method: 'asymmetric_per_size',
          ruleVersion: '1.0.0',
          inputs: { BASE: baseVal, SIZE_STEP_DELTA: step, INDEX: i - baseIndex },
          sourceRevision: revisionNumber,
          calculatedAt: nowIso,
        });
      }
    }
    return { ...pom, gradedValues: updatedGraded, manualSizeOverrides: updatedManualOverrides };
  }

  for (let i = 0; i < orderedSizes.length; i++) {
    const size = orderedSizes[i];
    if (i === baseIndex) continue;

    const stepIndex = i - baseIndex;

    if (pom.gradingMethod === 'incremental') {
      if (pom.stepIncrement === null) {
        markIssue(size.code, 'Enter a step for this measurement.');
        continue;
      }
      const scaledStep = pom.stepIncrement * stepIndex;
      if (Math.abs(scaledStep) > MAX_DIMENSION_MAGNITUDE) {
        markIssue(size.code, 'Check the size step. The number is too large to calculate.');
        continue;
      }
      const calculatedVal = safeAddDimensions(baseVal, scaledStep, 4);
      if (isInvalidDimension(pom, calculatedVal) || Math.abs(calculatedVal) > MAX_DIMENSION_MAGNITUDE) {
        markIssue(size.code, 'Check the size step. The result is outside the allowed range.');
        continue;
      }
      applyCalculatedSizeValue(size.code, calculatedVal, {
        method: 'incremental_step',
        ruleVersion: '1.0.0',
        inputs: {
          BASE: baseVal,
          STEP: pom.stepIncrement,
          INDEX: stepIndex,
        },
        sourceRevision: revisionNumber,
        calculatedAt: nowIso,
      });
    } else if (pom.gradingMethod === 'formula') {
      if (options.formulaError) {
        markIssue(size.code, options.formulaError);
        continue;
      }
      const formulaUnit = pom.gradingFormulaUnit ?? pom.unit;
      const convertInput = (value: number | null) =>
        value === null || Math.abs(value) > MAX_DIMENSION_MAGNITUDE
          ? null
          : convertDimensionUnit(value, pom.unit, formulaUnit);
      const formulaBase = convertInput(baseVal);
      const formulaStep = convertInput(pom.stepIncrement);
      const sizePomVars = options.pomVariablesBySize?.[size.code];
      const evalResult = evaluateGradingFormula(
        pom.gradingFormula ?? '',
        {
          BASE: formulaBase,
          INDEX: stepIndex,
          ABS_INDEX: Math.abs(stepIndex),
          STEP: formulaStep,
          POM_VARS: sizePomVars,
          allowNegativeResult: pom.allowNegativeValues ?? false,
        },
        4,
      );
      if (!evalResult.ok) {
        markIssue(size.code, evalResult.error);
        continue;
      }
      const calculated = convertDimensionUnit(evalResult.value, formulaUnit, pom.unit);
      if (isInvalidDimension(pom, calculated) || Math.abs(calculated) > MAX_DIMENSION_MAGNITUDE) {
        markIssue(size.code, 'Check the formula. The result is outside the allowed range.');
        continue;
      }
      applyCalculatedSizeValue(size.code, calculated, {
        method: 'formula',
        ruleVersion: '1.0.0',
        formulaExpression: pom.gradingFormula,
        inputs: {
          ...Object.fromEntries(Object.entries(sizePomVars ?? {}).filter(([, value]) => value !== null)),
          BASE: formulaBase ?? baseVal,
          INDEX: stepIndex,
          ...(formulaStep === null ? {} : { STEP: formulaStep }),
          UNIT: formulaUnit,
        },
        sourceRevision: revisionNumber,
        calculatedAt: nowIso,
      });
    }
  }

  return {
    ...pom,
    gradedValues: updatedGraded,
    manualSizeOverrides: updatedManualOverrides,
  };
}

/**
 * Recalculates all POMs in a project in dependency order (resolving cross-POM formula references)
 * while skipping any POMs participating in a circular dependency.
 */
export function recalculateAllProjectPoms(
  poms: PointOfMeasure[],
  sizes: SizeEntry[],
  actorId: string,
  revisionNumber: number,
  nowIso = new Date().toISOString(),
  forceOverwriteManualOverrides = false,
): {
  poms: PointOfMeasure[];
  circularCycles: ReturnType<typeof detectPomFormulaCircularDependencies>;
  issues: Map<string, Map<string, string>>;
} {
  const circularCycles = detectPomFormulaCircularDependencies(poms);
  const cyclesById = new Map(circularCycles.map((cycle) => [cycle.pomId, cycle]));
  const rowsByCode = new Map<string, PointOfMeasure | null>();
  for (const pom of poms) {
    const code = normalizePomFormulaToken(pom.pomCode);
    rowsByCode.set(code, rowsByCode.has(code) ? null : pom);
  }

  const calculatedById = new Map<string, PointOfMeasure>();
  const issues = new Map<string, Map<string, string>>();
  const calculate = (pom: PointOfMeasure): PointOfMeasure => {
    const cached = calculatedById.get(pom.id);
    if (cached) return cached;
    const cycle = cyclesById.get(pom.id);
    const rowIssues = new Map<string, string>();
    const formulaUnit = pom.gradingFormulaUnit ?? pom.unit;
    const pomVariablesBySize: Record<string, Record<string, number | null>> = {};
    let formulaError = cycle && `Break the loop between measurements: ${cycle.cyclePath.join(' → ')}.`;
    if (!formulaError && pom.gradingMethod === 'formula' && pom.gradingFormula) {
      for (const token of extractReferencedPomTokens(pom.gradingFormula)) {
        const dependency = rowsByCode.get(token);
        if (dependency === null) {
          formulaError = `More than one measurement uses the code ${token}. Give each one a unique code.`;
          break;
        }
        if (!dependency) continue;
        const row = calculate(dependency);
        for (const size of sizes) {
          const cell = size.isBaseSize ? row.baseSizeValue : row.gradedValues[size.code];
          const value = cell?.value ?? null;
          pomVariablesBySize[size.code] ??= {};
          const references = pomVariablesBySize[size.code];
          references[token] =
            value === null ||
            isInvalidDimension(row, value) ||
            Math.abs(value) > MAX_DIMENSION_MAGNITUDE ||
            issues.get(row.id)?.has(size.code)
              ? null
              : convertDimensionUnit(value, row.unit, formulaUnit);
        }
      }
    }
    const result = recalculatePomGrading(pom, sizes, actorId, revisionNumber, nowIso, {
      forceOverwriteManualOverrides,
      pomVariablesBySize,
      formulaError,
      onIssue: (size, message) => rowIssues.set(size, message),
    });
    if (rowIssues.size) issues.set(pom.id, rowIssues);
    calculatedById.set(pom.id, result);
    return result;
  };

  return { poms: poms.map(calculate), circularCycles, issues };
}

export function findOutdatedCalculatedSizes(
  pom: PointOfMeasure,
  recalculated: PointOfMeasure,
  sizes: SizeEntry[],
): string[] {
  return sizes
    .filter((size) => {
      if (size.isBaseSize || size.applicable === false) return false;
      const cell = pom.gradedValues[size.code];
      return (
        cell?.origin === 'calculated' &&
        cell.value !== null &&
        cell.value !== recalculated.gradedValues[size.code]?.value
      );
    })
    .map((size) => size.code);
}

export function planBaseSizeChange(
  project: TechPackProject,
  nextSizeId: string,
  actorId: string,
  nowIso = new Date().toISOString(),
) {
  const sizes = project.sizeSystem.sizes
    .filter((size) => size.applicable !== false)
    .sort((first, second) => first.sortOrder - second.sortOrder);
  const previousIndex = sizes.findIndex((size) => size.isBaseSize);
  const nextIndex = sizes.findIndex((size) => size.id === nextSizeId);
  if (nextIndex < 0 || nextIndex === previousIndex) return null;
  const previousSize = sizes[previousIndex];
  const nextSize = sizes[nextIndex];
  const nextSizes = project.sizeSystem.sizes.map((size) => ({ ...size, isBaseSize: size.id === nextSize.id }));
  const sourcePoms = project.pointsOfMeasure.map((pom) => {
    if (pom.gradingMethod === 'manual' || pom.gradingMethod === 'not_applicable') return pom;
    const manualSizeOverrides = { ...pom.manualSizeOverrides };
    for (const size of sizes) {
      const cell = pom.gradedValues[size.code];
      if (cell?.value != null && (cell.origin !== 'calculated' || cell.verifiedAt)) {
        manualSizeOverrides[size.code] = true;
      }
    }
    return { ...pom, manualSizeOverrides };
  });
  const oldGrades = recalculateAllProjectPoms(sourcePoms, sizes, actorId, project.revisionNumber, nowIso).poms;
  const nextPoms = sourcePoms.map((pom, index): PointOfMeasure => {
    const gradedValues = { ...pom.gradedValues };
    if (previousSize) gradedValues[previousSize.code] = pom.baseSizeValue;
    const recordedBase = gradedValues[nextSize.code];
    const baseSizeValue =
      recordedBase?.value != null && recordedBase.origin !== 'calculated'
        ? recordedBase
        : (oldGrades[index].gradedValues[nextSize.code] ?? createMissingTraceableNumber(actorId, nowIso));

    const manualSizeOverrides = { ...pom.manualSizeOverrides };
    if (
      previousSize &&
      pom.baseSizeValue.value !== null &&
      pom.gradingMethod !== 'manual' &&
      pom.gradingMethod !== 'not_applicable'
    ) {
      manualSizeOverrides[previousSize.code] = true;
    }
    // The base field is authoritative for this size until a different base is chosen.
    delete manualSizeOverrides[nextSize.code];

    let perSizeStepIncrements = pom.perSizeStepIncrements;
    if (pom.gradingMethod === 'asymmetric_per_size' && perSizeStepIncrements && previousSize) {
      const reversedSteps = { ...perSizeStepIncrements };
      const start = Math.min(previousIndex, nextIndex);
      const end = Math.max(previousIndex, nextIndex);
      for (let i = start; i <= end; i++) delete reversedSteps[sizes[i].code];
      const movingUp = nextIndex > previousIndex;
      for (let i = start; i < end; i++) {
        const oldDestination = sizes[movingUp ? i + 1 : i].code;
        const newDestination = sizes[movingUp ? i : i + 1].code;
        const step = perSizeStepIncrements[oldDestination];
        if (step !== undefined) reversedSteps[newDestination] = -step;
      }
      perSizeStepIncrements = reversedSteps;
    }
    return { ...pom, baseSizeValue, gradedValues, manualSizeOverrides, perSizeStepIncrements };
  });

  const { poms: recalculated } = recalculateAllProjectPoms(
    nextPoms,
    nextSizes,
    actorId,
    project.revisionNumber,
    nowIso,
  );
  const changes = recalculated.flatMap((pom, index) => {
    const original = project.pointsOfMeasure[index];
    return sizes.flatMap((size) => {
      const before = (size.isBaseSize ? original.baseSizeValue : original.gradedValues[size.code])?.value ?? null;
      const after = pom.gradedValues[size.code]?.value ?? null;
      return before === after
        ? []
        : [{ pomId: pom.id, name: pom.name, size: size.code, unit: pom.unit, before, after }];
    });
  });
  return {
    previousSize,
    nextSize,
    missing: recalculated.filter((pom) => pom.baseSizeValue.value === null).length,
    changes,
    draft: {
      ...project,
      sizeSystem: { ...project.sizeSystem, sizes: nextSizes },
      pointsOfMeasure: recalculated,
      updatedAt: nowIso,
    },
  };
}

export function convertTraceableDimension(
  measurement: TraceableNumber,
  fromUnit: MeasurementUnit,
  toUnit: MeasurementUnit,
  actorId: string,
  revisionNumber: number,
  nowIso: string,
): TraceableNumber {
  if (fromUnit === toUnit || measurement.value === null) return measurement;
  return {
    ...measurement,
    value: convertDimensionUnit(measurement.value, fromUnit, toUnit),
    calculationMeta: {
      method: 'unit_conversion',
      ruleVersion: '1.0.0',
      inputs: { FROM_UNIT: fromUnit, TO_UNIT: toUnit, ORIGINAL_VALUE: measurement.value },
      sourceRevision: revisionNumber,
      calculatedAt: nowIso,
    },
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

/**
 * Converts a PointOfMeasure (baseSizeValue, tolerances, stepIncrement, perSizeStepIncrements, and gradedValues)
 * to a new MeasurementUnit using exact 1 in = 25.4 mm fixed-point math while preserving provenance (Prompt 05 §§5.4 & 6).
 */
export function convertPomUnit(
  pom: PointOfMeasure,
  targetUnit: MeasurementUnit,
  actorId: string,
  revisionNumber: number,
  nowIso = new Date().toISOString(),
): PointOfMeasure {
  if (pom.unit === targetUnit) return pom;
  const fromUnit = pom.unit;
  const convertTraceable = (tn: TraceableNumber) =>
    convertTraceableDimension(tn, fromUnit, targetUnit, actorId, revisionNumber, nowIso);

  const nextGraded: Record<string, TraceableNumber> = {};
  for (const [sizeCode, cell] of Object.entries(pom.gradedValues)) {
    nextGraded[sizeCode] = convertTraceable(cell);
  }

  const nextPerSizeSteps: Record<string, number> = {};
  for (const [sizeCode, stepVal] of Object.entries(pom.perSizeStepIncrements ?? {})) {
    nextPerSizeSteps[sizeCode] = convertDimensionUnit(stepVal, fromUnit, targetUnit);
  }

  return {
    ...pom,
    unit: targetUnit,
    gradingFormulaUnit: pom.gradingFormulaUnit ?? (pom.gradingFormula ? fromUnit : undefined),
    baseSizeValue: convertTraceable(pom.baseSizeValue),
    toleranceMinus: convertTraceable(pom.toleranceMinus),
    tolerancePlus: convertTraceable(pom.tolerancePlus),
    stepIncrement: pom.stepIncrement !== null ? convertDimensionUnit(pom.stepIncrement, fromUnit, targetUnit) : null,
    perSizeStepIncrements: pom.perSizeStepIncrements && nextPerSizeSteps,
    gradedValues: nextGraded,
  };
}
