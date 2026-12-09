-- =============================================================================
-- SMS 2.0 Supabase RLS & Multi-Tenant Isolation SQL Verification (Non-Destructive)
-- =============================================================================
-- Executes inside a rolled-back transaction against seeded test fixtures.

BEGIN;

DO $$
DECLARE
  v_anon_non_public integer;
  v_cross_tenant_students integer;
  v_student_fees_cross integer;
BEGIN
  -- 1. Verify anonymous visitors can read ONLY public published notices
  SET LOCAL ROLE anon;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  SELECT count(*) INTO v_anon_non_public
  FROM public.notices
  WHERE status <> 'published' OR target_audience <> 'public';

  IF v_anon_non_public > 0 THEN
    RAISE EXCEPTION 'RLS VIOLATION: anon role observed non-public or unpublished notice rows (%)', v_anon_non_public;
  END IF;

  -- 2. Verify School B student sees ZERO School A students
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', 'bbbbbbbb-0002-0002-0002-000000000002', true);

  SELECT count(*) INTO v_cross_tenant_students
  FROM public.students
  WHERE school_id = '11111111-1111-1111-1111-111111111111';

  IF v_cross_tenant_students > 0 THEN
    RAISE EXCEPTION 'TENANT ISOLATION VIOLATION: School B user saw % School A students', v_cross_tenant_students;
  END IF;

  -- 3. Verify School A student #1 cannot read student #3 fees
  PERFORM set_config('request.jwt.claim.sub', 'aaaaaaaa-0001-0001-0001-000000000007', true);

  SELECT count(*) INTO v_student_fees_cross
  FROM public.student_fees
  WHERE student_id = 'b2000001-0000-0000-0000-000000000003';

  IF v_student_fees_cross > 0 THEN
    RAISE EXCEPTION 'PRIVACY VIOLATION: Student 1 read Student 3 financial ledger rows (%)', v_student_fees_cross;
  END IF;

  -- 4. Verify accountant cannot read student academic marks, attendance, or profiles
  PERFORM set_config('request.jwt.claim.sub', 'aaaaaaaa-0001-0001-0001-000000000002', true);
  IF EXISTS (SELECT 1 FROM public.student_marks)
     OR EXISTS (SELECT 1 FROM public.attendance)
     OR EXISTS (SELECT 1 FROM public.students)
     OR EXISTS (SELECT 1 FROM public.audit_logs) THEN
    RAISE EXCEPTION 'LEAST-PRIVILEGE VIOLATION: Accountant observed restricted non-finance rows';
  END IF;

  -- 5. Verify exam officer cannot read student financial ledger or audit logs
  PERFORM set_config('request.jwt.claim.sub', 'aaaaaaaa-0001-0001-0001-000000000003', true);
  IF EXISTS (SELECT 1 FROM public.student_fees)
     OR EXISTS (SELECT 1 FROM public.fee_payments)
     OR EXISTS (SELECT 1 FROM public.audit_logs) THEN
    RAISE EXCEPTION 'LEAST-PRIVILEGE VIOLATION: Exam officer observed restricted finance or audit rows';
  END IF;

  -- 6. Verify authenticated role cannot tamper with user_sessions directly
  PERFORM set_config('request.jwt.claim.sub', 'aaaaaaaa-0001-0001-0001-000000000007', true);
  BEGIN
    UPDATE public.user_sessions SET active_role = 'owner'
    WHERE user_id = 'aaaaaaaa-0001-0001-0001-000000000007';
    RAISE EXCEPTION 'PRIVILEGE ESCALATION: authenticated updated user_sessions';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- 7. Verify authenticated user cannot invoke app_activate_academic_session directly
  BEGIN
    PERFORM public.app_activate_academic_session(
      '11111111-1111-1111-1111-111111111111',
      gen_random_uuid(),
      'aaaaaaaa-0001-0001-0001-000000000007'
    );
    RAISE EXCEPTION 'PRIVILEGE ESCALATION: authenticated invoked app_activate_academic_session';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;

RESET ROLE;

DO $$
DECLARE
  v_school uuid := '11111111-1111-1111-1111-111111111111';
  v_admin uuid := 'aaaaaaaa-0001-0001-0001-000000000001';
  v_arch_sess uuid;
  v_future_sess uuid;
  v_extra_sess uuid;
  v_old_enr record;
  v_new_off uuid;
  v_new_sec uuid;
  v_prep_enr uuid;
  v_extra_off uuid;
  v_extra_sec uuid;
  v_fc_id uuid;
  v_stu3_enr record;
  v_fee_stu3 uuid;
  v_pay_stu1 uuid;
  v_old_enr_status text;
  v_prep_enr_status text;
  v_old_sess_status text;
  v_settings_sess text;
BEGIN
  -- 8. Verify archived session cannot be reactivated
  INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
  VALUES (v_school, '2018-19', '2018-04-01', '2019-03-31', 'archived', false)
  RETURNING id INTO v_arch_sess;

  BEGIN
    PERFORM public.app_activate_academic_session(v_school, v_arch_sess, v_admin);
    RAISE EXCEPTION 'LIFECYCLE VIOLATION: archived session was reactivated';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%ARCHIVED_SESSION_CANNOT_BE_ACTIVATED%' THEN
      RAISE;
    END IF;
  END;

  -- 9. Verify session rollover completes prior active enrollment, activates prepared enrollment, and updates settings
  SELECT se.id, se.student_id, se.academic_session_id, co.class_id, co.stream_id
  INTO v_old_enr
  FROM public.student_enrollments se
  JOIN public.class_offerings co ON co.id = se.class_offering_id
  WHERE se.school_id = v_school AND se.status = 'active'
  LIMIT 1;

  IF v_old_enr.id IS NOT NULL THEN
    INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
    VALUES (v_school, '2099-00', '2099-04-01', '2100-03-31', 'draft', false)
    RETURNING id INTO v_future_sess;

    INSERT INTO public.class_offerings (school_id, academic_session_id, class_id, stream_id, status)
    VALUES (v_school, v_future_sess, v_old_enr.class_id, v_old_enr.stream_id, 'active')
    RETURNING id INTO v_new_off;

    INSERT INTO public.sections (school_id, class_offering_id, name, capacity, status)
    VALUES (v_school, v_new_off, 'A', 40, 'active')
    RETURNING id INTO v_new_sec;

    INSERT INTO public.student_enrollments (
      school_id, student_id, academic_session_id, class_offering_id, section_id, status, entry_type, previous_enrollment_id
    ) VALUES (
      v_school, v_old_enr.student_id, v_future_sess, v_new_off, v_new_sec, 'prepared', 'promotion', v_old_enr.id
    )
    RETURNING id INTO v_prep_enr;

    PERFORM public.app_activate_academic_session(v_school, v_future_sess, v_admin);

    SELECT status INTO v_old_enr_status FROM public.student_enrollments WHERE id = v_old_enr.id;
    SELECT status INTO v_prep_enr_status FROM public.student_enrollments WHERE id = v_prep_enr;
    SELECT status INTO v_old_sess_status FROM public.academic_sessions WHERE id = v_old_enr.academic_session_id;
    SELECT settings_json->>'academicSession' INTO v_settings_sess FROM public.school_settings WHERE school_id = v_school;

    IF v_old_enr_status <> 'completed' OR v_prep_enr_status <> 'active' THEN
      RAISE EXCEPTION 'ROLLOVER VIOLATION: old=%, prep=%', v_old_enr_status, v_prep_enr_status;
    END IF;
    IF v_old_sess_status <> 'closing' OR v_settings_sess <> '2099-00' THEN
      RAISE EXCEPTION 'SESSION SYNC VIOLATION: old_sess=%, settings=%', v_old_sess_status, v_settings_sess;
    END IF;

    -- 10. Verify student_enrollments_one_active_per_student_idx blocks second active enrollment
    INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
    VALUES (v_school, '2101-02', '2101-04-01', '2102-03-31', 'draft', false)
    RETURNING id INTO v_extra_sess;
    INSERT INTO public.class_offerings (school_id, academic_session_id, class_id, stream_id, status)
    VALUES (v_school, v_extra_sess, v_old_enr.class_id, v_old_enr.stream_id, 'active')
    RETURNING id INTO v_extra_off;
    INSERT INTO public.sections (school_id, class_offering_id, name, capacity, status)
    VALUES (v_school, v_extra_off, 'A', 40, 'active')
    RETURNING id INTO v_extra_sec;

    BEGIN
      INSERT INTO public.student_enrollments (
        school_id, student_id, academic_session_id, class_offering_id, section_id, status, entry_type
      ) VALUES (
        v_school, v_old_enr.student_id, v_extra_sess, v_extra_off, v_extra_sec, 'active', 'readmission'
      );
      RAISE EXCEPTION 'INTEGRITY VIOLATION: multiple active enrollments allowed for same student';
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END IF;

  -- 11. Verify payment allocation cross-student mismatch trigger blocks mixed student allocations
  SELECT se.id, se.student_id, se.academic_session_id
  INTO v_stu3_enr
  FROM public.student_enrollments se
  WHERE se.school_id = v_school AND se.student_id <> v_old_enr.student_id
  LIMIT 1;
  SELECT id INTO v_fc_id FROM public.fee_categories WHERE school_id = v_school LIMIT 1;

  IF v_stu3_enr.id IS NOT NULL AND v_fc_id IS NOT NULL AND v_old_enr.student_id IS NOT NULL THEN
    INSERT INTO public.student_fees (
      school_id, student_id, enrollment_id, academic_session_id, fee_category_id, period_key, description_snapshot, amount_paise, due_date
    ) VALUES (
      v_school, v_stu3_enr.student_id, v_stu3_enr.id, v_stu3_enr.academic_session_id, v_fc_id, 'INV-TEST-01', 'Cross-Student Integrity Probe', 10000, '2026-08-10'
    )
    RETURNING id INTO v_fee_stu3;

    INSERT INTO public.fee_payments (
      school_id, student_id, method, amount_paise, idempotency_key
    ) VALUES (
      v_school, v_old_enr.student_id, 'cash', 10000, 'inv-test-pay-' || gen_random_uuid()::text
    )
    RETURNING id INTO v_pay_stu1;

    BEGIN
      INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise)
      VALUES (v_school, v_pay_stu1, v_fee_stu3, 10000);
      RAISE EXCEPTION 'FINANCE INTEGRITY VIOLATION: cross-student payment allocation succeeded';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%PAYMENT_ALLOCATION_STUDENT_MISMATCH%' THEN
        RAISE;
      END IF;
    END;
  END IF;
END
$$;

ROLLBACK;
