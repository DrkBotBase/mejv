const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const { Order, License } = require('../models/license');
const license = require('../services/license');
const firux = require('../services/firux');
const { emailKeys } = require('../services/license-email');
const { shopLimiter } = require('../utils/limiters');

const PRICE_COP = () => Math.max(2000, Number(process.env.LICENSE_PRICE_COP) || 20000);
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Starts a Bre-B checkout: asks the email first (the key goes there), makes the charge and
 * sends the browser to Firux's payment page. A form gets a redirect; a client gets JSON.
 */
router.post('/firux', shopLimiter, async (req, res) => {
  const wantsHtml = req.accepts(['json', 'html']) === 'html';
  const email = String(req.body?.email || '').trim().toLowerCase();

  if (!EMAIL.test(email)) {
    if (wantsHtml) return res.redirect('/shop?error=' + encodeURIComponent('Escribe un email válido.'));
    return res.status(400).json({ status: false, error: 'Email no válido.' });
  }
  if (!firux.configured()) {
    if (wantsHtml) return res.redirect('/shop?error=' + encodeURIComponent('El pago aún no está configurado.'));
    return res.status(503).json({ status: false, error: 'Firux no está configurado.' });
  }

  let order = null;
  try {
    const reference = 'MEJV-' + crypto.randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase();
    order = await Order.create({
      reference,
      provider: 'firux',
      email,
      amount: PRICE_COP(),
      currency: 'COP'
    });

    const charge = await firux.createCharge({
      amount: order.amount,
      reference,
      description: 'MEJV Pro · licencia para 3 dispositivos'
    });

    order.externalId = charge.id;
    order.paymentUrl = charge.payment_url;
    await order.save();

    if (wantsHtml) return res.redirect(303, charge.payment_url);
    return res.status(201).json({
      status: true,
      data: {
        id: charge.id,
        reference,
        amount: charge.amount,
        payment_url: charge.payment_url,
        qr_emv: charge.qr_emv
      }
    });
  } catch (error) {
    if (order) {
      order.status = 'FAILED';
      await order.save().catch(() => {});
    }
    console.error('[Firux charge]', error.message);
    if (wantsHtml) return res.redirect('/shop?error=' + encodeURIComponent('No se pudo iniciar el pago. Inténtalo de nuevo.'));
    return res.status(502).json({ status: false, error: error.message });
  }
});

/**
 * Firux's webhook: a charge was paid. The signature is checked first, then the order is
 * claimed so a repeated delivery can't make two licences, and the key is emailed.
 */
router.post('/firux/webhook', async (req, res) => {
  const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
  if (!firux.verifyWebhook(raw, req.headers)) return res.status(401).json({ error: 'invalid signature' });

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return res.status(400).json({ error: 'invalid body' });
  }

  if (event.type !== 'charge.paid') return res.json({ received: true });
  // A live connection only takes live events; a test one may take either (it is what the panel sends).
  if (String(process.env.FIRUX_API_KEY || '').startsWith('firux_live_') && event.livemode !== true) {
    return res.status(400).json({ error: 'test event' });
  }

  const data = event.data || {};
  if (data.status !== 'PAID') return res.json({ received: true });

  const order = await Order.findOne({ reference: data.external_reference });
  if (!order) {
    console.warn('[Firux webhook] no order for', data.external_reference);
    return res.json({ received: true });
  }
  if (order.status === 'PAID') return res.json({ received: true });

  const paid = Number(data.amount_paid ?? data.amount);
  if (paid !== Number(order.amount) || (data.currency && data.currency !== order.currency)) {
    console.error('[Firux webhook] amount mismatch', paid, order.amount);
    return res.status(422).json({ error: 'amount' });
  }

  try {
    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, status: { $in: ['PENDING', 'FAILED'] } },
      { $set: { status: 'PROCESSING' } },
      { returnDocument: 'after' }
    );
    // Another delivery is already working on it.
    if (!claimed) return res.json({ received: true });

    let doc = claimed.licenseId ? await License.findById(claimed.licenseId) : null;
    if (!doc) {
      doc = await License.create({
        key: license.normalizeKey(license.newKey()),
        email: claimed.email,
        // The reference the buyer sees ("MEJV-…"), not the gateway's internal id: it is what
        // "Restore purchase" asks for. The charge id stays in the order.
        orderId: claimed.reference,
        provider: 'firux',
        maxDevices: license.maxDevices(),
        note: 'Firux checkout'
      });
      await Order.updateOne({ _id: claimed._id }, { $set: { licenseId: doc._id } });
    }

    const emailed = await emailKeys(claimed.email, [license.prettyKey(doc.key)], claimed.reference);
    await Order.updateOne(
      { _id: claimed._id },
      { $set: { status: 'PAID', paidAt: new Date(), emailed } }
    );
    return res.json({ received: true });
  } catch (error) {
    // Back to PENDING, so Firux's retry can finish it (the licence, if made, is reused by id).
    await Order.updateOne({ _id: order._id, status: 'PROCESSING' }, { $set: { status: 'PENDING' } }).catch(() => {});
    console.error('[Firux webhook]', error.message);
    return res.status(500).json({ error: 'retry' });
  }
});

module.exports = router;
