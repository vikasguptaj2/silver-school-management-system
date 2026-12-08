# API Endpoint Inventory & Contract Gap Analysis (Phase 00)

> **Inspected Sources:** `apps/api/src/app.ts`, `apps/api/src/modules/*/*.{routes,controller,service}.ts`, `apps/api/src/guards/{authentication,authorization}.ts`, `apps/web/src/lib/api.ts`, `apps/web/next.config.ts`.

---

## 1. API Transport Overview

- **Browser Client (`apps/web/src/lib/api.ts:43-59`):** Prepends `NEXT_PUBLIC_API_URL` or defaults to `/api/v1`. Injects `Authorization: Bearer <localStorage:sms_auth_token>`.
- **Next.js Proxy (`apps/web/next.config.ts:25-33`):** Rewrites `/api/v1/:path*` to `${process.env.INTERNAL_API_URL || 'http://api:5000'}/api/v1/:path*`. On localhost without Docker, `http://api:5000` is unreachable unless `INTERNAL_API_URL=http://localhost:5000` or `NEXT_PUBLIC_API_URL` is configured, OR routes are served natively in Next.js App Router BFF.
- **Response Envelope (`apps/api/src/lib/response.ts`, `http-errors.ts`):** Uses Fastify response helpers; differs from the canonical SMS 2.0 error envelope & machine-readable domain error codes specified in `docs/03_ERRORS_AND_OBSERVABILITY.md`.

---

## 2. Existing Backend Modules (`apps/api/src/modules/`)

All 14 route modules registered in `apps/api/src/app.ts`:

| Module | Route Prefix | Auth / Role Enforcement Observed | Verified Bugs, Security Risks & Contract Mismatches |
|---|---|---|---|
| `health` | `/api/v1/health` | Public | Basic liveness/DB check; lacks full SMS 2.0 readiness telemetry (worker/outbox/storage/payment config checks without exposing secrets). |
| `auth` | `/api/v1/auth` | Public `login`, authenticated `me`/password | - Hardcoded `ADMIN001`/`admin` alias queries first admin user (`auth.service.ts:43-57`).<br/>- Account enumeration via distinct inactive/suspended error response.<br/>- No in-app rate limiting or account lockout.<br/>- JWT stored in browser `localStorage` instead of HttpOnly cookie.<br/>- No parent role/guardian login support. |
| `admissions` | `/api/v1/admissions` | Public `POST` submit + `GET /upload-params`; Admin review/list | - **Critical:** `GET /upload-params` (`admissions.routes.ts:10`) is unauthenticated and signs Cloudinary uploads to `school/students`.<br/>- `applicationNumber` computed via `count(*) + 1` (race condition).<br/>- Approve action (`admissions.service.ts:139-161`) changes status only; does **not** atomically create student + enrollment + user account + initial fees. |
| `students` | `/api/v1/students` | Authenticated (Admin/Teacher/Student scoped varies) | - `createStudent` sets fee status `'unpaid'` instead of `'due'` (`students.service.ts:251`).<br/>- No enrollment history endpoints, no section filter, no guardian endpoints, no CSV bulk import endpoint. |
| `teachers` | `/api/v1/teachers` | Admin CRUD; teacher self/list | - `createTeacher` creates user & teacher outside a DB transaction (`teachers.service.ts:131-179`) and assigns hardcoded default password `'Teacher@12345'`. |
| `classes` | `/api/v1/classes` | Mixed Admin + general authenticated reads | - **Security:** `GET /api/v1/classes/allocations` (`classes.routes.ts:15`) lets **any** authenticated user (including students) list all teacher allocations.<br/>- `createAcademicSession` (`classes.service.ts:20-30`) updates `isCurrent` non-atomically.<br/>- No `sections`, `class_offerings`, or `curriculum` persistence endpoints. |
| `attendance` | `/api/v1/attendance` | Authenticated | - **High:** `getAttendance` ignores `requester` (`attendance.service.ts:111-161`), allowing teachers to read attendance across the whole school.<br/>- `getStudentSummary` only scopes `requester?.role === 'student'`, allowing any teacher to view any student's summary.<br/>- `bulkMark` omits `academicSessionId` validation on teacher allocations and is non-transactional (`lines 56-109`). |
| `fees` | `/api/v1/fees` | Admin mutations; Student/Admin reads | - Float arithmetic (`parseFloat`) instead of integer paise.<br/>- `markPaid` uses fallback to first admin user and `Date.now()` + random receipt (`fees.service.ts:204-208`).<br/>- `revertPayment` (`line 308`) deletes `fee_payments` row.<br/>- `getMonthlyFees` (`lines 128-155`) breaks pagination by filtering `search` in memory after `limit * 2` query.<br/>- No Razorpay UPI order creation, payment verification, raw-body webhook, reconciliation, or refund endpoints.<br/>- Frontend `admin/page.tsx` expects `pendingApprovalsCount` not returned by fees API. |
| `results` | `/api/v1/results` | Admin/Teacher/Student | - **High:** `getStudentReportCard` returns unpublished exam marks to students (`isPublished === false` unchecked) and lacks teacher allocation validation.<br/>- **High:** `submitMarks` (`results.service.ts:157-300`) allows modifying marks after `exam.isPublished === true`, lacks bounds check (`0 <= marks <= maxMarks`), and lacks transaction wrapping. |
| `notices` | `/api/v1/notices` | Public list vs authenticated list & admin CRUD | - **High:** `GET /api/v1/notices/:id` (`notices.routes.ts:10`) is public & unauthenticated, leaking draft and role-restricted (teacher-only/student-only) notices.<br/>- Student notices page calls `api.notices.getPublic` instead of authenticated `api.notices.list`. |
| `events` | `/api/v1/events` | Public + Admin | - **Medium:** `GET /api/v1/events` (`events.service.ts:7-16`) returns unpublished events unless `?publicOnly=true` is explicitly provided. |
| `holidays` | `/api/v1/holidays` | Public/Authenticated + Admin | - Basic CRUD; needs tenant + session scoping and proper cache invalidation on session switch. |
| `notifications` | `/api/v1/notifications` | Authenticated | - **Critical IDOR:** `markAsRead(id, userId)` (`notifications.service.ts:13-18`) ignores `userId` in the SQL `WHERE` clause; any authenticated user can mark another user's notification read. |
| `gallery` | `/api/v1/gallery` | Public + Admin | - **Medium:** `GET /api/v1/gallery/albums` (`gallery.service.ts:8-24`) returns unpublished albums unless `?publicOnly=true` is passed; `GET /api/v1/gallery/albums/:id` (`lines 26-41`) never filters `isPublished`. |

---

## 3. Target API Capabilities Completely Missing in Existing Backend

Per `docs/00_MASTER_BLUEPRINT.md`, `docs/02_SESSION_SWITCHING_AND_UI.md`, `docs/04_DATA_INTEGRITY_AND_ACADEMICS.md`, and `docs/05_PAYMENT_SECURITY.md`:

1. **School Configuration & Public Site Content:** Persistent DB endpoints for `school_settings` (replacing `localStorage`), `curriculum` management, and `contact_inquiries` (`POST /api/v1/contact` or Next Route Handler + admin inbox).
2. **Parent Portal & Household Contexts:** Endpoints for guardian profile, linked children switcher, child-scoped attendance/results/notices/fees/receipts.
3. **Enrollment & Promotion Engine:** Endpoints to list/create/transfer `student_enrollments`, preview eligible promotions, execute idempotent batch commit (`promotion_batches`), and roll back a batch safely.
4. **Academic Expansion:** CRUD & role-scoped endpoints for `sections`, `streams`, `timetables`, `homework`, and `certificates` (request/approve/issue/verify).
5. **Razorpay UPI Payment Lifecycle:** Create UPI payment order (`amount_paise`, server-computed dues, reservation lock), client payment verification, raw-body HMAC-verified webhook receiver (`/api/webhooks/razorpay` or `/api/v1/payments/razorpay/webhook`), manual reconciliation job trigger, and refund/reversal workflows.
6. **Signed Private Media Delivery:** Authenticated upload-sign & short-lived signed read URL endpoints backed by `media_assets` permission checks (never raw public Cloudinary links for student docs/receipts/TCs).
7. **Bulk Operations & Observability:** Bulk student CSV import with row-level dry-run & commit report; admin audit logs viewer (`audit_logs`); job/outbox health & retry triggers.
