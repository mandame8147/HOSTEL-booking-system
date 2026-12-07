# SRS summary

## Purpose and scope

The MUST Hostel Booking System lets university students browse accommodation, reserve a bed, pay in full or partially, and manage cancellations. Sponsors can monitor linked student bookings. Wardens maintain rooms and occupancy; Finance Officers verify offline payments and reconcile mobile money; the Dean reviews reports and sensitive actions.

## Actors

- Student (self-registering account)
- Sponsor (seeded/administratively provisioned; linked to a student)
- Warden
- Finance Officer
- Dean
- Payment providers and notification services

## Functional requirements

1. Authenticate users with role-based access; only students may self-register.
2. Browse and filter active hostel rooms by block, price, capacity, and current availability; inspect price, amenities, capacity, and occupancy.
3. Hold a room for 24 hours; reserve capacity atomically to prevent overbooking.
4. Accept partial/full payments from M-PESA, Airtel, card, bank deposit, or cash; retain transaction state and raw provider payloads.
5. Process callbacks idempotently; issue a booking confirmation and downloadable PDF receipt.
6. Apply cancellation refunds based on the configured semester start and check-in state.
7. Notify the student and linked sponsor about booking, payment, and cancellation events.
8. Allow wardens to manage rooms and check students in/out; Finance Officers to review transactions and export CSV; the Dean to review charts, reports, exports, and audit history.

## Non-functional requirements

- Responsive pages usable on mobile and desktop; no frontend build step.
- SQLite indexes, WAL mode, pagination, slow-request logging, and parameterized queries.
- Zod request validation, bcrypt password hashes, JWT in an httpOnly SameSite cookie, CSRF token checks, Helmet, and rate-limited authentication.
- No production demo credential disclosure; no secrets in logs or source-controlled environment files.
- The room-catalogue load-test harness uses 500 concurrent connections and records actual results in `load-test-results.json`. Provider latency is excluded from that local capacity measurement.

## Assumptions and external dependencies

Live M-PESA STK settlement requires Daraja credentials, a registered business shortcode/passkey, a public HTTPS callback, and a student's valid Kenyan phone number. Stripe needs test-mode credentials and webhook signing secret. Airtel and PayPal are optional/stubbed. Email and SMS integrations are opt-in.
