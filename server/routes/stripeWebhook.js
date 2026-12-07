const { recordExternalWebhook } = require('../services/payments');

async function stripeWebhook(req, res, next) {
  const signature = req.get('stripe-signature');
  if (!signature) return res.status(400).json({ error: 'Missing Stripe signature' });
  try {
    await recordExternalWebhook(req.body, signature);
    return res.json({ received: true });
  } catch (error) {
    if (error.type === 'StripeSignatureVerificationError') return res.status(400).json({ error: 'Invalid Stripe signature' });
    return next(error);
  }
}

module.exports = stripeWebhook;
