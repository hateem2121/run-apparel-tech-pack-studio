import crypto from 'node:crypto';
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';

interface WorkerErrorPayload {
  ok: false;
  error?: { message?: string; stack?: string };
}

export interface RunWorkerTaskOptions {
  workerLabel?: string;
  onWorkerStart?: (worker: Worker) => void;
  onWorkerSettled?: (worker: Worker) => void;
}

/**
 * Inherits `process.execArgv` (e.g. `--import tsx` or tsx preflight/loader flags) while filtering out
 * CLI flags that Node.js forbids in worker threads (`--test*`, `-e`/`--eval`, `-p`/`--print`).
 */
function workerExecArgv(): string[] {
  const valueFlags = new Set([
    '--import',
    '--loader',
    '--experimental-loader',
    '--require',
    '-r',
    '--conditions',
    '-C',
    '--experimental-specifier-resolution',
  ]);
  const booleanFlags = new Set(['--no-warnings', '--experimental-sqlite', '--no-experimental-sqlite']);
  const out: string[] = [];
  const seen = new Set<string>();
  const argv = process.execArgv;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (booleanFlags.has(arg)) {
      if (!seen.has(arg)) {
        seen.add(arg);
        out.push(arg);
      }
      continue;
    }
    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0) {
      const flag = arg.slice(0, eqIdx);
      const val = arg.slice(eqIdx + 1);
      if (valueFlags.has(flag) && val) {
        const key = `${flag}=${val}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(key);
        }
      }
      continue;
    }
    if (valueFlags.has(arg) && i + 1 < argv.length) {
      const val = argv[++i];
      const key = `${arg}=${val}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(arg, val);
      }
    }
  }
  return out;
}

/**
 * Runs a single request/response task in a `node:worker_threads` worker with single-settlement
 * lifecycle handling across `message`, `error`, and `exit` events.
 */
export function runWorkerTask<TData, TResult extends { ok: true }>(
  workerUrl: URL | string,
  workerData: TData,
  options: RunWorkerTaskOptions = {},
): Promise<TResult> {
  const label = options.workerLabel ?? 'Backup worker';
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, {
      workerData,
      execArgv: workerExecArgv(),
    });
    options.onWorkerStart?.(worker);
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      options.onWorkerSettled?.(worker);
      fn();
    };

    worker.once('message', (result: TResult | WorkerErrorPayload | undefined) => {
      if (result?.ok) {
        finish(() => resolve(result));
      } else {
        const err = new Error(result?.error?.message ?? `${label} failed without a message`);
        if (result?.error?.stack) err.stack = result.error.stack;
        finish(() => reject(err));
      }
    });

    worker.once('error', (error) => {
      finish(() => reject(error));
    });

    worker.once('exit', (code) => {
      if (settled) return;
      finish(() => reject(new Error(`${label} exited unexpectedly with code ${code}`)));
    });
  });
}

export async function sha256FileStream(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export function sha256FileSync(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.promises.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export function removeSqliteFile(filePath: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(`${filePath}${suffix}`, { force: true });
  }
}

export function chmodBestEffortSync(filePath: string, mode: number): void {
  try {
    fs.chmodSync(filePath, mode);
  } catch {
    // Ignore on non-POSIX filesystems
  }
}

export async function chmodBestEffortAsync(filePath: string, mode: number): Promise<void> {
  try {
    await fs.promises.chmod(filePath, mode);
  } catch {
    // Ignore on non-POSIX filesystems
  }
}
