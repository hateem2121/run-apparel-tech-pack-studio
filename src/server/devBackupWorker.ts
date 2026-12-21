import { parentPort, workerData } from 'node:worker_threads';
import {
  type DevBackupCoreInput,
  type DevBackupResult,
  finalizeDevBackupAsync,
  type IsolatedRestoreVerificationReport,
  verifyIsolatedRestoreAsyncTask,
} from './devBackupCore';

export interface DevBackupWorkerBackupData extends DevBackupCoreInput {
  task: 'backup';
}

export interface DevBackupWorkerVerifyRestoreData {
  task: 'verifyRestore';
  sqliteSnapshotPath: string;
  checkpointDir: string;
  isolatedDbPath: string;
}

export type DevBackupWorkerData = DevBackupWorkerBackupData | DevBackupWorkerVerifyRestoreData;

export type DevBackupWorkerResult =
  | { ok: true; task: 'backup'; result: DevBackupResult }
  | { ok: true; task: 'verifyRestore'; report: IsolatedRestoreVerificationReport }
  | { ok: false; error: { message: string; stack?: string } };

async function executeDevBackupWorkerTask(data: DevBackupWorkerData): Promise<DevBackupWorkerResult> {
  if (data.task === 'backup') {
    const result = await finalizeDevBackupAsync(data);
    return { ok: true, task: 'backup', result };
  }
  const report = await verifyIsolatedRestoreAsyncTask(data.sqliteSnapshotPath, data.checkpointDir, data.isolatedDbPath);
  return { ok: true, task: 'verifyRestore', report };
}

if (parentPort && workerData) {
  const port = parentPort;
  executeDevBackupWorkerTask(workerData as DevBackupWorkerData)
    .then((message) => {
      port.postMessage(message);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      port.postMessage({ ok: false, error: { message, stack } } satisfies DevBackupWorkerResult);
    });
}
