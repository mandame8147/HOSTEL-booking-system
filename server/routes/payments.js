const express = require('express');
const { z } = require('zod');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');
const { completePayment, isMockMode, mpesa } = require('../services/payments');
const { registerNumericId } = require('../middleware/numericId');

const router = express.Router();
registerNumericId(router);
const callbackSchema = z.object({
  Body: z.object({
    stkCallback: z.object({
      MerchantRequestID: z.string().optional(),
      CheckoutRequestID: z.string().min(1),
      ResultCode: z.number(),
      ResultDesc: z.string().optional(),
      CallbackMetadata: z.object({
        Item: z.array(z.object({ Name: z.string(), Value: z.union([z.string(), z.number()]) })).optional()
      }).optional()
    })
  })
});

router.post('/mpesa/callback', async (req, res, next) => {
  const parsed = callbackSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid M-PESA callback payload' });
  const callback = parsed.data.Body.stkCallback;
  const payment = db.prepare(`
    SELECT id FROM transactions
    WHERE provider = 'mpesa' AND checkout_request_id = ? AND kind = 'payment'
  `).get(callback.CheckoutRequestID);
  if (!payment) return res.status(404).json({ error: 'Payment request not found' });
  const metadata = callback.CallbackMetadata && callback.CallbackMetadata.Item
    ? Object.fromEntries(callback.CallbackMetadata.Item.map(item => [item.Name, item.Value]))
    : {};
  const success = callback.ResultCode === 0;
  const receipt = metadata.MpesaReceiptNumber ? String(metadata.MpesaReceiptNumber) : null;
  try {
    await completePayment(payment.id, success, req.body, receipt);
    return res.json({ Result: 'Accepted' });
  } catch (error) { return next(error); }
});

router.get('/mpesa/status/:id', requireAuth, requireCsrf, async (req, res, next) => {
  const payment = db.prepare(`
    SELECT t.*, b.student_id FROM transactions t JOIN bookings b ON b.id = t.booking_id
    WHERE t.id = ? AND t.provider = 'mpesa' AND t.kind = 'payment'
  `).get(Number(req.params.id));
  if (!payment || payment.student_id !== req.user.id) return res.status(404).json({ error: 'Payment not found' });
  if (payment.status !== 'pending' || isMockMode('mpesa')) return res.json({ status: payment.status });
  if (!payment.checkout_request_id) return res.status(409).json({ error: 'M-PESA request is not ready for status query' });
  try {
    const result = await mpesa.queryStatus({ checkoutRequestId: payment.checkout_request_id });
    if (result.ResultCode !== undefined) {
      await completePayment(payment.id, Number(result.ResultCode) === 0, result, null);
    }
    return res.json({ status: db.prepare('SELECT status FROM transactions WHERE id = ?').get(payment.id).status, provider: result });
  } catch (error) { return next(error); }
});

module.exports = router;
