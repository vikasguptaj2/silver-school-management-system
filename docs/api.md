# SDICUSASA SMS — REST API Specification (`/api/v1`)

All endpoints are versioned with the `/api/v1` prefix and return standardized JSON envelopes:

```json
{
  "success": true,
  "message": "Optional human-readable confirmation",
  "data": { ... }
}
```

Error envelopes return:
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR | NOT_FOUND | CONFLICT | UNAUTHORIZED | FORBIDDEN | INTERNAL_SERVER_ERROR",
    "message": "Human readable error description",
    "fields": {
      "phone": "Please enter a valid 10-digit Indian mobile number",
      "email": "Valid email address is required"
    }
  }
}
```

---

## Endpoint Catalog

### 1. Health & Status
- `GET /health` — Process liveness & PostgreSQL connection status
- `GET /api/v1/health` — Detailed latency & diagnostics

### 2. Authentication (`/api/v1/auth`)
- `POST /login` — Authenticate with email & password, returns JWT token & user profile
- `GET /me` — Get current authenticated user details and linked teacher/student profile
- `POST /change-password` — Change password for authenticated user

### 3. Teachers & Faculty (`/api/v1/teachers`)
- `GET /` — List faculty directory (supports `search`, `status`, `page`, `limit`)
- `GET /:id` — Get teacher profile, contact, qualification, and assigned classes
- `POST /` — Register new teacher `[Admin]`
  - Validates Indian mobile number (10 digits starting 6-9)
  - Checks for duplicate employee code & email
  - Automatically creates linked user authentication account
- `PATCH /:id` — Update teacher details & sync linked user account `[Admin]`
- `DELETE /:id` — Toggle active/inactive faculty status `[Admin]`

### 4. Admissions (`/api/v1/admissions`)
- `GET /upload-params` — Generate signed Cloudinary upload params for direct-from-client document uploads (Public, Cloudinary API secret is never exposed)
- `POST /` — Submit multi-step admission application (Public)
  - Generates server-side unique application number: `ADM-2026-XXXXXX`
  - Persists student details, guardian info, address, academic history, and document metadata
  - Default status: `pending`
- `GET /` — List applications with filtering (`status`, `classId`, `session`, `search`, `page`, `limit`) `[Admin]`
- `GET /:id` — View complete application details and uploaded documents `[Admin]`
- `PATCH /:id/status` — Update application status (`pending`, `under_review`, `approved`, `rejected`, `waitlisted`) `[Admin]`
  - Mandatory `adminRemarks` reason when status is `rejected`
  - Records `reviewedBy` user ID and `reviewedAt` timestamp

### 5. Classes & Academic Sessions (`/api/v1/classes`)
- `GET /sessions` — List all academic sessions (e.g. 2025-26, 2026-27, 2027-28)
- `POST /sessions` — Create academic session `[Admin]`
- `GET /` — List Classes 1 through 12 with subjects
- `GET /:id` — Get class details by ID
- `POST /` — Create class `[Admin]`
- `GET /subjects` — List subjects
- `POST /subjects` — Create subject `[Admin]`
- `GET /allocations` — Get teacher-class allocations
- `POST /allocations` — Assign teacher to class/subject `[Admin]`

### 6. Students (`/api/v1/students`)
- `GET /` — List students (paginated, filter by `classId`, `status`, `search`) `[Admin, Teacher]`
- `GET /:id` — Get full student profile, attendance logs, fee dues, and marks `[Admin, Teacher, Student]`
- `POST /` — Register new student `[Admin]`
- `PATCH /:id` — Update student profile `[Admin]`
- `DELETE /:id` — Deactivate student `[Admin]`

### 7. Attendance (`/api/v1/attendance`)
- `GET /` — Query attendance logs `[Admin, Teacher]`
- `GET /students/:studentId/summary` — Student monthly/annual attendance stats
- `POST /single` — Mark individual student attendance `[Admin, Teacher]`
- `POST /bulk` — Mark attendance for whole class section in one transaction `[Admin, Teacher]`

### 8. Fees & Finance (`/api/v1/fees`)
- `GET /categories` — List fee categories (Tuition, Transport, Lab, Exam)
- `POST /categories` — Create category `[Admin]`
- `GET /structures` — List class fee structures
- `POST /structures` — Create class fee structure `[Admin]`
- `GET /student-fees` — Query student fee dues and collection status `[Admin]`
- `POST /assign` — Assign fee structure to student `[Admin]`
- `POST /payments` — Record fee payment with receipt `[Admin]`

### 9. Results & Examinations (`/api/v1/results`)
- `GET /exams` — List exams
- `POST /exams` — Create exam `[Admin]`
- `GET /subjects` — List exam schedule by class
- `POST /subjects` — Add subject schedule to exam `[Admin]`
- `POST /marks` — Submit subject marks for class `[Admin, Teacher]`
- `GET /report-card` — Generate student digital report card

### 10. Notices (`/api/v1/notices`)
- `GET /public` — Public notices for website homepage
- `GET /` — All notices (draft, published, archived) `[Admin, Teacher, Student]`
- `GET /:id` — Notice details
- `POST /` — Publish notice `[Admin, Teacher]`
- `PATCH /:id` — Update notice `[Admin]`
- `DELETE /:id` — Remove notice `[Admin]`

### 11. Events & Calendar (`/api/v1/events`)
- `GET /` — Upcoming school events
- `POST /` — Create school event `[Admin]`
- `PATCH /:id` — Update event `[Admin]`
- `DELETE /:id` — Delete event `[Admin]`

### 12. Holidays (`/api/v1/holidays`)
- `GET /` — List declared school holidays
- `POST /` — Add school holiday `[Admin]`
- `PATCH /:id` — Update holiday `[Admin]`
- `DELETE /:id` — Remove holiday `[Admin]`

### 13. Notifications (`/api/v1/notifications`)
- `GET /` — User in-app notifications
- `PATCH /:id/read` — Mark notification read

### 14. Media & Gallery (`/api/v1/gallery`)
- `GET /albums` — List school photo albums
- `GET /albums/:id` — Get album photos
- `POST /albums` — Create album `[Admin]`
- `POST /images` — Add photo to album `[Admin]`
- `DELETE /images/:id` — Delete image `[Admin]`
- `GET /upload-params` — Get signed Cloudinary upload params `[Admin]`
