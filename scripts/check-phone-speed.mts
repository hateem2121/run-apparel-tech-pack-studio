/**
 * Phone speed check (Plan 2, Task 1): Lighthouse on a production copy of the
 * studio, built and run in a scratch folder, never touching .data/storage or
 * the project's dist/.
 *
 *   npm run check:speed                      # print the medians
 *   npm run check:speed -- --editor-min 90 --home-min 95   # also fail below these
 *   npm run check:speed -- --keep            # leave the scratch folder for a look
 *
 * Steps: build → start a production copy on a free port with a one-time setup
 * secret → create a first administrator and one hoodie pack through the API →
 * Lighthouse 13.7.0 (mobile, simulated throttling) three times on the Projects
 * home and on the editor → print the median of each → stop and clean up.
 * Lighthouse runs through npx and is not a project dependency.
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const LIGHTHOUSE = 'lighthouse@13.7.0';
const RUNS = 3;
const root = process.cwd();
const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? Number(args[index + 1]) : undefined;
};
const keep = args.includes('--keep');
const editorMin = flag('--editor-min');
const homeMin = flag('--home-min');

type Run = { performance: number; accessibility: number; lcpMs: number; lcpElement: string };

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function waitFor(url: string, ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`The studio did not answer at ${url} within ${ms / 1000} s.`);
}

function lighthouse(url: string, cookie: string, out: string): Run {
  const result = spawnSync(
    'npx',
    [
      '-y',
      LIGHTHOUSE,
      url,
      '--quiet',
      '--only-categories=performance,accessibility',
      `--extra-headers=${JSON.stringify({ Cookie: cookie })}`,
      '--chrome-flags=--headless=new',
      '--output=json',
      `--output-path=${out}`,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' },
  );
  if (result.status !== 0 || !fs.existsSync(out)) throw new Error(`Lighthouse failed: ${result.stderr?.slice(-400)}`);
  const report = JSON.parse(fs.readFileSync(out, 'utf8'));
  const breakdown = JSON.stringify(report.audits['lcp-breakdown-insight']?.details ?? {});
  return {
    performance: Math.round(report.categories.performance.score * 100),
    accessibility: Math.round(report.categories.accessibility.score * 100),
    lcpMs: Math.round(report.audits['largest-contentful-paint'].numericValue),
    lcpElement: breakdown.match(/"nodeLabel":"([^"]{0,60})/)?.[1] ?? '(not given)',
  };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'techpack-speed-'));
let server: ChildProcess | undefined;
try {
  console.log(`Building into ${work} …`);
  const build = spawnSync('npx', ['vite', 'build', '--outDir', path.join(work, 'dist'), '--emptyOutDir'], {
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: ['ignore', 'ignore', 'pipe'],
    encoding: 'utf8',
  });
  if (build.status !== 0) throw new Error(`The build failed: ${build.stderr?.slice(-400)}`);
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(work, 'node_modules'));

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const secret = randomBytes(32).toString('base64');
  server = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'server.ts')], {
    cwd: work,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      TECHPACK_DATA_DIR: path.join(work, 'data'),
      ADMIN_BOOTSTRAP_TOKEN: secret,
      TECHPACK_AUTO_BACKUP: 'off',
    },
    stdio: ['ignore', fs.openSync(path.join(work, 'server.log'), 'a'), fs.openSync(path.join(work, 'server.log'), 'a')],
  });
  await waitFor(`${base}/`, 60_000);

  const bootstrap = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bootstrapSecret: secret,
      email: 'speed-check@example.test',
      displayName: 'Speed Check',
      password: `Speed-${randomBytes(12).toString('hex')}-check!`,
    }),
  });
  if (!bootstrap.ok)
    throw new Error(`Creating the first administrator failed: ${bootstrap.status} ${await bootstrap.text()}`);
  const session = bootstrap.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('run_tp_session='));
  const { csrfToken } = (await bootstrap.json()) as { csrfToken?: string };
  if (!session || !csrfToken) throw new Error('The studio did not return a session and a CSRF token.');

  const created = await fetch(`${base}/api/v1/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Cookie: session, 'x-csrf-token': csrfToken },
    body: JSON.stringify({ styleCode: 'SPEED-01', styleName: 'Speed check hoodie', categoryId: 'hoodies_sweatshirts' }),
  });
  if (created.status !== 201) throw new Error(`Creating the pack failed: ${created.status} ${await created.text()}`);
  const { project } = (await created.json()) as { project: { id: string } };

  const pages = {
    home: `${base}/`,
    editor: `${base}/?view=specification&project=${encodeURIComponent(project.id)}`,
  };
  const results: Record<string, Run[]> = {};
  for (const [name, url] of Object.entries(pages)) {
    results[name] = [];
    for (let run = 1; run <= RUNS; run++) {
      results[name].push(lighthouse(url, session, path.join(work, `lighthouse-${name}-${run}.json`)));
    }
  }

  let failed = false;
  console.log(`\n${LIGHTHOUSE}, phone (mobile, simulated throttling), median of ${RUNS}:`);
  for (const [name, runs] of Object.entries(results)) {
    const performance = median(runs.map((r) => r.performance));
    const accessibility = median(runs.map((r) => r.accessibility));
    const lcp = median(runs.map((r) => r.lcpMs));
    console.log(
      `  ${name.padEnd(7)} speed ${String(performance).padStart(3)}  accessibility ${String(accessibility).padStart(3)}  largest paint ${(lcp / 1000).toFixed(2)} s  (${runs[0].lcpElement})  runs: ${runs.map((r) => r.performance).join(', ')}`,
    );
    const min = name === 'editor' ? editorMin : homeMin;
    if (min !== undefined && performance < min) {
      console.log(`  ${name} speed ${performance} is below ${min}.`);
      failed = true;
    }
    if ((editorMin !== undefined || homeMin !== undefined) && accessibility < 100) {
      console.log(`  ${name} accessibility ${accessibility} is below 100.`);
      failed = true;
    }
  }
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (server && server.exitCode === null) {
    const runningServer = server;
    runningServer.kill('SIGTERM');
    await new Promise((resolve) => {
      runningServer.once('exit', resolve);
      setTimeout(resolve, 10_000);
    });
  }
  if (keep) console.log(`Scratch folder kept: ${work}`);
  else fs.rmSync(work, { recursive: true, force: true });
}
