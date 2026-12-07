# MUST Hostel Booking System

Responsive hostel booking for Meru University of Science and Technology, built with Node.js, Express, SQLite, and plain HTML/CSS/JavaScript.

## Requirements and setup

- Node.js 20 or newer
- npm

```powershell
Copy-Item .env.example .env
npm install
npm run seed
npm start
```

The app is available at [http://localhost:3000](http://localhost:3000). For a single-line Windows Command Prompt setup, use:

```cmd
npm install && npm run seed && npm start
```

`npm run reset-db` removes only the configured SQLite database and its WAL files. Run `npm run seed` afterwards to recreate the demo data. Seeding is idempotent and preserves non-demo users and bookings; reset first when you need a pristine demo.

## Demo accounts

The development login page has a one-click sign-in for each demo role:

| Role | Email | Password | Demo identity |
|---|---|---|---|
| Student | `student1@must.ac.ke` | `Student@123` | Ignitions Wagicheru |
| Student | `student2@must.ac.ke` | `Student@123` | Margaret Gathoni |
| Student | `student3@must.ac.ke` | `Student@123` | Brian Mutua |
| Sponsor | `sponsor@must.ac.ke` | `Sponsor@123` | Linked to student 1 |
| Warden | `warden@must.ac.ke` | `Warden@123` | Warden demo |
| Finance Officer | `finance@must.ac.ke` | `Finance@123` | Finance demo |
| Dean | `dean@must.ac.ke` | `Dean@123` | Dean demo |

**DEMO PASSWORDS: disable in production.** Set `NODE_ENV=production` and `DEMO_MODE=false`; the demo credential endpoint then returns no accounts and the seed script refuses to create demo users unless `ALLOW_DEMO_SEED=true` is deliberately set. Replace the development JWT secret, use HTTPS, and configure real provider credentials before deployment.

## M-PESA Daraja sandbox

1. Create a Daraja developer account and sandbox app to obtain the consumer key and consumer secret.
2. Obtain the sandbox shortcode and passkey from Daraja. Set `MPESA_ENV=sandbox`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, and the two consumer credentials in `.env`.
3. Expose the local server for callback testing with `ngrok http 3000`. Set `MPESA_CALLBACK_URL` to the public HTTPS address ending in `/api/payments/mpesa/callback`.
4. Set `DEMO_MODE=false` after all required M-PESA values are present. Submit a reservation with the student's Kenyan phone number. The STK prompt is sent to that student number; callback failure is recoverable with the status-query endpoint.
5. Keep `MPESA_RECIPIENT_PHONE` only in the private server `.env`; it is never returned by an API or rendered in the browser. Daraja STK settlement is made to the registered business shortcode, not to an arbitrary mobile number. Configure the valid registered PayBill/Till shortcode separately as `MPESA_SHORTCODE`; a personal phone number is not a substitute for that shortcode.

Without M-PESA credentials, requests run in demo mode: a simulated prompt appears, the transaction succeeds after five seconds, and the student can choose **Simulate payment failure** instead. Partial amounts are supported.

## Other payment methods

- Airtel Money uses the common provider interface and is currently a simulation stub.
- Card payments use Stripe Checkout when `STRIPE_SECRET_KEY` is configured and `DEMO_MODE=false`. Use a Stripe test key and configure `STRIPE_WEBHOOK_SECRET`; forward events with `stripe listen --forward-to localhost:3000/api/payments/stripe/webhook`.
- PayPal is optional and hidden unless `ENABLE_PAYPAL=true`; it is simulated until a provider implementation and credentials are configured.
- Bank deposit/cash references remain pending until a Finance Officer approves or rejects them.
- In demo mode, payment callbacks are idempotent, and transactions retain provider status and callback payloads.

## Notifications and cancellation

Demo notifications are logged to the console and `notifications` table. Set SMTP values to use Nodemailer email and Africa's Talking values to use SMS for users with phone numbers. Booking, payment, and cancellation events are sent to the student and any linked sponsor.

The cancellation rules are defined in [server/config/cancellation.js](server/config/cancellation.js): full refund at least seven calendar days before semester start, 50% after that window until check-in, and no refund after check-in. The semester date is configured with `SEMESTER_START_DATE`.

## Tests and load test

```powershell
npm test
npm run load-test
```

The Jest/Supertest suite covers authentication, capacity-safe reservations, idempotent M-PESA callbacks, cancellation refunds, role authorization, and bank verification. The autocannon script tests the room catalogue endpoint at 500 concurrent connections by default and writes measured results to [docs/load-test-results.json](docs/load-test-results.json).

## Role demo guide

- **Student:** sign in as student 1, browse/filter rooms, open a room, reserve it, submit a partial or full M-PESA simulation, inspect payment status, download a receipt, or cancel the booking.
- **Sponsor:** sign in as the sponsor to view bookings and payments for linked student 1.
- **Warden:** open **Role dashboard** to manage rooms and check paid students in/out.
- **Finance Officer:** review bank/cash references, approve or reject them, reconcile pending M-PESA requests, and export transaction CSV.
- **Dean:** view occupancy, net revenue by payment method, bookings by semester, export CSV/PDF, and inspect the sensitive-action audit log.

## Project layout

```text
server/       Express app, routes, middleware, services, SQLite schema and seed
public/       Plain HTML/CSS/JS pages (Tailwind and Chart.js via CDN)
tests/        Jest/Supertest tests and autocannon runner
docs/         SRS, diagrams, API list, sprint log, load-test results
```
