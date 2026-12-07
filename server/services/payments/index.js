const crypto = require('node:crypto');
const db = require('../../db/connection');
const mpesa = require('./mpesa');
const stripe = require('./stripe');
const { notifyBookingUsers } = require('../notifier');
const { recordAudit } = require('../audit');

const providerModules = {
  mpesa,
  airtel: { isConfigured: () => false, createPayment: async () => ({ status: 'pending', rawPayload: { mode: 'stub' } }) },
  card: stripe,
  paypal: { isConfigured: () => false, createPayment: async () => ({ status: 'pending', rawPayload: { mode: 'stub' } }) }
};

function isMockMode(provider) {
  if (process.env.DEMO_MODE === 'true') return true;
  const implementation = providerModules[provider];
  return !implementation || !implementation.isConfigured();
}

function supportedProviders() {
  const providers = [
    { id: 'mpesa', name: 'M-PESA STK Push', enabled: true },
    { id: 'airtel', name: 'Airtel Money', enabled: true },
    { id: 'card', name: 'Card', enabled: true },
    { id: 'bank', name: 'Bank deposit / cash', enabled: true }
  ];
  if (process.env.ENABLE_PAYPAL === 'true') providers.push({ id: 'paypal', name: 'PayPal', enabled: true });
  return providers;
}

const reservePaymentTransaction = db.transaction(({ bookingId, studentId, provider, amount, reference }) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ? AND student_id = ?').get(bookingId, studentId);
  if (!booking) throw Object.assign(new Error('Booking not found'), { status: 404 });
  if (booking.status === 'cancelled' || booking.status === 'refunded') {
    throw Object.assign(new Error('This booking is cancelled'), { status: 409 });
  }
  if (booking.status !== 'paid' && Date.parse(booking.hold_expires_at) <= Date.now()) {
    throw Object.assign(new Error('The 24-hour reservation hold has expired'), { status: 409 });
  }
  const pendingAmount = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS amount FROM transactions
    WHERE booking_id = ? AND kind = 'payment' AND status IN ('pending', 'awaiting_verification')
  `).get(bookingId).amount;
  const balance = booking.total_amount - booking.paid_amount - pendingAmount;
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > balance) {
    throw Object.assign(new Error(`Payment must be between KES 1 and KES ${Math.max(0, balance)}`), { status: 400 });
  }
  const transactionRef = `demo-${crypto.randomUUID()}`;
  const result = db.prepare(`
    INSERT INTO transactions (booking_id, provider, kind, amount, status, provider_reference, bank_reference, raw_payload)
    VALUES (?, ?, 'payment', ?, ?, ?, ?, ?)
  `).run(
    bookingId,
    provider,
    amount,
    provider === 'bank' && process.env.DEMO_MODE !== 'true' ? 'awaiting_verification' : 'pending',
    transactionRef,
    reference || null,
    JSON.stringify({ receivedReference: reference || null })
  );
  return {
    id: Number(result.lastInsertRowid),
    providerReference: transactionRef,
    bookingRef: booking.booking_ref
  };
});

async function startPayment({ bookingId, studentId, provider, amount, phone, reference }) {
  if (!supportedProviders().some(item => item.id === provider)) throw Object.assign(new Error('Unsupported payment provider'), { status: 400 });
  if (provider === 'bank' && (!reference || reference.trim().length < 3 || reference.trim().length > 100)) {
    throw Object.assign(new Error('Enter the bank deposit or cash reference number'), { status: 400 });
  }
  let payerPhone = phone;
  if (provider === 'mpesa') {
    try {
      payerPhone = mpesa.normalizePhone(phone);
    } catch (error) {
      throw Object.assign(error, { status: 400 });
    }
    db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(payerPhone, studentId);
  }

  const transaction = reservePaymentTransaction.immediate({
    bookingId,
    studentId,
    provider,
    amount,
    reference: reference && reference.trim()
  });
  recordAudit(studentId, 'payment.initiated', 'transaction', transaction.id, { provider, amount });
  if (provider === 'bank' && process.env.DEMO_MODE !== 'true') {
    return { paymentId: transaction.id, status: 'awaiting_verification', message: 'Reference submitted for Finance Officer verification' };
  }

  if (isMockMode(provider)) {
    return {
      paymentId: transaction.id,
      status: 'pending',
      simulated: true,
      message: 'A simulated payment prompt has been sent. This payment will complete in about 5 seconds.',
      simulateFailureAvailable: true
    };
  }

  try {
    const result = await providerModules[provider].createPayment({
      bookingRef: transaction.bookingRef,
      bookingId,
      amount,
      phone: payerPhone,
      paymentId: transaction.id
    });
    db.prepare(`
      UPDATE transactions SET status = ?, provider_reference = ?, checkout_request_id = ?, raw_payload = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      result.status,
      result.providerReference || transaction.providerReference,
      result.checkoutRequestId || null,
      JSON.stringify(result.rawPayload || {}),
      transaction.id
    );
    return {
      paymentId: transaction.id,
      status: result.status,
      checkoutUrl: result.checkoutUrl || null,
      message: result.message || 'Payment request sent'
    };
  } catch (error) {
    db.prepare('UPDATE transactions SET status = ?, raw_payload = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run('failed', JSON.stringify({ error: error.message }), transaction.id);
    throw Object.assign(new Error(error.message), { status: 502 });
  }
}

const settleTransaction = db.transaction((paymentId, success, rawPayload, providerReference) => {
  const payment = db.prepare('SELECT * FROM transactions WHERE id = ? AND kind = ?').get(paymentId, 'payment');
  if (!payment) throw Object.assign(new Error('Payment not found'), { status: 404 });
  if (payment.status !== 'pending') return { changed: false, payment };

  const status = success ? 'succeeded' : 'failed';
  db.prepare(`
    UPDATE transactions SET status = ?, provider_reference = COALESCE(?, provider_reference), raw_payload = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending'
  `).run(status, providerReference || null, JSON.stringify(rawPayload || {}), paymentId);
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(payment.booking_id);
  recordAudit(null, success ? 'payment.received' : 'payment.failed', 'transaction', paymentId, {
    amount: payment.amount,
    provider: payment.provider
  });
  if (success) {
    db.prepare('UPDATE bookings SET paid_amount = paid_amount + ? WHERE id = ?').run(payment.amount, booking.id);
    if (booking.status === 'cancelled' || booking.status === 'refunded') {
      db.prepare(`
        INSERT INTO transactions (booking_id, provider, kind, amount, status, raw_payload)
        VALUES (?, 'internal_refund', 'refund', ?, 'succeeded', ?)
      `).run(booking.id, payment.amount, JSON.stringify({ reason: 'payment_after_cancellation', paymentId }));
      db.prepare(`
        UPDATE bookings SET refund_amount = refund_amount + ?,
          status = CASE WHEN refund_amount + ? >= paid_amount THEN 'refunded' ELSE status END
        WHERE id = ?
      `).run(payment.amount, payment.amount, booking.id);
    } else {
      db.prepare('UPDATE bookings SET status = CASE WHEN paid_amount >= total_amount THEN ? ELSE ? END WHERE id = ?')
        .run('paid', 'partially_paid', booking.id);
    }
  }
  return { changed: true, payment, booking, status };
});

async function completePayment(paymentId, success, rawPayload, providerReference) {
  const result = settleTransaction.immediate(paymentId, success, rawPayload, providerReference);
  if (result.changed && result.booking) {
    const refunded = success && ['cancelled', 'refunded'].includes(result.booking.status);
    const state = refunded ? 'payment.refunded' : success ? 'payment.received' : 'payment.failed';
    const outcome = refunded ? 'received and refunded' : success ? 'received' : 'failed';
    await notifyBookingUsers(result.booking.student_id, state, `Payment for reservation ${result.booking.booking_ref}: ${outcome} (KES ${result.payment.amount}).`);
  }
  return result;
}

function scheduleMockPayment(paymentId) {
  if (!isMockMode(db.prepare('SELECT provider FROM transactions WHERE id = ?').get(paymentId).provider)) return;
  const timer = setTimeout(() => {
    completePayment(paymentId, true, { simulation: 'automatic_success' })
      .catch(error => console.error(`Mock payment ${paymentId} failed: ${error.message}`));
  }, 5000);
  if (timer.unref) timer.unref();
}

function recordExternalWebhook(rawBody, signature) {
  const event = stripe.constructWebhookEvent(rawBody, signature);
  if (event.type === 'checkout.session.completed') {
    const paymentId = Number(event.data.object.metadata && event.data.object.metadata.paymentId);
    if (Number.isSafeInteger(paymentId) && paymentId > 0) {
      return completePayment(paymentId, true, event.data.object, event.data.object.id);
    }
  }
  return Promise.resolve({ ignored: true });
}

module.exports = { completePayment, isMockMode, mpesa, recordExternalWebhook, scheduleMockPayment, startPayment, supportedProviders };
