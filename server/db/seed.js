require('dotenv').config();
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
  throw new Error('Refusing to create demo accounts in production. Set ALLOW_DEMO_SEED=true only for an intentional test deployment.');
}
const bcrypt = require('bcryptjs');
const db = require('./connection');

const users = [
  ['Ignitions Wagicheru', 'student1@must.ac.ke', 'Student@123', 'student'],
  ['Margaret Gathoni', 'student2@must.ac.ke', 'Student@123', 'student'],
  ['Brian Mutua', 'student3@must.ac.ke', 'Student@123', 'student'],
  ['Sponsor Demo', 'sponsor@must.ac.ke', 'Sponsor@123', 'sponsor'],
  ['Warden Demo', 'warden@must.ac.ke', 'Warden@123', 'warden'],
  ['Finance Officer Demo', 'finance@must.ac.ke', 'Finance@123', 'finance_officer'],
  ['Dean Demo', 'dean@must.ac.ke', 'Dean@123', 'dean']
];

const seed = db.transaction(() => {
  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role
  `);
  users.forEach(([name, email, password, role]) => insertUser.run(name, email, bcrypt.hashSync(password, 10), role));
  const studentId = db.prepare('SELECT id FROM users WHERE email = ?').get('student1@must.ac.ke').id;
  db.prepare('UPDATE users SET linked_student_id = ? WHERE email = ?').run(studentId, 'sponsor@must.ac.ke');

  const hostels = [
    ['Block A', 'male', 'Campus accommodation for male students.'],
    ['Block B', 'female', 'Campus accommodation for female students.'],
    ['Block C', 'postgraduate', 'Quiet accommodation for postgraduate students.']
  ];
  const insertHostel = db.prepare('INSERT INTO hostels (name, gender_block, description) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET gender_block = excluded.gender_block, description = excluded.description');
  hostels.forEach(hostel => insertHostel.run(...hostel));
  const hostelIds = Object.fromEntries(db.prepare('SELECT id, name FROM hostels').all().map(row => [row.name, row.id]));

  const insertRoom = db.prepare('INSERT INTO rooms (hostel_id, room_number, price_per_semester, capacity, amenities) VALUES (?, ?, ?, ?, ?) ON CONFLICT(hostel_id, room_number) DO UPDATE SET price_per_semester = excluded.price_per_semester, capacity = excluded.capacity, amenities = excluded.amenities');
  hostels.forEach(([name], hostelIndex) => {
    for (let room = 1; room <= 20; room++) {
      const number = `${String.fromCharCode(65 + hostelIndex)}${String(room).padStart(3, '0')}`;
      const capacity = room % 4 === 0 ? 2 : 3;
      const price = hostelIndex === 2 ? 26000 : 18000 + (room % 3) * 2000;
      const amenities = JSON.stringify(room % 2 ? ['Study desk', 'Wardrobe', 'Shared bathroom'] : ['Study desk', 'Wardrobe', 'Wi-Fi']);
      insertRoom.run(hostelIds[name], number, price, capacity, amenities);
    }
  });

  const student = studentId;
  const demoUserId = email => db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
  const roomId = (hostelName, roomNumber) => db.prepare(`
    SELECT id FROM rooms WHERE hostel_id = ? AND room_number = ?
  `).get(hostelIds[hostelName], roomNumber).id;
  const insertBooking = db.prepare(`
    INSERT INTO bookings (
      booking_ref, student_id, room_id, status, total_amount, paid_amount,
      semester_start, hold_expires_at, cancelled_at, refund_amount, checked_in_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(booking_ref) DO UPDATE SET
      student_id = excluded.student_id, room_id = excluded.room_id, status = excluded.status,
      total_amount = excluded.total_amount, paid_amount = excluded.paid_amount,
      semester_start = excluded.semester_start, hold_expires_at = excluded.hold_expires_at,
      cancelled_at = excluded.cancelled_at, refund_amount = excluded.refund_amount,
      checked_in_at = excluded.checked_in_at
  `);
  const futureHold = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const sampleCheckIn = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const semesterStart = process.env.SEMESTER_START_DATE || '2027-01-05';
  const demoBookings = [
    ['DEMO-PENDING', demoUserId('student2@must.ac.ke'), roomId('Block A', 'A002'), 'pending', 22000, 0, futureHold, null, 0, null],
    ['DEMO-PAID', demoUserId('student2@must.ac.ke'), roomId('Block A', 'A003'), 'paid', 18000, 18000, futureHold, null, 0, null],
    ['DEMO-PARTIAL', demoUserId('student3@must.ac.ke'), roomId('Block B', 'B001'), 'partially_paid', 20000, 6000, futureHold, null, 0, null],
    ['DEMO-CANCELLED', demoUserId('student3@must.ac.ke'), roomId('Block B', 'B002'), 'cancelled', 22000, 0, futureHold, new Date().toISOString(), 0, null],
    ['DEMO-REFUNDED', demoUserId('student2@must.ac.ke'), roomId('Block C', 'C001'), 'refunded', 26000, 10000, futureHold, new Date().toISOString(), 10000, null],
    ['DEMO-CHECKIN-1', demoUserId('student1@must.ac.ke'), roomId('Block A', 'A001'), 'paid', 20000, 20000, futureHold, null, 0, sampleCheckIn],
    ['DEMO-CHECKIN-2', demoUserId('student2@must.ac.ke'), roomId('Block A', 'A001'), 'paid', 20000, 20000, futureHold, null, 0, sampleCheckIn],
    ['DEMO-CHECKIN-3', demoUserId('student3@must.ac.ke'), roomId('Block A', 'A001'), 'paid', 20000, 20000, futureHold, null, 0, sampleCheckIn]
  ];
  demoBookings.forEach(([reference, userId, room, status, total, paid, hold, cancelledAt, refund, checkedInAt]) => {
    insertBooking.run(reference, userId, room, status, total, paid, semesterStart, hold, cancelledAt, refund, checkedInAt);
  });

  const bookingId = reference => db.prepare('SELECT id FROM bookings WHERE booking_ref = ?').get(reference).id;
  const insertTransaction = db.prepare(`
    INSERT INTO transactions (
      booking_id, provider, kind, amount, status, provider_reference,
      checkout_request_id, bank_reference, raw_payload
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider, provider_reference) DO UPDATE SET
      booking_id = excluded.booking_id, kind = excluded.kind, amount = excluded.amount,
      status = excluded.status, checkout_request_id = excluded.checkout_request_id,
      bank_reference = excluded.bank_reference, raw_payload = excluded.raw_payload,
      updated_at = CURRENT_TIMESTAMP
  `);
  const demoTransactions = [
    [bookingId('DEMO-PENDING'), 'mpesa', 'payment', 500, 'pending', 'DEMO-MPESA-PENDING', 'DEMO-CHECKOUT-001', null, { demo: true }],
    [bookingId('DEMO-PAID'), 'card', 'payment', 18000, 'succeeded', 'DEMO-CARD-PAID', null, null, { demo: true }],
    [bookingId('DEMO-PARTIAL'), 'mpesa', 'payment', 6000, 'succeeded', 'DEMO-MPESA-PARTIAL', null, null, { demo: true }],
    [bookingId('DEMO-CANCELLED'), 'bank', 'payment', 1000, 'failed', 'DEMO-BANK-FAILED', null, 'DEMO-REF-FAILED', { demo: true }],
    [bookingId('DEMO-PENDING'), 'bank', 'payment', 1000, 'awaiting_verification', 'DEMO-BANK-VERIFY', null, 'DEMO-REF-VERIFY', { demo: true }],
    [bookingId('DEMO-REFUNDED'), 'bank', 'payment', 10000, 'succeeded', 'DEMO-BANK-REFUNDED', null, 'DEMO-REF-REFUNDED', { demo: true }],
    [bookingId('DEMO-REFUNDED'), 'internal_refund', 'refund', 10000, 'succeeded', 'DEMO-REFUND-001', null, null, { reason: 'booking_cancellation_policy' }],
    [bookingId('DEMO-CHECKIN-1'), 'card', 'payment', 20000, 'succeeded', 'DEMO-CHECKIN-1-PAY', null, null, { demo: true }],
    [bookingId('DEMO-CHECKIN-2'), 'mpesa', 'payment', 20000, 'succeeded', 'DEMO-CHECKIN-2-PAY', null, null, { demo: true }],
    [bookingId('DEMO-CHECKIN-3'), 'bank', 'payment', 20000, 'succeeded', 'DEMO-CHECKIN-3-PAY', null, 'DEMO-CHECKIN-3-REF', { demo: true }]
  ];
  demoTransactions.forEach(([booking, provider, kind, amount, status, providerReference, checkout, bankReference, payload]) => {
    insertTransaction.run(booking, provider, kind, amount, status, providerReference, checkout, bankReference, JSON.stringify(payload));
  });

  const room = roomId('Block A', 'A001');
  const insertOccupant = db.prepare(`
    INSERT INTO room_occupants (room_id, student_id, checked_in_at)
    SELECT ?, ?, ? WHERE NOT EXISTS (
      SELECT 1 FROM room_occupants WHERE room_id = ? AND student_id = ? AND checked_out_at IS NULL
    )
  `);
  [student, demoUserId('student2@must.ac.ke'), demoUserId('student3@must.ac.ke')]
    .forEach(studentId => insertOccupant.run(room, studentId, sampleCheckIn, room, studentId));
});

seed();
console.log(`Seed complete: ${users.length} demo users, 3 hostels, ${db.prepare('SELECT COUNT(*) AS count FROM rooms').get().count} rooms.`);
db.close();
