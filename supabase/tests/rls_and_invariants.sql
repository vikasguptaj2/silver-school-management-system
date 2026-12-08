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
END
$$;

ROLLBACK;
