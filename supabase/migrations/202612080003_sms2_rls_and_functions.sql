-- =============================================================================
-- Migration 003: Non-Exposed Security Helpers, Atomic SQL Functions,
-- Least-Privilege Grants, and Row-Level Security Policies
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS app_security;

REVOKE ALL ON SCHEMA app_security FROM PUBLIC;
GRANT USAGE ON SCHEMA app_security TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Helper Functions (SECURITY DEFINER in non-exposed app_security schema)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_security.current_uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION app_security.is_active_member(p_school_id uuid, p_roles text[] DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.school_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.school_id = p_school_id
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'active'
      AND p.status = 'active'
      AND m.revoked_at IS NULL
      AND (p_roles IS NULL OR m.role = ANY (p_roles))
  );
$$;

CREATE OR REPLACE FUNCTION app_security.is_school_admin(p_school_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT app_security.is_active_member(
    p_school_id,
    ARRAY['owner', 'admin']::text[]
  );
$$;

CREATE OR REPLACE FUNCTION app_security.has_permission(p_school_id uuid, p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.school_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.school_id = p_school_id
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'active'
      AND p.status = 'active'
      AND m.revoked_at IS NULL
      AND (
        m.role IN ('owner', 'admin')
        OR (m.permissions ? p_permission)
        OR EXISTS (
          SELECT 1
          FROM public.role_permissions rp
          WHERE rp.school_id = p_school_id
            AND rp.role = m.role
            AND rp.permission_key = p_permission
            AND rp.is_granted = true
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION app_security.is_student_owner(p_school_id uuid, p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students s
    JOIN public.school_memberships m ON m.user_id = s.profile_id AND m.school_id = s.school_id
    JOIN public.profiles p ON p.id = m.user_id
    WHERE s.school_id = p_school_id
      AND s.id = p_student_id
      AND s.profile_id = (SELECT auth.uid())
      AND m.role = 'student'
      AND m.status = 'active'
      AND p.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION app_security.is_verified_guardian(
  p_school_id uuid,
  p_student_id uuid,
  p_required_scope text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id AND g.school_id = sg.school_id
    JOIN public.school_memberships m ON m.user_id = g.profile_id AND m.school_id = g.school_id
    JOIN public.profiles p ON p.id = m.user_id
    WHERE sg.school_id = p_school_id
      AND sg.student_id = p_student_id
      AND g.profile_id = (SELECT auth.uid())
      AND g.status = 'active'
      AND m.role = 'guardian'
      AND m.status = 'active'
      AND p.status = 'active'
      AND sg.verification_status = 'verified'
      AND sg.revoked_at IS NULL
      AND (sg.valid_to IS NULL OR sg.valid_to > now())
      AND (
        p_required_scope IS NULL
        OR sg.access_scope = 'full'
        OR sg.access_scope = p_required_scope
      )
  );
$$;

CREATE OR REPLACE FUNCTION app_security.is_teacher_for_section(
  p_school_id uuid,
  p_session_id uuid,
  p_section_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.teacher_allocations ta
    JOIN public.teachers t ON t.id = ta.teacher_id AND t.school_id = ta.school_id
    JOIN public.school_memberships m ON m.user_id = t.profile_id AND m.school_id = t.school_id
    JOIN public.profiles p ON p.id = m.user_id
    WHERE ta.school_id = p_school_id
      AND ta.academic_session_id = p_session_id
      AND ta.section_id = p_section_id
      AND ta.status = 'active'
      AND t.profile_id = (SELECT auth.uid())
      AND t.status = 'active'
      AND m.role = 'teacher'
      AND m.status = 'active'
      AND p.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION app_security.is_teacher_for_enrollment(p_school_id uuid, p_enrollment_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.student_enrollments se
    WHERE se.school_id = p_school_id
      AND se.id = p_enrollment_id
      AND app_security.is_teacher_for_section(p_school_id, se.academic_session_id, se.section_id)
  );
$$;

CREATE OR REPLACE FUNCTION app_security.is_teacher_for_exam_subject(
  p_school_id uuid,
  p_exam_subject_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.exam_subjects es
    JOIN public.exams ex ON ex.id = es.exam_id AND ex.school_id = es.school_id
    JOIN public.teacher_allocations ta
      ON ta.school_id = es.school_id
     AND ta.academic_session_id = ex.academic_session_id
     AND ta.class_offering_id = es.class_offering_id
     AND (ta.subject_id = es.subject_id OR ta.assignment_type = 'class_teacher')
    JOIN public.teachers t ON t.id = ta.teacher_id AND t.school_id = ta.school_id
    JOIN public.school_memberships m ON m.user_id = t.profile_id AND m.school_id = t.school_id
    JOIN public.profiles p ON p.id = m.user_id
    WHERE es.school_id = p_school_id
      AND es.id = p_exam_subject_id
      AND ta.status = 'active'
      AND t.profile_id = (SELECT auth.uid())
      AND t.status = 'active'
      AND m.role = 'teacher'
      AND m.status = 'active'
      AND p.status = 'active'
  );
$$;

-- -----------------------------------------------------------------------------
-- 2. Updated-At Trigger & Transactional Helper Functions
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.app_next_sequence_number(
  p_school_id uuid,
  p_scope varchar,
  p_prefix varchar DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_next bigint;
BEGIN
  INSERT INTO public.number_sequences (school_id, scope, prefix, last_value, updated_at)
  VALUES (p_school_id, p_scope, COALESCE(p_prefix, ''), 1, now())
  ON CONFLICT (school_id, scope, prefix)
  DO UPDATE SET
    last_value = public.number_sequences.last_value + 1,
    updated_at = now()
  RETURNING last_value INTO v_next;

  RETURN COALESCE(p_prefix, '') || lpad(v_next::text, 5, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.app_activate_academic_session(
  p_school_id uuid,
  p_session_id uuid,
  p_actor_id uuid
)
RETURNS public.academic_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_row public.academic_sessions;
BEGIN
  PERFORM 1 FROM public.academic_sessions WHERE school_id = p_school_id FOR UPDATE;

  UPDATE public.academic_sessions
  SET is_default = false,
      version = version + 1,
      updated_at = now()
  WHERE school_id = p_school_id AND is_default = true AND id <> p_session_id;

  UPDATE public.academic_sessions
  SET is_default = true,
      status = 'active',
      version = version + 1,
      updated_at = now()
  WHERE school_id = p_school_id AND id = p_session_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, result, changes_json)
  VALUES (p_school_id, p_actor_id, 'admin', 'academic_session.activate', 'academic_session', p_session_id::text, 'success', jsonb_build_object('is_default', true));

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.app_next_sequence_number(uuid, varchar, varchar) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_next_sequence_number(uuid, varchar, varchar) TO service_role;

REVOKE ALL ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 3. Default Schema Privileges & Explicit Role Grants
-- -----------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- Public readable tables (filtered strictly by RLS)
GRANT SELECT ON
  public.schools,
  public.school_settings,
  public.academic_sessions,
  public.classes,
  public.streams,
  public.class_offerings,
  public.sections,
  public.subjects,
  public.notices,
  public.events,
  public.holidays,
  public.gallery_albums,
  public.gallery_images,
  public.media_assets
TO anon;

-- Authenticated operational grants (filtered strictly by RLS)
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
REVOKE INSERT, UPDATE ON
  public.login_identifiers,
  public.number_sequences,
  public.audit_logs,
  public.outbox_events,
  public.job_runs,
  public.idempotency_records,
  public.rate_limit_buckets,
  public.payment_webhook_events,
  public.fee_payments,
  public.payment_allocations,
  public.receipts,
  public.fee_adjustments,
  public.refunds,
  public.payment_intents,
  public.payment_attempts,
  public.cash_closings,
  public.payment_reconciliations,
  public.media_assets,
  public.user_sessions,
  public.enrollment_events,
  public.attendance_corrections,
  public.report_cards,
  public.certificates,
  public.import_jobs
FROM authenticated;
REVOKE INSERT, UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (full_name, phone, avatar_asset_id, updated_at) ON public.profiles TO authenticated;
GRANT SELECT ON public.audit_logs, public.job_runs TO authenticated;
REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT DELETE ON public.user_sessions TO authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Enable RLS on Every Table in Public Schema
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'schools', 'school_settings', 'profiles', 'school_memberships', 'role_permissions',
    'login_identifiers', 'user_sessions', 'number_sequences', 'media_assets',
    'academic_sessions', 'classes', 'streams', 'class_offerings', 'sections',
    'subjects', 'class_subjects', 'teachers', 'teacher_allocations',
    'students', 'guardians', 'student_guardians', 'student_enrollments',
    'enrollment_events', 'student_subjects', 'admissions', 'admission_documents',
    'admission_status_history', 'promotion_batches', 'promotion_items',
    'attendance', 'attendance_corrections', 'exam_terms', 'exams', 'exam_subjects',
    'student_marks', 'report_cards', 'fee_categories', 'fee_structures', 'student_fees',
    'fee_adjustments', 'payment_intents', 'payment_attempts', 'fee_payments',
    'payment_allocations', 'receipts', 'refunds', 'payment_webhook_events',
    'cash_closings', 'payment_reconciliations', 'school_periods', 'timetable_slots',
    'homework', 'homework_submissions', 'notices', 'notifications', 'events',
    'holidays', 'gallery_albums', 'gallery_images', 'contact_inquiries',
    'certificates', 'import_jobs', 'audit_logs', 'outbox_events', 'job_runs',
    'idempotency_records', 'rate_limit_buckets'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- 5. Row-Level Security Policies
-- -----------------------------------------------------------------------------

-- Schools & Settings
CREATE POLICY schools_public_read ON public.schools FOR SELECT TO anon, authenticated
  USING (status = 'active');
CREATE POLICY schools_admin_manage ON public.schools FOR ALL TO authenticated
  USING (app_security.is_school_admin(id)) WITH CHECK (app_security.is_school_admin(id));

CREATE POLICY school_settings_public_read ON public.school_settings FOR SELECT TO anon, authenticated
  USING (EXISTS (SELECT 1 FROM public.schools s WHERE s.id = school_id AND s.status = 'active'));
CREATE POLICY school_settings_admin_manage ON public.school_settings FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'settings.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'settings.manage'));

-- Profiles & Memberships
CREATE POLICY profiles_self_read ON public.profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));
CREATE POLICY profiles_admin_read ON public.profiles FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.school_memberships m
    WHERE m.user_id = profiles.id AND app_security.is_school_admin(m.school_id)
  ));
CREATE POLICY profiles_self_update ON public.profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY memberships_self_read ON public.school_memberships FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR app_security.is_school_admin(school_id));
CREATE POLICY memberships_admin_write ON public.school_memberships FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'roles.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'roles.manage'));

CREATE POLICY role_permissions_read ON public.role_permissions FOR SELECT TO authenticated
  USING (app_security.is_active_member(school_id));
CREATE POLICY role_permissions_manage ON public.role_permissions FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'roles.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'roles.manage'));

CREATE POLICY user_sessions_self_read ON public.user_sessions FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY user_sessions_self_delete ON public.user_sessions FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Academic Catalog (Active members read; admins write)
CREATE POLICY academic_sessions_public_read ON public.academic_sessions FOR SELECT TO anon
  USING (is_default = true OR status = 'active');
CREATE POLICY academic_sessions_member_read ON public.academic_sessions FOR SELECT TO authenticated
  USING (app_security.is_active_member(school_id));
CREATE POLICY academic_sessions_admin_write ON public.academic_sessions FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY classes_public_read ON public.classes FOR SELECT TO anon, authenticated
  USING (status = 'active' OR app_security.is_active_member(school_id));
CREATE POLICY classes_admin_write ON public.classes FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY streams_read ON public.streams FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY streams_write ON public.streams FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY offerings_read ON public.class_offerings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY offerings_write ON public.class_offerings FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY sections_read ON public.sections FOR SELECT TO anon, authenticated
  USING (status = 'active' OR app_security.is_active_member(school_id));
CREATE POLICY sections_write ON public.sections FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY subjects_read ON public.subjects FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY subjects_write ON public.subjects FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY class_subjects_read ON public.class_subjects FOR SELECT TO authenticated
  USING (app_security.is_active_member(school_id));
CREATE POLICY class_subjects_write ON public.class_subjects FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

-- Teachers & Allocations (Restricted — fixes SEC-F09)
CREATE POLICY teachers_read ON public.teachers FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()) OR app_security.has_permission(school_id, 'teachers.manage'));
CREATE POLICY teachers_write ON public.teachers FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'teachers.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'teachers.manage'));

CREATE POLICY teacher_allocations_read ON public.teacher_allocations FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'academics.manage')
    OR EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = teacher_id AND t.profile_id = (SELECT auth.uid()))
  );
CREATE POLICY teacher_allocations_write ON public.teacher_allocations FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

-- Students, Guardians & Enrollments (fixes SEC-F01 / AUTH-07 / AUTH-08 / AUTH-09)
CREATE POLICY students_read ON public.students FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR app_security.is_student_owner(school_id, id)
    OR app_security.is_verified_guardian(school_id, id)
    OR EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.student_id = students.id
        AND app_security.is_teacher_for_section(students.school_id, se.academic_session_id, se.section_id)
    )
  );
CREATE POLICY students_write ON public.students FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'students.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'students.manage'));

CREATE POLICY guardians_read ON public.guardians FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()) OR app_security.has_permission(school_id, 'students.read'));
CREATE POLICY guardians_write ON public.guardians FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'students.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'students.manage'));

CREATE POLICY student_guardians_read ON public.student_guardians FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR app_security.is_student_owner(school_id, student_id)
    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.id = guardian_id AND g.profile_id = (SELECT auth.uid()))
  );
CREATE POLICY student_guardians_write ON public.student_guardians FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'students.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'students.manage'));

CREATE POLICY enrollments_read ON public.student_enrollments FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR app_security.has_permission(school_id, 'academics.manage')
    OR app_security.has_permission(school_id, 'exams.manage')
    OR app_security.has_permission(school_id, 'attendance.read')
    OR app_security.is_student_owner(school_id, student_id)
    OR app_security.is_verified_guardian(school_id, student_id)
    OR app_security.is_teacher_for_section(school_id, academic_session_id, section_id)
  );
CREATE POLICY enrollments_write ON public.student_enrollments FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'students.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'students.manage'));

CREATE POLICY enrollment_events_read ON public.enrollment_events FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.id = enrollment_id
        AND (app_security.is_student_owner(school_id, se.student_id) OR app_security.is_verified_guardian(school_id, se.student_id))
    )
  );
CREATE POLICY enrollment_events_write ON public.enrollment_events FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'students.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'students.manage'));

CREATE POLICY student_subjects_read ON public.student_subjects FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'academics.manage')
    OR app_security.is_teacher_for_enrollment(school_id, enrollment_id)
    OR EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.id = enrollment_id
        AND (app_security.is_student_owner(school_id, se.student_id) OR app_security.is_verified_guardian(school_id, se.student_id))
    )
  );
CREATE POLICY student_subjects_write ON public.student_subjects FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

-- Admissions (Admin / Admission Officer only; public submit runs via validated rate-limited server endpoint)
CREATE POLICY admissions_admin_all ON public.admissions FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'admissions.manage'));
CREATE POLICY admission_docs_admin_all ON public.admission_documents FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'admissions.manage'));
CREATE POLICY admission_hist_admin_all ON public.admission_status_history FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'admissions.manage'));

-- Promotions
CREATE POLICY promotion_batches_manage ON public.promotion_batches FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'promotions.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'promotions.manage'));
CREATE POLICY promotion_items_manage ON public.promotion_items FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'promotions.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'promotions.manage'));

-- Attendance (fixes SEC-F07)
CREATE POLICY attendance_read ON public.attendance FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'attendance.read')
    OR app_security.is_teacher_for_enrollment(school_id, enrollment_id)
    OR EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.id = enrollment_id
        AND (app_security.is_student_owner(school_id, se.student_id)
          OR app_security.is_verified_guardian(school_id, se.student_id, 'academics_only'))
    )
  );
CREATE POLICY attendance_write ON public.attendance FOR INSERT TO authenticated
  WITH CHECK (
    app_security.has_permission(school_id, 'attendance.manage')
    OR app_security.is_teacher_for_enrollment(school_id, enrollment_id)
  );
CREATE POLICY attendance_update ON public.attendance FOR UPDATE TO authenticated
  USING (
    app_security.has_permission(school_id, 'attendance.manage')
    OR (NOT is_locked AND app_security.is_teacher_for_enrollment(school_id, enrollment_id))
  )
  WITH CHECK (
    app_security.has_permission(school_id, 'attendance.manage')
    OR (NOT is_locked AND app_security.is_teacher_for_enrollment(school_id, enrollment_id))
  );

CREATE POLICY attendance_corrections_read ON public.attendance_corrections FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'attendance.manage'));
CREATE POLICY attendance_corrections_write ON public.attendance_corrections FOR INSERT TO authenticated
  WITH CHECK (app_security.has_permission(school_id, 'attendance.manage'));

-- Exams & Results (fixes SEC-F05 & SEC-F06)
CREATE POLICY exam_terms_read ON public.exam_terms FOR SELECT TO authenticated
  USING (app_security.is_active_member(school_id));
CREATE POLICY exam_terms_write ON public.exam_terms FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'exams.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'exams.manage'));

CREATE POLICY exams_read ON public.exams FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'exams.manage')
    OR app_security.is_active_member(school_id, ARRAY['teacher']::text[])
    OR is_published = true
  );
CREATE POLICY exams_write ON public.exams FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'exams.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'exams.manage'));

CREATE POLICY exam_subjects_read ON public.exam_subjects FOR SELECT TO authenticated
  USING (app_security.is_active_member(school_id));
CREATE POLICY exam_subjects_write ON public.exam_subjects FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'exams.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'exams.manage'));

CREATE POLICY student_marks_read ON public.student_marks FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'exams.manage')
    OR app_security.is_teacher_for_exam_subject(school_id, exam_subject_id)
    OR (
      EXISTS (
        SELECT 1 FROM public.exam_subjects es
        JOIN public.exams ex ON ex.id = es.exam_id
        WHERE es.id = exam_subject_id AND ex.is_published = true
      )
      AND EXISTS (
        SELECT 1 FROM public.student_enrollments se
        WHERE se.id = enrollment_id
          AND (app_security.is_student_owner(school_id, se.student_id)
            OR app_security.is_verified_guardian(school_id, se.student_id, 'academics_only'))
      )
    )
  );
CREATE POLICY student_marks_write ON public.student_marks FOR INSERT TO authenticated
  WITH CHECK (
    app_security.has_permission(school_id, 'exams.manage')
    OR (
      app_security.is_teacher_for_exam_subject(school_id, exam_subject_id)
      AND submission_state = 'draft'
      AND EXISTS (SELECT 1 FROM public.exam_subjects es JOIN public.exams ex ON ex.id = es.exam_id WHERE es.id = exam_subject_id AND ex.is_published = false)
    )
  );
CREATE POLICY student_marks_update ON public.student_marks FOR UPDATE TO authenticated
  USING (
    app_security.has_permission(school_id, 'exams.manage')
    OR (
      app_security.is_teacher_for_exam_subject(school_id, exam_subject_id)
      AND submission_state IN ('draft', 'correction_requested')
      AND EXISTS (SELECT 1 FROM public.exam_subjects es JOIN public.exams ex ON ex.id = es.exam_id WHERE es.id = exam_subject_id AND ex.is_published = false)
    )
  )
  WITH CHECK (
    app_security.has_permission(school_id, 'exams.manage')
    OR (
      app_security.is_teacher_for_exam_subject(school_id, exam_subject_id)
      AND submission_state IN ('draft', 'submitted')
      AND EXISTS (SELECT 1 FROM public.exam_subjects es JOIN public.exams ex ON ex.id = es.exam_id WHERE es.id = exam_subject_id AND ex.is_published = false)
    )
  );

CREATE POLICY report_cards_read ON public.report_cards FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'exams.manage')
    OR (
      EXISTS (SELECT 1 FROM public.exams ex WHERE ex.id = exam_id AND ex.is_published = true)
      AND (
        app_security.is_teacher_for_enrollment(school_id, enrollment_id)
        OR EXISTS (
          SELECT 1 FROM public.student_enrollments se
          WHERE se.id = enrollment_id
            AND (app_security.is_student_owner(school_id, se.student_id)
              OR app_security.is_verified_guardian(school_id, se.student_id, 'academics_only'))
        )
      )
    )
  );
CREATE POLICY report_cards_write ON public.report_cards FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'exams.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'exams.manage'));

-- Finance (Strict permission & owner/guardian read-only)
CREATE POLICY fee_categories_read ON public.fee_categories FOR SELECT TO authenticated USING (app_security.is_active_member(school_id));
CREATE POLICY fee_categories_write ON public.fee_categories FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.manage'));

CREATE POLICY fee_structures_read ON public.fee_structures FOR SELECT TO authenticated USING (app_security.is_active_member(school_id));
CREATE POLICY fee_structures_write ON public.fee_structures FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.manage'));

CREATE POLICY student_fees_read ON public.student_fees FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'finance.read')
    OR app_security.is_student_owner(school_id, student_id)
    OR app_security.is_verified_guardian(school_id, student_id, 'fees_only')
  );
CREATE POLICY student_fees_write ON public.student_fees FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.manage'));

CREATE POLICY fee_adjustments_manage ON public.fee_adjustments FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.manage'));

CREATE POLICY payment_intents_read ON public.payment_intents FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'finance.read')
    OR payer_profile_id = (SELECT auth.uid())
    OR app_security.is_student_owner(school_id, student_id)
    OR app_security.is_verified_guardian(school_id, student_id, 'fees_only')
  );
CREATE POLICY payment_intents_manage ON public.payment_intents FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.manage'));

CREATE POLICY payment_attempts_read ON public.payment_attempts FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'finance.read'));

CREATE POLICY fee_payments_read ON public.fee_payments FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'finance.read')
    OR app_security.is_student_owner(school_id, student_id)
    OR app_security.is_verified_guardian(school_id, student_id, 'fees_only')
  );

CREATE POLICY payment_allocations_read ON public.payment_allocations FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'finance.read')
    OR EXISTS (
      SELECT 1 FROM public.student_fees sf
      WHERE sf.id = student_fee_id
        AND (app_security.is_student_owner(school_id, sf.student_id) OR app_security.is_verified_guardian(school_id, sf.student_id, 'fees_only'))
    )
  );

CREATE POLICY receipts_read ON public.receipts FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'finance.read')
    OR EXISTS (
      SELECT 1 FROM public.fee_payments fp
      WHERE fp.id = payment_id
        AND (app_security.is_student_owner(school_id, fp.student_id) OR app_security.is_verified_guardian(school_id, fp.student_id, 'fees_only'))
    )
  );

CREATE POLICY refunds_manage ON public.refunds FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.refund'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.refund'));

CREATE POLICY cash_closings_manage ON public.cash_closings FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.manage'));

CREATE POLICY payment_reconciliations_manage ON public.payment_reconciliations FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'finance.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'finance.manage'));

-- Timetable & Homework
CREATE POLICY periods_read ON public.school_periods FOR SELECT TO authenticated USING (app_security.is_active_member(school_id));
CREATE POLICY periods_write ON public.school_periods FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY timetable_read ON public.timetable_slots FOR SELECT TO authenticated
  USING (app_security.is_active_member(school_id));
CREATE POLICY timetable_write ON public.timetable_slots FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'academics.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'academics.manage'));

CREATE POLICY homework_read ON public.homework FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'academics.manage')
    OR app_security.is_teacher_for_section(school_id, academic_session_id, section_id)
    OR (
      status = 'published'
      AND EXISTS (
        SELECT 1 FROM public.student_enrollments se
        WHERE se.school_id = homework.school_id
          AND se.academic_session_id = homework.academic_session_id
          AND se.section_id = homework.section_id
          AND (app_security.is_student_owner(homework.school_id, se.student_id)
            OR app_security.is_verified_guardian(homework.school_id, se.student_id, 'academics_only'))
      )
    )
  );
CREATE POLICY homework_write ON public.homework FOR ALL TO authenticated
  USING (
    app_security.has_permission(school_id, 'academics.manage')
    OR app_security.is_teacher_for_section(school_id, academic_session_id, section_id)
  )
  WITH CHECK (
    app_security.has_permission(school_id, 'academics.manage')
    OR app_security.is_teacher_for_section(school_id, academic_session_id, section_id)
  );

CREATE POLICY homework_submissions_read ON public.homework_submissions FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'academics.manage')
    OR EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.id = enrollment_id
        AND (
          app_security.is_student_owner(school_id, se.student_id)
          OR app_security.is_verified_guardian(school_id, se.student_id, 'academics_only')
          OR app_security.is_teacher_for_section(school_id, se.academic_session_id, se.section_id)
        )
    )
  );
CREATE POLICY homework_submissions_write ON public.homework_submissions FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.id = enrollment_id
        AND (
          app_security.is_student_owner(school_id, se.student_id)
          OR app_security.is_teacher_for_section(school_id, se.academic_session_id, se.section_id)
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.id = enrollment_id
        AND (
          app_security.is_student_owner(school_id, se.student_id)
          OR app_security.is_teacher_for_section(school_id, se.academic_session_id, se.section_id)
        )
    )
  );

-- Website Content, Notices, Notifications & Certificates (fixes SEC-F01, SEC-F08, SEC-F11)
CREATE POLICY notices_anon_public ON public.notices FOR SELECT TO anon
  USING (status = 'published' AND target_audience = 'public');
CREATE POLICY notices_auth_read ON public.notices FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'content.manage')
    OR (
      status = 'published'
      AND app_security.is_active_member(school_id)
      AND (
        target_audience IN ('public', 'all')
        OR (target_audience = 'teachers' AND app_security.is_active_member(school_id, ARRAY['teacher']::text[]))
        OR (target_audience = 'students' AND app_security.is_active_member(school_id, ARRAY['student', 'guardian']::text[]))
        OR (target_audience = 'guardians' AND app_security.is_active_member(school_id, ARRAY['guardian']::text[]))
        OR (target_audience = 'class_section' AND (
          app_security.is_teacher_for_section(notices.school_id, notices.academic_session_id, notices.section_id)
          OR EXISTS (
            SELECT 1 FROM public.student_enrollments se
            WHERE se.section_id = notices.section_id
              AND (app_security.is_student_owner(notices.school_id, se.student_id)
                OR app_security.is_verified_guardian(notices.school_id, se.student_id))
          )
        ))
      )
    )
  );
CREATE POLICY notices_admin_write ON public.notices FOR ALL TO authenticated
  USING (
    app_security.has_permission(school_id, 'content.manage')
    OR (
      target_audience = 'class_section'
      AND author_id = (SELECT auth.uid())
      AND app_security.is_teacher_for_section(school_id, academic_session_id, section_id)
    )
  )
  WITH CHECK (
    app_security.has_permission(school_id, 'content.manage')
    OR (
      target_audience = 'class_section'
      AND author_id = (SELECT auth.uid())
      AND app_security.is_teacher_for_section(school_id, academic_session_id, section_id)
    )
  );

CREATE POLICY notifications_owner_read ON public.notifications FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND app_security.is_active_member(school_id));
CREATE POLICY notifications_owner_update ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY events_public_read ON public.events FOR SELECT TO anon USING (is_published = true);
CREATE POLICY events_auth_read ON public.events FOR SELECT TO authenticated
  USING (is_published = true OR app_security.has_permission(school_id, 'content.manage'));
CREATE POLICY events_admin_write ON public.events FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'content.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'content.manage'));

CREATE POLICY holidays_public_read ON public.holidays FOR SELECT TO anon USING (is_published = true);
CREATE POLICY holidays_auth_read ON public.holidays FOR SELECT TO authenticated
  USING (is_published = true OR app_security.has_permission(school_id, 'content.manage'));
CREATE POLICY holidays_admin_write ON public.holidays FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'content.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'content.manage'));

CREATE POLICY gallery_albums_public_read ON public.gallery_albums FOR SELECT TO anon USING (is_published = true);
CREATE POLICY gallery_albums_auth_read ON public.gallery_albums FOR SELECT TO authenticated
  USING (is_published = true OR app_security.has_permission(school_id, 'content.manage'));
CREATE POLICY gallery_albums_admin_write ON public.gallery_albums FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'content.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'content.manage'));

CREATE POLICY gallery_images_public_read ON public.gallery_images FOR SELECT TO anon
  USING (EXISTS (SELECT 1 FROM public.gallery_albums a WHERE a.id = album_id AND a.is_published = true));
CREATE POLICY gallery_images_auth_read ON public.gallery_images FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'content.manage')
    OR EXISTS (SELECT 1 FROM public.gallery_albums a WHERE a.id = album_id AND a.is_published = true)
  );
CREATE POLICY gallery_images_admin_write ON public.gallery_images FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'content.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'content.manage'));

-- Media Assets (Strictly blocks public reads of private documents — MEDIA-03)
CREATE POLICY media_assets_public_read ON public.media_assets FOR SELECT TO anon
  USING (delivery_mode = 'public' AND status = 'verified');
CREATE POLICY media_assets_auth_read ON public.media_assets FOR SELECT TO authenticated
  USING (
    (delivery_mode = 'public' AND status = 'verified')
    OR uploaded_by = (SELECT auth.uid())
    OR app_security.has_permission(school_id, 'content.manage')
    OR (purpose = 'admission_document' AND app_security.has_permission(school_id, 'admissions.manage'))
    OR (purpose IN ('student_photo', 'certificate') AND app_security.has_permission(school_id, 'students.manage'))
    OR (purpose = 'report_card' AND app_security.has_permission(school_id, 'exams.manage'))
    OR (owner_type = 'student' AND (
      app_security.is_student_owner(school_id, owner_id)
      OR (purpose IN ('report_card', 'certificate', 'homework_submission') AND app_security.is_verified_guardian(school_id, owner_id, 'academics_only'))
      OR (purpose IN ('student_photo', 'admission_document') AND app_security.is_verified_guardian(school_id, owner_id))
    ))
  );
CREATE POLICY media_assets_auth_write ON public.media_assets FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'content.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'content.manage'));

-- Contact Inquiries & Certificates & Audit Logs
CREATE POLICY contact_inquiries_admin ON public.contact_inquiries FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'content.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'content.manage'));

CREATE POLICY certificates_read ON public.certificates FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR app_security.is_student_owner(school_id, student_id)
    OR app_security.is_verified_guardian(school_id, student_id)
  );
CREATE POLICY certificates_write ON public.certificates FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'students.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'students.manage'));

CREATE POLICY import_jobs_admin ON public.import_jobs FOR ALL TO authenticated
  USING (app_security.has_permission(school_id, 'students.manage'))
  WITH CHECK (app_security.has_permission(school_id, 'students.manage'));

CREATE POLICY audit_logs_admin_read ON public.audit_logs FOR SELECT TO authenticated
  USING (app_security.is_school_admin(school_id));

CREATE POLICY job_runs_admin_read ON public.job_runs FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.school_memberships m
    WHERE m.user_id = (SELECT auth.uid()) AND m.role IN ('owner', 'admin') AND m.status = 'active'
  ));
