import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

await build({
  entryPoints: {
    server: path.join(REPO_ROOT, 'server.ts'),
    autoBackupWorker: path.join(REPO_ROOT, 'src/server/autoBackupWorker.ts'),
    devBackupWorker: path.join(REPO_ROOT, 'src/server/devBackupWorker.ts'),
  },
  outdir: REPO_ROOT,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  packages: 'external',
  logLevel: 'info',
});
