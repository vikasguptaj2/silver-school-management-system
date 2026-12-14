# SDICUSASA SMS 2.0 — System Architecture & Design

## 1. High-Level Architecture Overview

SDICUSASA School Management System (SMS 2.0) is built as a modular **pnpm monorepo** enforcing strict separation between UI portals, Next.js API route handlers, server domain modules, Supabase PostgreSQL (with RLS), Cloudinary media management, and shared Zod schemas.

```text
Browser (Public, Admin, Teacher, Student, Parent/Guardian)
   │
   │ HTTPS / Next.js 16 React 19 App Router
   ▼
apps/web (UI Portals + /api/v1/* Route Handlers)
   │
   ├── Auth & Single Session Cookie (`sms_session` -> public.user_sessions)
   ├── Hierarchical RBAC & Teacher Allocation Scoping (`server/authorization/*`)
   ├── Zod Validation & Shared Domain Contracts (`@sdicusasa/shared`)
   ├── Domain Modules (`apps/web/src/server/modules/*`)
   │     ├── admissions (server drafts, versioned docs, enrollment provisioning)
   │     ├── academics / promotion / classes / subjects / attendance / results
   │     ├── finance (integer-paise ledger, counter cash receipts, deferred Razorpay)
   │     ├── students / guardians (multi-year enrollments, scoped access, permanent vault)
   │     ├── communication (scoped notices, academic-session events, holidays)
   │     └── operations (outbox events, background health, orphaned media cleanup)
   │
   ├──────────────► Cloudinary (`server/integrations/cloudinary.ts`)
   │                  └── Authenticated / restricted delivery & dynamic/fixed folder hierarchy
   │
   ▼
Supabase PostgreSQL 17 (`server/db/pool.ts`: `pg.Pool` + TLS `verify-full` + `withRlsTransaction`)
   └── Canonical Migrations (`supabase/migrations/202612080001..202612130001.sql`) + 71 RLS Tables
```

---

## 2. Package Boundaries & Responsibilities

| Package / Application | Responsibility | Allowed Dependencies |
|---|---|---|
| `apps/web` (Next.js 16) | Public website, portal UI (`/admin`, `/teacher`, `/student`, `/parent`), Next.js `/api/v1/*` route handlers, domain services, and Vitest test suites. | `@sdicusasa/shared`, React 19, Tailwind, `pg`, `cloudinary`, `@supabase/supabase-js` |
| `packages/shared` (`@sdicusasa/shared`) | Zod validation schemas, role/portal resolution, integer-paise money helpers, academic session utilities, error codes (no DB or framework secrets). | `zod` |
| `supabase/` | Canonical SQL migrations (`202612080001..202612130001`), Supabase config, CA cert path (`supabase/certs/supabase-ca.crt`), and isolated CI seed fixtures. | PostgreSQL SQL |

---

## 3. Security & Authorization Model

1. **Single Authoritative Cookie (`sms_session`)**: Server issues a compact HMAC-signed session token backed by `public.user_sessions`. Supabase Auth verifies credentials server-side (`server/auth/auth.service.ts`), preventing `sb-*` browser cookie bloat (`HTTP 431`).
2. **Server-Side Hierarchical RBAC (`server/authorization/index.ts`)**:
   - Full school admins (`owner`, `admin`, `*`) authorize school-wide admin operations.
   - Delegated office roles (`accountant`, `admission_officer`, `exam_officer`) route into the `/admin` workspace bounded by granular permission keys.
   - Teachers (`activeRole === 'teacher'`) are strictly restricted by `hasTeacherTaskScope` (`academics.teacher` or scoped task permissions) AND live `public.teacher_allocations` per session, section, and subject; `hasPermission()` never grants teachers school-wide access.
   - Parents/Guardians (`activeRole === 'guardian'`) are bounded per child via `public.student_guardians.access_scope` (`full`, `academics_only`, `fees_only`).
3. **Media & Document Security (`server/modules/media/media.service.ts`)**:
   - `CLOUDINARY_API_SECRET` stays strictly on the server.
   - Drafts store assets under `sms-dev/schools/{school-code}/admissions/{academic-session}/{application-reference}/{document-type}/`.
   - Short-lived signed stream URLs serve inline previews safely (`X-Frame-Options: SAMEORIGIN` + `frame-ancestors 'self'` on `/api/v1/media/:path*`).
4. **PostgreSQL TLS & Row-Level Security**: Connections verify hosted Supabase certificates (`DATABASE_SSL_MODE=verify-full`) and pass session/user claims cleanly into `withRlsTransaction`.
