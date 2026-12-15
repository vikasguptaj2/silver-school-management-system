# Database Security & Least-Privilege Model (SMS 2.0)

This document defines the enforced separation between PostgreSQL runtime execution modes, Supabase Data API grants, and operational roles across `apps/web` and `scripts/`.

## 1. TLS & Connection Budget (`apps/web/src/server/db/pool.ts`)

- **Verified TLS by Default:** Every non-localhost PostgreSQL connection enforces `rejectUnauthorized: true`. Unverified `rejectUnauthorized: false` is prohibited.
- **CA Resolution:** Provide Supabase's Root CA certificate via `DATABASE_SSL_CA` (PEM content or path), `PGSSLROOTCERT`, or `supabase/certs/supabase-ca.crt`.
- **Disablement Guard:** `DATABASE_SSL_MODE=disable` / `sslmode=disable` is rejected at runtime (`getServerEnv()` / `resolvePgSslOption()`) for remote hosts in `staging` and `production`.
- **Configurable Pool Limits:** `DATABASE_POOL_MAX` controls the maximum pooled connections per instance (defaults to `10` in production and `15` otherwise).

## 2. Database Access Modes & Current `BYPASSRLS` Reality

Hosted Supabase connection strings (`postgres` via `:5432` or `:6543` Supavisor) execute with PostgreSQL `rolbypassrls = true`. Rather than misrepresenting direct `pg` connections as `NOBYPASSRLS`, SMS 2.0 enforces a two-layer control today and defines the concrete cutover plan below:

| Execution Context | Pool Helper / Credential | Role & RLS Behavior | Intended Call Sites |
|---|---|---|---|
| **Scoped Portal Reads** | `withRlsTransaction({ userId, role: 'authenticated' })` | Runs `SET LOCAL ROLE authenticated` + `request.jwt.claim.sub` + `request.jwt.claims` inside the transaction so Supabase RLS policies (`app_security.*`, guardian scopes, teacher section scope, active profile checks) execute at the DB layer. | `getStudentFeeStatement`, `getStudentReportCards`, `listScopedStudents`, student/guardian/teacher reads. |
| **Privileged Domain Mutations** | `withTransaction(client => ...)` | Executes under the application pooler connection **strictly after** `requireActor()`, `requirePermission()`, and service ownership/scope assertions (`assertStudentProfileAccess`, `assertTeacherExamSubjectScope`, `assertTeacherSectionAccess`), with `SET LOCAL statement_timeout = '15s'`. | Cash collections, refunds, exam review/publish/correction, promotions, admissions approval, password/session management. |
| **Cron & Outbox Workers** | `/api/cron/outbox`, `/api/cron/reconcile-payments` (`CRON_SECRET` Bearer) | Bounded outbox draining with periodic 30s claim-lease renewal; when `ENABLE_ONLINE_PAYMENT=false`, skips cleanly with no pending intents, preserves recovery if prior unresolved intents + Razorpay keys exist, and keeps uncertain locks protected if Razorpay is unavailable. | `processDueOutboxBatch`, `reconcileStaleUpiPaymentsJob`, `cleanupExpiredDraftsAndOrphanMedia`. |
| **Admin Provisioning & Migrations** | Direct CLI (`supabase db push`, `provision-admin.mjs`) | Executed manually by authorized operators outside HTTP request handlers. | `supabase/migrations/*.sql`, `scripts/provision-admin.mjs`. |

## 3. Supabase Data API (`anon` & `authenticated`) Hardening

- **RLS Enabled Globally:** Every table in `public` has `ENABLE ROW LEVEL SECURITY` (`71` tables audited via `node scripts/verify-live-supabase.mjs`).
- **Write Lockdown & Column Scoping:** Migrations `202612090003_sms2_production_hardening.sql`, `202612130001_sms2_document_management.sql`, and `202612140001_sms2_data_api_lockdown.sql` revoke direct PostgREST `INSERT`/`UPDATE`/`DELETE` from `anon` and `authenticated` across domain tables (preserving column-scoped `UPDATE (is_read, read_at)` on `public.notifications` for active members), separate `anon` SELECT policies from `app_security.*`, revoke `PUBLIC`/`anon` `EXECUTE` on `app_security.*`, and enforce `p.must_change_password = false` inside all `app_security` helpers.
- **Self-Read, Job Runs & Public Media Audit (`202612140002_sms2_security_boundary_audit.sql`):**
  - Tightens `job_runs_admin_read` to require `m.revoked_at IS NULL`, `p.status = 'active'`, `p.must_change_password = false`, and `sch.status = 'active'`.
  - Tightens `teachers_read`, `teacher_allocations_read`, `guardians_read`, `student_guardians_read`, and `payment_intents_read` so temporary-password, suspended, or deactivated accounts receive zero rows over Supabase Data API.
  - Restricts `anon` SELECT on `public.media_assets` strictly to active schools and explicit public categories (`public_website`, `gallery_image`, `notice_attachment`, `event_cover`).
- **Financial & Refund Environment Integrity (`202612140003` & `202612140004`):** Enforces `(provider_refund_id, environment)` uniqueness, deduplicated open reconciliation alerts (`uq_payment_reconciliations_open_issue`), and composite foreign-key parity `refunds_payment_env_fk` `(school_id, payment_id, environment) -> fee_payments(school_id, id, environment)`.
- **Verified Expiring Document Delivery:** Private documents (`delivery_mode = 'authenticated'`) require `/api/v1/media/[id]/access` short-lived HMAC-signed stream URLs (`DOCUMENT_ACCESS_TTL_SECONDS = 120`, `Cache-Control: private, no-store`). See [DOCUMENT_MANAGEMENT_ARCHITECTURE.md](./DOCUMENT_MANAGEMENT_ARCHITECTURE.md).
- **Single Compact Session Authority:** Browser sessions use one HttpOnly `sms_session` cookie (`~200` bytes) backed by `public.user_sessions`. Supabase browser JWTs (`sb-*-auth-token*`) are never persisted or accepted as fallbacks.

## 4. Concrete Transition Plan & Isolated Rehearsal (`NOBYPASSRLS`)

When ready to remove `BYPASSRLS` from the Next.js server runtime connection string in `production`, use [`supabase/staging_nobypassrls_rehearsal.sql`](../supabase/staging_nobypassrls_rehearsal.sql) and verify via [`scripts/rehearse-nobypassrls-runtime.mjs`](../scripts/rehearse-nobypassrls-runtime.mjs) against a disposable local or isolated staging database first (never change runtime credentials on a live DB without staging rehearsal first):

1. **Create Dedicated Role (`sms_app_runtime`):**
   Provision a dedicated non-superuser PostgreSQL role with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, grant `USAGE ON SCHEMA public, app_security`, grant `anon, authenticated TO sms_app_runtime` (preserving `SET LOCAL ROLE authenticated` / `anon` in `withRlsTransaction`), and reserve `postgres` exclusively for migrations and `provision-admin.mjs`.
2. **Isolate Pre-Auth, Public & Cross-Tenant Helpers Behind Scoped `SECURITY DEFINER` RPCs:**
   Move the narrow unauthenticated or worker queries onto tightly scoped `SECURITY DEFINER` functions (with pinned `SET search_path = public, auth, pg_catalog` and `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO sms_app_runtime`):
   - **Pre-Auth & Session Engine (`auth.service.ts`, `pool.ts`):** `login_identifiers` alias lookup, `profiles` lookup/update, `school_memberships`/`schools` context check, `user_sessions` create/validate/touch/switch/revoke, `rate_limit_buckets` sliding-window counters, `idempotency_keys` claim/complete.
   - **Public Website & Admissions (`media.service.ts`, `admissions.service.ts`, `ops.service.ts`):** route public reads (`notices`, `events`, `gallery_*`, `school_settings`) through `SET LOCAL ROLE anon`; wrap unauthenticated `admission_drafts`, public `admissions` INSERT, `contact_inquiries`, and `app_next_sequence_number` behind validated RPCs.
   - **Cron Background Workers & Webhooks (`/api/cron/*`, `/api/webhooks/razorpay`):** wrap `job_runs`, `outbox_events` claim/lease/complete, `payment_webhook_events` ingest, `cleanupExpiredDraftsAndOrphanMedia`, and `reconcileStaleUpiPaymentsJob` inside dedicated `SECURITY DEFINER` worker functions granted strictly to `sms_app_runtime`.
3. **Switch `withTransaction` Domain Writes to Scoped JWT Context + Server-Role Policies:**
   Propagate `request.jwt.claim.sub` and transaction GUC markers inside authenticated `withTransaction` mutations under narrow `TO sms_app_runtime` policies (preserving zero direct writes for `anon` and `authenticated`).
4. **Staging Verification Gate:**
   Run `node scripts/rehearse-nobypassrls-runtime.mjs` and `node scripts/verify-live-supabase.mjs` against staging and confirm `sms_app_runtime` has `rolsuper=false` and `rolbypassrls=false`, followed by full E2E and `scripts/verify-school-lifecycle.mjs`, before swapping production `DATABASE_URL`.
