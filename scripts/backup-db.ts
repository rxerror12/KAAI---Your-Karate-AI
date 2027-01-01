import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.KAAI_DATA_DIR
  ? path.resolve(process.env.KAAI_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'tournament.db');
const BACKUP_DIR = process.env.KAAI_BACKUP_DIR
  ? path.resolve(process.env.KAAI_BACKUP_DIR)
  : path.resolve(process.cwd(), 'backups');
const MAX_BACKUPS = Number(process.env.KAAI_MAX_BACKUPS || 14);

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function runBackup() {
  if (!fs.existsSync(DB_PATH)) {
    console.log(JSON.stringify({ ok: true, skipped: true, reason: `No SQLite database found at ${DB_PATH}` }));
    return;
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destDb = path.join(BACKUP_DIR, `tournament-${stamp}.db`);
  fs.copyFileSync(DB_PATH, destDb);

  const checksum = sha256File(destDb);
  const manifest = {
    createdAt: new Date().toISOString(),
    sourceDb: path.basename(DB_PATH),
    backupFile: path.basename(destDb),
    bytes: fs.statSync(destDb).size,
    sha256: checksum,
  };
  fs.writeFileSync(`${destDb}.manifest.json`, JSON.stringify(manifest, null, 2));

  // Prune old backups beyond MAX_BACKUPS
  const dbFiles = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith('tournament-') && f.endsWith('.db'))
    .sort()
    .reverse();
  for (const oldFile of dbFiles.slice(MAX_BACKUPS)) {
    fs.rmSync(path.join(BACKUP_DIR, oldFile), { force: true });
    fs.rmSync(path.join(BACKUP_DIR, `${oldFile}.manifest.json`), { force: true });
  }

  console.log(JSON.stringify({ ok: true, backupPath: destDb, ...manifest }));
}

runBackup();
