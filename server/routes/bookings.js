const express = require('express');
const PDFDocument = require('pdfkit');
const { z } = require('zod');
const db = require('../db/connection');
const { requireAuth, allowRoles } = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');
const { createBooking, cancelBooking } = require('../services/bookings');
const { startPayment, scheduleMockPayment, supportedProviders, isMockMode } = require('../services/payments');
const { registerNumericId } = require('../middleware/numericId');

const router = express.Router();
registerNumericId(router);
const bookingSchema = z.object({ roomId: z.coerce.number().int().positive() });
const paymentSchema = z.object({
  provider: z.enum(['mpesa', 'airtel', 'card', 'bank', 'paypal']),
  amount: z.coerce.number().int().positive(),
  phone: z.string().optional(),
  reference: z.string().optional()
});

function getBookingDetails(bookingId) {
  return db.prepare(`
    SELECT b.*, r.room_number, r.price_per_semester, h.name AS hostel_name,
      u.name AS student_name, u.email AS student_email
    FROM bookings b
    JOIN rooms r ON r.id = b.room_id
    JOIN hostels h ON h.id = r.hostel_id
    JOIN users u ON u.id = b.student_id
    WHERE b.id = ?
  `).get(bookingId);
}

function canViewBooking(user, booking) {
  if (!booking) return false;
  if (booking.student_id === user.id || ['warden', 'finance_officer', 'dean'].includes(user.role)) return true;
  if (user.role === 'sponsor') {
    return db.prepare('SELECT 1 FROM users WHERE id = ? AND linked_student_id = ?').get(user.id, booking.student_id) !== undefined;
  }
  return false;
}

router.get('/payments/providers', (req, res) => {
  res.json({ providers: supportedProviders(), demoMode: process.env.DEMO_MODE === 'true' });
});

router.post('/bookings', requireAuth, allowRoles('student'), requireCsrf, async (req, res, next) => {
  const parsed = bookingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Select a valid room to reserve' });
  try {
    const booking = await createBooking(req.user.id, parsed.data.roomId);
    return res.status(201).json({ booking });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
});

router.get('/bookings', requireAuth, (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  let studentId = req.user.id;
  if (req.user.role === 'sponsor') {
    const sponsor = db.prepare('SELECT linked_student_id FROM users WHERE id = ?').get(req.user.id);
    if (!sponsor || !sponsor.linked_student_id) return res.status(403).json({ error: 'No student account is linked to this sponsor' });
    studentId = sponsor.linked_student_id;
  }
  const bookings = db.prepare(`
    SELECT b.id, b.booking_ref, b.status, b.total_amount, b.paid_amount, b.semester_start,
      b.hold_expires_at, b.created_at, r.room_number, h.name AS hostel_name
    FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN hostels h ON h.id = r.hostel_id
    WHERE b.student_id = ? ORDER BY b.created_at DESC LIMIT ? OFFSET ?
  `).all(studentId, limit, (page - 1) * limit);
  const total = db.prepare('SELECT COUNT(*) AS count FROM bookings WHERE student_id = ?').get(studentId).count;
  res.json({ bookings, pagination: { page, limit, total } });
});

router.get('/bookings/reference/:reference', requireAuth, (req, res) => {
  const booking = db.prepare('SELECT id FROM bookings WHERE booking_ref = ?').get(req.params.reference);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  const details = getBookingDetails(booking.id);
  if (!canViewBooking(req.user, details)) return res.status(403).json({ error: 'Forbidden' });
  const transactions = db.prepare(`
    SELECT id, provider, kind, amount, status, bank_reference, created_at
    FROM transactions WHERE booking_id = ? ORDER BY created_at, id
  `).all(details.id);
  return res.json({ booking: details, transactions });
});

router.get('/bookings/:id', requireAuth, (req, res) => {
  const booking = getBookingDetails(Number(req.params.id));
  if (!canViewBooking(req.user, booking)) return res.status(booking ? 403 : 404).json({ error: booking ? 'Forbidden' : 'Booking not found' });
  const transactions = db.prepare(`
    SELECT id, provider, kind, amount, status, bank_reference, created_at
    FROM transactions WHERE booking_id = ? ORDER BY created_at, id
  `).all(booking.id);
  res.json({ booking, transactions });
});

router.post('/bookings/:id/payments', requireAuth, allowRoles('student'), requireCsrf, async (req, res, next) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid payment details' });
  try {
    const payment = await startPayment({
      bookingId: Number(req.params.id),
      studentId: req.user.id,
      ...parsed.data
    });
    if (payment.simulated) scheduleMockPayment(payment.paymentId);
    if (payment.checkoutUrl) payment.redirectToCheckout = true;
    return res.status(201).json({ payment });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
});

router.post('/bookings/:id/cancel', requireAuth, allowRoles('student'), requireCsrf, async (req, res, next) => {
  const booking = db.prepare('SELECT id, student_id FROM bookings WHERE id = ?').get(Number(req.params.id));
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.student_id !== req.user.id) return res.status(403).json({ error: 'You cannot cancel another student’s booking' });
  try {
    const result = await cancelBooking(booking.id, req.user.id);
    return res.json({ booking: result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
});

router.get('/bookings/:id/receipt.pdf', requireAuth, (req, res) => {
  const booking = getBookingDetails(Number(req.params.id));
  if (!canViewBooking(req.user, booking)) return res.status(booking ? 403 : 404).json({ error: booking ? 'Forbidden' : 'Booking not found' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${booking.booking_ref}-receipt.pdf"`);
  const doc = new PDFDocument({ margin: 52 });
  doc.pipe(res);
  doc.fontSize(20).fillColor('#123c31').text('MUST Hostel Booking', { align: 'center' });
  doc.moveDown().fontSize(15).fillColor('#222').text('Booking confirmation / payment receipt');
  doc.moveDown();
  doc.fontSize(11)
    .text(`Booking reference: ${booking.booking_ref}`)
    .text(`Student: ${booking.student_name} (${booking.student_email})`)
    .text(`Hostel / room: ${booking.hostel_name} / ${booking.room_number}`)
    .text(`Semester starts: ${booking.semester_start}`)
    .text(`Booking status: ${booking.status}`)
    .text(`Total: KES ${booking.total_amount.toLocaleString()}`)
    .text(`Paid: KES ${booking.paid_amount.toLocaleString()}`)
    .text(`Balance: KES ${Math.max(0, booking.total_amount - booking.paid_amount).toLocaleString()}`)
    .text(`Generated: ${new Date().toLocaleString()}`);
  doc.end();
});

router.post('/payments/:id/simulate-failure', requireAuth, allowRoles('student'), requireCsrf, async (req, res, next) => {
  const payment = db.prepare(`
    SELECT t.id, t.status, t.provider, b.student_id FROM transactions t
    JOIN bookings b ON b.id = t.booking_id
    WHERE t.id = ? AND t.kind = 'payment'
  `).get(Number(req.params.id));
  if (!payment || payment.student_id !== req.user.id) return res.status(404).json({ error: 'Payment not found' });
  if (process.env.DEMO_MODE !== 'true' || !isMockMode(payment.provider)) {
    return res.status(403).json({ error: 'Failure simulation is only available in demo mode' });
  }
  try {
    const result = await require('../services/payments').completePayment(payment.id, false, { simulation: 'manual_failure' });
    if (!result.changed) return res.status(409).json({ error: 'This payment is no longer pending' });
    return res.json({ status: 'failed' });
  } catch (error) { return next(error); }
});

module.exports = router;
