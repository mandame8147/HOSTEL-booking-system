const express = require('express');
const PDFDocument = require('pdfkit');
const { z } = require('zod');
const db = require('../db/connection');
const { requireAuth, allowRoles } = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');
const { recordAudit } = require('../services/audit');
const { notifyBookingUsers } = require('../services/notifier');
const { completePayment, isMockMode, mpesa } = require('../services/payments');
const { registerNumericId } = require('../middleware/numericId');

const router = express.Router();
registerNumericId(router);
const roomSchema = z.object({
  hostelId: z.coerce.number().int().positive(),
  roomNumber: z.string().trim().min(1).max(20),
  pricePerSemester: z.coerce.number().int().nonnegative(),
  capacity: z.coerce.number().int().positive().max(20),
  amenities: z.array(z.string().trim().min(1).max(40)).max(12).default([])
});
const decisionSchema = z.object({ approve: z.boolean() });

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function sendCsv(res, filename, headers, rows) {
  const csv = [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`\uFEFF${csv}`);
}

const checkInTransaction = db.transaction((bookingId, actorId) => {
  const booking = db.prepare(`
    SELECT b.*, r.capacity FROM bookings b JOIN rooms r ON r.id = b.room_id WHERE b.id = ?
  `).get(bookingId);
  if (!booking) throw Object.assign(new Error('Booking not found'), { status: 404 });
  if (booking.status !== 'paid') throw Object.assign(new Error('Booking must be fully paid before check-in'), { status: 409 });
  if (booking.checked_in_at) throw Object.assign(new Error('Student is already checked in'), { status: 409 });
  const occupied = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM room_occupants WHERE room_id = ? AND checked_out_at IS NULL) +
      (SELECT COUNT(*) FROM bookings WHERE room_id = ? AND status IN ('pending', 'paid', 'partially_paid')
        AND checked_in_at IS NULL AND (status = 'paid' OR datetime(hold_expires_at) > datetime('now'))) AS count
  `).get(booking.room_id, booking.room_id).count;
  if (occupied > booking.capacity) throw Object.assign(new Error('Room has no available bed'), { status: 409 });

  db.prepare('INSERT INTO room_occupants (room_id, student_id) VALUES (?, ?)').run(booking.room_id, booking.student_id);
  db.prepare('UPDATE bookings SET checked_in_at = ? WHERE id = ?').run(new Date().toISOString(), bookingId);
  recordAudit(actorId, 'occupancy.checked_in', 'booking', bookingId, { studentId: booking.student_id, roomId: booking.room_id });
  return booking;
});

const checkOutTransaction = db.transaction((bookingId, actorId) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!booking) throw Object.assign(new Error('Booking not found'), { status: 404 });
  if (!booking.checked_in_at) throw Object.assign(new Error('Student is not checked in'), { status: 409 });
  const occupant = db.prepare(`
    SELECT id FROM room_occupants WHERE room_id = ? AND student_id = ? AND checked_out_at IS NULL
  `).get(booking.room_id, booking.student_id);
  if (!occupant) throw Object.assign(new Error('Active occupancy record not found'), { status: 409 });
  const checkedOutAt = new Date().toISOString();
  db.prepare('UPDATE room_occupants SET checked_out_at = ? WHERE id = ?').run(checkedOutAt, occupant.id);
  recordAudit(actorId, 'occupancy.checked_out', 'booking', bookingId, { studentId: booking.student_id, roomId: booking.room_id });
  return { booking, checkedOutAt };
});

router.get('/bookings', requireAuth, allowRoles('warden', 'finance_officer', 'dean'), (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const bookings = db.prepare(`
    SELECT b.id, b.booking_ref, b.status, b.total_amount, b.paid_amount, b.hold_expires_at,
      b.checked_in_at, u.name AS student_name, u.email AS student_email,
      r.room_number, h.name AS hostel_name,
      EXISTS (SELECT 1 FROM room_occupants o WHERE o.room_id = r.id AND o.student_id = b.student_id AND o.checked_out_at IS NULL) AS currently_checked_in
    FROM bookings b JOIN users u ON u.id = b.student_id
    JOIN rooms r ON r.id = b.room_id JOIN hostels h ON h.id = r.hostel_id
    ORDER BY b.created_at DESC LIMIT ? OFFSET ?
  `).all(limit, (page - 1) * limit);
  const total = db.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
  res.json({ bookings, pagination: { page, limit, total } });
});

router.post('/rooms', requireAuth, allowRoles('warden'), requireCsrf, (req, res) => {
  const parsed = roomSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid room details' });
  if (!db.prepare('SELECT 1 FROM hostels WHERE id = ?').get(parsed.data.hostelId)) {
    return res.status(400).json({ error: 'Select an existing hostel' });
  }
  try {
    const result = db.prepare(`
      INSERT INTO rooms (hostel_id, room_number, price_per_semester, capacity, amenities)
      VALUES (?, ?, ?, ?, ?)
    `).run(parsed.data.hostelId, parsed.data.roomNumber, parsed.data.pricePerSemester, parsed.data.capacity, JSON.stringify(parsed.data.amenities));
    recordAudit(req.user.id, 'room.created', 'room', result.lastInsertRowid, parsed.data);
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'That room number already exists in this hostel' });
    throw error;
  }
});

router.put('/rooms/:id', requireAuth, allowRoles('warden'), requireCsrf, (req, res) => {
  const parsed = roomSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid room details' });
  if (!db.prepare('SELECT 1 FROM hostels WHERE id = ?').get(parsed.data.hostelId)) {
    return res.status(400).json({ error: 'Select an existing hostel' });
  }
  const occupancy = db.prepare(`
    SELECT (SELECT COUNT(*) FROM room_occupants WHERE room_id = ? AND checked_out_at IS NULL) +
      (SELECT COUNT(*) FROM bookings WHERE room_id = ? AND status IN ('pending', 'paid', 'partially_paid')
        AND checked_in_at IS NULL AND (status = 'paid' OR datetime(hold_expires_at) > datetime('now'))) AS count
  `).get(Number(req.params.id), Number(req.params.id)).count;
  if (parsed.data.capacity < occupancy) return res.status(409).json({ error: 'Capacity cannot be lower than current occupancy or reservations' });
  let result;
  try {
    result = db.prepare(`
      UPDATE rooms SET hostel_id = ?, room_number = ?, price_per_semester = ?, capacity = ?, amenities = ?
      WHERE id = ? AND is_active = 1
    `).run(parsed.data.hostelId, parsed.data.roomNumber, parsed.data.pricePerSemester, parsed.data.capacity, JSON.stringify(parsed.data.amenities), Number(req.params.id));
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'That room number already exists in this hostel' });
    throw error;
  }
  if (result.changes === 0) return res.status(404).json({ error: 'Room not found' });
  recordAudit(req.user.id, 'room.updated', 'room', req.params.id, parsed.data);
  return res.json({ message: 'Room updated' });
});

router.delete('/rooms/:id', requireAuth, allowRoles('warden'), requireCsrf, (req, res) => {
  const occupancy = db.prepare(`
    SELECT (SELECT COUNT(*) FROM room_occupants WHERE room_id = ? AND checked_out_at IS NULL) +
      (SELECT COUNT(*) FROM bookings WHERE room_id = ? AND status IN ('pending', 'paid', 'partially_paid')
        AND checked_in_at IS NULL AND (status = 'paid' OR datetime(hold_expires_at) > datetime('now'))) AS count
  `).get(Number(req.params.id), Number(req.params.id)).count;
  if (occupancy > 0) return res.status(409).json({ error: 'Room cannot be removed while it has occupants or active reservations' });
  const result = db.prepare('UPDATE rooms SET is_active = 0 WHERE id = ? AND is_active = 1').run(Number(req.params.id));
  if (result.changes === 0) return res.status(404).json({ error: 'Room not found' });
  recordAudit(req.user.id, 'room.removed', 'room', req.params.id);
  return res.json({ message: 'Room removed from the catalogue' });
});

router.post('/bookings/:id/check-in', requireAuth, allowRoles('warden'), requireCsrf, (req, res, next) => {
  try {
    const booking = checkInTransaction.immediate(Number(req.params.id), req.user.id);
    return res.json({ message: 'Student checked in', bookingId: booking.id });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
});

router.post('/bookings/:id/check-out', requireAuth, allowRoles('warden'), requireCsrf, (req, res, next) => {
  try {
    const result = checkOutTransaction.immediate(Number(req.params.id), req.user.id);
    return res.json({ message: 'Student checked out', checkedOutAt: result.checkedOutAt });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
});

router.get('/transactions', requireAuth, allowRoles('finance_officer'), (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const transactions = db.prepare(`
    SELECT t.id, t.booking_id, b.booking_ref, u.name AS student_name, t.provider, t.kind,
      t.amount, t.status, t.bank_reference, t.provider_reference, t.created_at
    FROM transactions t JOIN bookings b ON b.id = t.booking_id
    JOIN users u ON u.id = b.student_id
    ORDER BY t.created_at DESC LIMIT ? OFFSET ?
  `).all(limit, (page - 1) * limit);
  const total = db.prepare('SELECT COUNT(*) AS count FROM transactions').get().count;
  res.json({ transactions, pagination: { page, limit, total } });
});

router.post('/transactions/:id/verify', requireAuth, allowRoles('finance_officer'), requireCsrf, async (req, res, next) => {
  const parsed = decisionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose approve or reject' });
  const transaction = db.prepare(`
    SELECT t.*, b.student_id, b.status AS booking_status, b.booking_ref
    FROM transactions t JOIN bookings b ON b.id = t.booking_id
    WHERE t.id = ? AND t.provider = 'bank' AND t.kind = 'payment'
  `).get(Number(req.params.id));
  if (!transaction) return res.status(404).json({ error: 'Bank payment not found' });
  if (transaction.status !== 'awaiting_verification') return res.status(409).json({ error: 'This payment has already been reviewed' });

  const result = db.transaction(() => {
    const status = parsed.data.approve ? 'succeeded' : 'failed';
    const updated = db.prepare(`
      UPDATE transactions SET status = ?, raw_payload = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'awaiting_verification'
    `).run(status, JSON.stringify({ verifiedBy: req.user.id, approved: parsed.data.approve }), transaction.id);
    if (!updated.changes) return false;
    if (parsed.data.approve) {
      db.prepare('UPDATE bookings SET paid_amount = paid_amount + ? WHERE id = ?').run(transaction.amount, transaction.booking_id);
      if (transaction.booking_status === 'cancelled' || transaction.booking_status === 'refunded') {
        db.prepare(`
          INSERT INTO transactions (booking_id, provider, kind, amount, status, raw_payload)
          VALUES (?, 'internal_refund', 'refund', ?, 'succeeded', ?)
        `).run(transaction.booking_id, transaction.amount, JSON.stringify({ reason: 'bank_verified_after_cancellation', transactionId: transaction.id }));
        db.prepare(`
          UPDATE bookings SET refund_amount = refund_amount + ?,
            status = CASE WHEN refund_amount + ? >= paid_amount THEN 'refunded' ELSE status END
          WHERE id = ?
        `).run(transaction.amount, transaction.amount, transaction.booking_id);
      } else {
        db.prepare('UPDATE bookings SET status = CASE WHEN paid_amount >= total_amount THEN ? ELSE ? END WHERE id = ?')
          .run('paid', 'partially_paid', transaction.booking_id);
      }
    }
    recordAudit(req.user.id, parsed.data.approve ? 'payment.bank_verified' : 'payment.bank_rejected', 'transaction', transaction.id, { amount: transaction.amount });
    return true;
  }).immediate();

  if (!result) return res.status(409).json({ error: 'This payment has already been reviewed' });
  if (parsed.data.approve) {
    const refunded = transaction.booking_status === 'cancelled' || transaction.booking_status === 'refunded';
    await notifyBookingUsers(
      transaction.student_id,
      refunded ? 'payment.refunded' : 'payment.received',
      refunded
        ? `Bank payment for cancelled reservation ${transaction.booking_ref} was verified and refunded (KES ${transaction.amount}).`
        : `Bank payment for reservation ${transaction.booking_ref} was verified (KES ${transaction.amount}).`
    );
  }
  return res.json({ status: parsed.data.approve ? 'succeeded' : 'failed' });
});

router.post('/mpesa/reconcile', requireAuth, allowRoles('finance_officer'), requireCsrf, async (req, res, next) => {
  const pending = db.prepare(`
    SELECT id, checkout_request_id FROM transactions
    WHERE provider = 'mpesa' AND kind = 'payment' AND status = 'pending'
  `).all();
  const results = [];
  try {
    for (const payment of pending) {
      if (isMockMode('mpesa') || !payment.checkout_request_id) {
        results.push({ paymentId: payment.id, status: 'pending', reason: 'query unavailable' });
        continue;
      }
      const result = await mpesa.queryStatus({ checkoutRequestId: payment.checkout_request_id });
      if (result.ResultCode !== undefined) {
        await completePayment(payment.id, Number(result.ResultCode) === 0, result, null);
      }
      results.push({ paymentId: payment.id, status: result.ResultCode === undefined ? 'pending' : Number(result.ResultCode) === 0 ? 'succeeded' : 'failed' });
    }
  } catch (error) { return next(error); }
  recordAudit(req.user.id, 'payment.mpesa_reconciled', 'transactions', 'pending', { checked: results.length });
  return res.json({ checked: results.length, results });
});

router.get('/transactions.csv', requireAuth, allowRoles('finance_officer'), (req, res) => {
  const rows = db.prepare(`
    SELECT t.id, b.booking_ref, u.name AS student, t.provider, t.kind, t.amount, t.status,
      t.bank_reference, t.created_at
    FROM transactions t JOIN bookings b ON b.id = t.booking_id
    JOIN users u ON u.id = b.student_id ORDER BY t.created_at DESC
  `).all().map(row => Object.values(row));
  sendCsv(res, 'must-transactions.csv', ['ID', 'Booking', 'Student', 'Provider', 'Type', 'Amount KES', 'Status', 'Reference', 'Created'], rows);
});

function getReports() {
  const occupancy = db.prepare(`
    SELECT h.id, h.name AS hostel_name, h.gender_block,
      COALESCE(SUM(r.capacity), 0) AS capacity,
      COALESCE(SUM((SELECT COUNT(*) FROM room_occupants o WHERE o.room_id = r.id AND o.checked_out_at IS NULL)), 0) +
      COALESCE(SUM((SELECT COUNT(*) FROM bookings b WHERE b.room_id = r.id
        AND b.status IN ('pending', 'paid', 'partially_paid') AND b.checked_in_at IS NULL
        AND (b.status = 'paid' OR datetime(b.hold_expires_at) > datetime('now')))), 0) AS occupied
    FROM hostels h LEFT JOIN rooms r ON r.hostel_id = h.id AND r.is_active = 1
    GROUP BY h.id ORDER BY h.name
  `).all();
  const revenue = db.prepare(`
    SELECT provider, SUM(CASE WHEN kind = 'payment' THEN amount ELSE -amount END) AS amount
    FROM transactions WHERE status = 'succeeded' GROUP BY provider ORDER BY provider
  `).all();
  const bookingsPerSemester = db.prepare(`
    SELECT semester_start, COUNT(*) AS bookings FROM bookings GROUP BY semester_start ORDER BY semester_start
  `).all();
  return { occupancy, revenue, bookingsPerSemester };
}

router.get('/reports', requireAuth, allowRoles('dean'), (req, res) => res.json(getReports()));

router.get('/reports.csv', requireAuth, allowRoles('dean'), (req, res) => {
  const reports = getReports();
  const rows = [
    ['Occupancy per hostel', '', ''],
    ...reports.occupancy.map(row => [row.hostel_name, `${row.occupied}/${row.capacity}`, `${row.gender_block} block`]),
    ['', '', ''],
    ['Net revenue per method (KES)', '', ''],
    ...reports.revenue.map(row => [row.provider, row.amount, '']),
    ['', '', ''],
    ['Bookings per semester', '', ''],
    ...reports.bookingsPerSemester.map(row => [row.semester_start, row.bookings, ''])
  ];
  sendCsv(res, 'must-reports.csv', ['Report', 'Value', 'Details'], rows);
});

router.get('/reports.pdf', requireAuth, allowRoles('dean'), (req, res) => {
  const reports = getReports();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="must-reports.pdf"');
  const doc = new PDFDocument({ margin: 48 });
  doc.pipe(res);
  doc.fontSize(20).fillColor('#123c31').text('MUST Hostel Booking — Reports');
  doc.moveDown().fontSize(14).fillColor('#222').text('Occupancy per hostel');
  reports.occupancy.forEach(row => doc.fontSize(10).text(`${row.hostel_name}: ${row.occupied} occupied / ${row.capacity} beds`));
  doc.moveDown().fontSize(14).text('Net revenue per payment method');
  reports.revenue.forEach(row => doc.fontSize(10).text(`${row.provider}: KES ${Number(row.amount).toLocaleString()}`));
  doc.moveDown().fontSize(14).text('Bookings per semester');
  reports.bookingsPerSemester.forEach(row => doc.fontSize(10).text(`${row.semester_start}: ${row.bookings} bookings`));
  doc.end();
});

router.get('/audit-logs', requireAuth, allowRoles('warden', 'finance_officer', 'dean'), (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const logs = db.prepare(`
    SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at, u.name AS actor_name
    FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.created_at DESC, a.id DESC LIMIT ?
  `).all(limit);
  res.json({ logs });
});

module.exports = router;
