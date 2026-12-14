# SDICUSASA SMS 2.0 — Database Architecture & Schema

PostgreSQL 17 (hosted via Supabase) is the primary database, accessed cleanly through `pg.Pool` (`apps/web/src/server/db/pool.ts`) with TLS verification (`DATABASE_SSL_CA` + `DATABASE_SSL_MODE=verify-full`) and Row-Level Security (`withRlsTransaction`). All 71 tables in `public` have RLS enabled.

---

## 1. Canonical Migration Chain (`supabase/migrations/`)

1. `202612080001_sms2_core_schema.sql` — Multi-school core, `profiles`, `school_memberships`, `login_identifiers`, `academic_sessions`, `classes`, `class_offerings`, `sections`, `subjects`, `class_subjects`, `students`, `guardians`, `student_guardians`, `student_enrollments`, `student_subjects`, `teachers`, `teacher_allocations`.
2. `202612080002_sms2_finance_media_ops.sql` — `fee_categories`, `fee_structures`, `student_fees`, `fee_adjustments`, `fee_payments`, `payment_allocations`, `fee_receipts`, `daily_cash_closings`, `media_assets`, `admissions`, `notices`, `events`, `holidays`, `gallery_*`, `outbox_events`.
3. `202612080003_sms2_rls_and_functions.sql` — Row-Level Security policies, helper SQL functions, `app_next_sequence_number`.
4. `202612090001_sms2_lifecycle_integrity.sql` — Promotion, transfer, enrollment event, and subject integrity constraints.
5. `202612090002_sms2_rls_hardening.sql` — Tightened RLS privilege boundaries and direct Data API read/write protections.
6. `202612090003_sms2_production_hardening.sql` — Session security, certificate numbering, attendance locking & correction logs, idempotency keys.
7. `202612130001_sms2_document_management.sql` — `admission_drafts`, `school_document_requirements`, `admission_documents`, `admission_document_versions`, `student_documents`.

---

## 2. Core Multi-Year Relational Model

```mermaid
erDiagram
    schools ||--o{ academic_sessions : "manages"
    schools ||--o{ profiles : "memberships"
    schools ||--o{ students : "enrolls"
    schools ||--o{ teachers : "employs"
    schools ||--o{ guardians : "links"
    academic_sessions ||--o{ class_offerings : "activates"
    academic_sessions ||--o{ student_enrollments : "tracks cohort"
    class_offerings ||--o{ sections : "contains"
    students ||--o{ student_enrollments : "multi-year history"
    students ||--o{ student_guardians : "scoped access"
    guardians ||--o{ student_guardians : "verifies"
    students ||--o{ student_documents : "permanent vault"
    admissions ||--o{ admission_documents : "checklist"
    admission_documents ||--o{ admission_document_versions : "immutable history"
    student_enrollments ||--o{ student_fees : "invoices"
    fee_payments ||--o{ payment_allocations : "settles"
    exams ||--o{ exam_subjects : "schedules"
    exam_subjects ||--o{ student_marks : "grades"
```

---

## 3. Key Domain Tables & Invariants

### Multi-Year Students & Guardians
- **`students`**: Persistent student identity (`id`, `school_id`, `admission_number`, `profile_id`, `identity_status`, `provisioning_status`). Historical admissions across academic years never overwrite earlier `student_enrollments`.
- **`student_enrollments`**: Year-specific enrollment (`student_id`, `academic_session_id`, `class_offering_id`, `section_id`, `roll_number`, `status`, `entry_type`) backed by `enrollment_events` audit trail.
- **`student_guardians`**: Verified guardian-to-child links with `access_scope` (`full`, `academics_only`, `fees_only`) and `verification_status` (`pending`, `verified`, `revoked`).

### Admissions & Versioned Document Vault
- **`admission_drafts`**: Server-issued expiring draft sessions reserving unique application references cleanly before first document upload.
- **`admissions`**: Application status lifecycle (`received`, `under_review`, `correction_requested`, `approved`, `enrolled`, `rejected`, `cancelled`).
- **`admission_documents` & `admission_document_versions`**: Document checklist tracking (`pending`, `verified`, `rejected`, `correction_requested`) with immutable version history backed by verified `media_assets`.
- **`student_documents`**: Permanent session-tagged student document vault (`student_photo`, `birth_certificate`, `report_card`, `certificate`, `previous_marksheet`, etc.) carried forward automatically upon admission enrollment.

### Financial Integrity (Integer Paise)
- Monetary amounts (`amount_paise`, `paid_paise`, `discount_paise`, `declared_cash_paise`) are stored as non-floating `BIGINT`/`INTEGER` paise values across `fee_structures`, `student_fees`, `fee_payments`, `payment_allocations`, and `daily_cash_closings`, formatted into rupees strictly in presentation helpers.
