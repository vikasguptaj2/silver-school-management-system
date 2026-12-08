-- =============================================================================
-- Migration 001: SMS 2.0 Core Multi-School, Identity, Academic & Operations Schema
-- Canonical SQL Migration for Supabase PostgreSQL (and local PostgreSQL >= 15)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Schools, Configuration & Access Control
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(32) NOT NULL UNIQUE,
  name varchar(255) NOT NULL,
  short_name varchar(100) NOT NULL,
  tagline varchar(255),
  board_affiliation varchar(150) NOT NULL DEFAULT 'Uttar Pradesh Board',
  timezone varchar(64) NOT NULL DEFAULT 'Asia/Kolkata',
  currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status varchar(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.school_settings (
  school_id uuid PRIMARY KEY REFERENCES public.schools(id) ON DELETE RESTRICT,
  settings_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  curriculum_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  website_content_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  academic_policy_json jsonb NOT NULL DEFAULT '{
    "attendanceDenominator": "working_days",
    "passPercentageDefault": 33,
    "allowStudentUpiPayment": true,
    "allowGuardianUpiPayment": true,
    "upiReservationMinutes": 15
  }'::jsonb,
  admission_open boolean NOT NULL DEFAULT true,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  email varchar(255) NOT NULL,
  full_name varchar(200) NOT NULL,
  phone varchar(24),
  status varchar(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
  must_change_password boolean NOT NULL DEFAULT false,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_email_unique UNIQUE (email)
);

CREATE TABLE IF NOT EXISTS public.school_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  role varchar(40) NOT NULL CHECK (
    role IN ('owner', 'admin', 'accountant', 'admission_officer', 'exam_officer', 'teacher', 'student', 'guardian')
  ),
  status varchar(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoked_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT school_memberships_unique_user_role UNIQUE (school_id, user_id, role)
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  role varchar(40) NOT NULL,
  permission_key varchar(100) NOT NULL,
  is_granted boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT role_permissions_unique UNIQUE (school_id, role, permission_key)
);

CREATE TABLE IF NOT EXISTS public.login_identifiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  identifier_normalized varchar(150) NOT NULL,
  identifier_type varchar(40) NOT NULL CHECK (
    identifier_type IN ('email', 'employee_code', 'admission_number', 'phone', 'staff_code')
  ),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT login_identifiers_school_identifier_unique UNIQUE (school_id, identifier_normalized)
);

CREATE TABLE IF NOT EXISTS public.user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  active_role varchar(40) NOT NULL,
  token_hash varchar(128) NOT NULL UNIQUE,
  user_agent varchar(500),
  ip_address varchar(64),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.number_sequences (
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  scope varchar(64) NOT NULL,
  prefix varchar(32) NOT NULL DEFAULT '',
  last_value bigint NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, scope, prefix)
);

-- -----------------------------------------------------------------------------
-- 2. Media Assets Registry (Referenced by People, Admissions, Ops, Content)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  purpose varchar(64) NOT NULL CHECK (
    purpose IN (
      'public_website', 'gallery_image', 'teacher_photo', 'student_photo',
      'admission_document', 'homework_attachment', 'homework_submission',
      'report_card', 'certificate', 'notice_attachment', 'event_cover'
    )
  ),
  delivery_mode varchar(32) NOT NULL CHECK (delivery_mode IN ('public', 'authenticated')),
  public_id varchar(300) NOT NULL,
  resource_type varchar(32) NOT NULL DEFAULT 'image' CHECK (resource_type IN ('image', 'raw', 'video')),
  format varchar(32),
  bytes bigint CHECK (bytes IS NULL OR bytes > 0),
  width integer,
  height integer,
  checksum varchar(128),
  secure_url varchar(700),
  owner_type varchar(64),
  owner_id uuid,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status varchar(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'quarantined', 'deleted')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT media_assets_school_public_id_unique UNIQUE (school_id, public_id)
);

-- -----------------------------------------------------------------------------
-- 3. Academic Hierarchy: Sessions, Grades, Streams, Offerings, Sections, Subjects
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.academic_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  name varchar(50) NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closing', 'archived')),
  is_default boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT academic_sessions_dates_valid CHECK (end_date > start_date),
  CONSTRAINT academic_sessions_school_name_unique UNIQUE (school_id, name),
  CONSTRAINT academic_sessions_school_id_unique UNIQUE (school_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS academic_sessions_one_default_per_school_idx
  ON public.academic_sessions (school_id)
  WHERE is_default = true;

CREATE TABLE IF NOT EXISTS public.classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  code varchar(32) NOT NULL,
  name varchar(64) NOT NULL,
  numeric_grade integer NOT NULL,
  display_order integer NOT NULL DEFAULT 1,
  is_terminal boolean NOT NULL DEFAULT false,
  next_class_id uuid REFERENCES public.classes(id) ON DELETE SET NULL,
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT classes_school_code_unique UNIQUE (school_id, code),
  CONSTRAINT classes_school_name_unique UNIQUE (school_id, name),
  CONSTRAINT classes_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.streams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  code varchar(32) NOT NULL,
  name varchar(80) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT streams_school_code_unique UNIQUE (school_id, code),
  CONSTRAINT streams_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.class_offerings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid NOT NULL,
  class_id uuid NOT NULL,
  stream_id uuid,
  capacity integer CHECK (capacity IS NULL OR capacity > 0),
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, class_id) REFERENCES public.classes(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, stream_id) REFERENCES public.streams(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT class_offerings_school_id_unique UNIQUE (school_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS class_offerings_unique_idx
  ON public.class_offerings (school_id, academic_session_id, class_id, COALESCE(stream_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE IF NOT EXISTS public.sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  class_offering_id uuid NOT NULL,
  name varchar(32) NOT NULL,
  capacity integer CHECK (capacity IS NULL OR capacity > 0),
  room_number varchar(32),
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, class_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT sections_unique_name_per_offering UNIQUE (school_id, class_offering_id, name),
  CONSTRAINT sections_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  code varchar(32) NOT NULL,
  name varchar(120) NOT NULL,
  is_optional boolean NOT NULL DEFAULT false,
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subjects_school_code_unique UNIQUE (school_id, code),
  CONSTRAINT subjects_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.class_subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  class_offering_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  max_marks integer NOT NULL DEFAULT 100 CHECK (max_marks > 0),
  pass_marks integer NOT NULL DEFAULT 33 CHECK (pass_marks >= 0 AND pass_marks <= max_marks),
  is_mandatory boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, class_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, subject_id) REFERENCES public.subjects(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT class_subjects_unique UNIQUE (school_id, class_offering_id, subject_id)
);

-- -----------------------------------------------------------------------------
-- 4. Teachers & Allocations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.teachers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  employee_code varchar(50) NOT NULL,
  first_name varchar(100) NOT NULL,
  middle_name varchar(100),
  last_name varchar(100) NOT NULL,
  date_of_birth date NOT NULL,
  gender varchar(20) NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  phone varchar(24) NOT NULL,
  alternate_phone varchar(24),
  qualification varchar(150) NOT NULL,
  specialization varchar(150) NOT NULL,
  experience_years integer NOT NULL DEFAULT 0 CHECK (experience_years >= 0),
  joining_date date NOT NULL,
  address_line1 varchar(255) NOT NULL,
  address_line2 varchar(255),
  city varchar(100) NOT NULL,
  state varchar(100) NOT NULL,
  pincode varchar(20) NOT NULL,
  profile_photo_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  status varchar(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended', 'resigned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teachers_school_emp_code_unique UNIQUE (school_id, employee_code),
  CONSTRAINT teachers_school_profile_unique UNIQUE (school_id, profile_id),
  CONSTRAINT teachers_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.teacher_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  teacher_id uuid NOT NULL,
  academic_session_id uuid NOT NULL,
  class_offering_id uuid NOT NULL,
  section_id uuid NOT NULL,
  subject_id uuid,
  assignment_type varchar(32) NOT NULL DEFAULT 'subject_teacher' CHECK (assignment_type IN ('class_teacher', 'subject_teacher')),
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, teacher_id) REFERENCES public.teachers(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, class_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, section_id) REFERENCES public.sections(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, subject_id) REFERENCES public.subjects(school_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS teacher_allocations_active_unique_idx
  ON public.teacher_allocations (
    school_id, teacher_id, academic_session_id, section_id, assignment_type,
    COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE status = 'active';

-- -----------------------------------------------------------------------------
-- 5. Permanent Students, Guardians & Annual Enrollments
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  admission_number varchar(50) NOT NULL,
  first_name varchar(100) NOT NULL,
  middle_name varchar(100),
  last_name varchar(100) NOT NULL,
  date_of_birth date NOT NULL,
  gender varchar(20) NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  blood_group varchar(10),
  category varchar(50),
  initial_admitted_at date NOT NULL,
  contact_phone varchar(24),
  address_line1 varchar(255) NOT NULL,
  address_line2 varchar(255),
  city varchar(100) NOT NULL,
  state varchar(100) NOT NULL,
  pincode varchar(20) NOT NULL,
  emergency_contact varchar(24),
  profile_photo_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  identity_status varchar(32) NOT NULL DEFAULT 'active' CHECK (
    identity_status IN ('active', 'graduated', 'transferred', 'withdrawn', 'inactive')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT students_school_adm_no_unique UNIQUE (school_id, admission_number),
  CONSTRAINT students_school_profile_unique UNIQUE (school_id, profile_id),
  CONSTRAINT students_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.guardians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  full_name varchar(150) NOT NULL,
  email varchar(255),
  phone varchar(24) NOT NULL,
  occupation varchar(100),
  address_line1 varchar(255),
  city varchar(100),
  state varchar(100),
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guardians_school_profile_unique UNIQUE (school_id, profile_id),
  CONSTRAINT guardians_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.student_guardians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  guardian_id uuid NOT NULL,
  relationship varchar(40) NOT NULL CHECK (
    relationship IN ('father', 'mother', 'legal_guardian', 'sibling', 'grandparent', 'other')
  ),
  verification_status varchar(24) NOT NULL DEFAULT 'pending' CHECK (
    verification_status IN ('pending', 'verified', 'revoked')
  ),
  access_scope varchar(32) NOT NULL DEFAULT 'full' CHECK (
    access_scope IN ('full', 'academics_only', 'fees_only')
  ),
  is_primary boolean NOT NULL DEFAULT false,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, guardian_id) REFERENCES public.guardians(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT student_guardians_unique UNIQUE (school_id, student_id, guardian_id)
);

CREATE TABLE IF NOT EXISTS public.student_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  academic_session_id uuid NOT NULL,
  class_offering_id uuid NOT NULL,
  section_id uuid NOT NULL,
  roll_number varchar(32),
  enrolled_at date NOT NULL DEFAULT CURRENT_DATE,
  status varchar(32) NOT NULL DEFAULT 'active' CHECK (
    status IN ('prepared', 'active', 'completed', 'retained', 'graduated', 'transferred', 'withdrawn')
  ),
  entry_type varchar(32) NOT NULL DEFAULT 'new_admission' CHECK (
    entry_type IN ('new_admission', 'promotion', 'retention', 'readmission', 'bulk_import')
  ),
  previous_enrollment_id uuid REFERENCES public.student_enrollments(id) ON DELETE RESTRICT,
  completed_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, class_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, section_id) REFERENCES public.sections(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT student_enrollments_unique_per_session UNIQUE (school_id, student_id, academic_session_id),
  CONSTRAINT student_enrollments_school_id_unique UNIQUE (school_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS student_enrollments_roll_unique_active_idx
  ON public.student_enrollments (school_id, academic_session_id, section_id, roll_number)
  WHERE roll_number IS NOT NULL AND status IN ('prepared', 'active');

CREATE TABLE IF NOT EXISTS public.enrollment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  enrollment_id uuid NOT NULL,
  event_type varchar(40) NOT NULL CHECK (
    event_type IN ('admitted', 'section_transfer', 'stream_change', 'promoted', 'retained', 'graduated', 'transferred', 'withdrawn', 'readmitted')
  ),
  effective_date date NOT NULL DEFAULT CURRENT_DATE,
  from_offering_id uuid,
  to_offering_id uuid,
  from_section_id uuid,
  to_section_id uuid,
  from_status varchar(32),
  to_status varchar(32),
  reason text,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.student_subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  enrollment_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, subject_id) REFERENCES public.subjects(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT student_subjects_unique UNIQUE (school_id, enrollment_id, subject_id)
);

-- -----------------------------------------------------------------------------
-- 6. Admissions Lifecycle
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  application_number varchar(50) NOT NULL,
  status_lookup_token_hash varchar(128) NOT NULL,
  academic_session_id uuid NOT NULL,
  class_offering_id uuid,
  applying_for_class varchar(64) NOT NULL,
  stream varchar(64),
  student_first_name varchar(100) NOT NULL,
  student_middle_name varchar(100),
  student_last_name varchar(100) NOT NULL,
  date_of_birth date NOT NULL,
  gender varchar(20) NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  nationality varchar(50) NOT NULL DEFAULT 'Indian',
  blood_group varchar(10),
  parent_name varchar(150) NOT NULL,
  parent_relationship varchar(50) NOT NULL,
  email varchar(255) NOT NULL,
  phone varchar(24) NOT NULL,
  alternate_phone varchar(24),
  occupation varchar(100),
  emergency_contact varchar(24),
  address_line1 varchar(255) NOT NULL,
  address_line2 varchar(255),
  city varchar(100) NOT NULL,
  state varchar(100) NOT NULL,
  pincode varchar(20) NOT NULL,
  previous_school varchar(255),
  previous_class varchar(64),
  previous_class_marks varchar(64),
  previous_board varchar(100),
  transfer_certificate_number varchar(100),
  notes text,
  status varchar(32) NOT NULL DEFAULT 'received' CHECK (
    status IN ('received', 'under_review', 'correction_requested', 'approved', 'rejected', 'enrolled', 'cancelled')
  ),
  provisioning_status varchar(32) NOT NULL DEFAULT 'not_started' CHECK (
    provisioning_status IN ('not_started', 'pending', 'ready', 'failed')
  ),
  provisioning_error text,
  converted_student_id uuid,
  converted_enrollment_id uuid,
  admin_remarks text,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, class_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE SET NULL,
  FOREIGN KEY (school_id, converted_student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, converted_enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT admissions_school_app_no_unique UNIQUE (school_id, application_number),
  CONSTRAINT admissions_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.admission_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  admission_id uuid NOT NULL,
  media_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  document_type varchar(64) NOT NULL,
  verification_status varchar(24) NOT NULL DEFAULT 'pending' CHECK (
    verification_status IN ('pending', 'verified', 'rejected')
  ),
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, admission_id) REFERENCES public.admissions(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.admission_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  admission_id uuid NOT NULL,
  from_status varchar(32),
  to_status varchar(32) NOT NULL,
  reason text,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, admission_id) REFERENCES public.admissions(school_id, id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- 7. Annual Promotion Batches
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.promotion_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  source_session_id uuid NOT NULL,
  target_session_id uuid NOT NULL,
  status varchar(32) NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'previewed', 'executing', 'completed', 'partial_failed', 'rolled_back')
  ),
  preview_hash varchar(128),
  idempotency_key varchar(128) NOT NULL,
  summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  executed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, source_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, target_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT promotion_batches_idempotency_unique UNIQUE (school_id, idempotency_key),
  CONSTRAINT promotion_batches_distinct_sessions CHECK (source_session_id <> target_session_id),
  CONSTRAINT promotion_batches_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.promotion_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL,
  source_enrollment_id uuid NOT NULL,
  decision varchar(32) NOT NULL CHECK (
    decision IN ('promote', 'retain', 'graduate', 'transfer', 'review_later')
  ),
  target_offering_id uuid,
  target_section_id uuid,
  target_enrollment_id uuid,
  reason text,
  status varchar(32) NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'valid', 'invalid', 'committed', 'skipped', 'failed', 'rolled_back')
  ),
  validation_errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, batch_id) REFERENCES public.promotion_batches(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, source_enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, target_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, target_section_id) REFERENCES public.sections(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, target_enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT promotion_items_unique_source_per_batch UNIQUE (batch_id, source_enrollment_id)
);

-- -----------------------------------------------------------------------------
-- 8. Attendance & Examinations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  enrollment_id uuid NOT NULL,
  academic_session_id uuid NOT NULL,
  attendance_date date NOT NULL,
  status varchar(24) NOT NULL CHECK (status IN ('present', 'absent', 'late', 'leave', 'half_day')),
  remarks varchar(255),
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_locked boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT attendance_enrollment_date_unique UNIQUE (school_id, enrollment_id, attendance_date),
  CONSTRAINT attendance_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.attendance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  attendance_id uuid NOT NULL,
  old_status varchar(24) NOT NULL,
  new_status varchar(24) NOT NULL,
  reason text NOT NULL,
  corrected_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, attendance_id) REFERENCES public.attendance(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.exam_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  display_order integer NOT NULL DEFAULT 1,
  start_date date NOT NULL,
  end_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT exam_terms_unique UNIQUE (school_id, academic_session_id, name),
  CONSTRAINT exam_terms_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid NOT NULL,
  exam_term_id uuid,
  name varchar(150) NOT NULL,
  exam_type varchar(50) NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  status varchar(32) NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'submitted', 'reviewed', 'published', 'correction_requested', 'archived')
  ),
  is_published boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  publish_version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, exam_term_id) REFERENCES public.exam_terms(school_id, id) ON DELETE SET NULL,
  CONSTRAINT exams_dates_valid CHECK (end_date >= start_date),
  CONSTRAINT exams_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.exam_subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  exam_id uuid NOT NULL,
  class_offering_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  max_marks integer NOT NULL DEFAULT 100 CHECK (max_marks > 0),
  pass_marks integer NOT NULL DEFAULT 33 CHECK (pass_marks >= 0 AND pass_marks <= max_marks),
  exam_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, exam_id) REFERENCES public.exams(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, class_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, subject_id) REFERENCES public.subjects(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT exam_subjects_unique UNIQUE (school_id, exam_id, class_offering_id, subject_id),
  CONSTRAINT exam_subjects_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.student_marks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  exam_subject_id uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  marks_obtained numeric(6, 2) CHECK (marks_obtained IS NULL OR marks_obtained >= 0),
  assessment_status varchar(24) NOT NULL DEFAULT 'not_entered' CHECK (
    assessment_status IN ('present', 'absent', 'exempt', 'not_entered')
  ),
  submission_state varchar(32) NOT NULL DEFAULT 'draft' CHECK (
    submission_state IN ('draft', 'submitted', 'reviewed', 'published', 'correction_requested')
  ),
  grade varchar(24),
  remarks varchar(255),
  entered_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, exam_subject_id) REFERENCES public.exam_subjects(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT student_marks_unique UNIQUE (school_id, exam_subject_id, enrollment_id)
);

CREATE TABLE IF NOT EXISTS public.report_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  exam_id uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  publish_version integer NOT NULL DEFAULT 1,
  snapshot_json jsonb NOT NULL,
  pdf_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, exam_id) REFERENCES public.exams(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT report_cards_unique_version UNIQUE (school_id, exam_id, enrollment_id, publish_version)
);

-- Core lookup indexes (Migration 001)
CREATE INDEX IF NOT EXISTS school_memberships_user_idx ON public.school_memberships (user_id, school_id, status);
CREATE INDEX IF NOT EXISTS login_identifiers_user_idx ON public.login_identifiers (user_id, school_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS class_offerings_session_idx ON public.class_offerings (school_id, academic_session_id, status);
CREATE INDEX IF NOT EXISTS sections_offering_idx ON public.sections (school_id, class_offering_id, status);
CREATE INDEX IF NOT EXISTS teacher_allocations_scope_idx ON public.teacher_allocations (school_id, academic_session_id, section_id, status);
CREATE INDEX IF NOT EXISTS student_enrollments_session_section_idx ON public.student_enrollments (school_id, academic_session_id, section_id, status);
CREATE INDEX IF NOT EXISTS student_enrollments_student_idx ON public.student_enrollments (school_id, student_id, academic_session_id);
CREATE INDEX IF NOT EXISTS student_guardians_guardian_idx ON public.student_guardians (school_id, guardian_id, verification_status);
CREATE INDEX IF NOT EXISTS student_guardians_student_idx ON public.student_guardians (school_id, student_id, verification_status);
CREATE INDEX IF NOT EXISTS admissions_school_status_idx ON public.admissions (school_id, academic_session_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS attendance_section_date_idx ON public.attendance (school_id, academic_session_id, attendance_date, enrollment_id);
CREATE INDEX IF NOT EXISTS student_marks_enrollment_idx ON public.student_marks (school_id, enrollment_id, exam_subject_id);
