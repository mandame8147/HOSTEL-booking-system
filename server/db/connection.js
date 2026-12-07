const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
require('dotenv').config();

const configuredPath = process.env.DATABASE_PATH || './data/hostel.sqlite';
const databasePath = path.resolve(process.cwd(), configuredPath);
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student', 'sponsor', 'warden', 'finance_officer', 'dean')),
    linked_student_id INTEGER REFERENCES users(id),
    phone TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS hostels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    gender_block TEXT NOT NULL CHECK (gender_block IN ('male', 'female', 'postgraduate')),
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hostel_id INTEGER NOT NULL REFERENCES hostels(id),
    room_number TEXT NOT NULL,
    price_per_semester INTEGER NOT NULL CHECK (price_per_semester >= 0),
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    amenities TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1,
    UNIQUE(hostel_id, room_number)
  );
  CREATE TABLE IF NOT EXISTS room_occupants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    student_id INTEGER NOT NULL REFERENCES users(id),
    checked_in_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    checked_out_at TEXT
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_ref TEXT NOT NULL UNIQUE,
    student_id INTEGER NOT NULL REFERENCES users(id),
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'partially_paid', 'cancelled', 'refunded')),
    total_amount INTEGER NOT NULL CHECK (total_amount > 0),
    paid_amount INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    semester_start TEXT NOT NULL,
    hold_expires_at TEXT NOT NULL,
    checked_in_at TEXT,
    cancelled_at TEXT,
    refund_amount INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER NOT NULL REFERENCES bookings(id),
    provider TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'refund')),
    amount INTEGER NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed', 'awaiting_verification')),
    provider_reference TEXT,
    checkout_request_id TEXT,
    bank_reference TEXT,
    raw_payload TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(provider, provider_reference)
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id),
    channel TEXT NOT NULL,
    event_type TEXT NOT NULL,
    recipient TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'sent',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_rooms_hostel ON rooms(hostel_id, is_active);
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_occupants_room ON room_occupants(room_id, checked_out_at);
  CREATE INDEX IF NOT EXISTS idx_bookings_room_status ON bookings(room_id, status, hold_expires_at);
  CREATE INDEX IF NOT EXISTS idx_bookings_student ON bookings(student_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_transactions_booking ON transactions(booking_id, status);
  CREATE INDEX IF NOT EXISTS idx_transactions_provider ON transactions(provider, status);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
`);

const bookingSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bookings'").get().sql;
if (!bookingSchema.includes("'refunded'")) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    CREATE TABLE bookings_next (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_ref TEXT NOT NULL UNIQUE,
      student_id INTEGER NOT NULL REFERENCES users(id),
      room_id INTEGER NOT NULL REFERENCES rooms(id),
      status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'partially_paid', 'cancelled', 'refunded')),
      total_amount INTEGER NOT NULL CHECK (total_amount > 0),
      paid_amount INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
      semester_start TEXT NOT NULL,
      hold_expires_at TEXT NOT NULL,
      checked_in_at TEXT,
      cancelled_at TEXT,
      refund_amount INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO bookings_next (
      id, booking_ref, student_id, room_id, status, total_amount, paid_amount,
      semester_start, hold_expires_at, checked_in_at, cancelled_at, refund_amount, created_at
    )
    SELECT id, booking_ref, student_id, room_id, status, total_amount, paid_amount,
      semester_start, hold_expires_at, checked_in_at, cancelled_at, refund_amount, created_at
    FROM bookings;
    DROP TABLE bookings;
    ALTER TABLE bookings_next RENAME TO bookings;
  `);
  db.pragma('foreign_keys = ON');
}
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_bookings_room_status ON bookings(room_id, status, hold_expires_at);
  CREATE INDEX IF NOT EXISTS idx_bookings_student ON bookings(student_id, created_at);
`);

const userColumns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
if (!userColumns.includes('phone')) db.exec('ALTER TABLE users ADD COLUMN phone TEXT');

const basePrepare = db.prepare.bind(db);
const slowQueryThresholdMs = Number(process.env.SLOW_QUERY_THRESHOLD_MS || 100);
db.prepare = sql => {
  const statement = basePrepare(sql);
  const execute = method => (...params) => {
    const started = process.hrtime.bigint();
    try {
      return statement[method](...params);
    } finally {
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
      if (elapsedMs >= slowQueryThresholdMs) {
        console.warn(`[slow query] ${elapsedMs.toFixed(1)}ms ${sql.replace(/\s+/g, ' ').slice(0, 200)}`);
      }
    }
  };
  return {
    get: execute('get'),
    all: execute('all'),
    run: execute('run')
  };
};

module.exports = db;
