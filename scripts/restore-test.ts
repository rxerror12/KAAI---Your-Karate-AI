import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSqliteDatabase } from '../server/sqliteAdapter.ts';

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function verifyRestore() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaai-restore-test-'));
  try {
    const sourcePath = path.join(tempDir, 'source.db');
    const backupPath = path.join(tempDir, 'backup.db');
    const restoredPath = path.join(tempDir, 'restored.db');

    // 1. Seed a realistic SQLite database
    const srcDb = openSqliteDatabase(sourcePath);
    srcDb.exec(`
      CREATE TABLE divisions (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE athletes (id TEXT PRIMARY KEY, name TEXT NOT NULL, dojo TEXT NOT NULL);
      INSERT INTO divisions (id, name) VALUES ('d1', 'Senior Male Kumite -67kg');
      INSERT INTO athletes (id, name, dojo) VALUES ('a1', 'Test Fighter', 'KAAI Dojo');
    `);
    srcDb.close();

    // 2. Back up + compute SHA-256 manifest
    fs.copyFileSync(sourcePath, backupPath);
    const expectedHash = sha256File(backupPath);

    // 3. Restore into isolated path and verify checksum + SQLite integrity + row counts
    fs.copyFileSync(backupPath, restoredPath);
    const actualHash = sha256File(restoredPath);
    if (expectedHash !== actualHash) {
      throw new Error(`Checksum mismatch: expected ${expectedHash}, got ${actualHash}`);
    }

    const restoredDb = openSqliteDatabase(restoredPath);
    const integrity = restoredDb.pragma('integrity_check') as Array<{ integrity_check?: string }>;
    const okIntegrity =
      Array.isArray(integrity) &&
      integrity.length > 0 &&
      integrity[0].integrity_check === 'ok';
    if (!okIntegrity) {
      throw new Error(`SQLite integrity check failed: ${JSON.stringify(integrity)}`);
    }

    const divCount = (restoredDb.prepare('SELECT COUNT(*) as c FROM divisions').get() as { c: number }).c;
    const athCount = (restoredDb.prepare('SELECT COUNT(*) as c FROM athletes').get() as { c: number }).c;
    restoredDb.close();

    if (divCount !== 1 || athCount !== 1) {
      throw new Error(`Unexpected restored row counts: divisions=${divCount}, athletes=${athCount}`);
    }

    console.log(
      JSON.stringify({
        ok: true,
        integrity: 'ok',
        sha256Verified: true,
        divisions: divCount,
        athletes: athCount,
      }),
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

verifyRestore();
