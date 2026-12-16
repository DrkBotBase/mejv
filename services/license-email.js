const path = require('path');
const ejs = require('ejs');
const { Resend } = require('resend');

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.LICENSE_EMAIL_FROM || 'MEJV Player <licencias@email.mejv.pro>';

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
      from: FROM,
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

module.exports = { emailKeys, canEmail: Boolean(resend) };
