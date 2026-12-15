# SILVER School ERP — Client Demonstration Walkthrough & Admin Guide

This concise operational walkthrough prepares a school Principal / Administrator to operate every core SMS 2.0 workflow cleanly without technical knowledge.

---

## 1. Public School Website & Online Admission
- **Public Showcase:** Open `/`, `/about`, `/academics`, `/campus`, `/gallery`, `/notices`, `/contact`, plus merchant compliance pages (`/privacy`, `/terms`, `/refund-policy`).
- **Apply Online (`/admission`):**
  1. Complete the 6-step guided application wizard (Student Identity, Parent/Guardian Details, Academic & Address Info, Required Document Uploads to structured Cloudinary storage, Review, Submit).
  2. Each draft uploads documents under a stable server-issued reference (`ACT-YYYY-NNNN` / `ADM-YYYY-NNNN`) cleanly separated per school and session.
  3. Applicants or families can check application status and re-upload rejected documents via `/admission/status`.

---

## 2. Guided First-Time School Setup (`Admin -> School Setup`)
Open `/admin/setup` for the 6-step sequential configuration wizard:
1. **School Information:** Legal school name, tagline, contact email/phone, address, logo, and receipt prefix.
2. **Academic Year:** Verify/create active session (e.g. `2026-27`) and draft upcoming session (e.g. `2027-28`).
3. **Classes & Sections:** Configure classes (`Class 1` .. `Class 12`), streams (Class 11–12), section letters (`A`, `B`, ...), and section seat capacities.
4. **Subjects:** Define school subjects and exam marks configuration.
5. **Teachers & Allocation:** Register teaching staff, issue temporary credentials (or retry provisioning cleanly), and assign sections/subjects for the active academic year.
6. **Fee Structure:** Define monthly/quarterly/annual/admission fee rules per class offering.

---

## 3. Daily School Operations (Cash-First Standard Operation)
- **Admissions Desk (`/admin/admissions`):**
  - Review uploaded documents, mark each document verified/rejected, download complete application document bundle ZIP (`Export ZIP`), and click **Approve & Enroll**.
  - On enrollment, SMS 2.0 assigns permanent Admission Number (`ADM-YYYY-NNNN`), creates the session enrollment, generates initial fee schedule automatically, and provisions student login (or links cleanly via `Retry Provisioning` without overwriting existing passwords).
- **Students & Guardians (`/admin/students`):**
  - Directory tab supports quick filters, **Add Student**, **Bulk CSV Import** (`Dry-Run Validate` shows row-level duplicate/capacity checks first; login account creation is optional and never alters existing accounts), **Guardians** linking (`Access Scope`: Full / Academics Only / Fees Only), **Provision / Reset Password**, **Suspend**, and **Revoke Sessions**.
- **Counter Cash Billing (`/admin/fees`):**
  - Search any student -> review pending charges -> **Collect Cash Payment** (supports partial payment allocations across fee items) -> print/open **Official Receipt (`RCPT-YYYY-NNNNN`)** -> **Close Daily Cash Counter**.
  - Refunds/waivers/adjustments require explicit audit reason notes and preserve full ledger history.
  - Note: Online UPI checkout stays disabled while `ENABLE_ONLINE_PAYMENT=false`.
- **Teacher Portal (`/teacher`):**
  - Assigned classes/sections only -> mark **Attendance** -> post **Homework** -> enter **Exam Marks** (`Submit for Review`) -> admin publishes marks under `/admin/exams`.
- **Student & Parent Portals (`/student`, `/parent`):**
  - **Student Portal:** Attendance history, homework, published exam report cards, fee schedule, official receipts, and student documents (short-lived 120s expiring preview URLs).
  - **Parent Portal:** Independent guardian login with top **Child Switcher** across linked children, persisted cleanly across reloads, plus historical **Academic Session Switcher** for prior years (`2025-26`, `2026-27`, etc.).

---

## 4. Year-End Promotion, Graduation & Session Rollover (`/admin/promotion`)
1. Ensure next academic session exists in `draft` status (`2027-28`) with destination class offerings and sections.
2. Preview batch (`Promote`, `Retain`, `Change Stream`, or `Graduate` for terminal Class 12). Section capacities and promotion pathways are validated upfront.
3. Execute promotion batch into the draft session while keeping current year active until closing day.
4. Activate the new session (`Admin -> Classes / Sessions -> Activate`):
   - Transitions previous active session to `closing`
   - Activates promoted/retained enrollments cleanly (`completed`/`retained` -> `active`)
   - Finalizes scheduled `graduated_prepared` terminal enrollments to `graduated` (`students.identity_status = 'graduated'`)
   - Preserves permanent student identities and prior-year historical records without altering closed balances.
