const crypto = require('crypto');

const DAY_MS = 24 * 60 * 60 * 1000;

// The signing key (ECDSA P-256, so the Android app can check it with the platform's own
// SHA256withECDSA). The private key is only in the server's environment.
const privateKey = (() => {
  const b64 = process.env.LICENSE_PRIVATE_KEY;
  if (!b64) return null;
  try {
    return crypto.createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' });
  } catch (error) {
    console.error('[License] LICENSE_PRIVATE_KEY is not a valid PKCS8 key:', error.message);
    return null;
  }
})();
const publicKey = privateKey ? crypto.createPublicKey(privateKey) : null;

const trialDays = () => Math.max(1, Number(process.env.LICENSE_TRIAL_DAYS) || 7);
const maxDevices = () => Math.max(1, Number(process.env.LICENSE_MAX_DEVICES) || 3);
const tokenDays = () => Math.max(1, Number(process.env.LICENSE_TOKEN_DAYS) || 90);

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

/** Whether the server can sign licences at all. */
function ready() {
  return Boolean(privateKey);
}

/** The public key the app ships with (SPKI DER, base64). */
function publicKeyBase64() {
  return publicKey ? publicKey.export({ format: 'der', type: 'spki' }).toString('base64') : null;
}

/** A signed token: base64url(payload) "." base64url(signature). */
function sign(payload) {
  if (!privateKey) throw new Error('El servidor no tiene configurada la clave de licencias.');
  const body = b64url(JSON.stringify(payload));
  const signature = crypto.sign('sha256', Buffer.from(body), privateKey);
  return `${body}.${b64url(signature)}`;
}

/** The payload of a token made here, or null if it was changed or isn't one. */
function read(token) {
  if (!publicKey) return null;
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature) return null;
  try {
    const ok = crypto.verify('sha256', Buffer.from(body), publicKey, Buffer.from(signature, 'base64url'));
    if (!ok) return null;
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/** The trial token for a device: it names the device and when the trial ends. */
function trialToken(deviceHash, startedAt, expiresAt) {
  return sign({
    v: 1,
    k: 'trial',
    d: deviceHash,
    s: Math.floor(startedAt.getTime() / 1000),
    e: Math.floor(expiresAt.getTime() / 1000)
  });
}

/** The token that unlocks the app on a device (it is renewed before it expires). */
function proToken(deviceHash, licenseId, expiresAt) {
  return sign({
    v: 1,
    k: 'pro',
    d: deviceHash,
    l: String(licenseId),
    e: Math.floor(expiresAt.getTime() / 1000)
  });
}

/** A trial's days left, rounded up, never below zero. */
function daysLeft(expiresAt, now = new Date()) {
  return Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS));
}

/** A device hash is 64 hex characters (SHA-256 made by the app). */
function deviceHashOk(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}

/** Keys are stored without spaces or dashes, in capitals. */
function normalizeKey(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// No 0/O, 1/I/L: a key read off a screen or typed on a TV should not be ambiguous.
const KEY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A new key, in groups of five ("ABCDE-FGHJK-..."). */
function newKey(groups = 6, size = 5) {
  const parts = [];
  for (let g = 0; g < groups; g++) {
    let part = '';
    for (let i = 0; i < size; i++) part += KEY_ALPHABET[crypto.randomInt(KEY_ALPHABET.length)];
    parts.push(part);
  }
  return parts.join('-');
}

/** A stored key as it is shown: in groups of five. */
function prettyKey(value) {
  return normalizeKey(value).match(/.{1,5}/g)?.join('-') || '';
}

module.exports = {
  DAY_MS,
  ready,
  publicKeyBase64,
  sign,
  read,
  trialToken,
  proToken,
  daysLeft,
  trialDays,
  maxDevices,
  tokenDays,
  deviceHashOk,
  normalizeKey,
  prettyKey,
  newKey
};
