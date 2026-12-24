import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqliteTechPackStore } from '../src/server/sqliteRepository.ts';

const root = mkdtempSync(path.join(tmpdir(), 'run-studio-tests-'));
const database = path.join(root, 'studio.sqlite');
const store = new SqliteTechPackStore(database);
store.seedDevelopmentStarterIfEmpty();
store.driver.close?.();

const files = readdirSync('src/tests')
  .filter((file) => file.endsWith('.test.ts') || file.endsWith('.test.tsx'))
  .sort()
  .map((file) => path.join('src/tests', file));

const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...files], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'test',
    TECHPACK_DATA_DIR: root,
    TECHPACK_DB_PATH: database,
    TECHPACK_R2_PREVIEW_DIR: path.join(root, 'attachments'),
    TECHPACK_BACKUP_DIR: path.join(root, 'backups'),
  },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
