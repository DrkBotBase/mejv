const mongoose = require('mongoose');

// A free trial, one per device. The device is only ever named by a hash the app makes.
const trialSchema = new mongoose.Schema({
  deviceHash: { type: String, required: true, unique: true, index: true },
  startedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  lastSeenAt: { type: Date },
  appVersion: { type: String }
}, { timestamps: true });

// A paid licence: the key sent after a purchase, and who it was for.
const licenseSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, index: true },
  email: { type: String, lowercase: true, trim: true },
  orderId: { type: String, trim: true },
  provider: { type: String, trim: true },
  maxDevices: { type: Number, default: 3 },
  issuedAt: { type: Date, default: Date.now },
  revokedAt: { type: Date },
  note: { type: String }
}, { timestamps: true });

// One device using a licence. Released when the listener frees it.
const activationSchema = new mongoose.Schema({
  license: { type: mongoose.Schema.Types.ObjectId, ref: 'License', required: true, index: true },
  deviceHash: { type: String, required: true },
  deviceName: { type: String },
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date },
  releasedAt: { type: Date }
}, { timestamps: true });

activationSchema.index({ license: 1, deviceHash: 1 }, { unique: true });

// A checkout waiting for its payment: the email is asked before paying, so the key can be sent
// when the gateway confirms. The reference is what the gateway sends back.
const orderSchema = new mongoose.Schema({
  reference: { type: String, required: true, unique: true, index: true },
  provider: { type: String, required: true },
  email: { type: String, lowercase: true, trim: true, required: true },
  amount: { type: Number, required: true },
  currency: { type: String, default: 'COP' },
  /** The gateway's own id (a Firux charge, a PayPal transaction). */
  externalId: { type: String, index: true },
  paymentUrl: { type: String },
  /** PENDING → PROCESSING (a webhook is on it) → PAID; FAILED when the charge couldn't be made. */
  status: { type: String, default: 'PENDING' },
  paidAt: { type: Date },
  licenseId: { type: mongoose.Schema.Types.ObjectId, ref: 'License' },
  emailed: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = {
  Trial: mongoose.models.Trial || mongoose.model('Trial', trialSchema),
  License: mongoose.models.License || mongoose.model('License', licenseSchema),
  Activation: mongoose.models.Activation || mongoose.model('Activation', activationSchema),
  Order: mongoose.models.Order || mongoose.model('Order', orderSchema)
};
