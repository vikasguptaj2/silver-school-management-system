# Current State Audit — SDICUSASA School Management System (Phase 00)

> **Audit Scope:** Read-only repository and blueprint inspection of `c:\Users\vikas\Downloads\sdicusasa-sms-main\sdicusasa-sms-main` against the authoritative target specifications in `C:\Users\vikas\Downloads\sdicusasa-sms-main\School_ERP_Production_Docs\School_ERP_Production_Docs`.
> **Database Safety Constraint:** Zero remote Supabase inspection or mutation occurred during this audit. All upcoming development and testing will run strictly on localhost until a dedicated Supabase project is provided.

---

## 1. Executive Summary

The existing codebase is a working v1 monorepo prototype (`pnpm` workspaces) consisting of a Next.js 16 App Router frontend (`apps/web`), a Fastify API backend (`apps/api`), a Drizzle ORM PostgreSQL layer (`packages/database`), and a shared Zod validation/types package (`packages/shared`).

While it implements basic CRUD paths across public pages and Admin/Teacher/Student portals, it is **not production-ready** for multi-school SaaS or single-school production deployment due to:
1. **Critical security & authorization gaps** (IDOR in notifications, teacher read scope bypasses on attendance, unpublished exam marks leakage, post-publish marks editing, unauthenticated draft notice/event/gallery endpoints, unauthenticated Cloudinary upload signing, `localStorage` plaintext JWT storage, and client-side hardcoded demo/admin credentials).
2. **Structural academic data model limitations** (students tied directly to one `classId` and `academicSessionId` with a "Zero-Section Architecture" enforced in `packages/database/src/seed.ts`, no `sections`, `student_enrollments`, `enrollment_events`, `guardians`, `promotion_batches`, or `schools` tenancy).
3. **Financial integrity risks** (`numeric(10,2)` columns + JS `parseFloat` instead of integer paise, unique index on `fee_payments.student_fee_id` blocking split/partial payments, unique `(studentId, academicSessionId, month)` blocking multiple fee heads per month, physical `DELETE` on payment reversal, status mismatches (`'unpaid'` vs `'due'`), and no Razorpay UPI or webhook ledger).
4. **Silent UI error masking & `localStorage`-only settings** (student dashboard/fees screens display `"Up to date"` / `"Fee account cleared"` on API failures, curriculum & school settings persist only to browser `localStorage`, contact form has no handler/backend route, and there is no request cancellation or cache isolation on session/account switching).

---

## 2. Environment & Tooling Baseline

Observed via local PowerShell check (`scratch/env_git_info.txt`):

| Component | Detected Status | Notes |
|---|---|---|
| Node.js | `v24.19.0` | Installed locally |
| pnpm | `11.24.0` | Workspace manager (`pnpm-workspace.yaml`) |
| Git | `2.46.2.windows.1` | `.git` directory is **not yet initialized** (`has_git_dir: False`) |
| Docker | `29.9.3` | Available for local PostgreSQL testing |
| PostgreSQL (`psql`) | `18.4` | Available locally |
| Supabase CLI | Not found | Not installed locally |
| `node_modules` | Missing (`False`) | Dependencies not yet installed (`pnpm install --frozen-lockfile` pending) |
| Root `.env` | Missing (`False`) | Only `.env.example` exists |
| Static Checks / Tests / Build | **Not yet run** | `baseline_checks.txt` did not complete because dependencies are not installed |

---

## 3. Existing Architecture Map

```mermaid
flowchart LR
    Browser["Next.js Web Client (apps/web)<br/>localStorage JWT (sms_auth_token)<br/>localStorage Settings & Curriculum"]
    NextProxy["Next.js Rewrites (next.config.ts)<br/>/api/v1/* -> INTERNAL_API_URL (default http://api:5000)"]
    Fastify["Fastify API (apps/api)<br/>14 Modules, Custom JWT Auth,<br/>Manual Role Guards"]
    Shared["@sdic/shared<br/>Zod Schemas, Roles, Session Utils"]
    Drizzle["@sdic/database<br/>Drizzle ORM + postgres-js"]
    PG[("PostgreSQL<br/>22-table single-school schema")]
    Cloud["Cloudinary / Unsplash Fallback"]
    Email["EmailService (console.log stub)"]

    Browser -->|"fetch + Bearer Token"| NextProxy
    NextProxy --> Fastify
    Fastify --> Shared
    Browser --> Shared
    Fastify --> Drizzle --> PG
    Fastify --> Cloud
    Fastify --> Email
```

### Target SMS 2.0 Architecture (Per `docs/00_MASTER_BLUEPRINT.md`)

- **Application Architecture:** Next.js App Router modular monolith (`apps/web`) consolidating BFF Route Handlers, Server Actions, domain services, and Zod contracts (`packages/shared`), removing `localStorage` auth in favor of HttpOnly SSR session cookies (`@supabase/ssr` / Supabase Auth) and PostgreSQL RLS. (See `ADR-002` for structured transition from `apps/api` without losing parity.)
- **Database & Security:** Multi-tenant ready `schools` + `school_memberships` + `login_identifiers` + Supabase Auth + PostgreSQL RLS + `audit_logs` + `outbox_events` + `background_jobs`.
- **Academics & Admissions:** Permanent student identity + `student_enrollments` per `academic_session` + `sections` + `class_offerings` + `streams` + `guardians` / `student_guardians` + transactional admission provisioning & promotion preview/commit/rollback.
- **Finance:** Integer paise (`BIGINT`/`INTEGER`) across all fee structures, student fees, receipts, Razorpay UPI orders/webhooks, and non-destructive reversal/refund ledger entries.
- **Media:** Private/authenticated Cloudinary asset delivery (`media_assets`) signed strictly via short-lived server-issued URLs for authorized users.

---

## 4. End-to-End Trace Findings

Tracing `Frontend -> API -> Validation -> Authentication -> Authorization -> Business logic -> Database -> Response -> Frontend state` uncovered verified defects at every layer:

| Layer | Verified Findings |
|---|---|
| **Frontend UI & State** | - `apps/web/src/hooks/useAuth.ts` restores user/token purely from `localStorage` without verifying `/auth/me` on mount.<br/>- `apps/web/src/app/login/page.tsx` (`lines 13-32`) pre-fills admin credentials and embeds demo passwords in client code.<br/>- `apps/web/src/app/student/page.tsx` (`lines 31-33`) swallows API errors (`catch(() => ({ data: null }))`) and shows false `"Up to date"` / `"Fee account cleared"` banners.<br/>- `apps/web/src/app/student/fees/page.tsx` (`lines 64-67`) shows `"No fee dues recorded / All academic fee accounts are clear"` when `ledgerData` is `null`.<br/>- `apps/web/src/app/admin/settings/page.tsx`, `admin/curriculum/page.tsx`, and `hooks/useSiteConfig.ts` save config only to `localStorage` (`sdic_school_settings`, `sdic_curriculum`).<br/>- `apps/web/src/app/contact/page.tsx` (`lines 100-124`) uses `type="button"` with no submit handler or API.<br/>- No `AbortController`, generation counter, or cache invalidation exists on academic session or account switches. |
| **Proxy & Transport** | - `apps/web/next.config.ts` (`lines 25-33`) rewrites `/api/v1/:path*` to `${process.env.INTERNAL_API_URL || 'http://api:5000'}/api/v1/:path*` (`api` hostname fails outside Docker unless overridden for localhost). |
| **Authentication & AuthZ** | - `apps/api/src/modules/auth/auth.service.ts` (`lines 43-57`) hardcodes `ADMIN001`/`admin` alias to the first admin row and leaks `inactive`/`suspended` state via distinct errors.<br/>- `NotificationsService.markAsRead` (`notifications.service.ts:13-18`) lacks a `userId` filter (IDOR).<br/>- `AttendanceService.getAttendance` (`attendance.service.ts:111-161`) ignores `requester` scope; `getStudentSummary` restricts only students, letting any teacher read any student.<br/>- `ResultsService.getStudentReportCard` (`results.service.ts:157-300`) exposes unpublished exam marks to students; `submitMarks` permits modifying published exams without range validation.<br/>- `GET /api/v1/classes/allocations` (`classes.routes.ts:15`) allows any authenticated user (including students) to inspect all teacher allocations.<br/>- `GET /api/v1/admissions/upload-params` (`admissions.routes.ts:10`) is unauthenticated and unthrottled.<br/>- `GET /api/v1/notices/:id`, `events`, and `gallery/albums` expose unpublished/internal records unless `?publicOnly=true` is explicitly supplied (and album detail ignores `isPublished`). |
| **Business Logic & DB** | - Non-transactional multi-step writes in `TeachersService.createTeacher`, `AttendanceService.bulkMark`, `ResultsService.submitMarks`, and `ClassesService.createAcademicSession`.<br/>- Race conditions in `AdmissionsService.submitInquiry` (`SELECT count(*) + 1`) and `FeesService.markPaid` (`Date.now()` + random receipt).<br/>- `StudentsService.createStudent:251` inserts fee status `'unpaid'` whereas `seed.ts:570` and fee payment logic expect `'due'`.<br/>- `FeesService.getMonthlyFees:128-155` fetches `limit * 2` rows and filters search in memory, breaking pagination and dropping valid matches.<br/>- `FeesService.revertPayment:308` deletes `fee_payments` rows instead of creating immutable reversal records.<br/>- `AdmissionsService` approve flow (`admissions.service.ts:139-161`) updates inquiry status only; it does not provision student, enrollment, guardian, login credentials, or fees. |
| **External Integrations** | - `CloudinaryService` silently falls back to Unsplash mock URLs when credentials are missing; `admission/page.tsx:214-226` falls back to ephemeral `blob:` URLs.<br/>- `EmailService` logs to console (`console.log` stub) without durable delivery/outbox tracking. |

---

## 5. Dependency Inventory (Root & Workspace Packages)

Verified across root `package.json`, `apps/web/package.json`, `apps/api/package.json`, `packages/database/package.json`, and `packages/shared/package.json`:

| Workspace | Purpose | Key Tooling / Scripts Verified |
|---|---|---|
| Root (`package.json`) | Monorepo task orchestration (`pnpm-workspace.yaml`) | Orchestrates `typecheck`, `test`, `build`, DB scripts (`scripts/*.ts`) |
| `apps/web` | Next.js 16 App Router frontend + Tailwind UI | `next.config.ts`, `eslint.config.mjs`, `components.json`, Playwright/dev/lint/build scripts |
| `apps/api` | Fastify REST API (`apps/api/src/app.ts`, `server.ts`) | `scripts/build.mjs`, 14 module folders, Swagger/OpenAPI or Fastify plugins (`auth`, `cors`, `database`) |
| `packages/database` | Drizzle ORM schema, migrations, seed, CLI helpers | `drizzle.config.ts`, `migrations/0000_burly_swarm.sql`, `relations.ts`, `seed.ts`, `init-admin.ts` |
| `packages/shared` | Shared Zod schemas, constants, academic-session helper | `constants/{roles,statuses,classes}.ts`, `utils/academic-session.ts` + `.test.ts`, `validation/*.ts` |

*(Exact installed dependency tree resolution via `pnpm list` will be recorded once the user executes `pnpm install --frozen-lockfile`.)*

---

## 6. Baseline Build & Test Status (Phase 00)

- **Current Result:** **Pending initial dependency install & local execution** (`node_modules` missing).
- Required local baseline verification commands to run before leaving Phase 00:
  1. `pnpm install --frozen-lockfile`
  2. `pnpm typecheck`
  3. `pnpm test`
  4. `pnpm --filter web run lint`
  5. `pnpm build`
  6. Visual screenshot capture of localhost pages at `1440x900`, `768x1024`, and `390x844`.

---

## 7. Proposed Migration Sequence (Phases 00–09)

1. **Phase 00 (Current Gate):** Complete audit docs, establish local Git baseline checkpoint, install deps, record baseline `typecheck/test/lint/build` output, capture frontend visual baseline screenshots, and obtain approval for `CLEANUP_REPORT.md`.
2. **Phase 01:** Execute approved cleanup, implement canonical Supabase-compatible SQL schema + Drizzle/TypeScript alignment (`schools`, `school_memberships`, `sections`, `student_enrollments`, `guardians`, `audit_logs`, integer-paise fees, RLS policies, partial indexes) tested on local PostgreSQL.
3. **Phase 02:** Security & Session Foundation — Supabase Auth / HttpOnly SSR cookies, `login_identifiers`, fail-closed RBAC + tenant + class-allocation guards, notification IDOR fix, upload signing & private media access, session-switch request cancellation & state reset.
4. **Phase 03:** Core Student Lifecycle — Multi-guardian modeling, section/class offerings, transactional admissions approval -> user + student + enrollment + fee provisioning, promotion engine (preview/commit/rollback), and bulk CSV import with validation report.
5. **Phase 04:** Daily Operations — Attendance RBAC & transactional bulk mark, exam publish locking & marks validation, timetable, homework, student notices fix, parent portal (`/parent`), persistent school settings, curriculum, and contact inquiry workflow.
6. **Phase 05:** Payments & Financial Integrity — Integer-paise schema, partial payments & multi-head fee structure, Razorpay UPI Test Mode checkout + idempotent raw-body webhook handler + reconciliation + non-destructive reversals/refunds + printable receipts.
7. **Phase 06:** Observability, Reliability & Testing — Structured error envelope, request ID correlation, outbox/background job processing, health readiness endpoints, unit/integration/RBAC/RLS tests, and Playwright E2E coverage across roles & viewports.
8. **Phase 07–09:** Final localhost production simulation, backup/restore drill, visual regression verification against Phase 00 screenshots, release gate sign-off (`08_EXECUTION_AND_RELEASE_GATES.md`), and handoff to user-supplied clean Supabase project.
