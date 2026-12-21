import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GIT_MAX_BUFFER = 50 * 1024 * 1024;

export const SECRET_PATTERNS = [
  {
    name: 'Private key header',
    regex: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  },
  {
    name: 'AWS access key ID',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    name: 'GitHub token',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/,
  },
  {
    name: 'Slack token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    name: 'Google API key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    name: 'Stripe live secret key',
    regex: /\bsk_live_[0-9A-Za-z]{24,}\b/,
  },
  {
    name: 'API secret key',
    regex: /\bsk-(?:ant-api\d{2}-|proj-)[A-Za-z0-9_-]{20,}\b/,
  },
];

function runGit(args, cwd = process.cwd()) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
  });
}

function getStagedFiles(cwd = process.cwd()) {
  const output = runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], cwd);
  return output.split('\0').filter(Boolean);
}

function getTrackedFiles(cwd = process.cwd()) {
  const output = runGit(['ls-files', '-z'], cwd);
  return output.split('\0').filter(Boolean);
}

/**
 * @param {string[]} files
 * @returns {Array<{ file: string; reason: string }>}
 */
export function checkStagedPaths(files) {
  const violations = [];

  for (const file of files) {
    const normalized = file.replace(/\\/g, '/');
    const segments = normalized.split('/');
    const basename = segments[segments.length - 1] ?? '';

    if (segments.includes('.data')) {
      violations.push({
        file,
        reason: 'Forbidden path under .data/ (private local data must never be committed).',
      });
    }

    if (basename.startsWith('.env') && basename !== '.env.example') {
      violations.push({
        file,
        reason: 'Forbidden .env* file (only .env.example may be committed).',
      });
    }
  }

  return violations;
}

/**
 * @param {Buffer} buffer
 * @returns {boolean}
 */
export function isBinaryBuffer(buffer) {
  return buffer.includes(0);
}

/**
 * @param {string[]} files
 * @param {string} [rootDir]
 * @returns {Array<{ file: string; reason: string }>}
 */
export function checkFilesContent(files, rootDir = process.cwd()) {
  const violations = [];

  for (const file of files) {
    const fullPath = path.resolve(rootDir, file);
    let stats;
    try {
      stats = lstatSync(fullPath);
    } catch {
      continue;
    }

    if (!stats.isFile()) {
      continue;
    }

    const buffer = readFileSync(fullPath);
    if (isBinaryBuffer(buffer)) {
      continue;
    }

    const content = buffer.toString('utf8');
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(content)) {
        violations.push({
          file,
          reason: `Potential secret detected in tracked file (${pattern.name}).`,
        });
      }
    }
  }

  return violations;
}

function checkStagedContent(cwd = process.cwd()) {
  const diff = runGit(['diff', '--cached', '-U0', '--no-color', '--diff-filter=ACMR'], cwd);
  if (!diff) return [];

  const violations = [];
  const seen = new Set();
  let currentFile = '<unknown>';

  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice('+++ b/'.length);
      continue;
    }

    if (!line.startsWith('+') || line.startsWith('+++')) {
      continue;
    }

    const addedContent = line.slice(1);
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(addedContent)) {
        const key = `${currentFile}::${pattern.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          violations.push({
            file: currentFile,
            reason: `Potential secret detected in staged diff (${pattern.name}).`,
          });
        }
      }
    }
  }

  return violations;
}

function main(argv = process.argv.slice(2)) {
  const ciMode = argv.includes('--ci');

  if (ciMode) {
    const trackedFiles = getTrackedFiles();
    const violations = [...checkStagedPaths(trackedFiles), ...checkFilesContent(trackedFiles)];

    if (violations.length > 0) {
      console.error('CI secret and forbidden-file guard failed:');
      for (const violation of violations) {
        console.error(`  - ${violation.file}: ${violation.reason}`);
      }
      console.error('Remove the offending files or secrets from the repository.');
      process.exit(1);
    }

    return;
  }

  const stagedFiles = getStagedFiles();
  if (stagedFiles.length === 0) {
    process.exit(0);
  }

  const violations = [...checkStagedPaths(stagedFiles), ...checkStagedContent()];

  if (violations.length > 0) {
    console.error('Pre-commit staged-file guard failed:');
    for (const violation of violations) {
      console.error(`  - ${violation.file}: ${violation.reason}`);
    }
    console.error('Unstage or remove the offending files/secrets before committing.');
    process.exit(1);
  }
}

const isDirectRun = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main();
}
