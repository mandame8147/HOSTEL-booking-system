require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('node:path');
const db = require('./db/connection');
const authRoutes = require('./routes/auth');
const roomRoutes = require('./routes/rooms');
const bookingRoutes = require('./routes/bookings');
const paymentRoutes = require('./routes/payments');
const adminRoutes = require('./routes/admin');
const stripeWebhook = require('./routes/stripeWebhook');
const { csrfToken } = require('./middleware/csrf');

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be configured in production');
}
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'local-development-secret-change-before-deploy';

const app = express();
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.post('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }), stripeWebhook);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false }));
app.use((req, res, next) => {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    if (elapsedMs > 500) console.warn(`Slow request ${req.method} ${req.path}: ${elapsedMs.toFixed(1)}ms`);
  });
  next();
});
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.get('/api/csrf-token', csrfToken);
app.get('/api/demo-accounts', (req, res) => {
  if (process.env.NODE_ENV === 'production' || process.env.DEMO_MODE !== 'true') {
    return res.json({ demoAccounts: [] });
  }
  return res.json({
    demoAccounts: [
      { role: 'Student', name: 'Ignitions Wagicheru', email: 'student1@must.ac.ke', password: 'Student@123' },
      { role: 'Student', name: 'Margaret Gathoni', email: 'student2@must.ac.ke', password: 'Student@123' },
      { role: 'Student', name: 'Brian Mutua', email: 'student3@must.ac.ke', password: 'Student@123' },
      { role: 'Sponsor', name: 'Sponsor', email: 'sponsor@must.ac.ke', password: 'Sponsor@123' },
      { role: 'Warden', name: 'Warden', email: 'warden@must.ac.ke', password: 'Warden@123' },
      { role: 'Finance', name: 'Finance Officer', email: 'finance@must.ac.ke', password: 'Finance@123' },
      { role: 'Dean', name: 'Dean', email: 'dean@must.ac.ke', password: 'Dean@123' }
    ]
  });
});
app.use('/api/auth', authRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', bookingRoutes);
app.use('/api', roomRoutes);
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('/room/:id', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'room.html')));
app.use((err, req, res, next) => {
  console.error('Request failed:', err.message);
  if (res.headersSent) return next(err);
  return res.status(500).json({ error: 'An unexpected server error occurred' });
});

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, () => console.log(`MUST Hostel Booking System listening on http://localhost:${port}`));
  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = app;
