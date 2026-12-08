# SMS 2.0 Implementation Tracker

> Tracks phase execution against `docs/08_EXECUTION_AND_RELEASE_GATES.md`.
> **Legend:** `NOT_STARTED` | `IN_PROGRESS` | `BLOCKED_ON_USER` | `COMPLETE`

---

## Phase Progress Overview

| Phase | Name | Status | Gate Deliverables & Current Notes |
|---|---|---|---|
| **Phase 00** | Repository Audit, Baseline Capture & Cleanup Plan | `IN_PROGRESS` (`BLOCKED_ON_USER` for local commands & screenshots) | All audit markdown reports (`CURRENT_STATE_AUDIT`, `DATABASE_INVENTORY`, `API_INVENTORY`, `FEATURE_INVENTORY`, `FRONTEND_BASELINE`, `SECURITY_FINDINGS`, `BUG_TRACKER`, `RETAIN_MODIFY_ADD_REMOVE`, `CLEANUP_REPORT`, `IMPLEMENTATION_TRACKER`, `ADR-001..005`) created. Waiting on user to run Git checkpoint + `pnpm install` + baseline static checks + start `localhost:3000` for visual baseline screenshots and approve cleanup plan. |
| **Phase 01** | Cleanup & Canonical Local PostgreSQL / Supabase Schema + RLS | `NOT_STARTED` | Execute approved cleanup, apply SQL migrations (multi-tenant `schools`, `school_settings`, `school_memberships`, `login_identifiers`, `sections`, `student_enrollments`, `guardians`, `promotion_batches`, integer-paise ledger, `audit_logs`, `outbox_events`, `background_jobs`, RLS policies) on localhost PostgreSQL (`docker`/local `psql`), seed `School A` & `School B` test fixtures. |
| **Phase 02** | Auth, Session Switching, Private Media & Security Hardening | `NOT_STARTED` | Supabase Auth / HttpOnly SSR cookies, `login_identifiers`, notification IDOR fix, attendance/results/notices/events/gallery/allocations RBAC hardening, upload auth + signed `media_assets`, `AbortController` + generation guards + session/account cache clear (`AUTH-01..15`, `SW-01..24`, `MEDIA-01..06`). |
| **Phase 03** | Student Lifecycle, Guardians, Admissions Provisioning & Promotions | `NOT_STARTED` | Transactional admission approve -> user + student + enrollment + guardian + initial fees (`ADM-01..07`), sections & roll management, batch promotion preview/commit/rollback (`ACAD-01..09`), CSV bulk student import. |
| **Phase 04** | Academics, Daily Ops, Parent Portal & Persisted Configuration | `NOT_STARTED` | Teacher attendance/marks fixes, publish-lock results, timetable, homework, certificates, student notices fix, `/parent` portal, DB-backed `school_settings`, `curriculum`, `contact_inquiries`, and UI bug fixes (`BUG-015..019`, `BUG-024..027`). |
| **Phase 05** | Financial Ledger & Razorpay UPI Integration (Test Mode) | `NOT_STARTED` | Integer paise ledger, multi-head monthly fees, partial Cash + UPI payments, due-reservation lock, Razorpay UPI checkout + raw-body HMAC webhook + idempotent reconciliation + non-destructive reversals/refunds (`PAY-01..22`). |
| **Phase 06** | Observability, Outbox/Jobs, Health Checks & Automated QA Suite | `NOT_STARTED` | Structured error envelopes (`03_ERRORS_AND_OBSERVABILITY.md`), request ID logging + PII redaction, outbox/job runner, Vitest unit/integration/RLS suite + Playwright E2E suite (`desktop`, `tablet`, `mobile`). |
| **Phase 07** | Localhost Production Simulation, Backup/Restore Drill & Regression QA | `NOT_STARTED` | Run full production build locally, execute `pg_dump`/`psql` backup-restore drill, compare visual screenshots against Phase 00 baseline (`UI-01..05`). |
| **Phase 08** | Final Release Gate Audit & Legacy Cleanup (`apps/api` decommission) | `NOT_STARTED` | Complete go/no-go checklist (`08_EXECUTION_AND_RELEASE_GATES.md`), remove deprecated `apps/api` once Next.js parity reaches 100%, update final ops docs. |
| **Phase 09** | Clean Supabase Deployment Readiness & Handover | `NOT_STARTED` | Configure user-supplied dedicated Supabase project credentials & deploy migrations/seed cleanly without touching any unrelated pre-existing Supabase DB. |
