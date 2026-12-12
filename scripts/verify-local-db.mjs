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
const USER_ACC_A = 'aaaaaaaa-0001-0001-0001-000000000002';
const USER_EXAM_A = 'aaaaaaaa-0001-0001-0001-000000000003';
const USER_ADM_OFF_A = 'aaaaaaaa-0001-0001-0001-000000000004';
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

    // 8. Least-privilege domain separation via RLS (accountant, exam_officer, admission_officer)
    await runAs(client, 'authenticated', USER_ACC_A, async (c) => {
      const fees = await c.query(`SELECT count(*)::int AS cnt FROM public.student_fees`);
      assert(Number(fees.rows[0]?.cnt ?? 0) > 0, 'Accountant could not read student_fees');
      const stu = await c.query(`SELECT count(*)::int AS cnt FROM public.students`);
      const marks = await c.query(`SELECT count(*)::int AS cnt FROM public.student_marks`);
      const att = await c.query(`SELECT count(*)::int AS cnt FROM public.attendance`);
      const adm = await c.query(`SELECT count(*)::int AS cnt FROM public.admissions`);
      const logs = await c.query(`SELECT count(*)::int AS cnt FROM public.audit_logs`);
      assert(Number(stu.rows[0]?.cnt ?? 0) === 0, 'Accountant read students PII via RLS');
      assert(Number(marks.rows[0]?.cnt ?? 0) === 0, 'Accountant read exam marks via RLS');
      assert(Number(att.rows[0]?.cnt ?? 0) === 0, 'Accountant read attendance via RLS');
      assert(Number(adm.rows[0]?.cnt ?? 0) === 0, 'Accountant read admissions via RLS');
      assert(Number(logs.rows[0]?.cnt ?? 0) === 0, 'Accountant read audit logs via RLS');
    });

    await runAs(client, 'authenticated', USER_EXAM_A, async (c) => {
      const marks = await c.query(`SELECT count(*)::int AS cnt FROM public.student_marks`);
      assert(Number(marks.rows[0]?.cnt ?? 0) > 0, 'Exam officer could not read student_marks');
      const fees = await c.query(`SELECT count(*)::int AS cnt FROM public.student_fees`);
      const pay = await c.query(`SELECT count(*)::int AS cnt FROM public.fee_payments`);
      const adm = await c.query(`SELECT count(*)::int AS cnt FROM public.admissions`);
      const logs = await c.query(`SELECT count(*)::int AS cnt FROM public.audit_logs`);
      assert(Number(fees.rows[0]?.cnt ?? 0) === 0, 'Exam officer read student_fees via RLS');
      assert(Number(pay.rows[0]?.cnt ?? 0) === 0, 'Exam officer read fee_payments via RLS');
      assert(Number(adm.rows[0]?.cnt ?? 0) === 0, 'Exam officer read admissions via RLS');
      assert(Number(logs.rows[0]?.cnt ?? 0) === 0, 'Exam officer read audit logs via RLS');
    });

    await runAs(client, 'authenticated', USER_ADM_OFF_A, async (c) => {
      const stu = await c.query(`SELECT count(*)::int AS cnt FROM public.students`);
      assert(Number(stu.rows[0]?.cnt ?? 0) > 0, 'Admission officer could not read students');
      const fees = await c.query(`SELECT count(*)::int AS cnt FROM public.student_fees`);
      const pay = await c.query(`SELECT count(*)::int AS cnt FROM public.fee_payments`);
      const logs = await c.query(`SELECT count(*)::int AS cnt FROM public.audit_logs`);
      assert(Number(fees.rows[0]?.cnt ?? 0) === 0, 'Admission officer read student_fees via RLS');
      assert(Number(pay.rows[0]?.cnt ?? 0) === 0, 'Admission officer read fee_payments via RLS');
      assert(Number(logs.rows[0]?.cnt ?? 0) === 0, 'Admission officer read audit logs via RLS');
    });
    console.log('  PASS: Least-privilege separation for accountant, exam_officer, and admission_officer');

    // 9. Prevent direct authenticated client writes to user_sessions active_role or admin RPCs
    await runAs(client, 'authenticated', USER_STU_1, async (c) => {
      let writeBlocked = false;
      await c.query('SAVEPOINT sp_user_session_write');
      try {
        await c.query(`UPDATE public.user_sessions SET active_role = 'owner' WHERE user_id = $1`, [USER_STU_1]);
      } catch {
        writeBlocked = true;
      } finally {
        await c.query('ROLLBACK TO SAVEPOINT sp_user_session_write');
      }
      assert(writeBlocked, 'Authenticated user was able to UPDATE public.user_sessions');

      let rpcBlocked = false;
      await c.query('SAVEPOINT sp_rpc_exec');
      try {
        await c.query(
          `SELECT public.app_activate_academic_session($1, $2, $3)`,
          [SCHOOL_A, '11111111-1111-4111-8111-111111111111', USER_STU_1]
        );
      } catch {
        rpcBlocked = true;
      } finally {
        await c.query('ROLLBACK TO SAVEPOINT sp_rpc_exec');
      }
      assert(rpcBlocked, 'Authenticated user was able to invoke app_activate_academic_session');
    });
    console.log('  PASS: Direct authenticated mutation of user_sessions and admin RPC blocked');

    // 10. Multi-Year Lifecycle Constraints & Rollover RPC verification (rolled back non-destructively)
    await client.query('BEGIN');
    try {
      const archRes = await client.query(
        `INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
         VALUES ($1, '2017-18', '2017-04-01', '2018-03-31', 'archived', false)
         RETURNING id`,
        [SCHOOL_A]
      );
      let archBlocked = false;
      await client.query('SAVEPOINT sp_arch_activate');
      try {
        await client.query(
          `SELECT public.app_activate_academic_session($1, $2, $3)`,
          [SCHOOL_A, archRes.rows[0].id, 'aaaaaaaa-0001-0001-0001-000000000001']
        );
      } catch (err) {
        archBlocked = /ARCHIVED_SESSION_CANNOT_BE_ACTIVATED/.test(err.message);
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT sp_arch_activate');
      }
      assert(archBlocked, 'Archived session reactivation was not blocked');

      const activeEnrRes = await client.query(
        `SELECT se.id, se.student_id, se.academic_session_id, co.class_id, co.stream_id
         FROM public.student_enrollments se
         JOIN public.class_offerings co ON co.id = se.class_offering_id
         WHERE se.school_id = $1 AND se.status = 'active'
         LIMIT 1`,
        [SCHOOL_A]
      );
      if (activeEnrRes.rows[0]) {
        const oldEnr = activeEnrRes.rows[0];
        const futSess = await client.query(
          `INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
           VALUES ($1, '2098-99', '2098-04-01', '2099-03-31', 'draft', false)
           RETURNING id`,
          [SCHOOL_A]
        );
        const futOff = await client.query(
          `INSERT INTO public.class_offerings (school_id, academic_session_id, class_id, stream_id, status)
           VALUES ($1, $2, $3, $4, 'active')
           RETURNING id`,
          [SCHOOL_A, futSess.rows[0].id, oldEnr.class_id, oldEnr.stream_id]
        );
        const futSec = await client.query(
          `INSERT INTO public.sections (school_id, class_offering_id, name, capacity, status)
           VALUES ($1, $2, 'A', 40, 'active')
           RETURNING id`,
          [SCHOOL_A, futOff.rows[0].id]
        );
        const prepEnr = await client.query(
          `INSERT INTO public.student_enrollments (
             school_id, student_id, academic_session_id, class_offering_id, section_id, status, entry_type, previous_enrollment_id
           ) VALUES ($1, $2, $3, $4, $5, 'prepared', 'promotion', $6)
           RETURNING id`,
          [SCHOOL_A, oldEnr.student_id, futSess.rows[0].id, futOff.rows[0].id, futSec.rows[0].id, oldEnr.id]
        );

        await client.query(
          `SELECT public.app_activate_academic_session($1, $2, $3)`,
          [SCHOOL_A, futSess.rows[0].id, 'aaaaaaaa-0001-0001-0001-000000000001']
        );

        const statuses = await client.query(
          `SELECT
             (SELECT status FROM public.student_enrollments WHERE id = $1) AS old_enr_status,
             (SELECT status FROM public.student_enrollments WHERE id = $2) AS prep_enr_status,
             (SELECT status FROM public.academic_sessions WHERE id = $3) AS old_sess_status,
             (SELECT settings_json->>'academicSession' FROM public.school_settings WHERE school_id = $4) AS settings_sess`,
          [oldEnr.id, prepEnr.rows[0].id, oldEnr.academic_session_id, SCHOOL_A]
        );
        const row = statuses.rows[0];
        assert(row.old_enr_status === 'completed', `Expected old enrollment completed, got ${row.old_enr_status}`);
        assert(row.prep_enr_status === 'active', `Expected prepared enrollment active, got ${row.prep_enr_status}`);
        assert(row.old_sess_status === 'closing', `Expected old session closing, got ${row.old_sess_status}`);
        assert(row.settings_sess === '2098-99', `Expected settings academicSession synced to 2098-99, got ${row.settings_sess}`);
      }
      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
    console.log('  PASS: Multi-year lifecycle rollover RPC & archived-session lock verified');

    // 13. Document management tables RLS and anon isolation (Migration 202612130001)
    const rlsRes = await client.query(
      `SELECT relname, relrowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname IN (
           'document_requirements', 'admission_drafts',
           'admission_document_versions', 'student_documents'
         )`
    );
    assert(rlsRes.rows.length === 4, 'Document management tables missing from schema');
    assert(rlsRes.rows.every((r) => r.relrowsecurity === true), 'RLS not enabled on all document management tables');

    await runAs(client, 'anon', null, async (c) => {
      const draftsErr = await c.query(`SELECT id FROM public.admission_drafts`).catch(() => ({ rows: [] }));
      assert(draftsErr.rows.length === 0, 'Anon read admission_drafts!');
      const vaultErr = await c.query(`SELECT id FROM public.student_documents`).catch(() => ({ rows: [] }));
      assert(vaultErr.rows.length === 0, 'Anon read student_documents!');
    });
    console.log('  PASS: Document management RLS & draft/vault anon isolation verified');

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
