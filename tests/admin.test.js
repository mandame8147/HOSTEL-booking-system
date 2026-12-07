const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../server/app');
const db = require('../server/db/connection');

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

async function loginAs(role, email) {
  db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(role, email, bcrypt.hashSync('Password@123', 4), role);
  const agent = request.agent(app);
  const csrf = (await agent.get('/api/csrf-token')).body.csrfToken;
  await agent.post('/api/auth/login').set('x-csrf-token', csrf)
    .send({ email, password: 'Password@123' }).expect(200);
  return { agent, csrf };
}

function createBankPayment() {
  const student = db.prepare(`
    INSERT INTO users (name, email, password_hash, role) VALUES ('Student', 'student@must.ac.ke', 'x', 'student')
  `).run().lastInsertRowid;
  const hostel = db.prepare("INSERT INTO hostels (name, gender_block) VALUES ('Finance hostel', 'male')").run().lastInsertRowid;
  const room = db.prepare(`
    INSERT INTO rooms (hostel_id, room_number, price_per_semester, capacity) VALUES (?, 'M001', 20000, 2)
  `).run(hostel).lastInsertRowid;
  const booking = db.prepare(`
    INSERT INTO bookings (booking_ref, student_id, room_id, status, total_amount, semester_start, hold_expires_at)
    VALUES ('BANK-BOOKING', ?, ?, 'pending', 20000, '2030-01-05', ?)
  `).run(student, room, new Date(Date.now() + 86400000).toISOString()).lastInsertRowid;
  const transaction = db.prepare(`
    INSERT INTO transactions (booking_id, provider, amount, status, bank_reference)
    VALUES (?, 'bank', 20000, 'awaiting_verification', 'BANK-REF-001')
  `).run(booking).lastInsertRowid;
  return { bookingId: Number(booking), transactionId: Number(transaction) };
}

test('warden room administration is role protected and audited', async () => {
  const { agent, csrf } = await loginAs('warden', 'warden@must.ac.ke');
  const hostel = db.prepare("INSERT INTO hostels (name, gender_block) VALUES ('Warden hostel', 'female')").run().lastInsertRowid;
  const created = await agent.post('/api/admin/rooms').set('x-csrf-token', csrf).send({
    hostelId: Number(hostel), roomNumber: 'W001', pricePerSemester: 24000, capacity: 2, amenities: ['Wi-Fi']
  }).expect(201);
  expect(db.prepare('SELECT action FROM audit_logs WHERE entity_id = ?').get(String(created.body.id)).action).toBe('room.created');

  const student = await loginAs('student', 'student@must.ac.ke');
  await student.agent.post('/api/admin/rooms').set('x-csrf-token', student.csrf).send({
    hostelId: Number(hostel), roomNumber: 'W002', pricePerSemester: 24000, capacity: 2, amenities: []
  }).expect(403);
});

test('finance verification credits a bank payment once', async () => {
  const { transactionId, bookingId } = createBankPayment();
  const { agent, csrf } = await loginAs('finance_officer', 'finance@must.ac.ke');
  await agent.post(`/api/admin/transactions/${transactionId}/verify`).set('x-csrf-token', csrf)
    .send({ approve: true }).expect(200);
  await agent.post(`/api/admin/transactions/${transactionId}/verify`).set('x-csrf-token', csrf)
    .send({ approve: true }).expect(409);
  expect(db.prepare('SELECT status, paid_amount FROM bookings WHERE id = ?').get(bookingId))
    .toMatchObject({ status: 'paid', paid_amount: 20000 });
});
