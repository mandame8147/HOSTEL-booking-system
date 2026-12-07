# API list

All JSON mutations require a CSRF token from `GET /api/csrf-token` in the `X-CSRF-Token` header, except third-party callbacks. Session JWTs are set in an httpOnly cookie. Role requirements are noted per route.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | Public | Health check |
| GET | `/api/csrf-token` | Public | Issue CSRF cookie/token |
| GET | `/api/demo-accounts` | Demo only | Return development one-click login accounts |
| POST | `/api/auth/register` | Public + CSRF | Register student |
| POST | `/api/auth/login` | Public + CSRF | Create session |
| POST | `/api/auth/logout` | Public + CSRF | Clear session |
| GET | `/api/auth/me` | Authenticated | Current user |
| GET | `/api/hostels` | Public | Hostel catalogue |
| GET | `/api/rooms` | Public | Filtered/paginated room list |
| GET | `/api/rooms/:id` | Public | Room details and occupancy |
| GET | `/api/payments/providers` | Public | Enabled checkout methods |
| POST | `/api/bookings` | Student + CSRF | Atomically hold an available room |
| GET | `/api/bookings` | Student/Sponsor | Own or linked student's bookings |
| GET | `/api/bookings/:id` | Owner, linked sponsor, or staff | Booking and transaction details |
| GET | `/api/bookings/reference/:reference` | Owner, linked sponsor, or staff | Confirmation by booking reference |
| POST | `/api/bookings/:id/payments` | Student + CSRF | Start partial/full payment |
| POST | `/api/bookings/:id/cancel` | Owner student + CSRF | Cancel and apply refund policy |
| GET | `/api/bookings/:id/receipt.pdf` | Owner, linked sponsor, or staff | Download PDF receipt |
| POST | `/api/payments/:id/simulate-failure` | Owner student + CSRF; demo only | Simulate provider failure |
| POST | `/api/payments/mpesa/callback` | Daraja callback | Process idempotent STK result |
| GET | `/api/payments/mpesa/status/:id` | Owner + CSRF | Query payment status fallback |
| POST | `/api/payments/stripe/webhook` | Stripe signature | Process Checkout webhook |
| GET | `/api/admin/bookings` | Warden/Finance/Dean | Paginated booking operations list |
| POST/PUT/DELETE | `/api/admin/rooms[/:id]` | Warden + CSRF | Add/edit/deactivate room |
| POST | `/api/admin/bookings/:id/check-in` | Warden + CSRF | Check in fully paid student |
| POST | `/api/admin/bookings/:id/check-out` | Warden + CSRF | Check out student |
| GET | `/api/admin/transactions` | Finance Officer | Paginated transaction list |
| POST | `/api/admin/transactions/:id/verify` | Finance Officer + CSRF | Approve/reject bank/cash reference |
| POST | `/api/admin/mpesa/reconcile` | Finance Officer + CSRF | Query pending M-PESA requests |
| GET | `/api/admin/transactions.csv` | Finance Officer | Export transaction CSV |
| GET | `/api/admin/reports` | Dean | Occupancy, payment revenue, semester bookings |
| GET | `/api/admin/reports.csv` | Dean | Export reports CSV |
| GET | `/api/admin/reports.pdf` | Dean | Export reports PDF |
| GET | `/api/admin/audit-logs` | Warden/Finance/Dean | Recent sensitive-action log |
