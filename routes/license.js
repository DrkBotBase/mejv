const express = require('express');
const path = require('path');
const ejs = require('ejs');
const { Resend } = require('resend');
const router = express.Router();

const { Trial, License, Activation } = require('../models/license');
const license = require('../services/license');
const { licenseLimiter, restoreLimiter } = require('../utils/limiters');

const DAY_MS = license.DAY_MS;
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const fail = (res, code, error) => res.status(code).json({ status: false, error });

/** The token's expiry for a licence check: now plus the configured days. */
const nextExpiry = () => new Date(Date.now() + license.tokenDays() * DAY_MS);

/** A licence's active devices. */
const activeDevices = (licenseId) => Activation.countDocuments({ license: licenseId, releasedAt: null });

/**
 * Emails a licence's keys to its buyer, with the app's own template. It never throws: the keys
 * exist even when the email can't go out. Returns whether it was sent.
 */
async function emailKeys(email, keys, orderId) {
  if (!resend || !email || !keys.length) return false;
  try {
    const html = await ejs.renderFile(
      path.join(__dirname, '..', 'views', 'emails', 'license-key.ejs'),
      { keys, orderId: orderId || null }
    );
    const { error } = await resend.emails.send({
      from: 'MEJV Player <licencias@email.mejv.pro>',
      to: email,
      replyTo: process.env.GMAIL || undefined,
      subject: keys.length === 1 ? 'Tu clave de MEJV Player' : 'Tus claves de MEJV Player',
      html,
      text: `Tu clave de MEJV Player:\n${keys.join('\n')}\n\nActívala en Ajustes → MEJV Pro → Activar clave.\nFunciona en hasta 3 dispositivos.`
    });
    if (error) {
      console.error('[License email]', error.message);
      return false;
    }
    return true;
  } catch (error) {
    console.error('[License email]', error.message);
    return false;
  }
}

// The key the app checks tokens with. It is public: no harm in serving it.
router.get('/key', (req, res) => {
  const key = license.publicKeyBase64();
  if (!key) return fail(res, 503, 'Las licencias no están configuradas.');
  res.json({ status: true, data: { key } });
});

/**
 * The 7-day trial of a device: started once, then the same answer forever (even after a
 * reinstall, since the device hash is the same). The app is the one that counts the days,
 * but it can only trust the signed expiry in the token.
 */
router.post('/trial', licenseLimiter, async (req, res) => {
  const { deviceHash, appVersion } = req.body || {};
  if (!license.deviceHashOk(deviceHash)) return fail(res, 400, 'Dispositivo no válido.');
  if (!license.ready()) return fail(res, 503, 'Las licencias no están configuradas.');

  const now = new Date();
  try {
    const trial = await Trial.findOneAndUpdate(
      { deviceHash },
      {
        $setOnInsert: { startedAt: now, expiresAt: new Date(now.getTime() + license.trialDays() * DAY_MS) },
        $set: { lastSeenAt: now, appVersion: String(appVersion || '').slice(0, 40) }
      },
      { upsert: true, returnDocument: 'after' }
    );
    const expired = trial.expiresAt <= now;
    res.json({
      status: true,
      data: {
        state: expired ? 'expired' : 'active',
        expiresAt: trial.expiresAt.toISOString(),
        daysLeft: license.daysLeft(trial.expiresAt, now),
        token: license.trialToken(deviceHash, trial.startedAt, trial.expiresAt)
      }
    });
  } catch (error) {
    console.error('[License trial]', error.message);
    fail(res, 500, 'No se pudo comprobar la prueba.');
  }
});

/**
 * A purchase key on a device. The same device keeps its place; a new one takes a free slot.
 */
router.post('/activate', licenseLimiter, async (req, res) => {
  const { key, deviceHash, deviceName } = req.body || {};
  const clean = license.normalizeKey(key);
  if (!clean) return fail(res, 400, 'Falta la clave.');
  if (!license.deviceHashOk(deviceHash)) return fail(res, 400, 'Dispositivo no válido.');
  if (!license.ready()) return fail(res, 503, 'Las licencias no están configuradas.');

  try {
    const found = await License.findOne({ key: clean });
    if (!found) return fail(res, 404, 'Esa clave no existe.');
    if (found.revokedAt) return fail(res, 403, 'Esa clave fue revocada.');

    const now = new Date();
    const existing = await Activation.findOne({ license: found._id, deviceHash });
    if (existing) {
      if (existing.releasedAt) {
        if (await activeDevices(found._id) >= found.maxDevices) return fail(res, 409, 'La clave ya está en el máximo de dispositivos.');
        existing.releasedAt = undefined;
        existing.deviceName = String(deviceName || '').slice(0, 60);
      }
      existing.lastSeenAt = now;
      await existing.save();
    } else {
      if (await activeDevices(found._id) >= found.maxDevices) return fail(res, 409, 'La clave ya está en el máximo de dispositivos.');
      await Activation.create({
        license: found._id, deviceHash, deviceName: String(deviceName || '').slice(0, 60), lastSeenAt: now
      });
    }

    const expiresAt = nextExpiry();
    res.json({
      status: true,
      data: {
        token: license.proToken(deviceHash, found._id, expiresAt),
        expiresAt: expiresAt.toISOString(),
        devices: await activeDevices(found._id),
        maxDevices: found.maxDevices
      }
    });
  } catch (error) {
    console.error('[License activate]', error.message);
    fail(res, 500, 'No se pudo activar la clave.');
  }
});

/** A fresh token for a device that is already activated (silent renewal). */
router.post('/check', licenseLimiter, async (req, res) => {
  const { key, deviceHash } = req.body || {};
  const clean = license.normalizeKey(key);
  if (!clean || !license.deviceHashOk(deviceHash)) return fail(res, 400, 'Faltan datos.');
  if (!license.ready()) return fail(res, 503, 'Las licencias no están configuradas.');

  try {
    const found = await License.findOne({ key: clean });
    if (!found || found.revokedAt) return fail(res, 403, 'Esa clave no está activa.');
    const activation = await Activation.findOne({ license: found._id, deviceHash, releasedAt: null });
    if (!activation) return fail(res, 403, 'Este dispositivo no está activado.');
    activation.lastSeenAt = new Date();
    await activation.save();

    const expiresAt = nextExpiry();
    res.json({
      status: true,
      data: {
        token: license.proToken(deviceHash, found._id, expiresAt),
        expiresAt: expiresAt.toISOString(),
        devices: await activeDevices(found._id),
        maxDevices: found.maxDevices
      }
    });
  } catch (error) {
    console.error('[License check]', error.message);
    fail(res, 500, 'No se pudo comprobar la clave.');
  }
});

/** Frees this device's place (to move the licence to another phone). */
router.post('/deactivate', licenseLimiter, async (req, res) => {
  const { key, deviceHash } = req.body || {};
  const clean = license.normalizeKey(key);
  if (!clean || !license.deviceHashOk(deviceHash)) return fail(res, 400, 'Faltan datos.');

  try {
    const found = await License.findOne({ key: clean });
    if (!found) return fail(res, 404, 'Esa clave no existe.');
    await Activation.updateOne(
      { license: found._id, deviceHash, releasedAt: null },
      { $set: { releasedAt: new Date() } }
    );
    res.json({ status: true, data: { devices: await activeDevices(found._id), maxDevices: found.maxDevices } });
  } catch (error) {
    console.error('[License deactivate]', error.message);
    fail(res, 500, 'No se pudo desactivar.');
  }
});

/** Sends the key again to the address of the purchase (never to one the caller invents). */
router.post('/restore', restoreLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const orderId = String(req.body?.orderId || '').trim();
  if (!email || !orderId) return fail(res, 400, 'Faltan el email y el pedido.');
  if (!resend) return fail(res, 503, 'El correo no está configurado.');

  try {
    const found = await License.findOne({ email, orderId, revokedAt: null });
    if (found) await emailKeys(email, [license.prettyKey(found.key)], found.orderId);
    // The same answer either way: this doesn't tell anyone which emails have bought something.
    res.json({ status: true, data: { message: 'Si el pedido existe, la clave se envió al email de la compra.' } });
  } catch (error) {
    console.error('[License restore]', error.message);
    fail(res, 500, 'No se pudo reenviar la clave.');
  }
});

/**
 * Makes keys by hand (a sale taken elsewhere: Ko-fi, a transfer). Guarded by the admin key.
 * Not a public route: it is the only one that can create licences until the payment webhook exists.
 */
router.post('/admin/create', async (req, res) => {
  const adminKey = process.env.ADMIN_PASSWORD;
  if (!adminKey) return fail(res, 503, 'No hay clave de administración configurada.');
  if (req.header('x-admin-key') !== adminKey) return fail(res, 401, 'No autorizado.');

  const { email, orderId, provider, count, maxDevices, note } = req.body || {};
  const many = Math.min(Math.max(1, Number(count) || 1), 20);
  const buyer = email ? String(email).toLowerCase().trim() : null;
  const order = orderId ? String(orderId).trim() : null;

  try {
    const made = [];
    for (let i = 0; i < many; i++) {
      const doc = await License.create({
        key: license.normalizeKey(license.newKey()),
        email: buyer || undefined,
        orderId: order || undefined,
        provider: provider ? String(provider).trim() : undefined,
        maxDevices: Math.max(1, Number(maxDevices) || license.maxDevices()),
        note: note ? String(note).trim() : undefined
      });
      made.push(license.prettyKey(doc.key));
    }
    const emailed = await emailKeys(buyer, made, order);
    res.json({ status: true, data: { keys: made, emailed } });
  } catch (error) {
    console.error('[License admin create]', error.message);
    fail(res, 500, 'No se pudieron crear las claves.');
  }
});

module.exports = router;
