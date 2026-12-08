-- =============================================================================
-- Migration 005: Section-Level Marks RLS Hardening & Circular Session Scoping
-- Safe forward-only migration addressing ERP-05 & ERP-14.
-- =============================================================================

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

REVOKE ALL ON FUNCTION app_security.is_teacher_for_exam_subject_enrollment(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_security.is_teacher_for_exam_subject_enrollment(uuid, uuid, uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS student_marks_read ON public.student_marks;
CREATE POLICY student_marks_read ON public.student_marks FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'exams.manage')
    OR app_security.is_teacher_for_exam_subject_enrollment(school_id, exam_subject_id, enrollment_id)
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

DROP POLICY IF EXISTS student_marks_write ON public.student_marks;
CREATE POLICY student_marks_write ON public.student_marks FOR INSERT TO authenticated
  WITH CHECK (
    app_security.has_permission(school_id, 'exams.manage')
    OR (
      app_security.is_teacher_for_exam_subject_enrollment(school_id, exam_subject_id, enrollment_id)
      AND submission_state = 'draft'
      AND EXISTS (SELECT 1 FROM public.exam_subjects es JOIN public.exams ex ON ex.id = es.exam_id WHERE es.id = exam_subject_id AND ex.is_published = false)
    )
  );

DROP POLICY IF EXISTS student_marks_update ON public.student_marks;
CREATE POLICY student_marks_update ON public.student_marks FOR UPDATE TO authenticated
  USING (
    app_security.has_permission(school_id, 'exams.manage')
    OR (
      app_security.is_teacher_for_exam_subject_enrollment(school_id, exam_subject_id, enrollment_id)
      AND submission_state IN ('draft', 'correction_requested')
      AND EXISTS (SELECT 1 FROM public.exam_subjects es JOIN public.exams ex ON ex.id = es.exam_id WHERE es.id = exam_subject_id AND ex.is_published = false)
    )
  )
  WITH CHECK (
    app_security.has_permission(school_id, 'exams.manage')
    OR (
      app_security.is_teacher_for_exam_subject_enrollment(school_id, exam_subject_id, enrollment_id)
      AND submission_state IN ('draft', 'submitted')
      AND EXISTS (SELECT 1 FROM public.exam_subjects es JOIN public.exams ex ON ex.id = es.exam_id WHERE es.id = exam_subject_id AND ex.is_published = false)
    )
  );

DROP POLICY IF EXISTS notices_auth_read ON public.notices;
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
            WHERE se.school_id = notices.school_id
              AND se.academic_session_id = notices.academic_session_id
              AND se.section_id = notices.section_id
              AND (app_security.is_student_owner(notices.school_id, se.student_id)
                OR app_security.is_verified_guardian(notices.school_id, se.student_id))
          )
        ))
      )
    )
  );
