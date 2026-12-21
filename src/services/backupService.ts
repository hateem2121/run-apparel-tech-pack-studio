import {
  CURRENT_SCHEMA_VERSION,
  type PortableProjectArchive,
  PortableProjectArchiveSchema,
  type ProjectRevisionRecord,
  type TechPackProject,
  TechPackProjectSchema,
} from '../domain/schemas';
import type { ActorIdentity, IBackupRestoreService } from './contracts';

/**
 * Deterministic portable checksum (FNV-1a 64-bit / dual-lane hex digest)
 * Works identically in browser and Node/Cloudflare Workers without requiring native OpenSSL.
 */
function computeDeterministicChecksum(payload: string): string {
  if (typeof payload !== 'string') {
    throw new TypeError('Invalid checksum payload: expected string.');
  }
  let h1 = 0xdeadbeef ^ payload.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `fnv64-${hex1}${hex2}`;
}

class BackupRestoreService implements IBackupRestoreService {
  createPortableArchive(
    actor: ActorIdentity,
    project: TechPackProject,
    revisions: ProjectRevisionRecord[],
  ): PortableProjectArchive {
    const canonicalProject = TechPackProjectSchema.parse(project);
    const canonicalProjectJson = JSON.stringify(canonicalProject);
    const checksum = computeDeterministicChecksum(canonicalProjectJson);

    return PortableProjectArchiveSchema.parse({
      archiveFormat: 'run-apparel-techpack-archive-v1',
      exportedAt: new Date().toISOString(),
      exportedByUserId: actor.userId,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      checksumSha256Hex: checksum,
      project: canonicalProject,
      revisionHistory: revisions,
    });
  }

  parseAndVerifyArchive(rawJson: string): PortableProjectArchive {
    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(rawJson);
    } catch {
      throw new Error('Invalid archive file: content is not valid JSON.');
    }

    const archive = PortableProjectArchiveSchema.parse(parsedRaw);
    const expectedChecksum = computeDeterministicChecksum(JSON.stringify(archive.project));
    if (archive.checksumSha256Hex !== expectedChecksum) {
      throw new Error(
        `Archive integrity check failed: checksum mismatch (expected ${expectedChecksum}, got ${archive.checksumSha256Hex}).`,
      );
    }
    return archive;
  }
}

export const backupRestoreService = new BackupRestoreService();
