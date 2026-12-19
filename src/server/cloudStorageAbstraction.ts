import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync, SQLInputValue } from 'node:sqlite';

export interface D1RunResult {
  changes: number | bigint;
  lastInsertRowid: number | bigint;
}

/**
 * Cloudflare D1-Compatible Prepared Statement Abstraction.
 * Matches the asynchronous method semantics of Cloudflare Workers `D1PreparedStatement`
 * (`bind`, `all`, `first`, `run`) while also exposing synchronous helpers on local
 * `NodeSqliteD1Driver` solely for initial startup schema/diagnostic checks.
 */
export interface ID1PreparedStatement {
  readonly sql: string;
  readonly boundValues: SQLInputValue[];
  bind(...values: SQLInputValue[]): ID1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<T[]>;
  first<T = Record<string, unknown>>(): Promise<T | undefined>;
  run(): Promise<D1RunResult>;
  allSync<T = Record<string, unknown>>(): T[];
  firstSync<T = Record<string, unknown>>(): T | undefined;
  runSync(): D1RunResult;
}

/**
 * Cloudflare D1-Compatible Relational Database Driver Interface (Prompt 03 §7).
 *
 * Supports:
 * - Asynchronous prepared statements (`prepare(sql).bind(...).all() / .first() / .run()`)
 * - Atomic batch execution (`batch(statements)`) matching `D1Database.batch([...])`
 * - Asynchronous DDL execution (`execAsync(sql)`)
 */
export interface ID1CompatibleSqlDriver {
  readonly driverName: string;
  readonly storageLocation: string;
  readonly isProductionDurable: boolean;
  readonly persistenceTier:
    | 'ephemeral_development_preview'
    | 'local_file'
    | 'in_memory_test'
    | 'cloudflare_d1_local_emulation'
    | 'cloudflare_d1_production';
  readonly dataLossDisclaimer: string;
  exec(sql: string): void;
  execAsync(sql: string): Promise<void>;
  prepare(sql: string): ID1PreparedStatement;
  batch(statements: ID1PreparedStatement[]): Promise<D1RunResult[]>;
  close?(): void;
}

class NodeSqlitePreparedStatement implements ID1PreparedStatement {
  public boundValues: SQLInputValue[] = [];

  constructor(
    private readonly db: DatabaseSync,
    public readonly sql: string
  ) {}

  bind(...values: SQLInputValue[]): ID1PreparedStatement {
    const clone = new NodeSqlitePreparedStatement(this.db, this.sql);
    clone.boundValues = values;
    return clone;
  }

  allSync<T = Record<string, unknown>>(): T[] {
    const stmt = this.db.prepare(this.sql);
    return stmt.all(...this.boundValues) as T[];
  }

  firstSync<T = Record<string, unknown>>(): T | undefined {
    const stmt = this.db.prepare(this.sql);
    return stmt.get(...this.boundValues) as T | undefined;
  }

  runSync(): D1RunResult {
    const stmt = this.db.prepare(this.sql);
    const res = stmt.run(...this.boundValues);
    return {
      changes: res.changes,
      lastInsertRowid: res.lastInsertRowid,
    };
  }

  async all<T = Record<string, unknown>>(): Promise<T[]> {
    return this.allSync<T>();
  }

  async first<T = Record<string, unknown>>(): Promise<T | undefined> {
    return this.firstSync<T>();
  }

  async run(): Promise<D1RunResult> {
    return this.runSync();
  }
}

/**
 * Local Node 22 `node:sqlite` implementation of `ID1CompatibleSqlDriver`.
 *
 * Supports atomic `batch(statements)` via `BEGIN IMMEDIATE ... COMMIT / ROLLBACK`
 * and consistent online backup via `backupTo(targetFilePath)` (`VACUUM INTO`).
 *
 * File-backed storage follows the lifetime of its configured disk.
 */
export class NodeSqliteD1Driver implements ID1CompatibleSqlDriver {
  public readonly driverName = 'SQLite database';
  public readonly storageLocation: string;
  public readonly isProductionDurable = false as const;
  public readonly persistenceTier: 'local_file' | 'in_memory_test';
  public readonly dataLossDisclaimer: string;
  private readonly db: DatabaseSync;

  constructor(dbFilePath = '/tmp/techpack.sqlite') {
    const resolvedPath = dbFilePath === ':memory:' ? ':memory:' : path.resolve(dbFilePath);
    this.storageLocation = resolvedPath;
    this.persistenceTier =
      resolvedPath === ':memory:' ? 'in_memory_test' : 'local_file';
    this.dataLossDisclaimer =
      resolvedPath === ':memory:'
        ? 'This test keeps records only while the studio is running.'
        : 'This installation saves records to a file on its configured disk. For hosted use, that disk needs to keep its contents between restarts and have a separate backup.';

    if (resolvedPath !== ':memory:') {
      const dir = path.dirname(resolvedPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    this.db = new DatabaseSync(resolvedPath);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  async execAsync(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  prepare(sql: string): ID1PreparedStatement {
    return new NodeSqlitePreparedStatement(this.db, sql);
  }

  /**
   * Executes multiple prepared statements atomically in a single transaction,
   * matching Cloudflare D1's `db.batch([...])` atomicity semantics.
   */
  async batch(statements: ID1PreparedStatement[]): Promise<D1RunResult[]> {
    if (statements.length === 0) {
      return [];
    }
    this.db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      const results: D1RunResult[] = [];
      for (const stmt of statements) {
        const res = stmt.runSync();
        results.push(res);
      }
      this.db.exec('COMMIT;');
      return results;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore secondary rollback error
      }
      throw err;
    }
  }

  /**
   * Creates a consistent SQLite snapshot backup including WAL frames using `VACUUM INTO`.
   */
  backupTo(backupFilePath: string): string {
    if (this.storageLocation === ':memory:') {
      throw new Error('Cannot run file backup on an in-memory database.');
    }
    const resolvedBackup = path.resolve(backupFilePath);
    const dir = path.dirname(resolvedBackup);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (fs.existsSync(resolvedBackup)) {
      fs.unlinkSync(resolvedBackup);
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const escaped = resolvedBackup.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}';`);
    return resolvedBackup;
  }

  close(): void {
    this.db.close();
  }
}

/**
 * Standard Cloudflare Workers D1 Binding Contract (`env.DB`).
 * Allows wrapping a real or Miniflare/Wrangler D1 binding without requiring `@cloudflare/workers-types` at runtime.
 */
export interface CloudflareD1BindingStatement {
  bind(...values: unknown[]): CloudflareD1BindingStatement;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success: boolean }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number; last_row_id?: number }; success: boolean }>;
}

export interface CloudflareD1DatabaseBinding {
  prepare(sql: string): CloudflareD1BindingStatement;
  batch(
    statements: CloudflareD1BindingStatement[]
  ): Promise<Array<{ meta?: { changes?: number; last_row_id?: number }; success: boolean }>>;
  exec(sql: string): Promise<{ count: number; duration: number }>;
}

class CloudflareD1WorkerPreparedStatement implements ID1PreparedStatement {
  public boundValues: SQLInputValue[] = [];
  private nativeStmt: CloudflareD1BindingStatement;

  constructor(
    private readonly d1: CloudflareD1DatabaseBinding,
    public readonly sql: string,
    boundValues: SQLInputValue[] = []
  ) {
    this.boundValues = boundValues;
    this.nativeStmt = boundValues.length > 0 ? d1.prepare(sql).bind(...boundValues) : d1.prepare(sql);
  }

  bind(...values: SQLInputValue[]): ID1PreparedStatement {
    return new CloudflareD1WorkerPreparedStatement(this.d1, this.sql, values);
  }

  getNativeStatement(): CloudflareD1BindingStatement {
    return this.nativeStmt;
  }

  async all<T = Record<string, unknown>>(): Promise<T[]> {
    const res = await this.nativeStmt.all<T>();
    return res.results ?? [];
  }

  async first<T = Record<string, unknown>>(): Promise<T | undefined> {
    const row = await this.nativeStmt.first<T>();
    return row ?? undefined;
  }

  async run(): Promise<D1RunResult> {
    const res = await this.nativeStmt.run();
    return {
      changes: res.meta?.changes ?? 0,
      lastInsertRowid: res.meta?.last_row_id ?? 0,
    };
  }

  allSync<T = Record<string, unknown>>(): T[] {
    throw new Error('Cloudflare D1 is strictly asynchronous; use await stmt.all() instead of allSync().');
  }

  firstSync<T = Record<string, unknown>>(): T | undefined {
    throw new Error('Cloudflare D1 is strictly asynchronous; use await stmt.first() instead of firstSync().');
  }

  runSync(): D1RunResult {
    throw new Error('Cloudflare D1 is strictly asynchronous; use await stmt.run() instead of runSync().');
  }
}

/**
 * Genuine Cloudflare Workers D1 Adapter (`CloudflareD1WorkerDriver`).
 * Wraps an asynchronous `D1Database` binding (`env.DB`) and maps `prepare`, `bind`, `all`, `first`, `run`, `batch`, and `execAsync`.
 */
export class CloudflareD1WorkerDriver implements ID1CompatibleSqlDriver {
  public readonly driverName = 'CloudflareD1WorkerDriver (Cloudflare Workers D1 Async Binding)';
  public readonly storageLocation: string;
  public readonly isProductionDurable: boolean;
  public readonly persistenceTier: 'cloudflare_d1_local_emulation' | 'cloudflare_d1_production';
  public readonly dataLossDisclaimer: string;

  constructor(
    private readonly d1Binding: CloudflareD1DatabaseBinding,
    options?: { isLocalEmulation?: boolean; bindingName?: string }
  ) {
    const isLocal = options?.isLocalEmulation ?? true;
    this.storageLocation = options?.bindingName || (isLocal ? 'd1-local-emulation' : 'cloudflare-d1-edge');
    this.isProductionDurable = !isLocal;
    this.persistenceTier = isLocal ? 'cloudflare_d1_local_emulation' : 'cloudflare_d1_production';
    this.dataLossDisclaimer = isLocal
      ? 'Local Cloudflare D1 emulation binding. Data resides in local Wrangler state and is not connected to live Cloudflare production.'
      : 'Managed Cloudflare D1 database binding.';
  }

  exec(_sql: string): void {
    throw new Error('Cloudflare D1 requires asynchronous execution; call await driver.execAsync(sql).');
  }

  async execAsync(sql: string): Promise<void> {
    await this.d1Binding.exec(sql);
  }

  prepare(sql: string): ID1PreparedStatement {
    return new CloudflareD1WorkerPreparedStatement(this.d1Binding, sql);
  }

  async batch(statements: ID1PreparedStatement[]): Promise<D1RunResult[]> {
    if (statements.length === 0) return [];
    const nativeStmts = statements.map((s) => {
      if (s instanceof CloudflareD1WorkerPreparedStatement) {
        return s.getNativeStatement();
      }
      return this.d1Binding.prepare(s.sql).bind(...s.boundValues);
    });
    const results = await this.d1Binding.batch(nativeStmts);
    return results.map((r) => ({
      changes: r.meta?.changes ?? 0,
      lastInsertRowid: r.meta?.last_row_id ?? 0,
    }));
  }
}

/**
 * Cloudflare R2-Compatible Object Storage Driver Abstraction.
 * Models R2 object operations (`put`, `get`, `head`, `delete`, `list`) for binary assets,
 * pattern attachments, artwork files, and exported snapshots.
 */
export interface R2ObjectMetadata {
  key: string;
  sizeBytes: number;
  contentType: string;
  etag: string;
  uploadedAt: string;
  customMetadata?: Record<string, string>;
}

export interface IR2CompatibleObjectStorageDriver {
  readonly driverName: string;
  readonly isProductionDurable: boolean;
  readonly storageRoot: string;
  put(
    key: string,
    data: Uint8Array | string,
    options?: { contentType?: string; customMetadata?: Record<string, string> }
  ): Promise<R2ObjectMetadata>;
  get(key: string): Promise<{ body: Uint8Array; metadata: R2ObjectMetadata } | null>;
  head(key: string): Promise<R2ObjectMetadata | null>;
  delete(key: string): Promise<boolean>;
}

/**
 * Validates an object storage key to prevent directory traversal, null-byte injection,
 * relative path segments (`..`), or absolute path escapes (Prompt 03 §9 & §18).
 */
export function validateSafeStorageObjectKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > 512) {
    throw new Error('Invalid storage key: key must be between 1 and 512 characters.');
  }
  if (trimmed.includes('\0') || trimmed.includes('\\')) {
    throw new Error('Invalid storage key: null bytes and backslashes are prohibited.');
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('.')) {
    throw new Error('Invalid storage key: leading slashes or dots are prohibited.');
  }
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('..')) {
      throw new Error(`Invalid storage key "${key}": path traversal segment rejected.`);
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(seg)) {
      throw new Error(`Invalid storage key segment "${seg}": contains unsafe characters.`);
    }
  }
  return trimmed;
}

/**
 * Attachment storage backed by files under the configured application folder.
 */
export class EphemeralFilesystemR2Driver implements IR2CompatibleObjectStorageDriver {
  public readonly driverName = 'Local attachment files';
  public readonly isProductionDurable = false as const;
  public readonly storageRoot: string;

  constructor(rootDir = '/tmp/techpack-r2-preview') {
    this.storageRoot = path.resolve(rootDir);
    if (!fs.existsSync(this.storageRoot)) {
      fs.mkdirSync(this.storageRoot, { recursive: true });
    }
  }

  private resolveSafePath(key: string): string {
    const validatedKey = validateSafeStorageObjectKey(key);
    const target = path.resolve(this.storageRoot, validatedKey);
    const relative = path.relative(this.storageRoot, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('Invalid storage key: path traversal rejected.');
    }
    return target;
  }

  private isEnoentError(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    );
  }

  private async atomicWriteFile(
    targetPath: string,
    data: Uint8Array | string,
    encoding?: BufferEncoding
  ): Promise<void> {
    const tmpPath = `${targetPath}.${randomUUID()}.tmp`;
    try {
      if (typeof data === 'string') {
        await fsp.writeFile(tmpPath, data, encoding ?? 'utf-8');
      } else {
        await fsp.writeFile(tmpPath, data);
      }
      await fsp.rename(tmpPath, targetPath);
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined);
      throw err;
    }
  }

  async put(
    key: string,
    data: Uint8Array | string,
    options?: { contentType?: string; customMetadata?: Record<string, string> }
  ): Promise<R2ObjectMetadata> {
    const validatedKey = validateSafeStorageObjectKey(key);
    const filePath = this.resolveSafePath(validatedKey);
    const metaPath = `${filePath}.meta.json`;
    const dir = path.dirname(filePath);
    await fsp.mkdir(dir, { recursive: true });

    const payload: Uint8Array = typeof data === 'string' ? Buffer.from(data, 'utf-8') : data;
    await this.atomicWriteFile(filePath, payload);

    const metadata: R2ObjectMetadata = {
      key: validatedKey,
      sizeBytes: payload.byteLength,
      contentType: options?.contentType || 'application/octet-stream',
      etag: `dev-etag-${payload.byteLength}-${Date.now()}`,
      uploadedAt: new Date().toISOString(),
      customMetadata: options?.customMetadata,
    };
    await this.atomicWriteFile(metaPath, JSON.stringify(metadata, null, 2), 'utf-8');
    return metadata;
  }

  async get(key: string): Promise<{ body: Uint8Array; metadata: R2ObjectMetadata } | null> {
    const filePath = this.resolveSafePath(key);
    const metaPath = `${filePath}.meta.json`;
    try {
      const [rawBody, rawMeta] = await Promise.all([
        fsp.readFile(filePath),
        fsp.readFile(metaPath, 'utf-8'),
      ]);
      const body = new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
      const metadata = JSON.parse(rawMeta) as R2ObjectMetadata;
      return { body, metadata };
    } catch (err) {
      if (this.isEnoentError(err)) {
        return null;
      }
      throw err;
    }
  }

  async head(key: string): Promise<R2ObjectMetadata | null> {
    const filePath = this.resolveSafePath(key);
    const metaPath = `${filePath}.meta.json`;
    try {
      const rawMeta = await fsp.readFile(metaPath, 'utf-8');
      return JSON.parse(rawMeta) as R2ObjectMetadata;
    } catch (err) {
      if (this.isEnoentError(err)) {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    const metaPath = `${filePath}.meta.json`;
    const unlinkIfExists = async (targetPath: string): Promise<boolean> => {
      try {
        await fsp.unlink(targetPath);
        return true;
      } catch (err) {
        if (this.isEnoentError(err)) {
          return false;
        }
        throw err;
      }
    };
    const [existed] = await Promise.all([
      unlinkIfExists(filePath),
      unlinkIfExists(metaPath),
    ]);
    return existed;
  }
}
