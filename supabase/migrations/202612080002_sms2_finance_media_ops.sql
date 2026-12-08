-- =============================================================================
-- Migration 002: SMS 2.0 Finance (Cash & Razorpay UPI Ledger), Timetable,
-- Homework, Website Content, Notifications, Certificates & Operational Resilience
-- Canonical SQL Migration for Supabase PostgreSQL (and local PostgreSQL >= 15)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Integer-Paise Finance Catalog, Charges, Adjustments & Payment Ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fee_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  code varchar(40) NOT NULL,
  name varchar(120) NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fee_categories_school_code_unique UNIQUE (school_id, code),
  CONSTRAINT fee_categories_school_name_unique UNIQUE (school_id, name),
  CONSTRAINT fee_categories_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.fee_structures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid NOT NULL,
  class_offering_id uuid NOT NULL,
  fee_category_id uuid NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  frequency varchar(24) NOT NULL DEFAULT 'monthly' CHECK (
    frequency IN ('one_time', 'monthly', 'quarterly', 'term', 'annual', 'custom')
  ),
  due_day_of_month integer CHECK (due_day_of_month IS NULL OR (due_day_of_month >= 1 AND due_day_of_month <= 28)),
  due_date date NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, class_offering_id) REFERENCES public.class_offerings(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, fee_category_id) REFERENCES public.fee_categories(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT fee_structures_unique UNIQUE (school_id, academic_session_id, class_offering_id, fee_category_id, version),
  CONSTRAINT fee_structures_school_id_unique UNIQUE (school_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS fee_structures_active_unique_idx
  ON public.fee_structures (school_id, academic_session_id, class_offering_id, fee_category_id, frequency)
  WHERE is_active = true;

CREATE TABLE IF NOT EXISTS public.student_fees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  academic_session_id uuid NOT NULL,
  fee_structure_id uuid REFERENCES public.fee_structures(id) ON DELETE RESTRICT,
  fee_category_id uuid NOT NULL,
  period_key varchar(64) NOT NULL,
  month_label varchar(100),
  description_snapshot text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  discount_paise bigint NOT NULL DEFAULT 0 CHECK (discount_paise >= 0 AND discount_paise <= amount_paise),
  paid_paise bigint NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
  reserved_paise bigint NOT NULL DEFAULT 0 CHECK (reserved_paise >= 0),
  currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status varchar(24) NOT NULL DEFAULT 'due' CHECK (
    status IN ('due', 'partial', 'paid', 'waived', 'cancelled')
  ),
  due_date date NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, fee_category_id) REFERENCES public.fee_categories(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT student_fees_balance_check CHECK (discount_paise <= amount_paise AND paid_paise <= (amount_paise - discount_paise)),
  CONSTRAINT student_fees_unique_charge UNIQUE (school_id, enrollment_id, fee_category_id, period_key),
  CONSTRAINT student_fees_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.fee_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_fee_id uuid NOT NULL,
  adjustment_type varchar(32) NOT NULL CHECK (
    adjustment_type IN ('discount', 'waiver', 'late_fee', 'correction', 'correction_debit', 'correction_credit')
  ),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  reason text NOT NULL,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_fee_id) REFERENCES public.student_fees(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.payment_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  payer_profile_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  method varchar(16) NOT NULL CHECK (method IN ('cash', 'upi')),
  environment varchar(16) NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'live')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  requested_allocations jsonb NOT NULL,
  reservation_expires_at timestamptz,
  status varchar(32) NOT NULL DEFAULT 'order_pending' CHECK (
    status IN ('created', 'order_pending', 'checkout_pending', 'authorized', 'captured', 'posted', 'suspense_review', 'failed', 'expired', 'uncertain', 'cancelled')
  ),
  idempotency_key varchar(150) NOT NULL,
  payload_hash varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT payment_intents_unique_idem UNIQUE (school_id, idempotency_key),
  CONSTRAINT payment_intents_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  intent_id uuid NOT NULL,
  provider varchar(32) NOT NULL DEFAULT 'razorpay' CHECK (provider IN ('razorpay', 'cash_counter')),
  environment varchar(16) NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'live')),
  provider_order_id varchar(120) NOT NULL UNIQUE,
  provider_status varchar(40),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  receipt_ref varchar(100),
  provider_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, intent_id) REFERENCES public.payment_intents(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.fee_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  payer_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  intent_id uuid REFERENCES public.payment_intents(id) ON DELETE RESTRICT,
  method varchar(16) NOT NULL CHECK (method IN ('cash', 'upi')),
  environment varchar(16) NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'live')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  unallocated_paise bigint NOT NULL DEFAULT 0 CHECK (unallocated_paise >= 0),
  currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status varchar(32) NOT NULL DEFAULT 'posted' CHECK (
    status IN ('posted', 'suspense_review', 'partially_refunded', 'refunded', 'reversed')
  ),
  provider_payment_id varchar(120),
  provider_order_id varchar(120),
  collected_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  collection_date date NOT NULL DEFAULT CURRENT_DATE,
  posted_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key varchar(150) NOT NULL,
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT fee_payments_unique_idem UNIQUE (school_id, idempotency_key),
  CONSTRAINT fee_payments_school_id_unique UNIQUE (school_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS fee_payments_provider_id_unique_idx
  ON public.fee_payments (provider_payment_id, environment)
  WHERE provider_payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL,
  student_fee_id uuid NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  is_reversal boolean NOT NULL DEFAULT false,
  reverses_allocation_id uuid REFERENCES public.payment_allocations(id) ON DELETE RESTRICT,
  posted_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, payment_id) REFERENCES public.fee_payments(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, student_fee_id) REFERENCES public.student_fees(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL UNIQUE,
  receipt_number varchar(64) NOT NULL,
  snapshot_json jsonb NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, payment_id) REFERENCES public.fee_payments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT receipts_school_number_unique UNIQUE (school_id, receipt_number)
);

CREATE TABLE IF NOT EXISTS public.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL,
  method varchar(16) NOT NULL CHECK (method IN ('cash', 'upi')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  reason text NOT NULL,
  status varchar(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'failed', 'reversed')),
  provider_refund_id varchar(120),
  authorized_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  idempotency_key varchar(150) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, payment_id) REFERENCES public.fee_payments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT refunds_unique_idem UNIQUE (school_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid REFERENCES public.schools(id) ON DELETE RESTRICT,
  provider varchar(32) NOT NULL DEFAULT 'razorpay',
  environment varchar(16) NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'live')),
  provider_event_id varchar(200) NOT NULL,
  event_type varchar(100) NOT NULL,
  payload_sha256 varchar(128) NOT NULL,
  payload_json jsonb NOT NULL,
  processing_state varchar(32) NOT NULL DEFAULT 'received' CHECK (
    processing_state IN ('received', 'processed', 'duplicate', 'quarantined', 'ignored', 'failed')
  ),
  error_message text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  CONSTRAINT payment_webhook_events_unique UNIQUE (provider, environment, provider_event_id)
);

CREATE TABLE IF NOT EXISTS public.cash_closings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  closing_date date NOT NULL,
  system_cash_paise bigint NOT NULL,
  declared_cash_paise bigint NOT NULL CHECK (declared_cash_paise >= 0),
  variance_paise bigint NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'discrepancy')),
  notes text,
  closed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cash_closings_unique_day UNIQUE (school_id, closing_date)
);

CREATE TABLE IF NOT EXISTS public.payment_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  provider_payment_id varchar(120) NOT NULL,
  provider_order_id varchar(120),
  expected_amount_paise bigint,
  captured_amount_paise bigint,
  gateway_fee_paise bigint NOT NULL DEFAULT 0,
  net_settlement_paise bigint NOT NULL DEFAULT 0,
  issue_type varchar(64) NOT NULL,
  state varchar(32) NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved', 'ignored')),
  resolution_note text,
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 2. Academic Operations: Timetable & Homework
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.school_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  name varchar(80) NOT NULL,
  period_order integer NOT NULL CHECK (period_order > 0),
  start_time time NOT NULL,
  end_time time NOT NULL,
  is_break boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT school_periods_valid_time CHECK (end_time > start_time),
  CONSTRAINT school_periods_order_unique UNIQUE (school_id, period_order),
  CONSTRAINT school_periods_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.timetable_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid NOT NULL,
  section_id uuid NOT NULL,
  period_id uuid NOT NULL,
  day_of_week integer NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  subject_id uuid,
  teacher_id uuid,
  room_label varchar(64),
  effective_from date NOT NULL DEFAULT CURRENT_DATE,
  effective_to date,
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, section_id) REFERENCES public.sections(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, period_id) REFERENCES public.school_periods(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, subject_id) REFERENCES public.subjects(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, teacher_id) REFERENCES public.teachers(school_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS timetable_slots_section_conflict_idx
  ON public.timetable_slots (school_id, academic_session_id, section_id, day_of_week, period_id)
  WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS timetable_slots_teacher_conflict_idx
  ON public.timetable_slots (school_id, academic_session_id, teacher_id, day_of_week, period_id)
  WHERE teacher_id IS NOT NULL AND status = 'active';

CREATE TABLE IF NOT EXISTS public.homework (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid NOT NULL,
  section_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  teacher_id uuid NOT NULL,
  title varchar(255) NOT NULL,
  instructions text NOT NULL,
  due_date date NOT NULL,
  attachment_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  status varchar(24) NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, section_id) REFERENCES public.sections(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, subject_id) REFERENCES public.subjects(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, teacher_id) REFERENCES public.teachers(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT homework_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.homework_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  homework_id uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  submission_text text,
  attachment_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  status varchar(24) NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft', 'submitted', 'reviewed', 'returned')),
  teacher_feedback text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, homework_id) REFERENCES public.homework(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT homework_submissions_unique UNIQUE (school_id, homework_id, enrollment_id)
);

-- -----------------------------------------------------------------------------
-- 3. Website Content, Notices, Notifications, Events, Holidays & Gallery
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid,
  class_offering_id uuid,
  section_id uuid,
  title varchar(255) NOT NULL,
  content text NOT NULL,
  category varchar(100) NOT NULL DEFAULT 'General',
  target_audience varchar(32) NOT NULL DEFAULT 'all' CHECK (
    target_audience IN ('public', 'all', 'teachers', 'students', 'guardians', 'class_section')
  ),
  is_important boolean NOT NULL DEFAULT false,
  status varchar(24) NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  publish_date date NOT NULL DEFAULT CURRENT_DATE,
  expiry_date date,
  attachment_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title varchar(255) NOT NULL,
  message text NOT NULL,
  type varchar(40) NOT NULL DEFAULT 'info',
  link varchar(255),
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  title varchar(255) NOT NULL,
  description text NOT NULL,
  start_date date NOT NULL,
  end_date date,
  start_time varchar(20),
  end_time varchar(20),
  venue varchar(255),
  target_audience varchar(40) NOT NULL DEFAULT 'public',
  image_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  image_url varchar(700),
  is_published boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid NOT NULL,
  name varchar(200) NOT NULL,
  start_date date NOT NULL,
  end_date date,
  description text,
  is_restricted boolean NOT NULL DEFAULT false,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.gallery_albums (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  title varchar(255) NOT NULL,
  description text,
  category varchar(100) NOT NULL DEFAULT 'Campus',
  cover_image_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  cover_image_url varchar(700),
  is_published boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gallery_albums_school_id_unique UNIQUE (school_id, id)
);

CREATE TABLE IF NOT EXISTS public.gallery_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  album_id uuid NOT NULL,
  media_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  title varchar(255),
  caption text,
  public_id varchar(300),
  secure_url varchar(700) NOT NULL,
  resource_type varchar(32) NOT NULL DEFAULT 'image',
  format varchar(32),
  width integer,
  height integer,
  bytes integer,
  is_featured boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, album_id) REFERENCES public.gallery_albums(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.contact_inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  name varchar(150) NOT NULL,
  email varchar(255) NOT NULL,
  phone varchar(24),
  subject varchar(255) NOT NULL,
  message text NOT NULL,
  ip_hash varchar(128),
  status varchar(32) NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'resolved', 'archived')),
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  certificate_type varchar(40) NOT NULL CHECK (
    certificate_type IN ('transfer', 'bonafide', 'character', 'fee_clearance', 'study')
  ),
  certificate_number varchar(64) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'issued' CHECK (status IN ('requested', 'approved', 'issued', 'revoked')),
  snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  pdf_asset_id uuid REFERENCES public.media_assets(id) ON DELETE SET NULL,
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  issued_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, enrollment_id) REFERENCES public.student_enrollments(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT certificates_school_number_unique UNIQUE (school_id, certificate_number)
);

-- -----------------------------------------------------------------------------
-- 4. Bulk Import Jobs, Audit Logs, Outbox, Job Runs, Idempotency & Rate Limits
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  academic_session_id uuid,
  import_type varchar(40) NOT NULL,
  status varchar(32) NOT NULL,
  total_rows integer NOT NULL DEFAULT 0,
  valid_rows integer NOT NULL DEFAULT 0,
  failed_rows integer NOT NULL DEFAULT 0,
  error_report_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid REFERENCES public.schools(id) ON DELETE RESTRICT,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role varchar(40),
  operation varchar(100) NOT NULL,
  resource_type varchar(64) NOT NULL,
  resource_id varchar(128),
  result varchar(24) NOT NULL DEFAULT 'success' CHECK (result IN ('success', 'denied', 'failure')),
  request_id varchar(128),
  reason text,
  changes_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid REFERENCES public.schools(id) ON DELETE RESTRICT,
  event_type varchar(100) NOT NULL,
  event_key varchar(200) NOT NULL UNIQUE,
  payload_json jsonb NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'processing', 'processed', 'dead_letter')
  ),
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name varchar(100) NOT NULL,
  status varchar(32) NOT NULL,
  details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  operation_scope varchar(100) NOT NULL,
  idempotency_key varchar(150) NOT NULL,
  payload_hash varchar(128) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  CONSTRAINT idempotency_records_unique UNIQUE (school_id, operation_scope, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key varchar(255) PRIMARY KEY,
  attempt_count integer NOT NULL DEFAULT 1,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz
);

-- Finance & Ops Indexes (Migration 002)
CREATE INDEX IF NOT EXISTS student_fees_lookup_idx ON public.student_fees (school_id, academic_session_id, student_id, status);
CREATE INDEX IF NOT EXISTS fee_payments_student_idx ON public.fee_payments (school_id, student_id, posted_at DESC);
CREATE INDEX IF NOT EXISTS payment_allocations_fee_idx ON public.payment_allocations (school_id, student_fee_id, payment_id);
CREATE INDEX IF NOT EXISTS payment_intents_exp_idx ON public.payment_intents (school_id, status, reservation_expires_at);
CREATE INDEX IF NOT EXISTS notices_feed_idx ON public.notices (school_id, status, target_audience, publish_date DESC);
CREATE INDEX IF NOT EXISTS notifications_user_unread_idx ON public.notifications (school_id, user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_school_created_idx ON public.audit_logs (school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outbox_due_idx ON public.outbox_events (status, next_attempt_at) WHERE status IN ('pending', 'processing');
