import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const RELEASE_ENTRIES = [
  'dist',
  'server.js',
  'autoBackupWorker.js',
  'devBackupWorker.js',
  'migrations',
  'assets',
  'package.json',
  'bun.lock',
];
const BUILT_ENTRIES = new Set(['dist', 'server.js', 'autoBackupWorker.js', 'devBackupWorker.js']);

const SAFE_LABEL_RE = /^[A-Za-z0-9._-]+$/;
const STARTUP_TIMEOUT_MS = 30_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 150;

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  let tag = process.env.RELEASE_TAG || process.env.RELEASE_VERSION || '';
  let outDir = process.env.RELEASE_OUT_DIR || 'release';
  let verifyOnly = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--verify') {
      verifyOnly = true;
    } else if (arg === '--tag' || arg === '--version') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error(`Missing value for ${arg}`);
      }
      tag = value;
      i += 1;
    } else if (arg === '--out-dir') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('Missing value for --out-dir');
      }
      outDir = value;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { tag, outDir, verifyOnly };
}

/**
 * @param {string} rawLabel
 */
function validateLabel(rawLabel) {
  const label = rawLabel.trim();
  if (!label || !SAFE_LABEL_RE.test(label) || label.includes('..')) {
    throw new Error(`Invalid release label "${rawLabel}". Allowed characters: A-Z, a-z, 0-9, ".", "_", "-" (no "..").`);
  }
  return label;
}

/**
 * @param {string} filePath
 */
function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function isGnuTar() {
  const probe = spawnSync('tar', ['--version'], { encoding: 'utf8' });
  return probe.status === 0 && /GNU tar/i.test(probe.stdout || '');
}

/**
 * @param {string} rootDir
 * @param {string} contextLabel
 */
function validateReleaseEntries(rootDir, contextLabel) {
  for (const entry of RELEASE_ENTRIES) {
    const fullPath = path.join(rootDir, entry);
    if (!existsSync(fullPath)) {
      const hint = BUILT_ENTRIES.has(entry) ? ' Run "bun run build" first.' : '';
      throw new Error(`Required ${contextLabel} missing: ${entry}.${hint}`);
    }
    if (entry === 'dist' && readdirSync(fullPath).length === 0) {
      throw new Error(`Required ${contextLabel} directory "dist/" is empty. Run "bun run build" first.`);
    }
    if (
      (entry === 'server.js' || entry === 'autoBackupWorker.js') &&
      (!statSync(fullPath).isFile() || statSync(fullPath).size === 0)
    ) {
      throw new Error(`Required ${contextLabel} bundle "${entry}" is missing or empty. Run "bun run build" first.`);
    }
  }
}

/**
 * @param {string} outDirPath
 * @returns {string[]}
 */
function verifyChecksums(outDirPath) {
  const manifestPath = path.join(outDirPath, 'SHA256SUMS.txt');
  if (!existsSync(manifestPath)) {
    throw new Error(`Checksum manifest not found: ${manifestPath}`);
  }

  const lines = readFileSync(manifestPath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error(`Checksum manifest is empty: ${manifestPath}`);
  }

  const verifiedFiles = [];

  for (const line of lines) {
    const match = /^([0-9a-f]{64})\s{2}(.+)$/.exec(line);
    if (!match) {
      throw new Error(`Malformed line in SHA256SUMS.txt: "${line}"`);
    }
    const [, expectedDigest, fileName] = match;
    if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
      throw new Error(`Unsafe filename in SHA256SUMS.txt: "${fileName}"`);
    }
    const targetPath = path.join(outDirPath, fileName);
    if (!existsSync(targetPath)) {
      throw new Error(`Missing release file listed in SHA256SUMS.txt: ${targetPath}`);
    }
    const actualDigest = sha256File(targetPath);
    if (actualDigest !== expectedDigest) {
      throw new Error(`SHA-256 mismatch for ${fileName}: expected ${expectedDigest}, got ${actualDigest}`);
    }
    verifiedFiles.push(targetPath);
  }

  console.log(`Verified ${lines.length} checksum entry(ies) in ${manifestPath}`);
  return verifiedFiles;
}

/**
 * @returns {Promise<number>}
 */
function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Could not allocate an ephemeral port on 127.0.0.1')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

/**
 * @param {number} ms
 */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {import('node:child_process').ChildProcess} child
 * @param {NodeJS.Signals} signal
 * @param {number} timeoutMs
 * @returns {Promise<{ code: number | null; signal: NodeJS.Signals | null }>}
 */
function terminateChild(child, signal, timeoutMs) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }

    let settled = false;
    const finish = (code, exitSignal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, signal: exitSignal });
    };

    child.once('exit', (code, exitSignal) => finish(code, exitSignal));

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Process already exited.
      }
    }, timeoutMs);
    timer.unref();

    try {
      child.kill(signal);
    } catch {
      finish(child.exitCode, child.signalCode);
    }
  });
}

/**
 * @param {string} archivePath
 */
async function verifyArchiveSmokeTest(archivePath) {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'techpack-release-verify-'));
  const extractDir = path.join(tempRoot, 'app');
  const dataDir = path.join(tempRoot, 'data');
  mkdirSync(extractDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  /** @type {import('node:child_process').ChildProcess | null} */
  let serverChild = null;
  let stdoutLog = '';
  let stderrLog = '';

  const formatServerOutput = () => {
    const parts = [];
    if (stdoutLog.trim()) parts.push(`--- server stdout ---\n${stdoutLog.trim()}`);
    if (stderrLog.trim()) parts.push(`--- server stderr ---\n${stderrLog.trim()}`);
    return parts.length > 0 ? `\n${parts.join('\n')}` : '';
  };

  try {
    const extractResult = spawnSync('tar', ['-xzf', archivePath, '-C', extractDir], {
      stdio: 'inherit',
    });
    if (extractResult.error) {
      throw extractResult.error;
    }
    if (extractResult.status !== 0) {
      throw new Error(`tar extraction failed for ${archivePath} with status ${extractResult.status}`);
    }

    validateReleaseEntries(extractDir, 'extracted release archive entry');

    const installResult = spawnSync('bun', ['install', '--frozen-lockfile', '--production'], {
      cwd: extractDir,
      stdio: 'inherit',
      env: process.env,
    });
    if (installResult.error) {
      throw installResult.error;
    }
    if (installResult.status !== 0) {
      throw new Error(`Production dependency install failed with status ${installResult.status}`);
    }

    const port = await getAvailablePort();
    const baseUrl = `http://127.0.0.1:${port}`;

    const childEnv = { ...process.env };
    delete childEnv.TECHPACK_DB_PATH;
    delete childEnv.TECHPACK_R2_PREVIEW_DIR;
    delete childEnv.TECHPACK_BACKUP_DIR;
    delete childEnv.TECHPACK_AUTO_BACKUP_DIR;
    delete childEnv.TECHPACK_AUTO_BACKUP;
    childEnv.NODE_ENV = 'production';
    childEnv.PORT = String(port);
    childEnv.TECHPACK_HOST = '127.0.0.1';
    childEnv.TECHPACK_DATA_DIR = dataDir;

    serverChild = spawn(process.execPath, ['server.js'], {
      cwd: extractDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverChild.stdout?.on('data', (chunk) => {
      stdoutLog += chunk.toString();
    });
    serverChild.stderr?.on('data', (chunk) => {
      stderrLog += chunk.toString();
    });

    let exitedEarly = false;
    let earlyExitDetail = '';
    serverChild.once('exit', (code, signal) => {
      exitedEarly = true;
      earlyExitDetail = `code=${code} signal=${signal}`;
    });

    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    /** @type {globalThis.Response | null} */
    let statusResponse = null;

    while (Date.now() < deadline) {
      if (exitedEarly) {
        throw new Error(`Packaged server exited before becoming ready (${earlyExitDetail}).${formatServerOutput()}`);
      }
      try {
        const res = await fetch(`${baseUrl}/api/v1/system/status`);
        if (res.status === 200) {
          statusResponse = res;
          break;
        }
        throw new Error(`Unexpected HTTP ${res.status} from GET /api/v1/system/status.${formatServerOutput()}`);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('Unexpected HTTP')) {
          throw error;
        }
        await delay(POLL_INTERVAL_MS);
      }
    }

    if (!statusResponse) {
      throw new Error(
        `Timed out after ${STARTUP_TIMEOUT_MS}ms waiting for GET /api/v1/system/status.${formatServerOutput()}`,
      );
    }

    const statusPayload = await statusResponse.json();
    if (statusPayload?.product !== 'RUN APPAREL Tech Pack Studio') {
      throw new Error(`Unexpected /api/v1/system/status payload: ${JSON.stringify(statusPayload)}`);
    }

    const rootResponse = await fetch(`${baseUrl}/`);
    if (rootResponse.status !== 200) {
      throw new Error(`Expected HTTP 200 from GET /, got HTTP ${rootResponse.status}.${formatServerOutput()}`);
    }
    const rootHtml = await rootResponse.text();
    if (!rootHtml.includes('<div id="root"')) {
      throw new Error(`GET / did not return the expected SPA shell HTML.${formatServerOutput()}`);
    }

    const shutdown = await terminateChild(serverChild, 'SIGTERM', SHUTDOWN_TIMEOUT_MS);
    serverChild = null;
    if (shutdown.code !== 0) {
      throw new Error(
        `Packaged server did not shut down cleanly (code=${shutdown.code}, signal=${shutdown.signal}).${formatServerOutput()}`,
      );
    }

    console.log(
      `Verified extracted archive smoke test for ${path.basename(archivePath)} (GET /api/v1/system/status -> 200, GET / -> 200)`,
    );
  } finally {
    if (serverChild && serverChild.exitCode === null && serverChild.signalCode === null) {
      await terminateChild(serverChild, 'SIGKILL', 5_000);
    }
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function main() {
  const { tag, outDir, verifyOnly } = parseArgs(process.argv.slice(2));
  const outDirPath = path.resolve(REPO_ROOT, outDir);

  if (verifyOnly) {
    const verifiedFiles = verifyChecksums(outDirPath);
    const archives = verifiedFiles.filter((file) => file.endsWith('.tar.gz'));
    if (archives.length === 0) {
      throw new Error(`No .tar.gz release archive listed in ${path.join(outDirPath, 'SHA256SUMS.txt')}`);
    }
    for (const archivePath of archives) {
      await verifyArchiveSmokeTest(archivePath);
    }
    return;
  }

  const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const packageName = validateLabel(pkg.name || 'run-apparel-tech-pack-studio');
  const releaseLabel = validateLabel(tag || `v${pkg.version}`);

  validateReleaseEntries(REPO_ROOT, 'release input');

  rmSync(outDirPath, { recursive: true, force: true });
  mkdirSync(outDirPath, { recursive: true });

  const archiveName = `${packageName}-${releaseLabel}.tar.gz`;
  const archivePath = path.join(outDirPath, archiveName);

  const tarArgs = [];
  if (isGnuTar()) {
    tarArgs.push(
      '--sort=name',
      '--mtime=@0',
      '--owner=0',
      '--group=0',
      '--numeric-owner',
      '-I',
      'gzip -n',
      '-cf',
      archivePath,
      ...RELEASE_ENTRIES,
    );
  } else {
    tarArgs.push('-czf', archivePath, ...RELEASE_ENTRIES);
  }

  const tarResult = spawnSync('tar', tarArgs, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      COPYFILE_DISABLE: '1',
      TZ: 'UTC',
    },
  });

  if (tarResult.error) {
    throw tarResult.error;
  }
  if (tarResult.status !== 0) {
    throw new Error(`tar exited with status ${tarResult.status}`);
  }

  const digest = sha256File(archivePath);
  const manifestPath = path.join(outDirPath, 'SHA256SUMS.txt');
  writeFileSync(manifestPath, `${digest}  ${archiveName}\n`, 'utf8');

  verifyChecksums(outDirPath);

  const sizeBytes = statSync(archivePath).size;
  console.log(`Packaged ${archiveName} (${sizeBytes} bytes)`);
  console.log(`SHA-256: ${digest}`);
  console.log(`Manifest: ${manifestPath}`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
