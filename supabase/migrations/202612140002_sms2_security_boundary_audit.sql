-- =============================================================================
-- Migration 009 (TASK 07): Security Boundary Audit — Self-Read Temp-Password,
-- Suspended-Profile, Job Runs & Public Media Purpose Hardening
-- =============================================================================

-- 1. Tighten job_runs_admin_read so suspended, revoked, or temporary-password
--    administrators cannot read operational job logs over Supabase Data API.
DROP POLICY IF EXISTS job_runs_admin_read ON public.job_runs;
CREATE POLICY job_runs_admin_read ON public.job_runs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.school_memberships m
      JOIN public.profiles p ON p.id = m.user_id
      JOIN public.schools sch ON sch.id = m.school_id
      WHERE m.user_id = (SELECT auth.uid())
        AND m.role IN ('owner', 'admin')
        AND m.status = 'active'
        AND m.revoked_at IS NULL
        AND p.status = 'active'
        AND p.must_change_password = false
        AND sch.status = 'active'
    )
  );

-- 2. Gate direct self-read policies on teachers, teacher_allocations, guardians,
--    student_guardians, and payment_intents behind active verified membership
--    (profiles.status = 'active' AND must_change_password = false).
DROP POLICY IF EXISTS teachers_read ON public.teachers;
CREATE POLICY teachers_read ON public.teachers
  FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'teachers.manage')
    OR (
      profile_id = (SELECT auth.uid())
      AND status = 'active'
      AND app_security.is_active_member(school_id, ARRAY['teacher']::text[])
    )
  );

DROP POLICY IF EXISTS teacher_allocations_read ON public.teacher_allocations;
CREATE POLICY teacher_allocations_read ON public.teacher_allocations
  FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'academics.manage')
    OR (
      app_security.is_active_member(school_id, ARRAY['teacher']::text[])
      AND EXISTS (
        SELECT 1
        FROM public.teachers t
        WHERE t.id = teacher_id
          AND t.school_id = teacher_allocations.school_id
          AND t.status = 'active'
          AND t.profile_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS guardians_read ON public.guardians;
CREATE POLICY guardians_read ON public.guardians
  FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR (
      profile_id = (SELECT auth.uid())
      AND status = 'active'
      AND app_security.is_active_member(school_id, ARRAY['guardian']::text[])
    )
  );

DROP POLICY IF EXISTS student_guardians_read ON public.student_guardians;
CREATE POLICY student_guardians_read ON public.student_guardians
  FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR app_security.is_student_owner(school_id, student_id)
    OR app_security.is_verified_guardian(school_id, student_id)
  );

DROP POLICY IF EXISTS payment_intents_read ON public.payment_intents;
CREATE POLICY payment_intents_read ON public.payment_intents
  FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'finance.read')
    OR app_security.is_student_owner(school_id, student_id)
    OR app_security.is_verified_guardian(school_id, student_id, 'fees_only')
    OR (
      payer_profile_id = (SELECT auth.uid())
      AND app_security.is_active_member(school_id)
    )
  );

-- 3. Lock anonymous SELECT on public.media_assets to active schools and explicit
--    public-surface categories so private document metadata cannot leak anonymously.
DROP POLICY IF EXISTS media_assets_public_read ON public.media_assets;
CREATE POLICY media_assets_public_read ON public.media_assets
  FOR SELECT TO anon
  USING (
    delivery_mode = 'public'
    AND status = 'verified'
    AND purpose IN ('public_website', 'gallery_image', 'notice_attachment', 'event_cover')
    AND EXISTS (
      SELECT 1
      FROM public.schools s
      WHERE s.id = school_id AND s.status = 'active'
    )
  );
