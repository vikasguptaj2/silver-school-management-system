-- =============================================================================
-- STAGING / LOCAL POSTGRESQL ONLY: NOBYPASSRLS Runtime Role Rehearsal Plan
-- =============================================================================
-- WARNING:
--   1. Execute ONLY against a disposable local Docker Postgres or isolated staging DB.
--   2. NEVER apply directly over live/production before passing full E2E and
--      scripts/verify-school-lifecycle.mjs against the staging database.
--   3. Preserves strict RLS isolation on anon and authenticated (zero relaxation).
-- =============================================================================

-- Step 1: Create non-bypass runtime role (idempotent without embedding credentials)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sms_app_runtime') THEN
    -- Operator must assign strong password out-of-band before remote staging login:
    -- ALTER ROLE sms_app_runtime WITH PASSWORD '...';
    CREATE ROLE sms_app_runtime
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOBYPASSRLS
      NOREPLICATION;
  END IF;
END $$;

-- Step 2: Grant base schema + table DML privileges ONLY to sms_app_runtime
-- (Still subject to RLS because sms_app_runtime has NOBYPASSRLS!)
GRANT USAGE ON SCHEMA public, app_security TO sms_app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sms_app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sms_app_runtime;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sms_app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO sms_app_runtime;

-- Step 3: Allow withRlsTransaction() to execute SET LOCAL ROLE authenticated / anon
GRANT anon, authenticated TO sms_app_runtime;

-- Step 4: Allow server runtime role to execute privileged SECURITY DEFINER RPCs
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_security TO sms_app_runtime;
GRANT EXECUTE ON FUNCTION public.app_next_sequence_number(uuid, varchar, varchar) TO sms_app_runtime;
GRANT EXECUTE ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) TO sms_app_runtime;

-- =============================================================================
-- Step 5: Required Server Code + Policy Cutover Checklist Before Production
-- =============================================================================
-- Under NOBYPASSRLS, all 71 public tables enforce RLS for sms_app_runtime:
--   A. Pre-auth & session paths (auth.service.ts + pool.ts):
--      Move unauthenticated queries on rate_limit_buckets, idempotency_keys,
--      login_identifiers, profiles, schools, school_memberships, and user_sessions
--      into tightly scoped SECURITY DEFINER RPCs executable ONLY by sms_app_runtime
--      (REVOKE ALL FROM PUBLIC, anon, authenticated).
--   B. Public website & admission submission paths (media.service.ts + admissions.service.ts):
--      Keep public read queries scoped via SET LOCAL ROLE anon and wrap unauthenticated
--      admission_drafts / admission submission / contact_inquiries writes inside validated
--      SECURITY DEFINER RPCs or explicit TO sms_app_runtime server-role policies requiring
--      session GUC verification (e.g. current_setting('app.server_tx', true) = '1').
--   C. Scheduled Cron & Signed Webhook endpoints (cron/* & webhooks/razorpay):
--      Wrap job_runs, outbox_events claim/lease, payment_webhook_events ingest, and
--      reconcileStaleUpiPaymentsJob inside SECURITY DEFINER workers granted strictly to
--      sms_app_runtime.
--   D. Authenticated domain writes (withTransaction):
--      Propagate current_setting('app.actor_user_id', true) + SET LOCAL ROLE authenticated
--      with narrow server-role policies strictly TO sms_app_runtime (never anon/authenticated).
--
-- Do NOT weaken any anon or authenticated RLS policy during cutover.
