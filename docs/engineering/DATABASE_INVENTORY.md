# Database Inventory & Target Gap Analysis (Phase 00)

> **Source of Truth Inspected:** `packages/database/src/schema/*.ts`, `packages/database/src/relations.ts`, `packages/database/src/seed.ts`, `packages/database/drizzle/migrations/0000_burly_swarm.sql`.
> **Target Specification:** `docs/00_MASTER_BLUEPRINT.md`, `docs/01_SECURITY_AND_PRIVACY.md`, `docs/04_DATA_INTEGRITY_AND_ACADEMICS.md`, `docs/05_PAYMENT_SECURITY.md`.

---

## 1. Existing Database Inventory

- **Database Engine:** PostgreSQL (single migration `packages/database/drizzle/migrations/0000_burly_swarm.sql`, generated for Drizzle ORM).
- **Schema Style:** Single-school implicit tenancy (no `school_id` column on any table; no PostgreSQL Row-Level Security policies configured).

### Schema Modules Inspected (`packages/database/src/schema/`)

| Schema File | Primary Purpose | Key Verified Details & Current Constraints |
|---|---|---|
| `users.ts` | Auth accounts, credentials, roles | Stores `role` (`admin`, `teacher`, `student`, etc.), password hash, login ID, status (`active`, `inactive`, `suspended`). No `login_identifiers` alias table or Supabase Auth `auth.users` linkage. |
| `classes.ts` | Academic sessions, classes, teacher class allocations | Contains `academic_sessions` (`isCurrent` flag lacks DB partial unique index `WHERE is_current = true`), `classes` (Zero-Section model in v1), and `teacher_class_assignments`. |
| `teachers.ts` | Teacher profile & employment details | Links to `users.id`. `TeachersService.createTeacher` inserts `users` then `teachers` non-transactionally and defaults password to `'Teacher@12345'`. |
| `students.ts` | Student profile & current class link | **Directly couples identity to enrollment:** stores `classId`, `academicSessionId`, `rollNumber`, and `stream` on the student row itself. No section FK, no historical enrollment table, no guardian link table. |
| `admissions.ts` | Public admission inquiry submissions | `admission_inquiries`: stores applicant data and uploaded Cloudinary `secure_url` strings publicly. `applicationNumber` computed via `count(*) + 1` in app code (race condition). |
| `attendance.ts` | Daily student attendance records | `attendance_records`: lacks section dimension and historical `student_enrollment_id` linkage; bulk writes run without wrapping transaction. |
| `fees.ts` | Fee structures, monthly student dues, payments | `fee_structures`, `student_fees`, `fee_payments`: uses `numeric(10, 2)` money columns; `student_fees` enforces unique `(studentId, academicSessionId, month)`; `fee_payments.student_fee_id` has `.unique()`, preventing partial/split payments; no Razorpay/order/webhook/refund tables. |
| `results.ts` | Exams, exam subjects, student marks | `exams`, `exam_subjects`, `student_marks`: `isPublished` flag exists on exams, but DB/API do not lock `student_marks` mutations after publish or prevent negative/over-max scores via DB `CHECK`. |
| `notices.ts` | Announcements (`public`, `teachers`, `students`) | Supports visibility/target audience & published state, but `GET /api/v1/notices/:id` bypasses filtering. |
| `events.ts` | Calendar / school events | Contains `isPublished` flag; unfiltered by default unless `?publicOnly=true` is passed. |
| `holidays.ts` | Academic holiday calendar | Simple holiday rows tied to dates / sessions. |
| `notifications.ts` | Per-user portal notifications | Stores `userId`, read flag, message. Missing server enforcement on `userId` ownership during updates. |
| `gallery.ts` | Photo albums & gallery photos | `gallery_albums` & `gallery_photos`: album `isPublished` flag not enforced on single-album fetch or default list without `publicOnly=true`. |

*(Note: `docs/00_MASTER_BLUEPRINT.md` references a 22-table baseline across the Drizzle schema & migration SQL. Full table-by-table column counts and index DDL will be verified directly against the local database after PostgreSQL is initialized in Phase 01.)*

---

## 2. Verified Schema & Data Integrity Defects

| ID | Table / Area | Verified Defect | Impact |
|---|---|---|---|
| **DB-01** | `students` | Stores `classId`, `academicSessionId`, `rollNumber`, `stream` directly on `students`; `seed.ts:75` enforces Zero-Section Architecture | Changing a student's class overwrites academic history; sections (`A`, `B`, `C`) cannot be modeled cleanly; promotion cannot preserve historical report cards & receipts by session enrollment. |
| **DB-02** | `fee_structures`, `student_fees`, `fee_payments` | Uses `numeric(10, 2)` rather than integer paise | Floating-point conversion risk in JS (`parseFloat` in `FeesService`); breaks SMS 2.0 `PAY-01` integer-paise requirement. |
| **DB-03** | `fee_payments.student_fee_id` | `.unique()` constraint on `student_fee_id` | Impossible to record split cash/UPI payments, partial installments, or multiple payment attempts/refunds per fee item. |
| **DB-04** | `student_fees` | Unique index on `(studentId, academicSessionId, month)` | Blocks multiple independent fee categories/heads (Tuition, Transport, Exam, Library, Admission) in the same month. |
| **DB-05** | `student_fees.status` | `StudentsService.createStudent:251` sets `'unpaid'`, while `seed.ts:570` & `FeesService.markPaid` expect `'due'` | Fee queries, unpaid balances, and UI status badges disagree for newly created vs seeded students. |
| **DB-06** | `fee_payments` | `FeesService.revertPayment:308` deletes the payment row (`DELETE`) | Destroys immutable financial audit trail; violates accounting and webhook reconciliation invariants. |
| **DB-07** | `academic_sessions` | No partial unique index enforcing at most one `isCurrent = true` row (per school) | Concurrent updates in `createAcademicSession` (`classes.service.ts:20-30`) can leave 0 or 2+ current sessions active. |
| **DB-08** | Multi-tenancy | No `schools`, `school_settings`, `school_memberships`, or `school_id` scoping | System cannot host reusable per-school instances or enforce tenant isolation via Supabase RLS. |
| **DB-09** | Guardians & Parent Portal | No `guardians` or `student_guardians` tables | Parent/guardian login and multi-child household views cannot exist without violating student account isolation. |
| **DB-10** | Sequences & Concurrency | Application numbers (`count(*) + 1`) and receipt numbers (`Date.now() + random`) generated without DB sequences or atomic counters | Duplicate key errors and non-contiguous numbering under concurrent requests. |

---

## 3. Target Schema Additions Required for SMS 2.0

Per `00_MASTER_BLUEPRINT.md`, `01_SECURITY_AND_PRIVACY.md`, `04_DATA_INTEGRITY_AND_ACADEMICS.md`, and `05_PAYMENT_SECURITY.md`:

1. **Tenant, Auth & Governance:**
   - `schools`, `school_settings` (replaces `localStorage` site/school settings), `school_memberships`, `login_identifiers` (supports clean login IDs mapped to Supabase Auth users without hardcoded `ADMIN001` hacks), `role_permissions`, `audit_logs`, `outbox_events`, `background_jobs`, `contact_inquiries`.
2. **Academic Structure & Student Identity:**
   - `sections`, `streams`, `class_offerings`, `subjects` / `curriculum_items` (replaces `localStorage` curriculum).
   - Decouple `students` (permanent identity: `admission_no`, demographics, status) from `student_enrollments` (`student_id`, `academic_session_id`, `class_id`, `section_id`, `roll_number`, `enrollment_status`) + `enrollment_events`.
   - `guardians` and `student_guardians` (relationship, primary contact, portal access flags).
   - `promotion_batches` and `promotion_items` (idempotent preview, commit, and rollback within transaction).
3. **Academic Operations:**
   - `timetables` / `timetable_slots`, `homework_assignments`, `certificates` (bonafide / TC / character issuance ledger with verification code).
4. **Financial Ledger & Razorpay UPI (Integer Paise):**
   - `fee_heads`, refactored `fee_structures` (`amount_paise`), refactored `student_fees` (`amount_due_paise`, `discount_paise`, `amount_paid_paise`), immutable `fee_payments` (`amount_paise`, `method` `'cash' | 'upi'`, `status` including `reversed`/`refunded`), `payment_intents` / `razorpay_orders`, `razorpay_webhook_events` (idempotency by event ID + raw signature verification log), `payment_reconciliations`, `receipt_sequences`.
5. **Private Media & Security:**
   - `media_assets` (Cloudinary `public_id`, `resource_type`, `delivery_mode` (`public` vs `authenticated`), owner references, checksum/size metadata) instead of raw unauthenticated URLs.
   - Full PostgreSQL RLS enabled across all tenant/user tables with explicit helper functions anchored to `auth.uid()` and verified `school_memberships`.
