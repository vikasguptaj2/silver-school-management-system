# Application-Specific Document Management Architecture (SMS 2.0)

This document details the application-scoped document storage hierarchy, server-verified draft workflow, multi-version verification lifecycle, permanent student vault, and private media delivery model introduced in migration `202612130001_sms2_document_management.sql`.

---

## 1. Cloudinary Folder Hierarchy & Folder Modes (`apps/web/src/server/integrations/cloudinary.ts`)

Every upload path is sanitized (`sanitizeFolderSegment`) and excludes all personal information (names, phone numbers, emails, Aadhaar numbers).

| Workflow | Cloudinary Path Structure |
|---|---|
| **Admission Documents** | `${CLOUDINARY_UPLOAD_FOLDER}/schools/{school-code}/admissions/{academic-session}/{application-reference}/{document-type}/` |
| **Permanent Student Vault** | `${CLOUDINARY_UPLOAD_FOLDER}/schools/{school-code}/students/{admission-number}/{academic-session\|permanent}/{document-type}/` |
| **Gallery / Notices / Events** | `${CLOUDINARY_UPLOAD_FOLDER}/schools/{school-code}/{purpose-folder}/` |

### Fixed vs. Dynamic Folder Support (`CLOUDINARY_FOLDER_MODE`)

- **`dynamic` (Default / Modern Cloudinary):** Signs uploads with `asset_folder`, `display_name`, `public_id`, `overwrite: false`, `timestamp`, and `type`. `public_id` remains decoupled (`{assetId}` for images, `{assetId}.pdf` for `raw` PDFs) so folder moves (`moveCloudinaryAssetFolder`) can update `asset_folder` via Cloudinary's Admin API without changing immutable `public_id` or `asset_id`.
- **`fixed` (Legacy Cloudinary):** Signs uploads with `folder`, `public_id`, `overwrite: false`, `timestamp`, and `type`. Cloudinary prefixes `public_id` automatically (`{folder}/{publicId}`).
- **`auto`:** Queries Cloudinary `api.config()` with a cached 10-minute probe.

### RAW PDF Safety & Extension Rules

- PDF files upload to Cloudinary's `/raw/upload` endpoint with `.pdf` explicitly preserved inside `public_id` (`${assetId}.pdf`), ensuring downloads preserve `.pdf` content disposition and extension.
- Server upload signing rejects filename-extension vs MIME spoofing (e.g., `.exe` renamed to claim `application/pdf`).
- Server finalization (`finalizeUploadedAsset`) queries `cloudinary.api.resource`, verifies `resource_type`, `type` (`authenticated` for private assets), `asset_folder`, `bytes`, and reads the leading bytes via authenticated range request to verify the `%PDF-` signature before marking `status = 'verified'`.

---

## 2. Expiring Admission Drafts & Upload Binding (`public.admission_drafts`)

1. Before uploading any document in Step 5 (or after Step 1), the frontend calls `POST /api/v1/admissions/drafts` to create an expiring draft (`ADMISSION_DRAFT_TTL_DAYS = 7`) and reserve an immutable `APP-<YYYY>-<seq>` reference.
2. Only a compact non-PII pointer (`draftId`, `draftToken`, `applicationNumber`, `academicSession`, `currentStep`) is kept in browser `localStorage` under `sdicusasa_admission_draft_ref`; legacy `sdicusasa_admission_draft` PII storage is purged on load.
3. Every `admission_document` upload signature (`POST /api/v1/media/sign-upload`) is HMAC-bound to `{ assetId, schoolId, publicId, documentType, draftId, academicSessionId }`.
4. `POST /api/v1/admissions` verifies the draft token, validates every required document rule from `public.document_requirements` server-side, forbids omitting `uploadToken`, prevents cross-draft asset attachment, preserves authentic `document_type` metadata, creates `version 1` in `public.admission_document_versions`, and transitions the draft to `'submitted'`.

---

## 3. Document Verification, Version History & Correction Workflow

- **Review Controls (`PATCH /api/v1/admissions/[id]/documents/[docId]`):** Reviewers mark individual documents `verified`, `correction_requested`, or `rejected` with mandatory remarks on rejection/correction. Both `admission_documents` and the active row in `admission_document_versions` record `reviewer_id`, `reviewed_at`, and `review_remarks`.
- **Approval Gate:** `approveAndEnrollAdmission` inspects class-applicable rows in `document_requirements` (`is_required = true`) and blocks approval (`HTTP 422`) if any mandatory document is missing, `pending`, `rejected`, or `correction_requested`.
- **Applicant Corrections (`POST /api/v1/admissions/status/resubmit`):** Using `applicationNumber` + `trackingToken`, applicants upload replacement files into the exact same application folder. Replacements append `version_number + 1` in `admission_document_versions`, preserving all prior versions and review history without overwriting Cloudinary assets.
- **ZIP Export (`GET /api/v1/admissions/[id]/export`):** Streams an authorized PKZIP archive built in-memory with Node `zlib` containing current verified/uploaded documents.

---

## 4. Permanent Student Document Vault & Promotions (`public.student_documents`)

- On enrollment, `approveAndEnrollAdmission` inserts verified admission documents into `public.student_documents` referencing existing `media_asset_id`s (zero duplicate uploads), sets `students.profile_photo_asset_id` when a verified `student_photo` exists, and retains full traceability (`source_admission_id`, `source_admission_document_id`).
- Admins manage and add future records (Transfer Certificates, report cards, certificates, updated photos) via `GET/POST /api/v1/students/[id]/documents`.
- Students and verified parents view authorized documents across all academic sessions at `/student/documents`; annual promotions never break historical vault links.

---

## 5. Private Media Security & Cleanup Jobs

- `authorizeAssetDownload` removes blanket `uploaded_by` and unverified teacher/school-member shortcuts: `homework_submission` requires teacher section assignment (`assertTeacherSectionScope`), `homework_attachment` validates enrollment/teacher assignment, `teacher_photo` restricts to `teachers.manage` or self, and `student_document` enforces `full` guardian access scope and visibility flags.
- `GET /api/v1/media/[id]/access` issues a compact HMAC token (`DOCUMENT_ACCESS_TTL_SECONDS = 120`) and proxies bytes via `?mode=stream&token=...` with `Cache-Control: private, no-store`, auditing both authorization and streaming access.
- `cleanupExpiredDraftsAndOrphanMedia` (exposed via `/api/cron/outbox` and `/api/v1/admin/ops-health` `cleanup_media_dry_run` / `cleanup_media`) expires stale drafts and cleans unreferenced pending/abandoned media older than `ORPHAN_ASSET_GRACE_HOURS = 24`.

---

## 6. Database TLS Certificate Configuration (Supabase Root CA)

To enable strict `DATABASE_SSL_MODE=verify-full` locally against Supabase:
1. Download `prod-ca-2021.crt` from **Supabase Dashboard → Project Settings → Database → SSL Configuration → Download Certificate**.
2. Save it to `supabase/certs/supabase-ca.crt` (already `.gitignore`d cleanly for local secrets/certs or configure `DATABASE_SSL_CA`).
3. Ensure `apps/web/.env.local` includes:
   - `DATABASE_SSL_CA=supabase/certs/supabase-ca.crt`
   - `DATABASE_SSL_MODE=verify-full`
