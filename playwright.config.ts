import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

// End-to-end checks run against a throwaway studio, never the real data in
// `.data/storage`. Playwright loads this file in the runner and again in each
// worker; the env var keeps one data folder for the whole run.
const DATA_PREFIX = 'techpack-e2e-';

// Each run leaves its studio's folder behind (about 11 MB, mostly automatic
// backups). Playwright's teardown hooks run before it stops the web server,
// so old folders are cleared here, when the next run starts: only folders
// with no `studio.lock` (the studio deletes it when it exits) that nothing
// has touched for 10 minutes.
function removeOldDataFolders(): void {
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (!name.startsWith(DATA_PREFIX)) continue;
    const dir = path.join(os.tmpdir(), name);
    try {
      const stopped = !fs.existsSync(path.join(dir, 'studio.lock'));
      const idle = Date.now() - fs.statSync(dir).mtimeMs > 10 * 60_000;
      if (stopped && idle) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Gone already, or not ours to read; leave it.
    }
  }
}

if (!process.env.STUDIO_E2E_DATA_DIR) {
  removeOldDataFolders();
  process.env.STUDIO_E2E_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), DATA_PREFIX));
}
// The second studio's own throwaway folder (sample accounts off), never .data/storage.
if (!process.env.STUDIO_E2E_AUTH_DATA_DIR) {
  process.env.STUDIO_E2E_AUTH_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), DATA_PREFIX));
}

const PORT = 3996;
/** The studio with sample accounts off (e2e/account.spec.ts). */
const AUTH_PORT = 3997;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const AUTH_BASE_URL = `http://127.0.0.1:${AUTH_PORT}`;

const isCI = !!process.env.CI;
const parsedWorkers = Number.parseInt(process.env.STUDIO_E2E_WORKERS ?? '', 10);
const workers = Number.isFinite(parsedWorkers) && parsedWorkers >= 1 ? parsedWorkers : 1;
const parsedRetries = Number.parseInt(process.env.STUDIO_E2E_RETRIES ?? '', 10);
const retries = Number.isFinite(parsedRetries) && parsedRetries >= 0 ? parsedRetries : isCI ? 1 : 0;
const fastMode = process.env.STUDIO_E2E_FAST === '1';
const configuredTrace = process.env.STUDIO_E2E_TRACE?.trim() as
  | 'off'
  | 'on'
  | 'retain-on-failure'
  | 'on-first-retry'
  | undefined;
const traceMode = configuredTrace || (isCI ? 'on-first-retry' : fastMode ? 'off' : 'retain-on-failure');

const configuredChannel = process.env.STUDIO_E2E_CHANNEL?.trim() || undefined;
const hasBundledChromium = (() => {
  try {
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();
const hasMacChrome = process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app');
const browserChannel = configuredChannel ?? (!hasBundledChromium && hasMacChrome ? 'chrome' : undefined);

export default defineConfig({
  testDir: './e2e',
  // Default 1 worker (safe for shared baseline/timing specs); `npm run test:e2e:fast`
  // sets STUDIO_E2E_WORKERS for parallel-safe specs and runs the serial specs from
  // `scripts/e2e-spec-manifest.mjs` with 1 worker afterward.
  workers,
  fullyParallel: false,
  forbidOnly: isCI,
  retries,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    reducedMotion: 'reduce',
    trace: traceMode,
    ...(browserChannel ? { channel: browserChannel } : {}),
  },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'phone', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 } },
  ],
  webServer: [
    {
      command: 'node --import tsx server.ts',
      url: `${BASE_URL}/`,
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      env: {
        NODE_ENV: 'development',
        PORT: String(PORT),
        PUBLIC_APP_URL: BASE_URL,
        ALLOW_DEV_AUTH_FIXTURES: 'true',
        PDF_EXPORT_RATE_LIMIT_MAX: '200',
        TECHPACK_DATA_DIR: process.env.STUDIO_E2E_DATA_DIR,
        TECHPACK_DISABLE_HMR: '1',
      },
    },
    // A second studio with the sample accounts off, for sign-in, invitations and
    // password reset (Plan 2, Task 8; e2e/account.spec.ts). Development mode keeps
    // the test inbox: a production copy on this Mac has no email provider, so
    // the server turns invitations and reset codes off there (server.ts).
    {
      command: 'node --import tsx server.ts',
      url: `${AUTH_BASE_URL}/`,
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      env: {
        NODE_ENV: 'development',
        PORT: String(AUTH_PORT),
        PUBLIC_APP_URL: AUTH_BASE_URL,
        ALLOW_DEV_AUTH_FIXTURES: 'false',
        ADMIN_BOOTSTRAP_TOKEN: 'e2e-one-time-setup-code-2026',
        TECHPACK_DATA_DIR: process.env.STUDIO_E2E_AUTH_DATA_DIR,
        TECHPACK_DISABLE_HMR: '1',
      },
    },
  ],
});
