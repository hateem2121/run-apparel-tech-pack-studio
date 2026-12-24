import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Shared Playwright E2E spec partition manifest.
 *
 * Single source of truth consumed by both `scripts/test-e2e-fast.mjs` and
 * `.github/workflows/e2e.yml`. Specs in `SERIAL_SPECS` require 1-worker
 * isolation because they measure strict paint/latency budgets (<100ms) or
 * mutate shared studio/auth database state across ordered tests.
 */
export const SERIAL_SPECS = Object.freeze([
  'e2e/account.spec.ts',
  'e2e/baseline.spec.ts',
  'e2e/editor-style.spec.ts',
  'e2e/gate-3.spec.ts',
  'e2e/measurements-expert.spec.ts',
  'e2e/measurements-simple.spec.ts',
  'e2e/new-pack.spec.ts',
  'e2e/speed.spec.ts',
  'e2e/template-studio-a11y.spec.ts',
]);

const SERIAL_SPEC_SET = new Set(SERIAL_SPECS);

/**
 * Deterministically partition all `e2e/*.spec.ts` files into parallel-safe
 * and serial spec lists.
 */
export function getE2eSpecManifest(e2eDir = 'e2e') {
  const allSpecs = readdirSync(e2eDir)
    .filter((file) => file.endsWith('.spec.ts'))
    .sort()
    .map((file) => path.posix.join(e2eDir, file));

  const allSpecSet = new Set(allSpecs);
  const missingSerialSpecs = SERIAL_SPECS.filter((spec) => !allSpecSet.has(spec));
  if (missingSerialSpecs.length > 0) {
    throw new Error(`SERIAL_SPECS references missing E2E spec(s): ${missingSerialSpecs.join(', ')}`);
  }

  const parallelSpecs = allSpecs.filter((spec) => !SERIAL_SPEC_SET.has(spec));
  const serialSpecs = allSpecs.filter((spec) => SERIAL_SPEC_SET.has(spec));

  return { allSpecs, parallelSpecs, serialSpecs };
}

function runCli() {
  const mode = process.argv[2];
  const { parallelSpecs, serialSpecs } = getE2eSpecManifest();

  if (mode === '--parallel' || mode === 'parallel') {
    for (const spec of parallelSpecs) console.log(spec);
    return;
  }
  if (mode === '--serial' || mode === 'serial') {
    for (const spec of serialSpecs) console.log(spec);
    return;
  }

  console.error('Usage: node scripts/e2e-spec-manifest.mjs <--parallel|--serial>');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli();
}
