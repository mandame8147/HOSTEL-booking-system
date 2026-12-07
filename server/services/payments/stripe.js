const Stripe = require('stripe');

function isConfigured() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

function getClient() {
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

async function createPayment({ amount, bookingRef, bookingId, paymentId }) {
  const session = await getClient().checkout.sessions.create({
    mode: 'payment',
    success_url: `${process.env.APP_BASE_URL || 'http://localhost:3000'}/confirmation.html?booking=${encodeURIComponent(bookingRef)}`,
    cancel_url: `${process.env.APP_BASE_URL || 'http://localhost:3000'}/booking.html?id=${bookingId}`,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'kes',
        unit_amount: Math.round(amount * 100),
        product_data: { name: `MUST hostel booking ${bookingRef}` }
      }
    }],
    metadata: { paymentId: String(paymentId), bookingRef }
  });
  return { status: 'pending', providerReference: session.id, checkoutUrl: session.url, rawPayload: { id: session.id, url: session.url } };
}

function constructWebhookEvent(rawBody, signature) {
  if (!process.env.STRIPE_WEBHOOK_SECRET) throw new Error('Stripe webhook secret is not configured');
  return getClient().webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
}

module.exports = { createPayment, isConfigured, constructWebhookEvent };
