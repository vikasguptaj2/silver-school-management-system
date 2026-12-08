# Database Migration Log — SMS 2.0

> Authoritative DDL lives strictly under `supabase/migrations/` (compatible with PostgreSQL 15+ and clean Supabase projects).

| Order | Migration File | Purpose | Status |
|---|---|---|---|
| 00 (Local Only) | `supabase/local_postgres_init.sql` | Provides `auth.users`, `auth.uid()`, and `anon`/`authenticated`/`service_role` shims when running against plain local PostgreSQL / Docker | Ready (`DO NOT run on managed Supabase`) |
| 01 | `supabase/migrations/202612080001_sms2_core_schema.sql` | Multi-school core, `profiles`, `school_memberships`, `role_permissions`, `login_identifiers`, `user_sessions`, `media_assets`, `academic_sessions`, `classes`, `streams`, `class_offerings`, `sections`, `subjects`, `class_subjects`, `teachers`, `teacher_allocations`, permanent `students`, `guardians`, `student_guardians`, `student_enrollments`, `enrollment_events`, `admissions`, `promotion_batches`, `promotion_items`, `attendance`, `exams`, `exam_subjects`, `student_marks`, `report_cards` | Authored — pending local execution |
| 02 | `supabase/migrations/202612080002_sms2_finance_media_ops.sql` | Integer-paise `fee_categories`, `fee_structures`, `student_fees`, `fee_adjustments`, `payment_intents`, `payment_attempts`, `fee_payments`, `payment_allocations`, `receipts`, `refunds`, `payment_webhook_events`, `cash_closings`, `payment_reconciliations`, `school_periods`, `timetable_slots`, `homework`, `homework_submissions`, `notices`, `notifications`, `events`, `holidays`, `gallery_albums`, `gallery_images`, `contact_inquiries`, `certificates`, `import_jobs`, `audit_logs`, `outbox_events`, `job_runs`, `idempotency_records`, `rate_limit_buckets` | Authored — pending local execution |
| 03 | `supabase/migrations/202612080003_sms2_rls_and_functions.sql` | Non-exposed `app_security` predicates, atomic sequence & session activation functions, least-privilege `GRANT`s, and Row-Level Security across all tables | Authored — pending local execution |
| Seed | `supabase/seed.sql` | Synthetic `School A` + `School B` test fixtures (no real school data) | Authored — pending local execution |
