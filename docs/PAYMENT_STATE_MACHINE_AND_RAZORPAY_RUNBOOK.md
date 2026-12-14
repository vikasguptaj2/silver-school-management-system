# Payment State Machine & Razorpay UPI Production Runbook

This document defines the canonical financial state machine, Razorpay Test/Live isolation rules, webhook setup, refund settlement guarantees, and operational recovery procedures for Silver School ERP (`SMS 2.0`).

---

## 1. Environment Modes & Activation Gate

| `APP_ENV` | Allowed Razorpay Key Prefix | `DEMO_MODE` / `NEXT_PUBLIC_DEMO_MODE` | `ENABLE_ONLINE_PAYMENT` Behavior |
|---|---|---|---|
| `local` | `rzp_test_*` (optional) | Optional | When `true`, enables UPI checkout in Sandbox Test Mode only. `rzp_live_*` is rejected. |
| `staging` / `demo` | `rzp_test_*` (optional) | Optional | When `true`, enables UPI checkout in Sandbox Test Mode only. `rzp_live_*` is rejected. |
| `production` | `rzp_live_*` **strictly required** when enabled | **Must be `false`** | Defaults to `false` (cash-only). Activation (`true`) is rejected at startup if `rzp_test_*` is present, `RAZORPAY_WEBHOOK_SECRET` is missing, or `DEMO_MODE=true`. |

### Partial Disablement Guarantee (`ENABLE_ONLINE_PAYMENT=false`)
Disabling online payment blocks **new** UPI checkout order creation (`/api/v1/fees/payments/upi/order` returns `503`), hides student/parent online payment selection controls, and keeps cash billing active. Existing historical UPI records, official receipts, `/api/v1/fees/payments/upi/verify`, `/api/v1/fees/payments/upi/status`, `/api/webhooks/razorpay`, `/api/v1/fees/payments/[id]/refund`, and `/api/cron/reconcile-payments` remain functional whenever valid environment-matching Razorpay credentials exist.

---

## 2. Canonical Payment & Refund State Machines

### A. Payment Intent (`public.payment_intents`)
1. `order_pending`: DB reservation lock (`student_fees.reserved_paise += allocation`) committed prior to calling Razorpay `POST /v1/orders`.
2. `checkout_pending`: Razorpay Order created cleanly (`payment_attempts` row recorded with `provider_order_id`, `environment`).
3. `authorized`: Gateway returned `status='authorized', captured=false`. Reservation remains locked; **no receipt is issued**.
4. `posted`: Verified `captured=true`, `status='captured'`, `currency='INR'`, `method='upi'`, exact `amount_paise`, matching `order_id`, matching active `environment`, and matching internal `school_id` + `intent_id`. Allocates fees, releases `reserved_paise`, records `gateway_fee_paise`, `gateway_tax_paise`, `net_settlement_paise`, `utr_number`, and issues official receipt `RCPT-YYYY-NNNNN`.
5. `suspense_review`: Valid capture arrived after fee charge was already paid/waived/cancelled concurrently (e.g., cash collected at counter). Money is preserved cleanly in `fee_payments(status='suspense_review')`, `reserved_paise` is released, and an open `concurrent_balance_conflict` exception is opened in `payment_reconciliations`.
6. `uncertain`: Network/5xx timeout occurred on order creation or reconciliation lookup; `reserved_paise` stays protected until verified or safely expired.
7. `failed`: Deterministic provider rejection before capture; `reserved_paise` released immediately on order creation failure, or error recorded on payment attempt (`last_error_code`, `last_error_message`) while retryable before expiry.
8. `expired`: Reconciliation confirmed `0` captured/authorized payments after `reservation_expires_at`, cleanly releasing `reserved_paise`.

### B. Online Refund (`public.refunds`, `method = 'upi'`)
1. `requested`: Durable refund row created and refundable balance cap reserved (`requested` + `pending` + `confirmed` + `uncertain <= fee_payments.amount_paise`) **before** calling Razorpay `POST /v1/payments/:id/refund`.
2. `pending`: Razorpay accepted refund with `status='pending'` (awaiting bank/NPCI settlement). **Student fee ledger and paid totals are NOT reversed yet** (avoiding false unpaid dues if a bank payout later fails).
3. `confirmed`: Reached **only** when Razorpay returns `status='processed'` synchronously, via `refund.processed` webhook, via manual **Refresh Status**, or via `/api/cron/reconcile-payments`. Reverses `payment_allocations` non-destructively (`is_reversal=true`) and recalculates `student_fees.paid_paise` & `fee_payments.status` (`partially_refunded` or `refunded`).
4. `failed`: Confirmed by Razorpay (`status='failed'` / `refund.failed` webhook); releases cap and logs a `refund_failed` reconciliation alert without reversing student fee credits.
5. `uncertain`: Timeout/429/5xx during refund initiation; never issues a second refund automatically. Admin uses **Refresh Status** or waits for webhook / cron reconciliation (`fetchRazorpayPaymentRefunds`).

*(Counter cash refunds via `method='cash'` remain synchronous `'confirmed'` inside a single transaction.)*

---

## 3. Razorpay Webhook & Signature Configuration

Configure webhooks in **Razorpay Dashboard -> Account & Settings -> Webhooks**:
- **Target URL:** `https://<your-school-domain>/api/webhooks/razorpay`
- **Secret:** Generate a cryptographically random secret (>= 32 chars) and store in `RAZORPAY_WEBHOOK_SECRET`.
- **Active Events (minimum 5):**
  1. `payment.captured`
  2. `order.paid`
  3. `payment.failed`
  4. `refund.processed`
  5. `refund.failed`

### Secret Rotation Zero-Downtime Procedure
1. Place current live secret into `RAZORPAY_PREVIOUS_WEBHOOK_SECRET` and deploy.
2. Rotate secret in Razorpay Dashboard and update `RAZORPAY_WEBHOOK_SECRET` in Vercel/hosting environment variables; deploy.
3. After 24 hours of clean webhook deliveries, unset `RAZORPAY_PREVIOUS_WEBHOOK_SECRET`.

### Security & Quarantine Invariants
- Signature verification hashes **raw request bytes** (`req.arrayBuffer()`) before `JSON.parse`.
- Webhook environment is derived **strictly from server key credentials** (`test` vs `live`), never from payload strings.
- Tenant `school_id` is resolved **strictly from internal `payment_attempts` / `payment_intents` / `refunds` tables**, never trusted from `payload.payment.entity.notes.school_id`.
- Environment mismatches, school note mismatches, amount/currency/method mismatches, or uncaptured `payment.captured` claims are marked `quarantined` in `payment_webhook_events` and open deduplicated alerts in `payment_reconciliations`.

---

## 4. Separation of Cash vs UPI & Gateway Fee Accounting

- **Physical Cash Drawer (`public.cash_closings`)**: Totals (`cashCollectedPaise`, `cashRefundedPaise`, `liveSystemCashPaise`) filter strictly `method = 'cash'`. UPI collections and refunds never mix into daily counter cash variance.
- **Gateway Deductions**: When Razorpay reports `fee` (total fee inclusive of GST) and `tax` (GST component), `fee_payments` stores `gateway_fee_paise`, `gateway_tax_paise`, `net_settlement_paise = amount_paise - gateway_fee_paise`, and `utr_number` (`acquirer_data.rrn`).
- **Admin Visibility (`/admin/fees` -> `UPI & Reconciliation`, `/admin/reports?report=fees_collection`)**: Shows gross UPI receipts, gateway deductions, net settlements, open exception alerts, interrupted intents, pending refunds, and CSV exports.

---

## 5. Manual & Automated Recovery Playbook

1. **Interrupted Student Checkout / Closed Modal / Debited Without Receipt:**
   - Student/Parent opens `/student/fees` -> **Recent / Interrupted UPI Attempts** -> clicks **Verify / Refresh Status** (`POST /api/v1/fees/payments/upi/status`), or Admin refreshes it in `/admin/fees` -> `UPI & Reconciliation`.
   - Server queries Razorpay `GET /v1/orders/:id/payments` (or recovers order via `GET /v1/orders?receipt=INT-...`), validates `captured=true` & `amount_paise`, and issues the single official receipt idempotently.
2. **Refund Stuck in `requested` / `pending` / `uncertain`:**
   - Admin opens `/admin/fees` -> `UPI & Reconciliation` -> **Recent Refunds** -> clicks **Refresh** (`{ refundId }`) or **Run UPI Reconciliation Now**.
   - Never initiate a manual second refund while a prior refund is `requested`, `pending`, or `uncertain` (the DB cumulative cap enforces this automatically).
3. **Concurrent Cash + UPI Double Payment (`suspense_review`):**
   - Review alert in `/admin/fees` -> `UPI & Reconciliation` -> **Reconciliation Exception Queue**.
   - Initiate an online UPI refund for the duplicate receipt from the payments ledger, wait for `refund.processed` / `confirmed`, and mark the reconciliation exception `resolved` with audit note.

---

## 6. Supervised Sandbox Verification Script (`scripts/verify-razorpay-testmode.mjs`)

For verifying a live Test Mode environment with real `rzp_test_*` keys (and blocked if `APP_ENV=production` or `rzp_live_*`):
- See [PRODUCTION_DEPLOYMENT.md](./PRODUCTION_DEPLOYMENT.md) and run `node scripts/verify-razorpay-testmode.mjs` against your isolated dev/staging server.

---

## 7. Compliance Pages & Commercial Go-Live Checklist

Public merchant policy pages linked in the school website footer:
- `/about` (Institutional Heritage & School Identity)
- `/contact` (Campus Address, Helpline, Email, Inquiry Form)
- `/privacy` (Privacy Policy)
- `/terms` (Terms & Conditions + Service Delivery Policy)
- `/refund-policy` (Refund & Cancellation Policy + Duplicate UPI Resolution)

**Checklist before setting `ENABLE_ONLINE_PAYMENT=true` in `production`:**
1. School Principal / Trust approves legal terms on `/privacy`, `/terms`, `/refund-policy`.
2. Bank KYC, merchant settlement account, and Razorpay Live activation approved.
3. Live webhook configured with all 5 events and strong `RAZORPAY_WEBHOOK_SECRET`.
4. Production env has `APP_ENV=production`, `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`, `NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_live_*`, `RAZORPAY_KEY_SECRET` (live), `DATABASE_SSL_MODE=verify-full`, and valid `DATABASE_SSL_CA`.
5. Staging `NOBYPASSRLS` verification (`sms_app_runtime`), backup restore test, and Test Mode E2E suite passed cleanly.
