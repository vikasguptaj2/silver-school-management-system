# SDICUSASA SMS — Database Architecture & Schema

PostgreSQL is the primary database, accessed via **Drizzle ORM** with centralized connection pooling (`pg.Pool`) in `packages/database`.

---

## 1. Relational ER Diagram

```mermaid
erDiagram
    users ||--o| students : "has profile"
    users ||--o| teachers : "has profile"
    users ||--o{ admissions : "reviews"
    academic_sessions ||--o{ students : "enrolls"
    academic_sessions ||--o{ fee_structures : "defines"
    academic_sessions ||--o{ exams : "schedules"
    classes ||--o{ sections : "has"
    classes ||--o{ subjects : "offers"
    classes ||--o{ students : "contains"
    classes ||--o{ fee_structures : "targets"
    teachers ||--o{ teacher_allocations : "teaches"
    students ||--o{ attendance : "logs"
    students ||--o{ student_fees : "invoices"
    student_fees ||--o{ fee_payments : "receives"
    exams ||--o{ exam_subjects : "tests"
    exam_subjects ||--o{ student_marks : "scores"
    gallery_albums ||--o{ gallery_images : "contains"
```

---

## 2. Key Table Schemas

### Faculty / Teachers (`teachers`)
- `id` (UUID, Primary Key)
- `user_id` (UUID, Unique Foreign Key $\rightarrow$ `users.id`)
- `employee_code` (VARCHAR(50), Unique, Indexed)
- `first_name`, `middle_name`, `last_name`
- `phone`, `alternate_phone`
- `date_of_birth`, `gender`
- `qualification`, `specialization`, `experience_years`, `joining_date`
- `address_line1`, `address_line2`, `city`, `state`, `pincode`
- `status` (`active`, `inactive`, `on_leave`, `resigned`, `retired`)

### Online Admissions (`admissions`)
- `id` (UUID, Primary Key)
- `application_number` (VARCHAR(50), Unique, Indexed: e.g. `ADM-2026-000123`)
- `academic_session` (VARCHAR(50), e.g. `2026-27`)
- `student_first_name`, `student_middle_name`, `student_last_name`
- `date_of_birth`, `gender`, `nationality`, `blood_group`, `aadhaar_number`
- `applying_for_class`, `stream` (Classes 11–12)
- `parent_name`, `parent_relationship`, `email`, `phone`, `alternate_phone`
- `father_name`, `mother_name`, `guardian_occupation`, `emergency_contact`
- `address_line1`, `address_line2`, `city`, `state`, `pincode`
- `previous_school`, `previous_class`, `previous_class_marks`, `previous_board`, `transfer_certificate_number`
- `documents` (TEXT / JSON array of `{ documentType, fileName, publicId, secureUrl, size, uploadedAt }`)
- `status` (`pending`, `under_review`, `approved`, `rejected`, `waitlisted`)
- `admin_remarks` (TEXT)
- `reviewed_by` (UUID Foreign Key $\rightarrow$ `users.id`), `reviewed_at` (TIMESTAMP)

---

## 3. Key Constraints & Performance Indexes

1. **Teacher Uniqueness**: Unique index on `teachers(employee_code)` and `teachers(user_id)`.
2. **Admission Number**: Unique index on `admissions(application_number)` for instant lookups.
3. **Daily Attendance Uniqueness**: Composite unique constraint on `attendance(student_id, date)` preventing duplicate daily logs.
4. **Student Admission Number**: Unique index on `students(admission_number)` for O(1) student lookup.
5. **Fee Dues Lookups**: Indexed on `student_fees(student_id, status, due_date)` for fast dues ledger aggregation.
6. **Examination Marks**: Unique constraint on `student_marks(exam_subject_id, student_id)` to support idempotent marks updates via `onConflictDoUpdate`.
7. **Cloudinary Metadata**: `gallery_images(public_id)` indexed for instant asset deletion and transformation resolution.
