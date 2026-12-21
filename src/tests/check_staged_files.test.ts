import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  checkFilesContent,
  checkStagedPaths,
  isBinaryBuffer,
  SECRET_PATTERNS,
} from '../../scripts/check-staged-files.mjs';

const GUARD_SCRIPT = path.resolve('scripts/check-staged-files.mjs');

test('checkStagedPaths blocks .data/ paths at root, nested, and with backslashes', () => {
  const violations = checkStagedPaths([
    '.data/studio.sqlite',
    'nested/.data/attachments/file.bin',
    '.data\\backups\\snap.sql',
  ]);

  assert.equal(violations.length, 3);
  for (const violation of violations) {
    assert.match(violation.reason, /\.data\//);
  }
});

test('checkStagedPaths blocks .env* files except .env.example', () => {
  const violations = checkStagedPaths([
    '.env',
    '.env.local',
    '.env.production',
    'config/.env.secret',
    '.env.example',
    'config/.env.example',
  ]);

  assert.deepEqual(
    violations.map((v) => v.file),
    ['.env', '.env.local', '.env.production', 'config/.env.secret'],
  );
  for (const violation of violations) {
    assert.match(violation.reason, /\.env\*/);
  }
});

test('checkStagedPaths allows normal repository paths', () => {
  const violations = checkStagedPaths([
    'src/App.tsx',
    'README.md',
    '.env.example',
    'docs/env-setup.md',
    'src/data/fixtures.ts',
  ]);

  assert.deepEqual(violations, []);
});

test('checkFilesContent detects every pattern in SECRET_PATTERNS', () => {
  // Construct secret-like strings dynamically so --ci does not flag this test file.
  const samples = [
    {
      expectedName: 'Private key header',
      content: ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join(''),
    },
    {
      expectedName: 'AWS access key ID',
      content: `key=${'AK'}${'IA'}${'0'.repeat(16)}`,
    },
    {
      expectedName: 'GitHub token',
      content: `token=${'gh'}${'p_'}${'a'.repeat(36)}`,
    },
    {
      expectedName: 'GitHub token',
      content: `pat=${'github'}${'_pat_'}${'b'.repeat(22)}`,
    },
    {
      expectedName: 'Slack token',
      content: `slack=${'xox'}${'b-'}${'1'.repeat(12)}`,
    },
    {
      expectedName: 'Google API key',
      content: `google=${'AI'}${'za'}${'A'.repeat(35)}`,
    },
    {
      expectedName: 'Stripe live secret key',
      content: `stripe=${'sk_'}${'live_'}${'c'.repeat(24)}`,
    },
    {
      expectedName: 'API secret key',
      content: `anthropic=${'sk-'}${'ant-api03-'}${'d'.repeat(24)}`,
    },
    {
      expectedName: 'API secret key',
      content: `openai=${'sk-'}${'proj-'}${'e'.repeat(24)}`,
    },
  ];

  const coveredNames = new Set(samples.map((s) => s.expectedName));
  assert.deepEqual(
    coveredNames,
    new Set(SECRET_PATTERNS.map((p) => p.name)),
    'Test samples must cover every pattern defined in SECRET_PATTERNS',
  );

  const dir = mkdtempSync(path.join(tmpdir(), 'check-secrets-patterns-'));
  try {
    for (let i = 0; i < samples.length; i += 1) {
      const filename = `sample-${i}.txt`;
      writeFileSync(path.join(dir, filename), samples[i].content, 'utf8');
      const violations = checkFilesContent([filename], dir);
      assert.equal(violations.length, 1, `Expected 1 violation for ${samples[i].expectedName}`);
      assert.equal(violations[0].file, filename);
      assert.match(violations[0].reason, new RegExp(samples[i].expectedName));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isBinaryBuffer and checkFilesContent skip binary and non-regular files while passing clean text files', () => {
  assert.equal(isBinaryBuffer(Buffer.from('plain utf-8 text')), false);
  assert.equal(isBinaryBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a])), true);

  const dir = mkdtempSync(path.join(tmpdir(), 'check-secrets-edge-'));
  try {
    const fakeSecret = `${'AK'}${'IA'}${'9'.repeat(16)}`;
    writeFileSync(path.join(dir, 'clean.txt'), 'Nothing sensitive here.\n', 'utf8');
    writeFileSync(path.join(dir, 'binary.bin'), Buffer.concat([Buffer.from([0x00, 0x01]), Buffer.from(fakeSecret)]));
    mkdirSync(path.join(dir, 'subdir'));
    writeFileSync(path.join(dir, 'secret-target.txt'), fakeSecret, 'utf8');
    symlinkSync(path.join(dir, 'secret-target.txt'), path.join(dir, 'link-to-secret.txt'));

    const violations = checkFilesContent(
      ['clean.txt', 'binary.bin', 'subdir', 'link-to-secret.txt', 'missing.txt'],
      dir,
    );
    assert.deepEqual(violations, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI --ci mode scans tracked files in a git repository and fails on forbidden paths or secrets', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'check-secrets-cli-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });

    writeFileSync(path.join(dir, 'README.md'), '# Clean repo\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: dir });

    const cleanRun = spawnSync(process.execPath, [GUARD_SCRIPT, '--ci'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cleanRun.status, 0, `Expected clean --ci run to pass, got stderr: ${cleanRun.stderr}`);

    writeFileSync(path.join(dir, '.env'), 'PORT=3000\n', 'utf8');
    writeFileSync(path.join(dir, 'leaked.txt'), `token=${'sk_'}${'live_'}${'z'.repeat(24)}\n`, 'utf8');
    execFileSync('git', ['add', '.env', 'leaked.txt'], { cwd: dir });

    const failingRun = spawnSync(process.execPath, [GUARD_SCRIPT, '--ci'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(failingRun.status, 1, 'Expected --ci run to fail on tracked .env and secret');
    assert.match(failingRun.stderr, /\.env: Forbidden \.env\* file/);
    assert.match(
      failingRun.stderr,
      /leaked\.txt: Potential secret detected in tracked file \(Stripe live secret key\)/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
