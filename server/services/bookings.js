const crypto = require('node:crypto');
const db = require('../db/connection');
const policy = require('../config/cancellation');
const { recordAudit } = require('./audit');
const { notifyBookingUsers } = require('./notifier');

function isoAfterHours(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

const createBookingTransaction = db.transaction((studentId, roomId, semesterStart, holdHours) => {
  const room = db.prepare(`
    SELECT r.id, r.price_per_semester, r.capacity, h.gender_block,
      (SELECT COUNT(*) FROM room_occupants o WHERE o.room_id = r.id AND o.checked_out_at IS NULL) +
      (SELECT COUNT(*) FROM bookings b WHERE b.room_id = r.id
        AND b.status IN ('pending', 'paid', 'partially_paid') AND b.checked_in_at IS NULL
        AND (b.status = 'paid' OR datetime(b.hold_expires_at) > datetime('now'))) AS occupied
    FROM rooms r JOIN hostels h ON h.id = r.hostel_id
    WHERE r.id = ? AND r.is_active = 1
  `).get(roomId);
  if (!room) {
    const error = new Error('Room not found');
    error.status = 404;
    throw error;
  }
  if (room.occupied >= room.capacity) {
    const error = new Error('This room is no longer available');
    error.status = 409;
    throw error;
  }

  const bookingRef = `MUST-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const holdExpiresAt = isoAfterHours(holdHours);
  const result = db.prepare(`
    INSERT INTO bookings (booking_ref, student_id, room_id, status, total_amount, semester_start, hold_expires_at)
    VALUES (?, ?, ?, 'pending', ?, ?, ?)
  `).run(bookingRef, studentId, roomId, room.price_per_semester, semesterStart, holdExpiresAt);
  return { id: Number(result.lastInsertRowid), bookingRef, roomId, totalAmount: room.price_per_semester, holdExpiresAt };
});

async function createBooking(studentId, roomId) {
  const semesterStart = process.env.SEMESTER_START_DATE || '2027-01-05';
  const holdHours = Number(process.env.BOOKING_HOLD_HOURS || 24);
  const booking = createBookingTransaction.immediate(studentId, roomId, semesterStart, holdHours);
  recordAudit(studentId, 'booking.created', 'booking', booking.id, { bookingRef: booking.bookingRef, roomId });
  await notifyBookingUsers(studentId, 'booking.created', `Reservation ${booking.bookingRef} is held for 24 hours. Pay before the hold expires.`);
  return booking;
}

const cancelBookingTransaction = db.transaction((bookingId, actorId) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!booking) {
    const error = new Error('Booking not found');
    error.status = 404;
    throw error;
  }
  if (booking.status === 'cancelled' || booking.status === 'refunded') {
    const error = new Error('This booking is already cancelled');
    error.status = 409;
    throw error;
  }

  let refundAmount = 0;
  if (!booking.checked_in_at) {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const daysBefore = Math.floor(
      (new Date(`${booking.semester_start}T00:00:00Z`).getTime() - today.getTime()) / 86400000
    );
    if (daysBefore >= policy.fullRefundDaysBeforeSemester) refundAmount = booking.paid_amount;
    else refundAmount = Math.floor(booking.paid_amount * policy.lateCancellationRefundPercent / 100);
  }
  const status = booking.paid_amount > 0 && refundAmount === booking.paid_amount ? 'refunded' : 'cancelled';
  db.prepare('UPDATE bookings SET status = ?, cancelled_at = ?, refund_amount = ? WHERE id = ?')
    .run(status, new Date().toISOString(), refundAmount, bookingId);
  if (refundAmount > 0) {
    db.prepare(`
      INSERT INTO transactions (booking_id, provider, kind, amount, status, raw_payload)
      VALUES (?, 'internal_refund', 'refund', ?, 'succeeded', ?)
    `).run(bookingId, refundAmount, JSON.stringify({ reason: 'booking_cancellation_policy' }));
  }
  recordAudit(actorId, 'booking.cancelled', 'booking', bookingId, { refundAmount });
  return { ...booking, refund_amount: refundAmount };
});

async function cancelBooking(bookingId, actorId) {
  const booking = cancelBookingTransaction.immediate(bookingId, actorId);
  await notifyBookingUsers(booking.student_id, 'booking.cancelled', `Reservation ${booking.booking_ref} was cancelled. Refund amount: KES ${booking.refund_amount}.`);
  return booking;
}

module.exports = { createBooking, cancelBooking, createBookingTransaction, cancelBookingTransaction };
