# Scrum sprint log

| Sprint | Story points | Stories delivered |
|---|---:|---|
| Sprint 1 — Users and room browsing | 20 | Student self-registration; role-seeded demo accounts; cookie session and CSRF; hostel/room catalogue, filters, pagination, occupancy and room detail view. |
| Sprint 2 — Booking and payment | 25 | Transactional 24-hour capacity holds; partial payments; Daraja STK push/callback/status query; Airtel/Stripe/optional PayPal provider interfaces; offline mock mode; bank reference review; idempotent transactions; cancellation refunds; notifications; confirmation and PDF receipt. |
| Sprint 3 — Administration and reporting | 25 | Warden room/occupancy dashboard; finance review/reconciliation/CSV; dean Chart.js reports and CSV/PDF; role-gated sponsor view; audit trail; 500-connection autocannon harness. |

## Verification

- Sprint 1: seeded 3 hostels/60 rooms, ran the app, verified auth tests and room APIs.
- Sprint 2: ran tests for capacity contention, M-PESA callback idempotency, cancellation refunds; ran the demo app and checked room/payment/booking pages.
- Sprint 3: ran role-protection, bank-verification, and complete Jest/Supertest suite; exercised administration and reporting endpoints in the live demo app.
- Load testing measures the local room catalogue endpoint and stores the result in `load-test-results.json`; external payment-provider latency is excluded.
