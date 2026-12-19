import os from 'node:os';
import path from 'node:path';

/**
 * A test that loads the server on its own (outside `npm test`) has no data folder set. It gets a
 * throwaway folder, never the studio's real `.data/storage` (on 29 Nov 2026 two such runs applied
 * migrations to the real database).
 */
function defaultRoot(env: NodeJS.ProcessEnv): string {
  if (env.NODE_ENV === 'test') return path.join(os.tmpdir(), `run-techpack-test-${process.pid}`);
  return '.data/storage';
}

export function resolveStudioStorage(env: NodeJS.ProcessEnv = process.env) {
  const root = path.resolve(env.TECHPACK_DATA_DIR?.trim() || defaultRoot(env));
  const database = env.TECHPACK_DB_PATH?.trim() || path.join(root, 'techpack.sqlite');
  return {
    database: database === ':memory:' ? database : path.resolve(database),
    attachments: path.resolve(env.TECHPACK_R2_PREVIEW_DIR?.trim() || path.join(root, 'attachments')),
    backups: path.resolve(env.TECHPACK_BACKUP_DIR?.trim() || path.join(root, 'backups')),
  };
}

export const AUTO_BACKUP_FOLDER_NAME = 'Tech Pack Studio Backups';

/**
 * Where the automatic backups go (gap list item 11, Hateem 29 Nov 2026: "A folder in Documents").
 * Only the main studio writes to ~/Documents; a studio on another data folder (a test or throwaway
 * run) keeps its backups beside its own data, and tests never back up.
 */
export function resolveAutoBackupTarget(
  env: NodeJS.ProcessEnv = process.env,
): { enabled: false; reason: string } | { enabled: true; directory: string } {
  if (env.NODE_ENV === 'test') return { enabled: false, reason: 'tests do not make automatic backups' };
  if (env.TECHPACK_AUTO_BACKUP?.trim().toLowerCase() === 'off')
    return { enabled: false, reason: 'TECHPACK_AUTO_BACKUP=off' };
  const storage = resolveStudioStorage(env);
  if (storage.database === ':memory:') return { enabled: false, reason: 'the database is in memory' };
  const explicit = env.TECHPACK_AUTO_BACKUP_DIR?.trim();
  if (explicit) return { enabled: true, directory: path.resolve(explicit) };
  if (env.TECHPACK_DATA_DIR?.trim() || env.TECHPACK_DB_PATH?.trim()) {
    return { enabled: true, directory: path.join(path.dirname(storage.database), 'auto-backups') };
  }
  return { enabled: true, directory: path.join(os.homedir(), 'Documents', AUTO_BACKUP_FOLDER_NAME) };
}

/**
 * While the studio runs it keeps a lock file beside its database with its process id and port, so
 * tools such as the restore script can tell it is running whatever port it was given.
 */
export function studioLockPath(databasePath: string): string | null {
  return databasePath === ':memory:' ? null : path.join(path.dirname(databasePath), 'studio.lock');
}
