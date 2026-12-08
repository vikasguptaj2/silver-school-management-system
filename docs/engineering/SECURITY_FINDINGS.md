# Security Findings Register (Phase 00)

> **Standard Reference:** OWASP ASVS 5.0 Level 2 baseline & `docs/01_SECURITY_AND_PRIVACY.md` (`SEC-01` .. `SEC-12`).
> Every finding below was directly verified in source files read during Phase 00.

---

## Severity Summary

- **Critical:** 4
- **High:** 6
- **Medium:** 5
- **Low / Informational:** 3

---

## Verified Findings

### Critical

| ID | Category / Location | Verified Vulnerability | Remediation Target |
|---|---|---|---|
| **SEC-F01** | **IDOR / Access Control**<br/>`apps/api/src/modules/notifications/notifications.service.ts:13-18` | `markAsRead(id, userId)` accepts `userId` but omits `eq(notifications.userId, userId)` in the SQL update predicate. Any authenticated user can mark any other user's notification as read by guessing/passing `id`. | Enforce composite filter `(id, userId, schoolId)` + PostgreSQL RLS policy on `notifications`. |
| **SEC-F02** | **Authentication & Session Storage**<br/>`apps/web/src/lib/api.ts:56-59`, `apps/web/src/hooks/useAuth.ts:45-100`, `apps/web/src/app/login/page.tsx:13-32` | Plaintext Bearer JWT stored in `localStorage` (`sms_auth_token`), accessible to any XSS script; `useAuth` trusts `localStorage` state on mount without verifying `/auth/me`; `login/page.tsx` pre-fills admin credentials and embeds demo passwords directly in client JS. | Migrate to HttpOnly, SameSite, Secure SSR cookies (Supabase Auth SSR), server-verified session check, and remove hardcoded/demo credentials from client bundle. |
| **SEC-F03** | **Auth Alias & Credential Hygiene**<br/>`apps/api/src/modules/auth/auth.service.ts:43-57`, `apps/api/src/modules/teachers/teachers.service.ts:131-179` | Hardcoded `ADMIN001`/`admin` login alias resolves the first admin account; account status distinguishes `inactive`/`suspended` vs invalid credentials (enabling user enumeration); new teachers default to `'Teacher@12345'` without forced rotation; zero in-app login rate limiting. | Replace hardcoded aliases with explicit `login_identifiers`, unify failed-login messages, add rate limiting + lockout telemetry, and require secure invite/password setup or temporary one-time secret with forced change. |
| **SEC-F04** | **Unauthenticated Upload Signing & Public Student PII**<br/>`apps/api/src/modules/admissions/admissions.routes.ts:10`, `admissions.controller.ts:27-30`, `admissions.service.ts` | `GET /api/v1/admissions/upload-params` has no authentication, CSRF protection, or rate limit and signs Cloudinary uploads into `school/students`. Uploaded admission docs and student records rely on raw public `secure_url` values without short-lived signed access control. | Throttle/token-gate inquiry uploads with strict MIME/size/type policies; move student docs/TCs/receipts to Cloudinary authenticated delivery via `media_assets` + server-issued short-lived signed URLs. |

---

### High

| ID | Category / Location | Verified Vulnerability | Remediation Target |
|---|---|---|---|
| **SEC-F05** | **Data Leakage — Unpublished Exam Marks**<br/>`apps/api/src/modules/results/results.service.ts:157-300` | `getStudentReportCard` returns marks for exams where `isPublished === false` directly to students and fails to restrict teachers to assigned classes/subjects. | Enforce `isPublished = true` for student/guardian report card reads and verify teacher class-subject allocation + school/session scope. |
| **SEC-F06** | **Post-Publish Marks Tampering & Missing Bounds**<br/>`apps/api/src/modules/results/results.service.ts:157-300` | `submitMarks` never checks `exam.isPublished`, allowing marks to be mutated after official publication; lacks validation that `0 <= marks <= examSub.maxMarks` and lacks transaction atomicity. | Lock `student_marks` mutations once `isPublished = true` (requiring explicit admin unlock/audit log), add Zod + DB `CHECK` bounds, and wrap in DB transaction. |
| **SEC-F07** | **Authorization Scope Bypass — Attendance**<br/>`apps/api/src/modules/attendance/attendance.service.ts:56-161` | `getAttendance` ignores `requester` (any teacher reads school-wide attendance); `getStudentSummary` only guards `requester?.role === 'student'`, allowing any teacher to view summaries for unassigned students; `bulkMark` omits `academicSessionId` check on teacher allocations. | Enforce strict teacher class/section/session assignment validation on every attendance read/write + PostgreSQL RLS. |
| **SEC-F08** | **Information Disclosure — Draft & Internal Notices**<br/>`apps/api/src/modules/notices/notices.routes.ts:10` | `GET /api/v1/notices/:id` is completely unauthenticated and returns drafts as well as `teachers`-only and `students`-only internal notices by ID. | Require authentication & audience/role authorization when fetching non-public notices, and enforce `isPublished = true AND targetAudience = 'public'` on anonymous reads. |
| **SEC-F09** | **Information Disclosure — Teacher Allocations**<br/>`apps/api/src/modules/classes/classes.routes.ts:15` | `GET /api/v1/classes/allocations` permits any authenticated user (including students) to inspect internal teacher allocation mappings. | Restrict `/classes/allocations` to Admin and authorized Teachers scoped to their school. |
| **SEC-F10** | **Cross-Tenant / Row-Level Security Absent**<br/>`packages/database/drizzle/migrations/0000_burly_swarm.sql` | Zero `school_id` columns and zero PostgreSQL RLS policies exist anywhere in the schema. Application relies exclusively on ad-hoc service-layer checks (which already failed in `SEC-F01`, `SEC-F05`, `SEC-F07`, `SEC-F08`, `SEC-F09`). | Enable RLS across all domain tables anchored to `auth.uid()`, `school_memberships`, teacher assignments, and guardian links; keep service-role privileged client isolated to trusted server/worker jobs only. |

---

### Medium

| ID | Category / Location | Verified Vulnerability | Remediation Target |
|---|---|---|---|
| **SEC-F11** | **Unpublished Events & Gallery Disclosure**<br/>`apps/api/src/modules/events/events.service.ts:7-16`, `gallery/gallery.service.ts:8-41` | Default queries return unpublished events and albums unless `?publicOnly=true` is explicitly appended; `GET /api/v1/gallery/albums/:id` never filters `isPublished`. | Default public reads to `isPublished = true` fail-closed; require Admin role for draft preview. |
| **SEC-F12** | **Non-Destructive Financial Trail Violated**<br/>`apps/api/src/modules/fees/fees.service.ts:204-208, 308` | `FeesService.revertPayment` physically deletes `fee_payments` rows (`DELETE`), erasing audit history; `markPaid` falls back to the first admin user if `adminUserId` lookup misses. | Make financial ledger append-only via explicit reversal/refund entries + `audit_logs`; fail closed if actor user ID cannot be verified. |
| **SEC-F13** | **Client-Side Upload Fallback Masking**<br/>`apps/web/src/app/admission/page.tsx:214-226`, `cloudinary.service.ts` | When Cloudinary is unconfigured, admission upload creates local `blob:` URLs that break server-side inspection and persist dead URLs, while `CloudinaryService` falls back to Unsplash URLs. | Remove silent mock fallbacks; fail cleanly or use verified local/signed Cloudinary test integration. |
| **SEC-F14** | **Payment Webhook & Anti-Replay Missing**<br/>Entire repo (`apps/api`, `apps/web`) | Razorpay UPI order creation, server-side due lock, raw-body `X-Razorpay-Signature` HMAC verification, and idempotent `razorpay_webhook_events` deduplication do not exist yet. | Build full Phase 05 Razorpay UPI architecture per `docs/05_PAYMENT_SECURITY.md`. |
| **SEC-F15** | **Cross-Account Client Cache Leakage**<br/>`apps/web/src/hooks/useAuth.ts`, portal pages | Logging out and logging in as a different user/role without clearing local state or aborting prior in-flight requests risks displaying stale previous-user data (`SW-09..12`). | Implement centralized session reset, `AbortController`, generation guards, and `school_settings`/`curriculum` migration out of `localStorage`. |

---

## Low / Informational Findings

- **SEC-F16:** Docker Compose / Fastify defaults (`apps/web/next.config.ts:25-33` referencing `http://api:5000`, `nginx/sdicusasa.conf`) expose VPS-specific deployment assumptions.
- **SEC-F17:** `EmailService` (`apps/api/src/integrations/email/email.service.ts`) logs sensitive payload details via `console.log`; production logger must apply `docs/03_ERRORS_AND_OBSERVABILITY.md` PII/secret redaction rules.
- **SEC-F18:** `apps/web/src/app/admin/admissions` & `student/results` rely on client-provided state/fallbacks rather than strict DTO validation + server-rendered/authoritative responses.
