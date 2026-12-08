import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');

const databaseUrl =
  process.env.DATABASE_URL ||
  'postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev';

if (/supabase\.co/i.test(databaseUrl) && process.env.ALLOW_REMOTE_SUPABASE_TEST !== 'true') {
  throw new Error('SAFETY BLOCK: Never run test assertions against remote Supabase.');
}

const SCHOOL_A = '11111111-1111-1111-1111-111111111111';
const USER_STU_1 = 'aaaaaaaa-0001-0001-0001-000000000007';
const USER_TEACH_2 = 'aaaaaaaa-0001-0001-0001-000000000006';
const USER_GUARD_1 = 'aaaaaaaa-0001-0001-0001-000000000010';
const USER_STU_B = 'bbbbbbbb-0002-0002-0002-000000000002';

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function runAs(client, role, userId, fn) {
  await client.query('BEGIN');
  try {
    if (role === 'anon') {
      await client.query('SET LOCAL ROLE anon');
      await client.query("SELECT set_config('request.jwt.claim.sub', '', true)");
    } else {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId]);
    }
    const res = await fn(client);
    await client.query('ROLLBACK');
    return res;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  }
}

async function main() {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    console.log('Running live PostgreSQL SMS 2.0 RLS & invariant verification...');

    // 1. Anonymous user sees ONLY published public notices & events
    await runAs(client, 'anon', null, async (c) => {
      const n = await c.query(`SELECT title, status, target_audience FROM public.notices`);
      assert(n.rows.every((r) => r.status === 'published' && r.target_audience === 'public'), 'anon saw non-public notice');
      const e = await c.query(`SELECT is_published FROM public.events`);
      assert(e.rows.every((r) => r.is_published === true), 'anon saw draft event');
      const s = await c.query(`SELECT count(*)::int AS cnt FROM public.students`).catch(() => ({ rows: [{ cnt: 0 }] }));
      assert(Number(s.rows[0]?.cnt ?? 0) === 0, 'anon read students!');
    });
    console.log('  PASS: Anon isolation (SEC-F08 / SEC-F11)');

    // 2. School B student sees ZERO School A students (AUTH-09)
    await runAs(client, 'authenticated', USER_STU_B, async (c) => {
      const stu = await c.query(`SELECT school_id, admission_number FROM public.students`);
      assert(stu.rows.length === 1 && stu.rows[0].admission_number === 'ADM-B-001', 'School B student cross-tenant leak');
      assert(stu.rows.every((r) => r.school_id !== SCHOOL_A), 'School A leaked into School B query');
    });
    console.log('  PASS: Cross-school tenant isolation (AUTH-09)');

    // 3. Student 1 sees ONLY published exam marks, NEVER draft marks (EXAM-02 / SEC-F05)
    await runAs(client, 'authenticated', USER_STU_1, async (c) => {
      const marks = await c.query(`SELECT marks_obtained, submission_state FROM public.student_marks`);
      assert(marks.rows.length === 1 && marks.rows[0].submission_state === 'published', 'Student read draft exam marks');
    });
    console.log('  PASS: Draft exam marks hidden via RLS (EXAM-02 / SEC-F05)');

    // 4. Student 1 cannot mark Guardian 1's notification as read (SEC-F01 IDOR)
    await runAs(client, 'authenticated', USER_STU_1, async (c) => {
      const upd = await c.query(
        `UPDATE public.notifications SET is_read = true WHERE user_id = $1 RETURNING id`,
        [USER_GUARD_1]
      );
      assert(upd.rowCount === 0, 'IDOR: Student updated Guardian notification');
    });
    console.log('  PASS: Notification IDOR blocked at RLS layer (SEC-F01)');

    // 5. Teacher 2 (assigned only to 6-A) cannot see Student 1 (7-A) or Student 3 (12-A) (AUTH-07)
    await runAs(client, 'authenticated', USER_TEACH_2, async (c) => {
      const stu = await c.query(`SELECT admission_number FROM public.students`);
      assert(
        stu.rows.length === 1 && stu.rows[0].admission_number === 'ADM-DEMO-002',
        `Teacher 2 overreach: saw ${JSON.stringify(stu.rows)}`
      );
    });
    console.log('  PASS: Teacher section scope enforced via RLS (AUTH-07 / ATT-03)');

    // 6. Guardian 1 sees strictly their two verified children (Aarav + Ananya), not Kabir or School B
    await runAs(client, 'authenticated', USER_GUARD_1, async (c) => {
      const stu = await c.query(`SELECT admission_number FROM public.students ORDER BY admission_number`);
      assert(
        stu.rows.length === 2 &&
          stu.rows[0].admission_number === 'ADM-DEMO-001' &&
          stu.rows[1].admission_number === 'ADM-DEMO-002',
        'Guardian scope mismatch'
      );
    });
    console.log('  PASS: Verified guardian child scope enforced (AUTH-08)');

    // 7. Sequence & unique default session check
    const r1 = await client.query(`SELECT public.app_next_sequence_number($1, 'receipt', 'TEST-RCPT-') AS v`, [SCHOOL_A]);
    const r2 = await client.query(`SELECT public.app_next_sequence_number($1, 'receipt', 'TEST-RCPT-') AS v`, [SCHOOL_A]);
    assert(r1.rows[0].v !== r2.rows[0].v, 'Sequence returned duplicate receipt number');
    console.log('  PASS: Atomic sequence generation verified');

    console.log('\nAll PostgreSQL SMS 2.0 security & integrity checks passed!');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Verification failed:', err.message);
  process.exit(1);
});
