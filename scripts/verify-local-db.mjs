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

        // Also stage a draft rollover graduation for a second active student to verify Migration 012 finalization
        const gradEnrRes = await client.query(
          `SELECT id, student_id, class_offering_id, section_id, status
           FROM public.student_enrollments
           WHERE school_id = $1 AND status = 'active' AND student_id <> $2
           LIMIT 1`,
          [SCHOOL_A, oldEnr.student_id]
        );
        const gradEnr = gradEnrRes.rows[0] ?? null;
        if (gradEnr) {
          await client.query(
            `INSERT INTO public.enrollment_events (
               school_id, enrollment_id, event_type, effective_date,
               from_offering_id, from_section_id, from_status, to_status, reason, actor_id
             ) VALUES ($1, $2, 'prepared', '2098-04-01'::date, $3, $4, $5, 'graduated_prepared', 'Scheduled rollover graduation check', $6)`,
            [
              SCHOOL_A,
              gradEnr.id,
              gradEnr.class_offering_id,
              gradEnr.section_id,
              gradEnr.status,
              'aaaaaaaa-0001-0001-0001-000000000001',
            ]
          );
        }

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

        if (gradEnr) {
          const gradCheck = await client.query(
            `SELECT
               (SELECT status FROM public.student_enrollments WHERE id = $1) AS enr_status,
               (SELECT identity_status FROM public.students WHERE id = $2) AS stu_status,
               (SELECT count(*)::int FROM public.enrollment_events WHERE enrollment_id = $1 AND event_type = 'graduated') AS grad_events`,
            [gradEnr.id, gradEnr.student_id]
          );
          const gRow = gradCheck.rows[0];
          assert(gRow.enr_status === 'graduated', `Expected scheduled rollover enrollment graduated, got ${gRow.enr_status}`);
          assert(gRow.stu_status === 'graduated', `Expected scheduled rollover student graduated, got ${gRow.stu_status}`);
          assert(Number(gRow.grad_events) === 1, `Expected 1 graduated event after rollover, got ${gRow.grad_events}`);
        }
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

    // 14. Database-backed ERP-001 regression (multi-allocation sum, missing receipt, session & school isolation)
    await client.query('BEGIN');
    try {
      const sessDefault = await client.query(
        `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
        [SCHOOL_A]
      );
      const enrRes = await client.query(
        `SELECT se.id, se.student_id, se.academic_session_id, se.class_offering_id, se.section_id,
                co.class_id, co.stream_id
         FROM public.student_enrollments se
         JOIN public.class_offerings co ON co.id = se.class_offering_id
         WHERE se.school_id = $1 AND se.status = 'active'
         LIMIT 1`,
        [SCHOOL_A]
      );
      if (sessDefault.rows[0] && enrRes.rows[0]) {
        const activeSess = sessDefault.rows[0];
        const enr = enrRes.rows[0];

        const pastSessRes = await client.query(
          `INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
           VALUES ($1, '2018-19', '2018-04-01', '2019-03-31', 'archived', false)
           RETURNING id`,
          [SCHOOL_A]
        );
        const pastSessId = pastSessRes.rows[0].id;
        const pastOffRes = await client.query(
          `INSERT INTO public.class_offerings (school_id, academic_session_id, class_id, stream_id, status)
           VALUES ($1, $2, $3, $4, 'active')
           RETURNING id`,
          [SCHOOL_A, pastSessId, enr.class_id, enr.stream_id]
        );
        const pastSecRes = await client.query(
          `INSERT INTO public.sections (school_id, class_offering_id, name, capacity, status)
           VALUES ($1, $2, 'A', 40, 'active')
           RETURNING id`,
          [SCHOOL_A, pastOffRes.rows[0].id]
        );
        const pastEnrRes = await client.query(
          `INSERT INTO public.student_enrollments (
             school_id, student_id, academic_session_id, class_offering_id, section_id, status, entry_type
           ) VALUES ($1, $2, $3, $4, $5, 'completed', 'new_admission')
           RETURNING id`,
          [SCHOOL_A, enr.student_id, pastSessId, pastOffRes.rows[0].id, pastSecRes.rows[0].id]
        );
        const pastEnrId = pastEnrRes.rows[0].id;

        const catRes = await client.query(
          `INSERT INTO public.fee_categories (school_id, code, name, is_active)
           VALUES ($1, 'ERP001TEST', 'ERP001 Regression Category', true)
           ON CONFLICT (school_id, code) DO UPDATE SET name = EXCLUDED.name
           RETURNING id`,
          [SCHOOL_A]
        );
        const feeCatId = catRes.rows[0].id;

        const sf1 = await client.query(
          `INSERT INTO public.student_fees (
             school_id, student_id, enrollment_id, academic_session_id, fee_category_id,
             period_key, month_label, description_snapshot, amount_paise, paid_paise, due_date, status
           ) VALUES ($1, $2, $3, $4, $5, '2099-04', 'April', 'Test Charge A', 50000, 50000, '2099-04-10'::date, 'paid')
           RETURNING id`,
          [SCHOOL_A, enr.student_id, enr.id, activeSess.id, feeCatId]
        );
        const sf2 = await client.query(
          `INSERT INTO public.student_fees (
             school_id, student_id, enrollment_id, academic_session_id, fee_category_id,
             period_key, month_label, description_snapshot, amount_paise, paid_paise, due_date, status
           ) VALUES ($1, $2, $3, $4, $5, '2099-05', 'May', 'Test Charge B', 25000, 25000, '2099-05-10'::date, 'paid')
           RETURNING id`,
          [SCHOOL_A, enr.student_id, enr.id, activeSess.id, feeCatId]
        );
        const sfMissingRcpt = await client.query(
          `INSERT INTO public.student_fees (
             school_id, student_id, enrollment_id, academic_session_id, fee_category_id,
             period_key, month_label, description_snapshot, amount_paise, paid_paise, due_date, status
           ) VALUES ($1, $2, $3, $4, $5, '2099-06', 'June', 'Test Charge C', 10000, 10000, '2099-06-10'::date, 'paid')
           RETURNING id`,
          [SCHOOL_A, enr.student_id, enr.id, activeSess.id, feeCatId]
        );
        const sfPast = await client.query(
          `INSERT INTO public.student_fees (
             school_id, student_id, enrollment_id, academic_session_id, fee_category_id,
             period_key, month_label, description_snapshot, amount_paise, paid_paise, due_date, status
           ) VALUES ($1, $2, $3, $4, $5, '2018-04', 'April', 'Past Session Charge', 40000, 40000, '2018-04-10'::date, 'paid')
           RETURNING id`,
          [SCHOOL_A, enr.student_id, pastEnrId, pastSessId, feeCatId]
        );

        const p1 = await client.query(
          `INSERT INTO public.fee_payments (
             school_id, student_id, method, environment, amount_paise, status, collection_date, posted_at, idempotency_key
           ) VALUES ($1, $2, 'cash', 'test', 75000, 'posted', CURRENT_DATE, now() + interval '10 minutes', 'erp001-p1')
           RETURNING id`,
          [SCHOOL_A, enr.student_id]
        );
        const p2NoRcpt = await client.query(
          `INSERT INTO public.fee_payments (
             school_id, student_id, method, environment, amount_paise, status, collection_date, posted_at, idempotency_key
           ) VALUES ($1, $2, 'upi', 'test', 10000, 'posted', CURRENT_DATE, now() + interval '9 minutes', 'erp001-p2')
           RETURNING id`,
          [SCHOOL_A, enr.student_id]
        );
        const pPast = await client.query(
          `INSERT INTO public.fee_payments (
             school_id, student_id, method, environment, amount_paise, status, collection_date, posted_at, idempotency_key
           ) VALUES ($1, $2, 'cash', 'test', 40000, 'posted', CURRENT_DATE, now() + interval '11 minutes', 'erp001-past')
           RETURNING id`,
          [SCHOOL_A, enr.student_id]
        );

        // Two allocations under single payment p1 -> must sum cleanly into ONE row!
        await client.query(
          `INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise)
           VALUES ($1, $2, $3, 50000), ($1, $2, $4, 25000)`,
          [SCHOOL_A, p1.rows[0].id, sf1.rows[0].id, sf2.rows[0].id]
        );
        await client.query(
          `INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise)
           VALUES ($1, $2, $3, 10000), ($1, $4, $5, 40000)`,
          [SCHOOL_A, p2NoRcpt.rows[0].id, sfMissingRcpt.rows[0].id, pPast.rows[0].id, sfPast.rows[0].id]
        );
        await client.query(
          `INSERT INTO public.receipts (school_id, payment_id, receipt_number, snapshot_json)
           VALUES ($1, $2, 'RCP-ERP001-REG', '{}'::jsonb)`,
          [SCHOOL_A, p1.rows[0].id]
        );

        const dashPayQuery = `
          SELECT fp.id,
                 MAX(r.receipt_number) AS receipt_number,
                 COALESCE(SUM(pa.amount_paise), 0)::text AS allocated_paise,
                 fp.method,
                 fp.posted_at
          FROM public.fee_payments fp
          JOIN public.payment_allocations pa
            ON pa.payment_id = fp.id
           AND pa.school_id = fp.school_id
          JOIN public.student_fees sf
            ON sf.id = pa.student_fee_id
           AND sf.school_id = pa.school_id
          LEFT JOIN public.receipts r
            ON r.payment_id = fp.id
           AND r.school_id = fp.school_id
          WHERE fp.school_id = $1
            AND fp.status = 'posted'
            AND sf.academic_session_id = $2
          GROUP BY fp.id, fp.method, fp.posted_at
          ORDER BY fp.posted_at DESC, fp.id DESC
          LIMIT 3`;

        const resCurr = await client.query(dashPayQuery, [SCHOOL_A, activeSess.id]);
        const rowP1 = resCurr.rows.find((r) => r.id === p1.rows[0].id);
        const rowP2 = resCurr.rows.find((r) => r.id === p2NoRcpt.rows[0].id);
        const rowPast = resCurr.rows.find((r) => r.id === pPast.rows[0].id);

        assert(Boolean(rowP1) && rowP1.allocated_paise === '75000' && rowP1.receipt_number === 'RCP-ERP001-REG',
          `Multi-allocation dashboard row mismatch: ${JSON.stringify(rowP1)}`);
        assert(Boolean(rowP2) && rowP2.receipt_number === null && rowP2.allocated_paise === '10000',
          `Missing-receipt dashboard row mismatch: ${JSON.stringify(rowP2)}`);
        assert(!rowPast, 'Past-session payment leaked into active-session dashboard activity');

        // Past-session query must isolate pPast cleanly & other school must see nothing
        const resPast = await client.query(dashPayQuery, [SCHOOL_A, pastSessId]);
        assert(resPast.rows.length === 1 && resPast.rows[0].id === pPast.rows[0].id, 'Historical session payment missing');
        const resSchoolB = await client.query(dashPayQuery, ['22222222-2222-2222-2222-222222222222', activeSess.id]);
        assert(!resSchoolB.rows.some((r) => r.id === p1.rows[0].id), 'Cross-school leak in dashboard SQL');
      }

      // 15. Database-backed ERP-002 regression (referenced media protected & deletion claim isolation)
      const orphanRes = await client.query(
        `INSERT INTO public.media_assets (
           school_id, purpose, delivery_mode, public_id, resource_type, format, bytes, status, created_at
         ) VALUES
           ($1, 'homework_attachment', 'authenticated', 'test/erp002-orphan', 'raw', 'pdf', 1024, 'pending', now() - interval '72 hours'),
           ($1, 'notice_attachment', 'public', 'test/erp002-noticed', 'image', 'png', 1024, 'verified', now() - interval '72 hours'),
           ($1, 'homework_attachment', 'authenticated', 'test/erp002-claimed', 'raw', 'pdf', 1024, 'quarantined', now() - interval '72 hours')
         RETURNING id, public_id`,
        [SCHOOL_A]
      );
      const idOrphan = orphanRes.rows.find((r) => r.public_id === 'test/erp002-orphan').id;
      const idNoticed = orphanRes.rows.find((r) => r.public_id === 'test/erp002-noticed').id;
      const idClaimed = orphanRes.rows.find((r) => r.public_id === 'test/erp002-claimed').id;

      await client.query(
        `UPDATE public.media_assets
         SET metadata = jsonb_build_object('deletionClaim', jsonb_build_object('status', 'claimed', 'claimedAt', now()::text))
         WHERE id = $1`,
        [idClaimed]
      );
      await client.query(
        `INSERT INTO public.notices (
           school_id, title, content, category, target_audience, status, attachment_asset_id
         ) VALUES ($1, 'ERP002 Ref Notice', 'Protected asset test', 'General', 'public', 'published', $2)`,
        [SCHOOL_A, idNoticed]
      );

      const candRes = await client.query(
        `SELECT ma.id
         FROM public.media_assets ma
         WHERE ma.school_id = $1
           AND ma.id = ANY($2::uuid[])
           AND (
             (ma.status IN ('pending', 'verified') AND ma.created_at < now() - interval '24 hours')
             OR (
               ma.status = 'quarantined'
               AND (
                 NOT (ma.metadata ? 'deletionClaim')
                 OR (ma.metadata->'deletionClaim'->>'status' = 'failed_retryable')
                 OR (
                   NULLIF(ma.metadata->'deletionClaim'->>'claimedAt', '') IS NOT NULL
                   AND (ma.metadata->'deletionClaim'->>'claimedAt')::timestamptz < now() - interval '15 minutes'
                 )
               )
             )
           )
           AND NOT EXISTS (SELECT 1 FROM public.notices n WHERE n.attachment_asset_id = ma.id)
         FOR UPDATE OF ma SKIP LOCKED`,
        [SCHOOL_A, [idOrphan, idNoticed, idClaimed]]
      );
      const eligibleIds = candRes.rows.map((r) => r.id);
      assert(eligibleIds.includes(idOrphan), 'Expired unreferenced orphan was not matched');
      assert(!eligibleIds.includes(idNoticed), 'Actively referenced notice asset was matched as orphan');
      assert(!eligibleIds.includes(idClaimed), 'Actively claimed asset was double-claimed');

      await client.query('ROLLBACK');
      console.log('  PASS: DB-backed ERP-001 dashboard & ERP-002 media orphan protection verified');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }

    // 16. RC-003 Data API write lockdown, temporary-password RLS block, and anon isolation
    await runAs(client, 'anon', null, async (c) => {
      const cls = await c.query(`SELECT count(*)::int AS cnt FROM public.classes WHERE status = 'active'`);
      assert(Number(cls.rows[0]?.cnt ?? 0) >= 0, 'anon read on classes failed');
      const reqs = await c.query(`SELECT count(*)::int AS cnt FROM public.document_requirements WHERE is_active = true`);
      assert(Number(reqs.rows[0]?.cnt ?? 0) >= 0, 'anon read on document_requirements failed');

      let fnBlocked = false;
      await c.query('SAVEPOINT sp_anon_secdef');
      try {
        await c.query(`SELECT app_security.is_school_admin($1)`, [SCHOOL_A]);
      } catch {
        fnBlocked = true;
      } finally {
        await c.query('ROLLBACK TO SAVEPOINT sp_anon_secdef');
      }
      assert(fnBlocked, 'anon could execute app_security.is_school_admin');
    });

    await runAs(client, 'authenticated', USER_STU_1, async (c) => {
      const blockedTables = [
        `INSERT INTO public.student_marks (school_id, exam_subject_id, enrollment_id, marks_obtained, assessment_status, submission_state) VALUES ($1, $2, $3, 99, 'present', 'published')`,
        `UPDATE public.homework_submissions SET status = 'reviewed', teacher_feedback = 'spoof' WHERE school_id = $1`,
        `UPDATE public.admissions SET status = 'approved' WHERE school_id = $1`,
        `DELETE FROM public.user_sessions WHERE user_id = $2`,
        `UPDATE public.notifications SET title = 'spoof' WHERE user_id = $2`,
      ];
      for (let idx = 0; idx < blockedTables.length; idx++) {
        const sp = `sp_rc003_w_${idx}`;
        let blocked = false;
        await c.query(`SAVEPOINT ${sp}`);
        try {
          const sql = blockedTables[idx];
          const params =
            idx === 0
              ? [SCHOOL_A, 'e2000001-0000-0000-0000-000000000001', 'b4000001-0000-0000-0000-000000000002']
              : idx >= 3
                ? [SCHOOL_A, USER_STU_1]
                : [SCHOOL_A];
          await c.query(sql, params);
        } catch {
          blocked = true;
        } finally {
          await c.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        }
        assert(blocked, `Direct Data API write succeeded unexpectedly for check #${idx + 1}`);
      }
    });

    // Temporary-password user (must_change_password = true) must receive 0 protected rows via RLS
    await client.query('BEGIN');
    try {
      await client.query(`UPDATE public.profiles SET must_change_password = true WHERE id = $1`, [USER_STU_1]);
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [USER_STU_1]);
      const hiddenStu = await client.query(`SELECT id FROM public.students WHERE id = 'b2000001-0000-0000-0000-000000000001'`);
      assert(hiddenStu.rowCount === 0, 'User with must_change_password=true accessed student record via RLS');
      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }

    // 17. TASK 07 Security Boundary Audit: self-read policies & job_runs block temp-password/suspended profiles, anon media_assets scope
    await client.query('BEGIN');
    try {
      await client.query(`UPDATE public.profiles SET must_change_password = true WHERE id = $1`, [USER_GUARD_1]);
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [USER_GUARD_1]);
      const hiddenGuard = await client.query(`SELECT id FROM public.guardians`);
      const hiddenLinks = await client.query(`SELECT id FROM public.student_guardians`);
      const hiddenIntents = await client.query(`SELECT id FROM public.payment_intents`);
      assert(hiddenGuard.rowCount === 0, 'Guardian with must_change_password=true read guardians row via RLS');
      assert(hiddenLinks.rowCount === 0, 'Guardian with must_change_password=true read student_guardians via RLS');
      assert(hiddenIntents.rowCount === 0, 'User with must_change_password=true read payment_intents via RLS');
      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }

    await client.query('BEGIN');
    try {
      await client.query(`UPDATE public.profiles SET must_change_password = true WHERE id = $1`, [USER_TEACH_2]);
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [USER_TEACH_2]);
      const hiddenTeacher = await client.query(`SELECT id FROM public.teachers`);
      const hiddenAllocs = await client.query(`SELECT id FROM public.teacher_allocations`);
      assert(hiddenTeacher.rowCount === 0, 'Teacher with must_change_password=true read teachers row via RLS');
      assert(hiddenAllocs.rowCount === 0, 'Teacher with must_change_password=true read allocations via RLS');
      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }

    await client.query('BEGIN');
    try {
      await client.query(`UPDATE public.profiles SET status = 'suspended' WHERE id = $1`, [USER_ACC_A]);
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [USER_ACC_A]);
      const hiddenJobs = await client.query(`SELECT id FROM public.job_runs`);
      assert(hiddenJobs.rowCount === 0, 'Suspended profile read job_runs via RLS');
      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }

    await runAs(client, 'anon', null, async (c) => {
      const privMedia = await c.query(
        `SELECT id, purpose FROM public.media_assets WHERE purpose NOT IN ('public_website', 'gallery_image', 'notice_attachment', 'event_cover')`
      );
      assert(privMedia.rowCount === 0, 'anon read non-public-surface media_assets row');
    });
    console.log('  PASS: RC-003 Data API write lockdown, self-read/job_runs temp-password/suspended & anon media boundary verified');

    // 18. Migration 011 composite FK & Razorpay DB constraints verification (PostgreSQL backed)
    await client.query('BEGIN');
    try {
      const stuRow = await client.query(`SELECT id FROM public.students WHERE school_id = $1 LIMIT 1`, [SCHOOL_A]);
      assert(stuRow.rowCount === 1, 'Missing seed student for payment DB constraint checks');
      const stuId = stuRow.rows[0].id;

      const livePayRes = await client.query(
        `INSERT INTO public.fee_payments (
           school_id, student_id, method, environment, amount_paise, status, provider_payment_id, idempotency_key
         ) VALUES ($1, $2, 'upi', 'live', 50000, 'posted', 'pay_db_inv_live_1', 'db-inv-live-1')
         RETURNING id`,
        [SCHOOL_A, stuId]
      );
      const livePayId = livePayRes.rows[0].id;

      // Cross-environment refund (test refund on live payment) MUST fail at DB level via refunds_payment_env_fk
      let blockedCrossEnvRefund = false;
      await client.query('SAVEPOINT sp_mig011_fk');
      try {
        await client.query(
          `INSERT INTO public.refunds (
             school_id, payment_id, method, environment, amount_paise, reason, status, idempotency_key
           ) VALUES ($1, $2, 'upi', 'test', 20000, 'Env mismatch check', 'pending', 'db-inv-ref-mismatch')`,
          [SCHOOL_A, livePayId]
        );
      } catch {
        blockedCrossEnvRefund = true;
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT sp_mig011_fk');
      }
      assert(blockedCrossEnvRefund, 'Migration 011 FK failed to block test refund on live payment');

      // Duplicate provider_payment_id in same environment MUST fail via fee_payments_provider_id_unique_idx
      let blockedDupProvPay = false;
      await client.query('SAVEPOINT sp_dup_prov_pay');
      try {
        await client.query(
          `INSERT INTO public.fee_payments (
             school_id, student_id, method, environment, amount_paise, status, provider_payment_id, idempotency_key
           ) VALUES ($1, $2, 'upi', 'live', 50000, 'posted', 'pay_db_inv_live_1', 'db-inv-live-dup')`,
          [SCHOOL_A, stuId]
        );
      } catch {
        blockedDupProvPay = true;
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT sp_dup_prov_pay');
      }
      assert(blockedDupProvPay, 'fee_payments_provider_id_unique_idx failed to block duplicate live provider payment');

      // Duplicate provider_refund_id in same environment MUST fail via uq_refunds_provider_refund_env
      await client.query(
        `INSERT INTO public.refunds (
           school_id, payment_id, method, environment, amount_paise, reason, status, provider_refund_id, idempotency_key
         ) VALUES ($1, $2, 'upi', 'live', 20000, 'Valid refund #1', 'pending', 'rfnd_db_inv_unique', 'db-inv-ref-1')`,
        [SCHOOL_A, livePayId]
      );
      let blockedDupProvRef = false;
      await client.query('SAVEPOINT sp_dup_prov_ref');
      try {
        await client.query(
          `INSERT INTO public.refunds (
             school_id, payment_id, method, environment, amount_paise, reason, status, provider_refund_id, idempotency_key
           ) VALUES ($1, $2, 'upi', 'live', 20000, 'Dup provider ref', 'pending', 'rfnd_db_inv_unique', 'db-inv-ref-2')`,
          [SCHOOL_A, livePayId]
        );
      } catch {
        blockedDupProvRef = true;
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT sp_dup_prov_ref');
      }
      assert(blockedDupProvRef, 'uq_refunds_provider_refund_env failed to block duplicate provider_refund_id');

      await client.query('ROLLBACK');
      console.log('  PASS: Migration 011 refunds_payment_env_fk & Razorpay unique DB invariants verified');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }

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
