# ADR-005: Integer-Paise Financial Ledger & Razorpay UPI Test Mode Architecture

- **Status:** Proposed (Phase 00)
- **Date:** 2026-12-08
- **Decision Drivers:** `docs/05_PAYMENT_SECURITY.md` (`PAY-01..22`), `DB-02..DB-06`, `BUG-011..014`, strict scope constraint (Cash + Razorpay UPI only).

## Context

Currently, `packages/database/src/schema/fees.ts` and `apps/api/src/modules/fees/fees.service.ts` store fee amounts as `numeric(10, 2)` parsed with JS `parseFloat`, forbid partial/split payments via `.unique()` on `fee_payments.student_fee_id`, block multiple fee heads per month via unique `(studentId, academicSessionId, month)`, physically `DELETE` rows in `revertPayment`, suffer from `'unpaid'` vs `'due'` status mismatch, and have no Razorpay integration.

## Decision

1. **Strict Integer-Paise Arithmetic (`BIGINT` / `INTEGER`):** Store every fee amount, discount, payment, reversal, and refund in integer paise (`amount_paise >= 0`) end-to-end across SQL, TypeScript, Zod, Razorpay payloads, and receipts; format INR only at UI display boundaries.
2. **Append-Only Ledger & Multi-Head / Partial Payments:**
   - Remove `.unique()` on `fee_payments.student_fee_id` and allow multiple `fee_heads` per student per month.
   - Standardize due statuses (`due`, `partially_paid`, `paid`, `waived`, `overdue`) and record payment cancellations via immutable reversal/refund entries + `audit_logs` rather than `DELETE`.
   - Use database sequences for contiguous receipt numbering per school/session.
3. **Cash + Razorpay UPI (Test Mode) Exclusively:**
   - Restrict payment channels strictly to offline `cash` (counter entry by Admin) and online `upi` via Razorpay Test Mode checkout (`payment_intents` / `razorpay_orders`).
   - Recompute payable dues server-side on order creation with reservation locking against double-pay races (`PAY-04..07`).
   - Verify raw-body `X-Razorpay-Signature` HMAC on webhook intake, persist `razorpay_webhook_events` for idempotency, and run reconciliation jobs to resolve pending/delayed UPI captures.

## Consequences

- Zero rounding drift, zero double-payment race conditions, complete auditability, and zero reliance on manual UPI screenshots.
