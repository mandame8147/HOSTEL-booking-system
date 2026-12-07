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

test('students can register and then log in with a session cookie', async () => {
  const agent = request.agent(app);
  const tokenResponse = await agent.get('/api/csrf-token').expect(200);
  const csrf = tokenResponse.body.csrfToken;
  await agent.post('/api/auth/register').set('x-csrf-token', csrf)
    .send({ name: 'Test Student', email: 'test@must.ac.ke', password: 'Password@123' }).expect(201);
  const login = await agent.post('/api/auth/login').set('x-csrf-token', csrf)
    .send({ email: 'test@must.ac.ke', password: 'Password@123' }).expect(200);
  expect(login.body.role).toBe('student');
  await agent.get('/api/auth/me').expect(200);
});

test('registration rejects malformed input and duplicate emails', async () => {
  const agent = request.agent(app);
  const csrf = (await agent.get('/api/csrf-token')).body.csrfToken;
  await agent.post('/api/auth/register').set('x-csrf-token', csrf).send({ name: 'A', email: 'nope', password: 'short' }).expect(400);
  await agent.post('/api/auth/register').set('x-csrf-token', csrf).send({ name: 'Test Student', email: 'dupe@must.ac.ke', password: 'Password@123' }).expect(201);
  await agent.post('/api/auth/register').set('x-csrf-token', csrf).send({ name: 'Other Student', email: 'dupe@must.ac.ke', password: 'Password@123' }).expect(409);
});
