const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const db = require('../db/connection');
const { cookieOptions, requireAuth } = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');

const router = express.Router();
const credentialsSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128)
});
const registrationSchema = credentialsSchema.extend({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().regex(/^(?:\+?254|0)[17]\d{8}$/).optional().or(z.literal(''))
});

router.post('/register', requireCsrf, async (req, res, next) => {
  const parsed = registrationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please provide a valid name, email, and password (at least 8 characters)' });

  const { name, email, password, phone } = parsed.data;
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const result = db.prepare(
      'INSERT INTO users (name, email, password_hash, role, phone) VALUES (?, ?, ?, ?, ?)'
    ).run(name, email.toLowerCase(), passwordHash, 'student', phone || null);
    return res.status(201).json({ id: result.lastInsertRowid, name, email: email.toLowerCase(), role: 'student' });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'An account with that email already exists' });
    }
    return next(error);
  }
});

router.post('/login', requireCsrf, async (req, res, next) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email and password' });

  const user = db.prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ?')
    .get(parsed.data.email.toLowerCase());
  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  try {
    if (!await bcrypt.compare(parsed.data.password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
  } catch (error) { return next(error); }

  const token = jwt.sign(
    { id: user.id, name: user.name, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '8h' }
  );
  res.cookie('hostel_token', token, cookieOptions);
  return res.json({ id: user.id, name: user.name, email: user.email, role: user.role });
});

router.post('/logout', requireCsrf, (req, res) => {
  res.clearCookie('hostel_token', cookieOptions);
  return res.json({ message: 'Logged out' });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

module.exports = router;
