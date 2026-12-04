// Create or reset a moderator account.
//   npm run admin -- you@brand.com            (prompts for the password)
//   ADMIN_PASSWORD=... npm run admin -- you@brand.com
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../lib/db.js';
import { hashPassword } from '../lib/security.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const email = (process.argv[2] || '').trim();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage: npm run admin -- moderator@yourbrand.com');
  process.exit(1);
}

async function askHidden(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => rl.output.write(s.includes(prompt) ? s : '');
  const answer = await new Promise((r) => rl.question(prompt, r));
  rl.close();
  process.stdout.write('\n');
  return answer;
}

const password = process.env.ADMIN_PASSWORD || (await askHidden('Password (min 12 characters): '));
if (password.length < 12) {
  console.error('Password must be at least 12 characters.');
  process.exit(1);
}
const ssl = { off: false, require: { rejectUnauthorized: true }, 'no-verify': { rejectUnauthorized: false } }[process.env.DATABASE_SSL || 'off'];
const store = await openStore({
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSsl: ssl,
  dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
});
const existing = await store.adminByEmail(email);
if (existing) {
  await store.setAdminPassword(existing.id, hashPassword(password));
  console.log(`Password reset for ${email}. Existing sessions were signed out.`);
} else {
  await store.insertAdmin(email, hashPassword(password), new Date().toISOString());
  console.log(`Moderator ${email} created.`);
}
await store.close();
