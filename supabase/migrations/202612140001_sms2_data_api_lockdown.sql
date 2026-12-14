-- =============================================================================
-- Migration 008 (RC-003): Direct Data API Privilege Lockdown,
-- Temporary-Password & Suspension RLS Hardening, and SECURITY DEFINER Locking
-- =============================================================================

-- 1. Harden helper functions in app_security to enforce:
--    - Active school status
--    - Active user profile AND temporary password cleared (must_change_password = false)
--    - Non-revoked active school membership
CREATE OR REPLACE FUNCTION app_security.current_uid()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = auth, pg_catalog
AS $$
  SELECT (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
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
    JOIN public.schools sch ON sch.id = m.school_id
    WHERE m.school_id = p_school_id
      AND sch.status = 'active'
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'active'
      AND m.revoked_at IS NULL
      AND p.status = 'active'
      AND p.must_change_password = false
      AND (p_roles IS NULL OR m.role = ANY (p_roles))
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
    JOIN public.schools sch ON sch.id = m.school_id
    WHERE m.school_id = p_school_id
      AND sch.status = 'active'
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'active'
      AND m.revoked_at IS NULL
      AND p.status = 'active'
      AND p.must_change_password = false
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
    JOIN public.schools sch ON sch.id = s.school_id
    WHERE s.school_id = p_school_id
      AND sch.status = 'active'
      AND s.id = p_student_id
      AND s.identity_status <> 'suspended'
      AND s.profile_id = (SELECT auth.uid())
      AND m.role = 'student'
      AND m.status = 'active'
      AND m.revoked_at IS NULL
      AND p.status = 'active'
      AND p.must_change_password = false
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
    JOIN public.schools sch ON sch.id = sg.school_id
    WHERE sg.school_id = p_school_id
      AND sch.status = 'active'
      AND sg.student_id = p_student_id
      AND g.profile_id = (SELECT auth.uid())
      AND g.status = 'active'
      AND m.role = 'guardian'
      AND m.status = 'active'
      AND m.revoked_at IS NULL
      AND p.status = 'active'
      AND p.must_change_password = false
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
    JOIN public.schools sch ON sch.id = ta.school_id
    WHERE ta.school_id = p_school_id
      AND sch.status = 'active'
      AND ta.academic_session_id = p_session_id
      AND ta.section_id = p_section_id
      AND ta.status = 'active'
      AND t.profile_id = (SELECT auth.uid())
      AND t.status = 'active'
      AND m.role = 'teacher'
      AND m.status = 'active'
      AND m.revoked_at IS NULL
      AND p.status = 'active'
      AND p.must_change_password = false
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
    JOIN public.schools sch ON sch.id = es.school_id
    WHERE es.school_id = p_school_id
      AND sch.status = 'active'
      AND es.id = p_exam_subject_id
      AND ta.status = 'active'
      AND t.profile_id = (SELECT auth.uid())
      AND t.status = 'active'
      AND m.role = 'teacher'
      AND m.status = 'active'
      AND m.revoked_at IS NULL
      AND p.status = 'active'
      AND p.must_change_password = false
  );
$$;

CREATE OR REPLACE FUNCTION app_security.is_teacher_for_exam_subject_enrollment(
  p_school_id uuid,
  p_exam_subject_id uuid,
  p_enrollment_id uuid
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
    JOIN public.student_enrollments se
      ON se.id = p_enrollment_id
     AND se.school_id = es.school_id
     AND se.academic_session_id = ex.academic_session_id
     AND se.class_offering_id = es.class_offering_id
    JOIN public.teacher_allocations ta
      ON ta.school_id = es.school_id
     AND ta.academic_session_id = ex.academic_session_id
     AND ta.class_offering_id = es.class_offering_id
     AND ta.section_id = se.section_id
     AND (ta.subject_id = es.subject_id OR ta.assignment_type = 'class_teacher')
    JOIN public.teachers t ON t.id = ta.teacher_id AND t.school_id = ta.school_id
    JOIN public.school_memberships m ON m.user_id = t.profile_id AND m.school_id = t.school_id
    JOIN public.profiles p ON p.id = m.user_id
    JOIN public.schools sch ON sch.id = es.school_id
    WHERE es.school_id = p_school_id
      AND sch.status = 'active'
      AND es.id = p_exam_subject_id
      AND ta.status = 'active'
      AND t.profile_id = (SELECT auth.uid())
      AND t.status = 'active'
      AND m.role = 'teacher'
      AND m.status = 'active'
      AND m.revoked_at IS NULL
      AND p.status = 'active'
      AND p.must_change_password = false
  );
$$;

-- 2. Separate anon vs authenticated SELECT policies so anonymous PostgREST reads
--    never invoke app_security.* helper functions
DROP POLICY IF EXISTS classes_public_read ON public.classes;
CREATE POLICY classes_anon_read ON public.classes FOR SELECT TO anon
  USING (status = 'active');
CREATE POLICY classes_auth_read ON public.classes FOR SELECT TO authenticated
  USING (status = 'active' OR app_security.is_active_member(school_id));

DROP POLICY IF EXISTS sections_read ON public.sections;
CREATE POLICY sections_anon_read ON public.sections FOR SELECT TO anon
  USING (status = 'active');
CREATE POLICY sections_auth_read ON public.sections FOR SELECT TO authenticated
  USING (status = 'active' OR app_security.is_active_member(school_id));

DROP POLICY IF EXISTS document_requirements_public_read ON public.document_requirements;
CREATE POLICY document_requirements_anon_read ON public.document_requirements FOR SELECT TO anon
  USING (
    is_active = true
    AND EXISTS (SELECT 1 FROM public.schools s WHERE s.id = school_id AND s.status = 'active')
  );
CREATE POLICY document_requirements_auth_read ON public.document_requirements FOR SELECT TO authenticated
  USING (
    (is_active = true AND EXISTS (SELECT 1 FROM public.schools s WHERE s.id = school_id AND s.status = 'active'))
    OR app_security.has_permission(school_id, 'admissions.manage')
    OR app_security.has_permission(school_id, 'settings.manage')
  );

-- 3. Narrow permissive FOR ALL write policies to SELECT-only where direct Data API
--    writes are revoked (all mutations go through audited transactional APIs)
DROP POLICY IF EXISTS document_requirements_admin_manage ON public.document_requirements;
DROP POLICY IF EXISTS admissions_admin_all ON public.admissions;
CREATE POLICY admissions_admin_read ON public.admissions FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'));

DROP POLICY IF EXISTS admission_docs_admin_all ON public.admission_documents;
CREATE POLICY admission_docs_admin_read ON public.admission_documents FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'));

DROP POLICY IF EXISTS admission_hist_admin_all ON public.admission_status_history;
CREATE POLICY admission_hist_admin_read ON public.admission_status_history FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'));

DROP POLICY IF EXISTS attendance_write ON public.attendance;
DROP POLICY IF EXISTS attendance_update ON public.attendance;

DROP POLICY IF EXISTS exam_terms_write ON public.exam_terms;
DROP POLICY IF EXISTS student_marks_write ON public.student_marks;
DROP POLICY IF EXISTS student_marks_update ON public.student_marks;
DROP POLICY IF EXISTS student_subjects_write ON public.student_subjects;
DROP POLICY IF EXISTS periods_write ON public.school_periods;
DROP POLICY IF EXISTS timetable_write ON public.timetable_slots;
DROP POLICY IF EXISTS homework_write ON public.homework;
DROP POLICY IF EXISTS homework_submissions_write ON public.homework_submissions;
DROP POLICY IF EXISTS notices_admin_write ON public.notices;
DROP POLICY IF EXISTS events_admin_write ON public.events;
DROP POLICY IF EXISTS holidays_admin_write ON public.holidays;
DROP POLICY IF EXISTS gallery_albums_admin_write ON public.gallery_albums;
DROP POLICY IF EXISTS gallery_images_admin_write ON public.gallery_images;
DROP POLICY IF EXISTS user_sessions_self_delete ON public.user_sessions;
DROP POLICY IF EXISTS profiles_self_update ON public.profiles;

DROP POLICY IF EXISTS contact_inquiries_admin ON public.contact_inquiries;
CREATE POLICY contact_inquiries_admin_read ON public.contact_inquiries FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'content.manage'));

DROP POLICY IF EXISTS notifications_owner_update ON public.notifications;
CREATE POLICY notifications_owner_update ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND app_security.is_active_member(school_id))
  WITH CHECK (user_id = (SELECT auth.uid()) AND app_security.is_active_member(school_id));

-- 4. Lock down remaining Data API table grants & column grants for anon and authenticated
REVOKE INSERT, UPDATE, DELETE ON
  public.admissions,
  public.admission_status_history,
  public.attendance,
  public.events,
  public.exam_terms,
  public.gallery_albums,
  public.gallery_images,
  public.holidays,
  public.homework,
  public.homework_submissions,
  public.notices,
  public.school_periods,
  public.student_marks,
  public.student_subjects,
  public.timetable_slots,
  public.user_sessions,
  public.profiles,
  public.notifications
FROM anon, authenticated;

GRANT UPDATE (is_read, read_at) ON public.notifications TO authenticated;

-- 5. Lock down execution privileges on SECURITY DEFINER & helper functions
REVOKE USAGE ON SCHEMA app_security FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA app_security TO authenticated, service_role;

REVOKE ALL ON FUNCTION app_security.current_uid() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_active_member(uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_school_admin(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.has_permission(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_student_owner(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_verified_guardian(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_teacher_for_section(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_teacher_for_enrollment(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_teacher_for_exam_subject(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_security.is_teacher_for_exam_subject_enrollment(uuid, uuid, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION app_security.current_uid() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_active_member(uuid, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_school_admin(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.has_permission(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_student_owner(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_verified_guardian(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_teacher_for_section(uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_teacher_for_enrollment(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_teacher_for_exam_subject(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_security.is_teacher_for_exam_subject_enrollment(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.app_next_sequence_number(uuid, varchar, varchar) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_next_sequence_number(uuid, varchar, varchar) TO service_role;

REVOKE ALL ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) TO service_role;
