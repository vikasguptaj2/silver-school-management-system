-- =============================================================================
-- Migration 202612150001: Finalize Prepared Rollover Graduations on Session Activation
-- Preserves all SECURITY DEFINER, search_path, and Data API execution locks.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_enrollment_events_prepared_grad
  ON public.enrollment_events (school_id, enrollment_id, created_at DESC)
  WHERE event_type = 'prepared' AND to_status = 'graduated_prepared';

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
  v_target public.academic_sessions;
  v_prep RECORD;
  v_prior RECORD;
  v_grad RECORD;
  v_prior_end_status varchar(32);
  v_activated_count integer := 0;
  v_graduated_count integer := 0;
BEGIN
  PERFORM 1
  FROM public.academic_sessions
  WHERE school_id = p_school_id
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_target
  FROM public.academic_sessions
  WHERE school_id = p_school_id AND id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF v_target.status = 'archived' THEN
    RAISE EXCEPTION 'ARCHIVED_SESSION_CANNOT_BE_ACTIVATED';
  END IF;

  -- Close previously active sessions cleanly when rolling forward
  UPDATE public.academic_sessions
  SET is_default = false,
      status = CASE WHEN status = 'active' THEN 'closing' ELSE status END,
      version = version + 1,
      updated_at = now()
  WHERE school_id = p_school_id
    AND id <> p_session_id
    AND (is_default = true OR status = 'active');

  -- Activate target session
  UPDATE public.academic_sessions
  SET is_default = true,
      status = 'active',
      version = version + 1,
      updated_at = now()
  WHERE school_id = p_school_id AND id = p_session_id
  RETURNING * INTO v_target;

  -- Lock & activate all 'prepared' enrollments targeting the activated session
  FOR v_prep IN
    SELECT id, student_id, class_offering_id, section_id, entry_type, previous_enrollment_id
    FROM public.student_enrollments
    WHERE school_id = p_school_id
      AND academic_session_id = p_session_id
      AND status = 'prepared'
    ORDER BY id
    FOR UPDATE
  LOOP
    v_prior_end_status := CASE
      WHEN v_prep.entry_type = 'retention' THEN 'retained'
      ELSE 'completed'
    END;

    -- Transition any still-active prior enrollment for the same student before activating target
    FOR v_prior IN
      SELECT id, class_offering_id, section_id, status
      FROM public.student_enrollments
      WHERE school_id = p_school_id
        AND student_id = v_prep.student_id
        AND id <> v_prep.id
        AND status = 'active'
      ORDER BY id
      FOR UPDATE
    LOOP
      UPDATE public.student_enrollments
      SET status = v_prior_end_status,
          completed_at = COALESCE(completed_at, now()),
          version = version + 1,
          updated_at = now()
      WHERE id = v_prior.id;

      INSERT INTO public.enrollment_events (
        school_id, enrollment_id, event_type,
        from_offering_id, to_offering_id, from_section_id, to_section_id,
        from_status, to_status, reason, actor_id
      ) VALUES (
        p_school_id, v_prior.id,
        CASE WHEN v_prior_end_status = 'retained' THEN 'retained' ELSE 'completed' END,
        v_prior.class_offering_id, v_prep.class_offering_id,
        v_prior.section_id, v_prep.section_id,
        v_prior.status, v_prior_end_status,
        'Completed on academic session activation', p_actor_id
      );
    END LOOP;

    UPDATE public.student_enrollments
    SET status = 'active',
        version = version + 1,
        updated_at = now()
    WHERE id = v_prep.id;

    INSERT INTO public.enrollment_events (
      school_id, enrollment_id, event_type,
      to_offering_id, to_section_id, from_status, to_status, reason, actor_id
    ) VALUES (
      p_school_id, v_prep.id, 'activated',
      v_prep.class_offering_id, v_prep.section_id,
      'prepared', 'active',
      'Activated on academic session rollover', p_actor_id
    );

    v_activated_count := v_activated_count + 1;
  END LOOP;

  -- Lock & finalize any active source enrollments scheduled for graduation on this rollover
  FOR v_grad IN
    SELECT DISTINCT ON (se.id)
      se.id,
      se.student_id,
      se.class_offering_id,
      se.section_id,
      se.status,
      ee.reason
    FROM public.student_enrollments se
    JOIN public.enrollment_events ee
      ON ee.school_id = se.school_id
     AND ee.enrollment_id = se.id
    WHERE se.school_id = p_school_id
      AND se.academic_session_id <> p_session_id
      AND se.status = 'active'
      AND ee.event_type = 'prepared'
      AND ee.to_status = 'graduated_prepared'
      AND (ee.effective_date IS NULL OR ee.effective_date <= v_target.start_date)
      AND NOT EXISTS (
        SELECT 1
        FROM public.student_enrollments se_target
        WHERE se_target.school_id = p_school_id
          AND se_target.student_id = se.student_id
          AND se_target.academic_session_id = p_session_id
          AND se_target.status IN ('prepared', 'active')
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.enrollment_events ee_later
        WHERE ee_later.enrollment_id = se.id
          AND ee_later.created_at > ee.created_at
          AND ee_later.event_type IN ('graduated', 'transferred', 'withdrawn', 'completed', 'retained', 'cancelled')
      )
    ORDER BY se.id, ee.created_at DESC
    FOR UPDATE OF se
  LOOP
    UPDATE public.student_enrollments
    SET status = 'graduated',
        completed_at = COALESCE(completed_at, now()),
        version = version + 1,
        updated_at = now()
    WHERE id = v_grad.id;

    UPDATE public.students
    SET identity_status = 'graduated',
        updated_at = now()
    WHERE id = v_grad.student_id
      AND school_id = p_school_id
      AND identity_status = 'active';

    INSERT INTO public.enrollment_events (
      school_id, enrollment_id, event_type, effective_date,
      from_offering_id, from_section_id, from_status, to_status, reason, actor_id
    ) VALUES (
      p_school_id, v_grad.id, 'graduated', v_target.start_date,
      v_grad.class_offering_id, v_grad.section_id, v_grad.status, 'graduated',
      COALESCE(NULLIF(v_grad.reason, ''), 'Graduated on academic session rollover'), p_actor_id
    );

    v_graduated_count := v_graduated_count + 1;
  END LOOP;

  -- Synchronize school_settings cached academicSession label dynamically
  UPDATE public.school_settings
  SET settings_json = jsonb_set(
        COALESCE(settings_json, '{}'::jsonb),
        '{academicSession}',
        to_jsonb(v_target.name::text),
        true
      ),
      updated_at = now()
  WHERE school_id = p_school_id;

  INSERT INTO public.audit_logs (
    school_id, actor_id, actor_role, operation, resource_type, resource_id, result, changes_json
  ) VALUES (
    p_school_id, p_actor_id, 'admin', 'academic_session.activate', 'academic_session', p_session_id::text,
    'success', jsonb_build_object(
      'is_default', true,
      'sessionName', v_target.name,
      'activatedEnrollments', v_activated_count,
      'graduatedEnrollments', v_graduated_count
    )
  );

  RETURN v_target;
END;
$$;

REVOKE ALL ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) TO service_role;
