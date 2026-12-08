# Verified Bug Tracker (Phase 00 Baseline)

> Every entry below cites verified repository locations and observed defects prior to any code changes.

| Bug ID | Area | Severity | Verified Location & Exact Defect | Target Fix Phase |
|---|---|---|---|---|
| **BUG-001** | Auth / Session | Critical | `apps/web/src/hooks/useAuth.ts:45-100`, `lib/api.ts:56-59` — Stores plaintext JWT in `localStorage` (`sms_auth_token`) and trusts cached user object without verifying `/auth/me`. | Phase 02 |
| **BUG-002** | Auth / Login UI | Critical | `apps/web/src/app/login/page.tsx:13-32` — Pre-fills admin credentials and embeds demo passwords in client source. | Phase 02 |
| **BUG-003** | Auth / API | Critical | `apps/api/src/modules/auth/auth.service.ts:43-57` — Hardcoded `ADMIN001`/`admin` alias selects first admin; enumerates inactive/suspended accounts. | Phase 02 |
| **BUG-004** | Notifications | Critical | `apps/api/src/modules/notifications/notifications.service.ts:13-18` — `markAsRead` does not filter by `userId` (IDOR). | Phase 02 |
| **BUG-005** | Results / AuthZ | High | `apps/api/src/modules/results/results.service.ts:157-300` — `getStudentReportCard` returns unpublished exam marks (`isPublished === false`); teacher scope unchecked. | Phase 04 |
| **BUG-006** | Results / Integrity | High | `apps/api/src/modules/results/results.service.ts:157-300` — `submitMarks` permits modifying published exam marks, skips range bounds (`0..maxMarks`), lacks transaction. | Phase 04 |
| **BUG-007** | Attendance / AuthZ | High | `apps/api/src/modules/attendance/attendance.service.ts:56-161` — `getAttendance` ignores requester; `getStudentSummary` leaves teacher reads unrestricted; `bulkMark` ignores `academicSessionId` on teacher allocations and lacks transaction. | Phase 04 |
| **BUG-008** | Notices / AuthZ | High | `apps/api/src/modules/notices/notices.routes.ts:10` — `GET /api/v1/notices/:id` unauthenticated; exposes drafts and internal role notices. | Phase 02 / 04 |
| **BUG-009** | Classes / AuthZ | High | `apps/api/src/modules/classes/classes.routes.ts:15` — `GET /api/v1/classes/allocations` accessible to students. | Phase 02 |
| **BUG-010** | Admissions / Uploads | Critical | `apps/api/src/modules/admissions/admissions.routes.ts:10` — `GET /upload-params` has zero auth/rate limit; `admission/page.tsx:214-226` creates ephemeral `blob:` URLs when unconfigured. | Phase 02 / 03 |
| **BUG-011** | Fees / Status Mismatch | High | `apps/api/src/modules/students/students.service.ts:251` sets fee status `'unpaid'` while `packages/database/src/seed.ts:570` & fee settlement expect `'due'`. | Phase 01 / 05 |
| **BUG-012** | Fees / Constraints | Critical | `packages/database/src/schema/fees.ts` — `numeric(10,2)` floats instead of integer paise; `.unique()` on `fee_payments.student_fee_id` blocks partial/split payments; unique `(studentId, academicSessionId, month)` blocks multi-head monthly fees. | Phase 01 / 05 |
| **BUG-013** | Fees / Audit | High | `apps/api/src/modules/fees/fees.service.ts:204-208, 308` — `revertPayment` deletes `fee_payments` row; `markPaid` uses first-admin fallback & `Date.now()` + random receipt. | Phase 05 |
| **BUG-014** | Fees / Pagination | Medium | `apps/api/src/modules/fees/fees.service.ts:128-155` — `getMonthlyFees` fetches `limit * 2` rows then filters `search` in memory, causing missed results and broken total counts. | Phase 05 |
| **BUG-015** | Fees / UI Masking | High | `apps/web/src/app/student/page.tsx:31-33`, `student/fees/page.tsx:64-67` — Swallows API errors and displays `"Up to date"` / `"Fee account cleared"` / `"No fee dues recorded"`. | Phase 02 / 04 |
| **BUG-016** | Teacher Results UI | High | `apps/web/src/app/teacher/results/page.tsx:148` — Unentered marks silently default to `0` (Grade `E`) on save. | Phase 04 |
| **BUG-017** | Student Notices UI | Medium | `apps/web/src/app/student/notices/page.tsx:18` — Calls `api.notices.getPublic` instead of `api.notices.list`, hiding student-only notices. | Phase 04 |
| **BUG-018** | Admin Settings & Curriculum | High | `apps/web/src/app/admin/settings/page.tsx`, `admin/curriculum/page.tsx`, `hooks/useSiteConfig.ts` — Changes saved only in browser `localStorage`, never persisted in PostgreSQL. | Phase 04 |
| **BUG-019** | Contact Form | Medium | `apps/web/src/app/contact/page.tsx:100-124` — Submit button uses `type="button"` with no handler or backend persistence. | Phase 04 |
| **BUG-020** | Admissions Workflow | High | `apps/api/src/modules/admissions/admissions.service.ts:9-12, 139-161` — `applicationNumber` uses `count(*) + 1` race condition; approving inquiry never provisions student/enrollment/guardian/user/fees. | Phase 03 |
| **BUG-021** | Teachers / Transactions | Medium | `apps/api/src/modules/teachers/teachers.service.ts:131-179` — Inserts `users` & `teachers` outside a transaction with hardcoded default password `'Teacher@12345'`. | Phase 03 |
| **BUG-022** | Academic Sessions | Medium | `apps/api/src/modules/classes/classes.service.ts:20-30` — Non-atomic `isCurrent` update with no DB partial unique index. | Phase 01 |
| **BUG-023** | Events & Gallery | Medium | `apps/api/src/modules/events/events.service.ts:7-16`, `gallery/gallery.service.ts:8-41` — Expose unpublished rows unless `?publicOnly=true` explicitly passed; `albums/:id` never filters `isPublished`. | Phase 02 |
| **BUG-024** | Public Assets / Config | Low | `apps/web/src/config/site.ts:349-354` — Typo `/images/higer-secondary.png` (file is `/images/higher-secondary.png`). | Phase 04 |
| **BUG-025** | UI Table Layout | Low | `apps/web/src/app/teacher/students/page.tsx:147,154` — Empty/loading rows use `colSpan={5}` on a 6-column table. | Phase 04 |
| **BUG-026** | Admin Dashboard Counts | Medium | `apps/web/src/app/admin/page.tsx:64` — Reads `feeData.pendingApprovalsCount || 0` (not returned by backend) and maps total admissions to `admissionsPending`. | Phase 04 |
| **BUG-027** | Admin Results Fallback | Low | `apps/web/src/app/admin/results/page.tsx:201` — Falls back to hardcoded `exam.subjects?.length || 12` and UI school strings ignore DB config. | Phase 04 |
