import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Fast parallel Playwright runner (`npm run test:e2e:fast`):
 * - Uses up to 6 parallel workers on multi-core Macs (configurable via STUDIO_E2E_WORKERS).
 * - Turns off trace recording on clean passes (STUDIO_E2E_FAST=1) to cut ~35% per-test overhead.
 * - Isolates the 3 serial/timing-sensitive specs (`baseline`, `new-pack`, `speed`) into a quick
 *   1-worker tail pass so keystroke latency (<100ms) and shared list assertions stay rock-solid.
 * - Passing explicit spec files or flags (`npm run test:e2e:fast -- e2e/final-gate.spec.ts`)
 *   forwards them directly to Playwright in fast parallel mode.
 */

const SERIAL_SPECS = new Set([
  'e2e/baseline.spec.ts',
  'e2e/new-pack.spec.ts',
  'e2e/speed.spec.ts',
]);

const requestedWorkers = Number.parseInt(process.env.STUDIO_E2E_WORKERS ?? '', 10);
const parallelWorkers =
  Number.isFinite(requestedWorkers) && requestedWorkers >= 1
    ? requestedWorkers
    : Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2) || 1));

const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const extraArgs = process.argv.slice(2);
const hasExplicitSpecs = extraArgs.some(arg => !arg.startsWith('-'));

function runPlaywright(args, workers) {
  const result = spawnSync(npxBin, ['playwright', 'test', ...args], {
    stdio: 'inherit',
    env: {
      ...process.env,
      STUDIO_E2E_FAST: '1',
      STUDIO_E2E_WORKERS: String(workers),
    },
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const startedAt = Date.now();

if (hasExplicitSpecs) {
  process.exitCode = runPlaywright(extraArgs, parallelWorkers);
} else {
  const allSpecs = readdirSync('e2e')
    .filter(file => file.endsWith('.spec.ts'))
    .sort()
    .map(file => path.posix.join('e2e', file));

  const parallelSpecs = allSpecs.filter(spec => !SERIAL_SPECS.has(spec));
  const serialSpecs = allSpecs.filter(spec => SERIAL_SPECS.has(spec));

  console.log(
    `\n[test:e2e:fast] Phase 1: ${parallelSpecs.length} parallel-safe specs (${parallelWorkers} workers, tracing off)...\n`,
  );
  const parallelStatus = runPlaywright([...parallelSpecs, ...extraArgs], parallelWorkers);
  if (parallelStatus !== 0) {
    process.exitCode = parallelStatus;
  } else if (serialSpecs.length > 0) {
    console.log(
      `\n[test:e2e:fast] Phase 2: ${serialSpecs.length} serial/timing specs (1 worker, tracing off)...\n`,
    );
    process.exitCode = runPlaywright([...serialSpecs, ...extraArgs], 1);
  } else {
    process.exitCode = 0;
  }
}

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`\n[test:e2e:fast] Finished in ${elapsedSec}s (exit ${process.exitCode ?? 0}).`);
