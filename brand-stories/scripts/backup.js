// Consistent snapshot of the database + audio into BACKUP_DIR/<timestamp>/. Safe while the app is running.
//   npm run backup            (keeps the newest 14 snapshots; set BACKUP_KEEP to change)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

if (process.env.DATABASE_URL) {
  console.error('This script backs up the SQLite setup. With Postgres + S3, use your providers\' automated backups (see README).');
  process.exit(1);
}
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const backupRoot = path.resolve(process.env.BACKUP_DIR || path.join(dataDir, '..', 'backups'));
const keep = Number(process.env.BACKUP_KEEP || 14);
const dest = path.join(backupRoot, new Date().toISOString().replace(/[:.]/g, '-'));

fs.mkdirSync(dest, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'stories.db'));
db.exec(`VACUUM INTO '${path.join(dest, 'stories.db').replace(/'/g, "''")}'`);
db.close();
fs.cpSync(path.join(dataDir, 'audio'), path.join(dest, 'audio'), { recursive: true });

const snapshots = fs.readdirSync(backupRoot).filter((d) => /^\d{4}-/.test(d)).sort();
for (const old of snapshots.slice(0, Math.max(0, snapshots.length - keep))) fs.rmSync(path.join(backupRoot, old), { recursive: true, force: true });
console.log(`Backup written to ${dest}`);
