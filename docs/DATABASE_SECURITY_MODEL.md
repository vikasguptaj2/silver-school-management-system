# Database Security & Least-Privilege Model (SMS 2.0)

This document defines the enforced separation between PostgreSQL runtime execution modes, Supabase Data API grants, and operational roles across `apps/web` and `scripts/`.

## 1. TLS & Connection Budget (`apps/web/src/server/db/pool.ts`)

- **Verified TLS by Default:** Every non-localhost PostgreSQL connection enforces `rejectUnauthorized: true`. Unverified `rejectUnauthorized: false` is prohibited.
- **CA Resolution:** Provide Supabase's Root CA certificate via `DATABASE_SSL_CA` (PEM content or path), `PGSSLROOTCERT`, or `supabase/certs/supabase-ca.crt`.
- **Disablement Guard:** `DATABASE_SSL_MODE=disable` / `sslmode=disable` is rejected at runtime (`getServerEnv()` / `resolvePgSslOption()`) for remote hosts in `staging` and `production`.
- **Configurable Pool Limits:** `DATABASE_POOL_MAX` controls the maximum pooled connections per instance (defaults to `10` in production and `15` otherwise).

## 2. Database Access Modes

| Execution Context | Pool Helper / Credential | Role & RLS Behavior | Intended Call Sites |
|---|---|---|---|
| **Scoped Portal Reads** | `withRlsTransaction({ userId, role: 'authenticated' })` | Switches to PostgreSQL `authenticated` role with `request.jwt.claim.sub` + `request.jwt.claims` set locally so all RLS policies (`auth.uid()`, tenant isolation, guardian scopes, teacher section assignments) enforce at DB layer. | `getStudentFeeStatement`, `getStudentReportCards`, `listScopedStudents`, student/guardian/teacher read queries. |
| **Privileged Domain Mutations** | `withTransaction(client => ...)` | Runs after `requireActor()`, `requirePermission()`, and resource ownership checks (`assertStudentProfileAccess`, `assertTeacherExamSubjectScope`, etc.) with `SET LOCAL statement_timeout = '15s'`. Required for atomic multi-table workflows, `SELECT ... FOR UPDATE`, idempotency records, and `audit_logs`. | Cash collections, refunds, exam review/publish/post-publication correction, promotions, admissions approval, password/session management. |
| **Cron & Outbox Workers** | Scheduled routes (`/api/cron/*`) gated by `CRON_SECRET` Bearer auth | Runs outbox dispatch and stale payment reconciliation asynchronously with dead-letter visibility (`job_runs`, `outbox_events`). | `processDueOutboxBatch`, `reconcileStaleUpiPaymentsJob`. |
| **Admin Provisioning & CLI Migrations** | Explicit `--db-url` / `supabase db push` / `provision-admin.mjs` | Executed manually by authorized operators; excluded from application HTTP handlers. | `supabase/migrations/*.sql`, `scripts/provision-admin.mjs`. |

## 3. Supabase Data API (`anon` & `authenticated`) Hardening

- **RLS Enabled Globally:** Every table in `public` has `ENABLE ROW LEVEL SECURITY`.
- **No Unchecked Client Writes:** Migration `202612090003_sms2_production_hardening.sql` revokes direct PostgREST `INSERT`/`UPDATE`/`DELETE` from `anon` and `authenticated` on authoritative identity, role/permission, academic catalog, promotion, fee ledger, and exam configuration tables (`schools`, `school_memberships`, `role_permissions`, `academic_sessions`, `students`, `teachers`, `guardians`, `student_enrollments`, `promotion_batches`, `promotion_items`, `fee_structures`, `student_fees`, `exams`, `exam_subjects`, etc.), Migration `202612130001_sms2_document_management.sql` extends those revocations to `document_requirements`, `admission_drafts`, `admission_document_versions`, `student_documents`, `media_assets`, and `admission_documents`, and Migration `202612140001_sms2_data_api_lockdown.sql` completes the Data API lockdown across operational tables (`admissions`, `admission_status_history`, `attendance`, `events`, `exam_terms`, `gallery_albums`, `gallery_images`, `holidays`, `homework`, `homework_submissions`, `notices`, `school_periods`, `student_marks`, `student_subjects`, `timetable_slots`, `user_sessions`, `profiles`), limits `authenticated` writes on `notifications` strictly to `UPDATE (is_read, read_at)`, separates `anon` SELECT policies from `app_security.*`, revokes `PUBLIC`/`anon` `EXECUTE` on `app_security.*`, and enforces `must_change_password = false` inside all `app_security` RLS helpers.
- **Verified Expiring Document Delivery:** Private documents stored in Cloudinary (`delivery_mode = 'authenticated'`) are never exposed via direct unexpiring CDN links. Authorized requests issue short-lived HMAC-signed stream URLs (`/api/v1/media/[id]/access?mode=stream&token=...`, `DOCUMENT_ACCESS_TTL_SECONDS = 120`) that re-verify expiration and stream assets server-side with `Cache-Control: private, no-store`. See [DOCUMENT_MANAGEMENT_ARCHITECTURE.md](./DOCUMENT_MANAGEMENT_ARCHITECTURE.md).
- **Dedicated `sms_session` Authority:** Browser clients receive a single compact HMAC-signed HttpOnly `sms_session` cookie (`~200` bytes) validated against `public.user_sessions` (`revoked_at IS NULL AND expires_at > now()`). Supabase browser JWTs (`sb-*-auth-token*`) are never persisted or accepted as session fallbacks.
