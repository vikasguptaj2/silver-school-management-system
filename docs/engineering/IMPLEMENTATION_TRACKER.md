# SMS 2.0 Implementation Tracker

> **Legend:** `NOT_STARTED` | `IN_PROGRESS` | `READY_FOR_USER_RUN` | `COMPLETE`

| Phase / Batch | Scope | Status | Notes |
|---|---|---|---|
| **Phase 00** | Repository Audit, Baseline Planning & ADRs | `COMPLETE` | Audit docs + `ADR-001`..`ADR-005` recorded |
| **Batch 01** | Cleanup, Env Config, Dependencies, Backend Architecture | `COMPLETE` (Pending `pnpm install`) | Env validation (`server/config/env.ts`), observability/redaction, `pg` pool + RLS context |
| **Batch 02** | Supabase Infrastructure, Canonical Migrations, RLS, Auth & Sessions | `COMPLETE` (Pending local DB run) | `supabase/migrations/202612080001..0003.sql`, `seed.sql`, `local_postgres_init.sql`, `auth.service.ts` + `guards.ts` + HttpOnly cookies |
| **Batch 03** | Cloudinary Media, Public Admissions, Students & Guardians | `COMPLETE` | Signed uploads + private authenticated delivery, admission enrollment + provisioning retry, student edit/reset/CSV import, guardian linkage |
| **Batch 04** | Academic Operations, Promotion Engine, Attendance & Examinations | `COMPLETE` | Classes/sections/subjects/session activation, preview/commit promotion engine, section attendance roster & draft/submit/publish marks |
| **Batch 05** | Integer-Paise Financial Ledger & Razorpay UPI (Test Mode) | `COMPLETE` | Structures/generation/adjustments, cash counter collection + closing, UPI checkout & raw webhook HMAC verification, reconciliation cron, non-destructive refunds |
| **Batch 06** | Complete UI Integration, Error Boundaries, Ops Portals, CI & Vercel Config | `COMPLETE` | Wired Admin/Teacher/Student/Parent/Public views, Timetable/Homework/Audit Logs UI, Official Printable Receipts, Attendance Lock & Audited Corrections, Formula-Safe CSV Reports (`/admin/reports`), Exam Review Workflow, Homework Submissions & Class-Section Notices, Header Password/Role Switcher, Scoped Sidebar Navigation, Error Boundaries, `.github/workflows/ci.yml`, `apps/web/vercel.json`, retired Fastify fallback proxy in `next.config.ts` |
| **Batch 07** | Local Installation, Migration Run, Typecheck/Unit/RLS/Build Verification | `READY_FOR_USER_RUN` | Ready for local execution via user PowerShell commands (zero commands executed autonomously by assistant per user rule) |
