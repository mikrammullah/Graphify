// Password hashing, tokens, rate limiting and input validation.
import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(actual, expected);
}
// Burn the same CPU when the email is unknown, so login timing doesn't reveal which emails exist.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
export const verifyAgainstDummy = (password) => verifyPassword(password, DUMMY_HASH);

export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function safeEqualHex(a, b) {
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Fixed-window limiter, in memory. Correct for one server process (see README).
export function rateLimiter({ max, windowMs }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
  }, windowMs).unref();
  return (key) => {
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      hits.set(key, { start: now, count: 1 });
      return false;
    }
    entry.count++;
    return entry.count > max;
  };
}

// ---------- submissions ----------
export const LIMITS = {
  usernameRe: /^[A-Za-z0-9_.]{2,24}$/,
  titleMax: 80,
  bodyMin: 40,
  bodyMax: 3000,
  audioMaxBytes: 6 * 1024 * 1024, // ~3 min of opus at 64 kbps, with headroom
  requestMaxBytes: 9 * 1024 * 1024, // base64 adds ~33%
};

// Extension + a check that the bytes really are that kind of audio, so the declared type can't be spoofed.
const AUDIO = {
  'audio/webm': { ext: 'webm', magic: (b) => b.readUInt32BE(0) === 0x1a45dfa3 },
  'audio/ogg': { ext: 'ogg', magic: (b) => b.toString('latin1', 0, 4) === 'OggS' },
  'audio/mp4': { ext: 'm4a', magic: (b) => b.toString('latin1', 4, 8) === 'ftyp' },
  'audio/mpeg': { ext: 'mp3', magic: (b) => b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
};
export const AUDIO_MIME = { webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg' };

// Usernames that would let someone pose as the brand.
const RESERVED = /^(admin|administrator|moderator|mod|support|official|staff|team|root|system)$/i;

export function validateSubmission(input, { brandName = '' } = {}) {
  const errors = {};
  const username = String(input.username ?? '').trim();
  const title = String(input.title ?? '').trim();
  const body = String(input.body ?? '').replace(/\r\n/g, '\n').trim();
  const brandSlug = brandName.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (!LIMITS.usernameRe.test(username)) errors.username = 'Use 2–24 letters, numbers, dots or underscores.';
  else if (RESERVED.test(username) || (brandSlug.length > 3 && username.toLowerCase().replace(/[^a-z0-9]/g, '').includes(brandSlug)))
    errors.username = 'That username is reserved. Please choose another.';
  if (title.length > LIMITS.titleMax) errors.title = `Keep the title under ${LIMITS.titleMax} characters.`;
  if (body.length < LIMITS.bodyMin && !input.audio) errors.body = `Write at least ${LIMITS.bodyMin} characters, or record your voice.`;
  if (body.length > LIMITS.bodyMax) errors.body = `Keep your story under ${LIMITS.bodyMax} characters.`;
  if (input.consent !== true) errors.consent = 'We can only publish your story with your permission.';

  let audio = null;
  if (input.audio) {
    const m = /^data:(audio\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/i.exec(String(input.audio));
    const kind = m && AUDIO[m[1].toLowerCase()];
    if (!kind) errors.audio = 'Unsupported audio format.';
    else {
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > LIMITS.audioMaxBytes) errors.audio = 'Recording is too long (max ~3 minutes).';
      else if (buf.length < 1000) errors.audio = 'Recording is empty.';
      else if (!kind.magic(buf)) errors.audio = 'The recording file looks damaged. Please record again.';
      else audio = { buf, ext: kind.ext };
    }
  }
  return { ok: Object.keys(errors).length === 0, errors, clean: { username, title, body, audio, consentSocial: input.consentSocial === true } };
}

export function validateRemovalRequest(input) {
  const errors = {};
  const username = String(input.username ?? '').trim().replace(/^@/, '');
  const email = String(input.email ?? '').trim();
  const message = String(input.message ?? '').trim().slice(0, 1000);
  if (!LIMITS.usernameRe.test(username)) errors.username = 'Enter the username shown on your story.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) errors.email = 'Enter an email address so we can confirm it is yours and reply.';
  return { ok: Object.keys(errors).length === 0, errors, clean: { username, email, message } };
}
