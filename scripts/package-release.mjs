import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const RELEASE_ENTRIES = [
  'dist',
  'server.ts',
  'migrations',
  'assets',
  'package.json',
  'bun.lock',
];

const SAFE_LABEL_RE = /^[A-Za-z0-9._-]+$/;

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
    throw new Error(
      `Invalid release label "${rawLabel}". Allowed characters: A-Z, a-z, 0-9, ".", "_", "-" (no "..").`,
    );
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
 * @param {string} outDirPath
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
      throw new Error(
        `SHA-256 mismatch for ${fileName}: expected ${expectedDigest}, got ${actualDigest}`,
      );
    }
  }

  console.log(`Verified ${lines.length} checksum entry(ies) in ${manifestPath}`);
}

function main() {
  const { tag, outDir, verifyOnly } = parseArgs(process.argv.slice(2));
  const outDirPath = path.resolve(REPO_ROOT, outDir);

  if (verifyOnly) {
    verifyChecksums(outDirPath);
    return;
  }

  const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const packageName = validateLabel(pkg.name || 'run-apparel-tech-pack-studio');
  const releaseLabel = validateLabel(tag || `v${pkg.version}`);

  for (const entry of RELEASE_ENTRIES) {
    const fullPath = path.join(REPO_ROOT, entry);
    if (!existsSync(fullPath)) {
      const hint = entry === 'dist' ? ' Run "npm run build" first.' : '';
      throw new Error(`Required release input missing: ${entry}.${hint}`);
    }
    if (entry === 'dist' && readdirSync(fullPath).length === 0) {
      throw new Error('Required release directory "dist/" is empty. Run "npm run build" first.');
    }
  }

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
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
