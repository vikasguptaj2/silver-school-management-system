# ADR-004: Permanent Student Identity, Multi-Guardian Links, and Enrollment-Scoped Operations

- **Status:** Proposed (Phase 00)
- **Date:** 2026-12-08
- **Decision Drivers:** `docs/00_MASTER_BLUEPRINT.md`, `docs/04_DATA_INTEGRITY_AND_ACADEMICS.md` (`ACAD-01..09`), `DB-01`, `DB-09`.

## Context

In v1 (`packages/database/src/schema/students.ts` and `packages/database/src/seed.ts:75`), a single `students` row directly owns `classId`, `academicSessionId`, `rollNumber`, and `stream`, enforcing a Zero-Section Architecture and lacking `guardians` or `promotion_batches`. Promoting a student overwrites prior session history and prevents parent portals or section-level teacher assignments.

## Decision

1. **Decouple Identity from Annual Placement:**
   - `students` stores immutable identity & lifetime fields (`id`, `school_id`, `admission_number`, `user_id`, demographics, medical/emergency profile, admission date, `status`).
   - `student_enrollments` stores per-session placement (`student_id`, `academic_session_id`, `class_id`, `section_id`, `stream_id`, `roll_number`, `enrollment_status`), enforced via unique `(student_id, academic_session_id)` and section roll uniqueness where active.
   - `enrollment_events` captures an immutable transition log (admitted, promoted, repeated, transferred, withdrawn).
2. **First-Class Sections & Guardians:** Add `sections`, `class_offerings`, `guardians`, and `student_guardians` (supporting multiple siblings per parent login and primary contact designation).
3. **Atomic Admissions & Promotions:** Admission approval provisions user, student, guardian links, enrollment, and initial dues inside one DB transaction; promotion uses `promotion_batches` + `promotion_items` supporting idempotent preview, commit, and rollback without mutating historical session records.

## Consequences

- Historical attendance, exam marks, report cards, and receipts stay permanently anchored to their exact `academic_session` and `student_enrollment`.
- Supports multi-section schools and multi-child Parent Portals out of the box.
