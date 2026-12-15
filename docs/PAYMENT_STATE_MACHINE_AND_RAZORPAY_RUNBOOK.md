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
1. `requested`: Durable refund row created and refundable balance cap reserved (`requested` + `pending` + `confirmed` + `uncertain <= fee_payments.amount_paise`) **before** calling Razorpay `POST /v1/payments/:id/refund` (with `notes.refund_id` and `notes.school_id` attached).
2. `pending`: Razorpay accepted refund with `status='pending'` (awaiting bank/NPCI settlement). **Student fee ledger and paid totals are NOT reversed yet** (avoiding false unpaid dues if a bank payout later fails).
3. `confirmed`: Reached **only** when Razorpay returns `status='processed'` synchronously, via `refund.processed` webhook, via manual **Refresh Status**, or via `/api/cron/reconcile-payments`, correlated **strictly by authoritative identity** (`provider_refund_id + environment` OR validated `notes.refund_id === internal refund.id` with matching parent `payment_id`, `amount_paise`, `currency`, `school_id`, and `environment` — **never** `payment_id + amount` fallback). Reverses `payment_allocations` non-destructively (`is_reversal=true`) and recalculates `student_fees.paid_paise` & `fee_payments.status` (`partially_refunded` or `refunded`).
4. `failed`: Confirmed by Razorpay (`status='failed'` / `refund.failed` webhook); releases cap and logs a `refund_failed` reconciliation alert without reversing student fee credits.
5. `uncertain`: Timeout/429/5xx during refund initiation; never issues a second refund automatically. Admin uses **Refresh Status** or waits for webhook / cron reconciliation (`fetchRazorpayPaymentRefunds`).
6. Ambiguous or conflicting refunds (e.g., missing `notes.refund_id`, conflicting `provider_refund_id` vs sibling rows, or environment/amount mismatches) quarantine as `refund_ambiguous_identity` / `refund_provider_conflict` in `payment_reconciliations` requiring authorized manual review — ledger credits are never auto-reversed on guesswork.

*(Counter cash refunds via `method='cash'` remain synchronous `'confirmed'` inside a single transaction, and database constraint `refunds_payment_env_fk` enforces strict `(school_id, payment_id, environment)` parity with `fee_payments`.)*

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

### Delivery Latency, Retries & Secret Rotation Window
- **5-Second HTTP `2xx` Budget:** Razorpay requires webhook responses with an HTTP `2xx` status within **5 seconds** (timeouts/non-`2xx` trigger retries). Keep webhook handling fast and DB-indexed.
- **24-Hour Exponential Backoff & Auto-Disable:** Undelivered webhook events retry automatically with **exponential backoff for 24 hours** from event creation. Continuous delivery failures for 24 hours automatically disable the webhook endpoint in Razorpay (manual dashboard replay remains available for up to 7 days).
- **Zero-Downtime Secret Rotation (24–48 Hour Overlap):**
  1. Set `RAZORPAY_PREVIOUS_WEBHOOK_SECRET` to the current active secret and deploy.
  2. Rotate the secret in Razorpay Dashboard, update `RAZORPAY_WEBHOOK_SECRET` in Vercel/hosting environment variables, and deploy.
  3. Keep `RAZORPAY_PREVIOUS_WEBHOOK_SECRET` enabled for a **24–48 hour overlap window** so events queued before rotation remain verifiable during Razorpay's 24-hour retry window; unset `RAZORPAY_PREVIOUS_WEBHOOK_SECRET` only after retries drain cleanly.
- **Multi-School Merchant Isolation:** The current deployment uses a single configured Razorpay merchant key pair and webhook secret at runtime. Webhook events are attributed internally to the owning school via DB lookups on `payment_attempts`, `fee_payments`, and `refunds` (and cross-checked against `notes`). Onboarding multiple autonomous legal school entities with independent Razorpay MIDs requires per-school credential isolation and dedicated per-merchant webhook endpoints.

### Security & Quarantine Invariants
- Signature verification hashes **raw request bytes** (`req.arrayBuffer()`) before `JSON.parse`.
- Webhook environment is derived **strictly from server key credentials** (`test` vs `live`), never from payload strings.
- Tenant `school_id` is resolved **strictly from internal `payment_attempts` / `payment_intents` / `fee_payments` / `refunds` tables**, never trusted from `payload.*.entity.notes.school_id`.
- Environment mismatches, school note mismatches, amount/currency/method mismatches, uncaptured `payment.captured` claims, or ambiguous/conflicting refund identities are marked `quarantined` in `payment_webhook_events` and open deduplicated alerts in `payment_reconciliations`.

---

## 4. Separation of Cash vs UPI, Gateway Fees & Proceeds Terminology

- **Physical Cash Drawer (`public.cash_closings`)**: Totals (`cashCollectedPaise`, `cashRefundedPaise`, `liveSystemCashPaise`) filter strictly `method = 'cash'`. UPI collections and refunds never mix into daily counter cash variance.
- **Gateway Deductions & Tax**: When Razorpay reports `fee` (total fee inclusive of GST) and `tax` (GST component), `fee_payments` stores `gateway_fee_paise`, `gateway_tax_paise`, `net_settlement_paise = amount_paise - gateway_fee_paise` (calculated estimated proceeds before refunds), and `utr_number` (`acquirer_data.rrn`).
- **Estimated Net Proceeds vs Provider Bank Settlements (`/admin/fees` -> `UPI & Reconciliation`, `/admin/reports?report=fees_collection`)**:
  - Financial summaries and CSV exports explicitly separate **Gross Captured Collections**, **Gateway Fee Incl. Tax (GST)**, **Confirmed Refunds**, **Pending Refunds**, and **Estimated Net Proceeds (Gross Captured − Gateway Fee − Confirmed Refunds)**.
  - Calculated net proceeds values are internal ledger estimates and **do not confirm** actual Razorpay bank payout / settlement completion; actual bank payouts must still be verified against Razorpay Settlements.

---

## 5. Manual & Automated Recovery Playbook

1. **Interrupted Student Checkout / Closed Modal / Debited Without Receipt:**
   - Student/Parent opens `/student/fees` -> **Recent / Interrupted UPI Attempts** -> clicks **Verify / Refresh Status** (`POST /api/v1/fees/payments/upi/status`), or Admin refreshes it in `/admin/fees` -> `UPI & Reconciliation`.
   - Server queries Razorpay `GET /v1/orders/:id/payments` (or recovers order via `GET /v1/orders?receipt=INT-...`), validates `captured=true` & `amount_paise`, and issues the single official receipt idempotently.
2. **Refund Stuck in `requested` / `pending` / `uncertain` or Quarantined:**
   - Admin opens `/admin/fees` -> `UPI & Reconciliation` -> **Recent Refunds** -> clicks **Refresh** (`{ refundId }`) or **Run UPI Reconciliation Now**.
   - Any `refund_ambiguous_identity` or `refund_provider_conflict` alert must be verified in Razorpay Dashboard before manually resolving the exception row — never guess or bypass identity locks.
   - Never initiate a manual second refund while a prior refund is `requested`, `pending`, or `uncertain` (the DB cumulative cap enforces this automatically).
3. **Concurrent Cash + UPI Double Payment (`suspense_review`):**
   - Review alert in `/admin/fees` -> `UPI & Reconciliation` -> **Reconciliation Exception Queue**.
   - Initiate an online UPI refund for the duplicate receipt from the payments ledger, wait for `refund.processed` / `confirmed`, and mark the reconciliation exception `resolved` with audit note.

---

## 6. Supervised Sandbox Verification Script (`scripts/verify-razorpay-testmode.mjs`)

- **Smoke Check (Safe in Cash-Only Mode):** `node scripts/verify-razorpay-testmode.mjs --base-url=http://127.0.0.1:3000 --project-ref=<ref> --smoke-only=true` verifies Stage 1 (config, health, `/privacy`/`/terms`/`/refund-policy`/`/about`/`/contact` 200s, and webhook signature rejection) and explicitly marks full 9-stage sandbox E2E as `NOT_VERIFIED` / `SKIPPED`.
- **Full 9-Stage Sandbox Acceptance:** Requires explicit isolated test target confirmation (`--project-ref=<ref>`, `--school-code=<CODE>`, and `--authorize-sandbox-writes=true`), `ENABLE_ONLINE_PAYMENT=true` with `rzp_test_*`, `E2E_ADMIN_EMAIL`, and password supplied via `E2E_ADMIN_PASSWORD` or masked interactive prompt (CLI `--admin-password` is strictly blocked), and verifies all 9 stages sequentially (`config_smoke`, `auth_finance`, `order_creation`, `supervised_checkout`, `captured_verify`, `synthetic_webhook_replay`, `receipt_generation`, `refund_completion`, `ledger_reconciliation`). Stage 1 failure, Stage 2 failure, or `/api/v1/health` target/mode mismatch blocks all financial writes immediately. Live Razorpay Dashboard -> `payment_webhook_events` delivery is tracked independently as `NOT_VERIFIED` unless explicitly corroborated via `--provider-webhook-verified=true --provider-webhook-event-id=<evt_...>`. Any skipped or unverified stage among the 9 sandbox checks fails non-zero in full mode.

---

## 7. Compliance Pages & Commercial Go-Live Checklist

Public merchant policy pages linked in the school website footer:
- `/about` (Institutional Heritage & School Identity)
- `/contact` (Campus Address, Helpline, Email, Inquiry Form)
- `/privacy` (Privacy Policy — **draft institutional template; requires school legal approval before production go-live**)
- `/terms` (Terms & Conditions + Service Delivery Policy — **draft institutional template; requires school legal approval before production go-live**)
- `/refund-policy` (Refund & Cancellation Policy + Duplicate UPI Resolution — **draft institutional template; requires school legal approval before production go-live**)

**Checklist before setting `ENABLE_ONLINE_PAYMENT=true` in `production`:**
1. School Principal / Trust & legal counsel review and formally approve `/privacy`, `/terms`, and `/refund-policy`.
2. Bank KYC, merchant settlement account, and Razorpay Live activation approved.
3. Live webhook configured with all 5 events and strong `RAZORPAY_WEBHOOK_SECRET`.
4. Production env has `APP_ENV=production`, `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`, `NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_live_*`, `RAZORPAY_KEY_SECRET` (live), `DATABASE_SSL_MODE=verify-full`, and valid `DATABASE_SSL_CA`.
5. Staging `NOBYPASSRLS` verification (`sms_app_runtime`), backup restore test, and Test Mode E2E suite passed cleanly.
