const request = require('supertest');
const app = require('../server/app');
const db = require('../server/db/connection');
const { createBooking, cancelBooking } = require('../server/services/bookings');
const { startPayment, mpesa } = require('../server/services/payments');

function createFixture({ semesterStart = '2030-01-05', capacity = 1, paidAmount = 0, checkedInAt = null, withBooking = true } = {}) {
  const student = db.prepare(`
    INSERT INTO users (name, email, password_hash, role) VALUES ('Student', 'fixture@must.ac.ke', 'x', 'student')
  `).run().lastInsertRowid;
  const hostel = db.prepare("INSERT INTO hostels (name, gender_block) VALUES ('Fixture hostel', 'male')").run().lastInsertRowid;
  const room = db.prepare(`
    INSERT INTO rooms (hostel_id, room_number, price_per_semester, capacity, amenities)
    VALUES (?, 'F001', 20000, ?, '[]')
  `).run(hostel, capacity).lastInsertRowid;
  let bookingId;
  if (withBooking) {
    bookingId = db.prepare(`
      INSERT INTO bookings (booking_ref, student_id, room_id, status, total_amount, paid_amount, semester_start, hold_expires_at, checked_in_at)
      VALUES ('FIXTURE-BOOKING', ?, ?, ?, 20000, ?, ?, ?, ?)
    `).run(student, room, paidAmount ? 'partially_paid' : 'pending', paidAmount, semesterStart, new Date(Date.now() + 86400000).toISOString(), checkedInAt).lastInsertRowid;
  }
  return { studentId: Number(student), roomId: Number(room), bookingId: Number(bookingId) };
}

beforeEach(() => {
  db.exec(`
    DELETE FROM notifications;
    DELETE FROM audit_logs;
    DELETE FROM transactions;
    DELETE FROM bookings;
    DELETE FROM room_occupants;
    DELETE FROM rooms;
    DELETE FROM hostels;
    DELETE FROM users;
  `);
});

afterAll(() => db.close());

test('concurrent reservations cannot exceed room capacity', async () => {
  const { studentId, roomId } = createFixture({ withBooking: false });
  const attempt = () => createBooking(studentId, roomId);
  const results = await Promise.allSettled([attempt(), attempt()]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(result => result.status === 'rejected')[0].reason.status).toBe(409);
  expect(db.prepare('SELECT COUNT(*) AS count FROM bookings WHERE room_id = ?').get(roomId).count).toBe(1);
});

test('concurrent payment attempts reserve the remaining balance atomically', async () => {
  const { studentId, bookingId } = createFixture();
  const attempt = () => startPayment({
    bookingId,
    studentId,
    provider: 'mpesa',
    amount: 15000,
    phone: '0712345678'
  });
  const results = await Promise.allSettled([attempt(), attempt()]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(result => result.status === 'rejected')[0].reason.status).toBe(400);
  expect(db.prepare('SELECT SUM(amount) AS amount FROM transactions WHERE booking_id = ? AND status = ?')
    .get(bookingId, 'pending').amount).toBe(15000);
});

test('expired partial-payment holds release capacity and cannot accept more money', async () => {
  const { studentId, roomId, bookingId } = createFixture({ paidAmount: 1000 });
  db.prepare('UPDATE bookings SET hold_expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), bookingId);
  await expect(startPayment({
    bookingId,
    studentId,
    provider: 'mpesa',
    amount: 1000,
    phone: '0712345678'
  })).rejects.toMatchObject({ status: 409 });
  await expect(createBooking(studentId, roomId)).resolves.toMatchObject({ roomId });
});

test.each([
  ['0712345678', '254712345678'],
  ['0112345678', '254112345678'],
  ['+254712345678', '254712345678']
])('normalizes Kenyan M-PESA phone %s', (input, expected) => {
  expect(mpesa.normalizePhone(input)).toBe(expected);
});

test('rejects invalid M-PESA phone numbers', () => {
  expect(() => mpesa.normalizePhone('12345')).toThrow('valid Kenyan M-PESA phone number');
});

test('M-PESA callback is idempotent and credits a booking once', async () => {
  const { bookingId } = createFixture();
  const paymentId = db.prepare(`
    INSERT INTO transactions (booking_id, provider, amount, status, checkout_request_id)
    VALUES (?, 'mpesa', 5000, 'pending', 'ws_CO_TEST_001')
  `).run(bookingId).lastInsertRowid;
  const payload = {
    Body: {
      stkCallback: {
        MerchantRequestID: 'merchant-1',
        CheckoutRequestID: 'ws_CO_TEST_001',
        ResultCode: 0,
        ResultDesc: 'The service request is processed successfully',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'TEST123' }] }
      }
    }
  };
  const firstCallback = await request(app).post('/api/payments/mpesa/callback').send(payload);
  expect(firstCallback.status).toBe(200, JSON.stringify(firstCallback.body));
  await request(app).post('/api/payments/mpesa/callback').send(payload).expect(200);
  expect(db.prepare('SELECT paid_amount, status FROM bookings WHERE id = ?').get(bookingId))
    .toMatchObject({ paid_amount: 5000, status: 'partially_paid' });
  expect(db.prepare('SELECT status FROM transactions WHERE id = ?').get(paymentId).status).toBe('succeeded');
});

test('cancellation refunds all paid funds at least seven days before semester', async () => {
  const { studentId, bookingId } = createFixture({ semesterStart: '2035-01-05', paidAmount: 12000 });
  const result = await cancelBooking(bookingId, studentId);
  expect(result.refund_amount).toBe(12000);
  expect(db.prepare("SELECT amount, status FROM transactions WHERE kind = 'refund'").get())
    .toMatchObject({ amount: 12000, status: 'succeeded' });
  expect(db.prepare('SELECT status FROM bookings WHERE id = ?').get(bookingId).status).toBe('refunded');
});

test('cancellation exactly seven calendar days before semester receives a full refund', async () => {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 7);
  const { studentId, bookingId } = createFixture({
    semesterStart: start.toISOString().slice(0, 10),
    paidAmount: 12000
  });
  const result = await cancelBooking(bookingId, studentId);
  expect(result.refund_amount).toBe(12000);
});

test('cancellation within seven days of semester start refunds half', async () => {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 6);
  const semesterStart = start.toISOString().slice(0, 10);
  const { studentId, bookingId } = createFixture({ semesterStart, paidAmount: 12000 });
  const result = await cancelBooking(bookingId, studentId);
  expect(result.refund_amount).toBe(6000);
});

test('cancellation after check-in issues no refund', async () => {
  const { studentId, bookingId } = createFixture({
    semesterStart: '2020-01-05',
    paidAmount: 12000,
    checkedInAt: new Date().toISOString()
  });
  const result = await cancelBooking(bookingId, studentId);
  expect(result.refund_amount).toBe(0);
  expect(db.prepare("SELECT COUNT(*) AS count FROM transactions WHERE kind = 'refund'").get().count).toBe(0);
});
