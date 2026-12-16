const crypto = require('crypto');
const axios = require('axios');

const BASE = process.env.FIRUX_BASE_URL || 'https://api.firux.co/v1';

const apiKey = () => process.env.FIRUX_API_KEY || '';
const webhookSecret = () => process.env.FIRUX_WEBHOOK_SECRET || '';

/** Whether the server has what it needs to charge and to check Firux's webhooks. */
const configured = () => Boolean(apiKey() && webhookSecret());

/** HMAC-SHA256 of "{timestamp}.{raw body}", as Firux signs every webhook (lowercase hex). */
function signature(rawBody, timestamp, secret) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

/**
 * Checks a webhook: one of its `v1=` signatures must match ours, and it must be recent
 * (Firux sends more than one while a secret is rotated; any of them may match).
 */
function verifyWebhook(rawBody, headers, secret = webhookSecret()) {
  if (!secret) return false;
  const timestamp = headers['firux-timestamp'];
  if (!timestamp) return false;
  const expected = signature(rawBody, timestamp, secret);
  const sent = String(headers['firux-signature'] || '')
    .split(',')
    .map(part => part.trim().replace(/^v1=/, ''));
  const matches = sent.some(one =>
    one.length === expected.length && crypto.timingSafeEqual(Buffer.from(one), Buffer.from(expected))
  );
  if (!matches) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  return Number.isFinite(age) && age < 300;
}

/** Makes a Bre-B charge; the answer has payment_url and qr_emv. Idempotent per call. */
async function createCharge({ amount, reference, description }) {
  if (!apiKey()) throw new Error('Firux no está configurado.');

  const response = await axios.post(
    `${BASE}/charges`,
    { amount, external_reference: reference, description },
    {
      headers: {
        Authorization: `Bearer ${apiKey()}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID()
      },
      timeout: 30000,
      validateStatus: () => true
    }
  );

  if (response.status < 200 || response.status >= 300) {
    throw new Error(response.data?.error?.message || `Firux HTTP ${response.status}`);
  }
  return response.data;
}

module.exports = { configured, signature, verifyWebhook, createCharge, BASE };
