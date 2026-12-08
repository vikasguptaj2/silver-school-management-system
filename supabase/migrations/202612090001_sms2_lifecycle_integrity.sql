-- =============================================================================
-- Migration 202612090001: Multi-Year Lifecycle Relational Integrity & Safe
-- Session Activation / Rollover RPCs
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Composite Uniqueness & Cross-Entity Referential Integrity
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'class_offerings_school_id_session_unique'
  ) THEN
    ALTER TABLE public.class_offerings
      ADD CONSTRAINT class_offerings_school_id_session_unique
      UNIQUE (school_id, id, academic_session_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sections_school_id_offering_unique'
  ) THEN
    ALTER TABLE public.sections
      ADD CONSTRAINT sections_school_id_offering_unique
      UNIQUE (school_id, id, class_offering_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_enrollments_school_id_session_unique'
  ) THEN
    ALTER TABLE public.student_enrollments
      ADD CONSTRAINT student_enrollments_school_id_session_unique
      UNIQUE (school_id, id, academic_session_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_enrollments_school_id_student_unique'
  ) THEN
    ALTER TABLE public.student_enrollments
      ADD CONSTRAINT student_enrollments_school_id_student_unique
      UNIQUE (school_id, id, student_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_enrollments_school_id_offering_unique'
  ) THEN
    ALTER TABLE public.student_enrollments
      ADD CONSTRAINT student_enrollments_school_id_offering_unique
      UNIQUE (school_id, id, class_offering_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_enrollments_offering_session_fk'
  ) THEN
    ALTER TABLE public.student_enrollments
      ADD CONSTRAINT student_enrollments_offering_session_fk
      FOREIGN KEY (school_id, class_offering_id, academic_session_id)
      REFERENCES public.class_offerings(school_id, id, academic_session_id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_enrollments_section_offering_fk'
  ) THEN
    ALTER TABLE public.student_enrollments
      ADD CONSTRAINT student_enrollments_section_offering_fk
      FOREIGN KEY (school_id, section_id, class_offering_id)
      REFERENCES public.sections(school_id, id, class_offering_id)
      ON DELETE RESTRICT;
  END IF;

  -- Bind next_class_id to the same school and disallow self-cycles
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'classes_next_class_id_fkey'
  ) THEN
    ALTER TABLE public.classes DROP CONSTRAINT classes_next_class_id_fkey;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'classes_next_class_same_school_fk'
  ) THEN
    ALTER TABLE public.classes
      ADD CONSTRAINT classes_next_class_same_school_fk
      FOREIGN KEY (school_id, next_class_id)
      REFERENCES public.classes(school_id, id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'classes_next_class_not_self_chk'
  ) THEN
    ALTER TABLE public.classes
      ADD CONSTRAINT classes_next_class_not_self_chk
      CHECK (next_class_id IS NULL OR next_class_id <> id);
  END IF;

  -- Bind teacher_allocations strictly to matching session offering & offering section
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teacher_allocations_offering_session_fk'
  ) THEN
    ALTER TABLE public.teacher_allocations
      ADD CONSTRAINT teacher_allocations_offering_session_fk
      FOREIGN KEY (school_id, class_offering_id, academic_session_id)
      REFERENCES public.class_offerings(school_id, id, academic_session_id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teacher_allocations_section_offering_fk'
  ) THEN
    ALTER TABLE public.teacher_allocations
      ADD CONSTRAINT teacher_allocations_section_offering_fk
      FOREIGN KEY (school_id, section_id, class_offering_id)
      REFERENCES public.sections(school_id, id, class_offering_id)
      ON DELETE RESTRICT;
  END IF;

  -- Bind attendance strictly to matching enrollment session
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_enrollment_session_fk'
  ) THEN
    ALTER TABLE public.attendance
      ADD CONSTRAINT attendance_enrollment_session_fk
      FOREIGN KEY (school_id, enrollment_id, academic_session_id)
      REFERENCES public.student_enrollments(school_id, id, academic_session_id)
      ON DELETE RESTRICT;
  END IF;

  -- Bind exams and finance ledger strictly to matching session, enrollment, and student
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'exams_school_id_session_unique'
  ) THEN
    ALTER TABLE public.exams
      ADD CONSTRAINT exams_school_id_session_unique
      UNIQUE (school_id, id, academic_session_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fee_structures_offering_session_fk'
  ) THEN
    ALTER TABLE public.fee_structures
      ADD CONSTRAINT fee_structures_offering_session_fk
      FOREIGN KEY (school_id, class_offering_id, academic_session_id)
      REFERENCES public.class_offerings(school_id, id, academic_session_id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_fees_school_id_student_unique'
  ) THEN
    ALTER TABLE public.student_fees
      ADD CONSTRAINT student_fees_school_id_student_unique
      UNIQUE (school_id, id, student_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_fees_enrollment_student_fk'
  ) THEN
    ALTER TABLE public.student_fees
      ADD CONSTRAINT student_fees_enrollment_student_fk
      FOREIGN KEY (school_id, enrollment_id, student_id)
      REFERENCES public.student_enrollments(school_id, id, student_id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'student_fees_enrollment_session_fk'
  ) THEN
    ALTER TABLE public.student_fees
      ADD CONSTRAINT student_fees_enrollment_session_fk
      FOREIGN KEY (school_id, enrollment_id, academic_session_id)
      REFERENCES public.student_enrollments(school_id, id, academic_session_id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fee_payments_school_id_student_unique'
  ) THEN
    ALTER TABLE public.fee_payments
      ADD CONSTRAINT fee_payments_school_id_student_unique
      UNIQUE (school_id, id, student_id);
  END IF;

  -- Bind enrollment_events history offering/section IDs cleanly to the same school
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'enrollment_events_from_offering_fk'
  ) THEN
    ALTER TABLE public.enrollment_events
      ADD CONSTRAINT enrollment_events_from_offering_fk
      FOREIGN KEY (school_id, from_offering_id)
      REFERENCES public.class_offerings(school_id, id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'enrollment_events_to_offering_fk'
  ) THEN
    ALTER TABLE public.enrollment_events
      ADD CONSTRAINT enrollment_events_to_offering_fk
      FOREIGN KEY (school_id, to_offering_id)
      REFERENCES public.class_offerings(school_id, id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'enrollment_events_from_section_fk'
  ) THEN
    ALTER TABLE public.enrollment_events
      ADD CONSTRAINT enrollment_events_from_section_fk
      FOREIGN KEY (school_id, from_section_id)
      REFERENCES public.sections(school_id, id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'enrollment_events_to_section_fk'
  ) THEN
    ALTER TABLE public.enrollment_events
      ADD CONSTRAINT enrollment_events_to_section_fk
      FOREIGN KEY (school_id, to_section_id)
      REFERENCES public.sections(school_id, id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS student_enrollments_one_active_per_student_idx
  ON public.student_enrollments (school_id, student_id)
  WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS teacher_allocations_active_unique_idx
  ON public.teacher_allocations (
    school_id,
    teacher_id,
    academic_session_id,
    section_id,
    assignment_type,
    COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE status = 'active';

-- -----------------------------------------------------------------------------
-- 2. Expanded Lifecycle Event/Decision Vocabularies & Provisioning Metadata
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.enrollment_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.enrollment_events DROP CONSTRAINT %I', c.conname);
  END LOOP;

  ALTER TABLE public.enrollment_events
    ADD CONSTRAINT enrollment_events_event_type_check
    CHECK (
      event_type IN (
        'admitted', 'section_transfer', 'stream_change', 'prepared', 'activated',
        'promoted', 'retained', 'graduated', 'transferred', 'withdrawn', 'readmitted', 'completed'
      )
    );

  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.promotion_items'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%decision%'
  LOOP
    EXECUTE format('ALTER TABLE public.promotion_items DROP CONSTRAINT %I', c.conname);
  END LOOP;

  ALTER TABLE public.promotion_items
    ADD CONSTRAINT promotion_items_decision_check
    CHECK (
      decision IN (
        'promote', 'retain', 'change_section', 'change_stream',
        'graduate', 'transfer', 'withdraw', 'review_later', 'readmission'
      )
    );
END
$$;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS provisioning_status varchar(32) NOT NULL DEFAULT 'ready'
  CHECK (provisioning_status IN ('not_started', 'pending', 'ready', 'failed'));

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS provisioning_error text;

-- -----------------------------------------------------------------------------
-- 3. Cross-Table Relational Triggers (Exam/Offering Session & Payment Student)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.app_validate_exam_subject_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_exam_session uuid;
  v_off_session uuid;
BEGIN
  SELECT academic_session_id INTO v_exam_session
  FROM public.exams
  WHERE id = NEW.exam_id AND school_id = NEW.school_id;

  SELECT academic_session_id INTO v_off_session
  FROM public.class_offerings
  WHERE id = NEW.class_offering_id AND school_id = NEW.school_id;

  IF v_exam_session IS NULL OR v_off_session IS NULL OR v_exam_session <> v_off_session THEN
    RAISE EXCEPTION 'EXAM_SESSION_MISMATCH: exam_subjects offering must belong to the exam academic session and school.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_exam_subject_integrity ON public.exam_subjects;
CREATE TRIGGER trg_validate_exam_subject_integrity
  BEFORE INSERT OR UPDATE ON public.exam_subjects
  FOR EACH ROW
  EXECUTE FUNCTION public.app_validate_exam_subject_integrity();

CREATE OR REPLACE FUNCTION public.app_validate_student_mark_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_es_offering uuid;
  v_es_session uuid;
  v_enr_offering uuid;
  v_enr_session uuid;
BEGIN
  SELECT es.class_offering_id, ex.academic_session_id
  INTO v_es_offering, v_es_session
  FROM public.exam_subjects es
  JOIN public.exams ex ON ex.id = es.exam_id
  WHERE es.id = NEW.exam_subject_id AND es.school_id = NEW.school_id;

  SELECT se.class_offering_id, se.academic_session_id
  INTO v_enr_offering, v_enr_session
  FROM public.student_enrollments se
  WHERE se.id = NEW.enrollment_id AND se.school_id = NEW.school_id;

  IF v_es_offering IS NULL OR v_enr_offering IS NULL
     OR v_es_session <> v_enr_session
     OR v_es_offering <> v_enr_offering THEN
    RAISE EXCEPTION 'MARK_OFFERING_MISMATCH: student_marks enrollment must match the exam_subject class_offering and session.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_student_mark_integrity ON public.student_marks;
CREATE TRIGGER trg_validate_student_mark_integrity
  BEFORE INSERT OR UPDATE ON public.student_marks
  FOR EACH ROW
  EXECUTE FUNCTION public.app_validate_student_mark_integrity();

CREATE OR REPLACE FUNCTION public.app_validate_payment_allocation_student()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_pay_student uuid;
  v_fee_student uuid;
BEGIN
  SELECT student_id INTO v_pay_student
  FROM public.fee_payments
  WHERE id = NEW.payment_id AND school_id = NEW.school_id;

  SELECT student_id INTO v_fee_student
  FROM public.student_fees
  WHERE id = NEW.student_fee_id AND school_id = NEW.school_id;

  IF v_pay_student IS NULL OR v_fee_student IS NULL OR v_pay_student <> v_fee_student THEN
    RAISE EXCEPTION 'PAYMENT_ALLOCATION_STUDENT_MISMATCH: payment_allocations cannot bridge different students or schools.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_payment_allocation_student ON public.payment_allocations;
CREATE TRIGGER trg_validate_payment_allocation_student
  BEFORE INSERT OR UPDATE ON public.payment_allocations
  FOR EACH ROW
  EXECUTE FUNCTION public.app_validate_payment_allocation_student();

-- -----------------------------------------------------------------------------
-- 4. Atomic Session Rollover & Prepared Enrollment Activation RPC
-- -----------------------------------------------------------------------------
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
  v_prior_end_status varchar(32);
  v_activated_count integer := 0;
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
    'success', jsonb_build_object('is_default', true, 'sessionName', v_target.name, 'activatedEnrollments', v_activated_count)
  );

  RETURN v_target;
END;
$$;

REVOKE ALL ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) TO service_role;
