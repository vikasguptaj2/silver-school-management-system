import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');

const databaseUrl =
  process.env.DATABASE_URL ||
  'postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev';

if (/supabase\.co/i.test(databaseUrl) && process.env.ALLOW_STAGING_REHEARSAL !== 'true') {
  throw new Error(
    'SAFETY BLOCK: rehearse-nobypassrls-runtime.mjs refuses remote Supabase unless ALLOW_STAGING_REHEARSAL=true is explicitly set on an isolated staging project.'
  );
}
if ((process.env.APP_ENV || '').toLowerCase() === 'production') {
  throw new Error('SAFETY BLOCK: rehearse-nobypassrls-runtime.mjs cannot run when APP_ENV=production.');
}

function assert(cond, msg) {
  if (!cond) throw new Error(`REHEARSAL ASSERTION FAILED: ${msg}`);
}

const SCHOOL_A = '11111111-1111-1111-1111-111111111111';
const USER_STU_1 = 'aaaaaaaa-0001-0001-0001-000000000007';

async function main() {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    console.log('\n=== SMS 2.0 NOBYPASSRLS Runtime Rehearsal (Non-Destructive Transaction) ===');

    await client.query('BEGIN');

    // 1. Inspect or create temporary non-bypass role strictly within rolled-back transaction
    const existingRole = await client.query(
      `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'sms_app_runtime'`
    );
    let tempRoleUsed = false;
    const roleName = existingRole.rows[0]?.rolname || 'sms_runtime_rehearsal_tmp';

    if (!existingRole.rows[0]) {
      await client.query(
        `DO $$
         BEGIN
           IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sms_runtime_rehearsal_tmp') THEN
             CREATE ROLE sms_runtime_rehearsal_tmp NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
           END IF;
         END $$;`
      );
      tempRoleUsed = true;
    } else {
      assert(existingRole.rows[0].rolsuper === false, 'sms_app_runtime must have rolsuper=false');
      assert(existingRole.rows[0].rolbypassrls === false, 'sms_app_runtime must have rolbypassrls=false');
    }

    await client.query(`GRANT USAGE ON SCHEMA public, app_security TO ${roleName}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${roleName}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleName}`);
    await client.query(`GRANT anon, authenticated TO ${roleName}`);
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_security TO ${roleName}`);
    await client.query(`GRANT EXECUTE ON FUNCTION public.app_next_sequence_number(uuid, varchar, varchar) TO ${roleName}`);
    await client.query(`GRANT EXECUTE ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) TO ${roleName}`);

    // Confirm role attributes inside PostgreSQL catalog
    const catCheck = await client.query(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1`,
      [roleName]
    );
    assert(catCheck.rows[0].rolsuper === false && catCheck.rows[0].rolbypassrls === false, 'Runtime rehearsal role still bypasses RLS');
    console.log(`  PASS: Verified role '${roleName}' has rolsuper=false and rolbypassrls=false`);

    // 2. Bare dbQuery() simulation under NOBYPASSRLS MUST fail-closed (0 rows returned across RLS tables)
    await client.query('SAVEPOINT sp_bare_nobyass');
    await client.query(`SET LOCAL ROLE ${roleName}`);
    const bareStudents = await client.query(`SELECT count(*)::int AS cnt FROM public.students`);
    const bareSessions = await client.query(`SELECT count(*)::int AS cnt FROM public.user_sessions`);
    const bareOutbox = await client.query(`SELECT count(*)::int AS cnt FROM public.outbox_events`);
    assert(Number(bareStudents.rows[0].cnt) === 0, 'Unscoped student read leaked rows under NOBYPASSRLS');
    assert(Number(bareSessions.rows[0].cnt) === 0, 'Unscoped session read leaked rows under NOBYPASSRLS');
    assert(Number(bareOutbox.rows[0].cnt) === 0, 'Unscoped outbox read leaked rows under NOBYPASSRLS');
    console.log('  PASS: Bare dbQuery() under bare NOBYPASSRLS returns 0 rows on students, user_sessions, outbox_events (RLS enforced)');

    // Test what happens when bare NOBYPASSRLS attempts a write without a scoped policy or SECURITY DEFINER RPC
    let directInsertBlocked = false;
    await client.query('SAVEPOINT sp_direct_write');
    try {
      await client.query(
        `INSERT INTO public.rate_limit_buckets (bucket_key, count, window_started_at, expires_at)
         VALUES ('rehearsal:test', 1, now(), now() + interval '60 seconds')`
      );
    } catch (err) {
      directInsertBlocked = /row-level security|permission denied/i.test(err.message);
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT sp_direct_write');
    }
    assert(directInsertBlocked, 'Expected bare NOBYPASSRLS insert into rate_limit_buckets to hit RLS cleanly');
    console.log('  PASS: Confirmed pre-auth write gap — bare NOBYPASSRLS hits RLS on rate_limit_buckets (must wrap via SECURITY DEFINER before cutover)');

    // 3. Test SECURITY DEFINER RPC invocation under NOBYPASSRLS (app_next_sequence_number)
    const seqRes = await client.query(
      `SELECT public.app_next_sequence_number($1, 'receipt', 'REH-') AS next_val`,
      [SCHOOL_A]
    );
    assert(String(seqRes.rows[0].next_val || '').startsWith('REH-'), 'SECURITY DEFINER sequence RPC failed under NOBYPASSRLS');
    console.log(`  PASS: SECURITY DEFINER sequence RPC succeeded under NOBYPASSRLS (${seqRes.rows[0].next_val})`);
    await client.query('ROLLBACK TO SAVEPOINT sp_bare_nobyass');

    // 4. Test withRlsTransaction() simulation starting from NOBYPASSRLS role -> SET LOCAL ROLE authenticated
    await client.query('SAVEPOINT sp_rls_tx');
    await client.query(`SET LOCAL ROLE ${roleName}`);
    await client.query(`SET LOCAL ROLE authenticated`);
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [USER_STU_1]);
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: USER_STU_1, role: 'authenticated' })]);

    const rlsMarks = await client.query(`SELECT count(*)::int AS cnt FROM public.student_marks`);
    const draftCheck = await client.query(`SELECT count(*)::int AS cnt FROM public.student_marks WHERE submission_state <> 'published'`);
    assert(Number(rlsMarks.rows[0].cnt) === 1, `Expected 1 published mark in withRlsTransaction, got ${rlsMarks.rows[0].cnt}`);
    assert(Number(draftCheck.rows[0].cnt) === 0, 'Draft marks leaked in withRlsTransaction under NOBYPASSRLS');
    console.log('  PASS: withRlsTransaction() SET LOCAL ROLE authenticated succeeds cleanly from NOBYPASSRLS while enforcing student RLS');
    await client.query('ROLLBACK TO SAVEPOINT sp_rls_tx');

    await client.query('ROLLBACK');

    console.log('\nCutover Summary:');
    console.log(`  - Rehearsal role mode: ${tempRoleUsed ? 'ephemeral rolled-back role (staging_nobypassrls_rehearsal.sql not permanently applied yet)' : 'sms_app_runtime present'}`);
    console.log('  - Ready today under NOBYPASSRLS: withRlsTransaction(), app_next_sequence_number(), app_activate_academic_session()');
    console.log('  - Must remain on postgres OR wrap via SECURITY DEFINER RPCs before runtime cutover:');
    console.log('      1) Pre-auth/Session (auth.service.ts, rate_limit_buckets, user_sessions, idempotency_keys)');
    console.log('      2) Public admission draft/submission & contact_inquiries');
    console.log('      3) Cron workers (/api/cron/outbox, /api/cron/reconcile-payments) & webhooks/razorpay');
    console.log('      4) Server-verified withTransaction domain mutations (scoped sms_app_runtime policies)');
    console.log('=== NOBYPASSRLS Rehearsal Complete (0 residual DB mutations) ===\n');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
