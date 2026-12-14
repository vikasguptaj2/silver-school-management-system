import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  extractDatabaseProjectRef,
  extractSupabaseUrlProjectRef,
} from './lib/demo-seed-guard.mjs';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');

const repoRoot = path.resolve(import.meta.dirname, '..');

const NOTIFICATIONS_ALLOWED_UPDATE_ONLY = new Set(['is_read', 'read_at']);

async function loadLocalEnvIfUnset() {
  const candidates = [
    path.join(repoRoot, 'apps', 'web', '.env.local'),
    path.join(repoRoot, '.env.local'),
    path.join(repoRoot, '.env'),
  ];
  for (const filePath of candidates) {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env)) {
          process.env[key] = val;
        }
      }
      break;
    } catch {
      // Optional env file
    }
  }
}

function resolveVerifiedSsl(connectionString, isLocal) {
  if (/sslmode=disable/i.test(connectionString)) {
    if (!isLocal) {
      throw new Error('SECURITY BLOCK: Disabling TLS (sslmode=disable) is forbidden for remote PostgreSQL targets.');
    }
    return false;
  }
  if (isLocal) return undefined;

  const caCandidate =
    process.env.DATABASE_SSL_CA ||
    process.env.PGSSLROOTCERT ||
    path.join(repoRoot, 'supabase', 'certs', 'supabase-ca.crt');
  if (caCandidate.includes('-----BEGIN CERTIFICATE-----')) {
    return { rejectUnauthorized: true, ca: caCandidate.replace(/\\n/g, '\n') };
  }
  if (fsSync.existsSync(caCandidate)) {
    return { rejectUnauthorized: true, ca: fsSync.readFileSync(caCandidate, 'utf8') };
  }
  return { rejectUnauthorized: true };
}

async function main() {
  await loadLocalEnvIfUnset();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!supabaseUrl || !databaseUrl) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and DATABASE_URL must be configured in apps/web/.env.local.');
  }

  const apiRef = extractSupabaseUrlProjectRef(supabaseUrl);
  const dbRef = extractDatabaseProjectRef(databaseUrl);
  console.log(`Supabase API project ref: ${apiRef ?? 'unresolved'}`);
  console.log(`PostgreSQL target project ref: ${dbRef ?? 'unresolved'}`);

  if (!apiRef || !dbRef) {
    throw new Error(
      `Target resolution failed: NEXT_PUBLIC_SUPABASE_URL=${apiRef ?? 'unresolved'}, DATABASE_URL=${dbRef ?? 'unresolved'}.`
    );
  }
  if ((apiRef === 'local') !== (dbRef === 'local')) {
    throw new Error(
      `Mixed local/hosted configuration rejected: Supabase Auth=${apiRef}, DATABASE_URL=${dbRef}.`
    );
  }
  if (apiRef !== dbRef) {
    throw new Error(
      `Project reference mismatch: NEXT_PUBLIC_SUPABASE_URL (${apiRef}) !== DATABASE_URL (${dbRef}).`
    );
  }

  const isLocal = apiRef === 'local' && dbRef === 'local';
  const ssl = resolveVerifiedSsl(databaseUrl, isLocal);
  const pool = new Pool({
    connectionString: databaseUrl,
    ...(ssl !== undefined ? { ssl } : {}),
    max: 3,
    connectionTimeoutMillis: 10_000,
  });

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/SELF_SIGNED_CERT_IN_CHAIN|certificate/i.test(msg)) {
      throw new Error(
        `TLS certificate verification failed (${msg}). Download the Supabase Root CA certificate (prod-ca-2021.crt) from Supabase Dashboard -> Database -> SSL Configuration, save it at supabase/certs/supabase-ca.crt (or set DATABASE_SSL_CA / PGSSLROOTCERT), and retry.`
      );
    }
    throw err;
  }

  const certificationFailures = [];

  try {
    console.log('\n1. PostgreSQL Version & Runtime Session Role:');
    const [verRes, roleRes] = await Promise.all([
      client.query('SELECT version() AS version'),
      client.query(
        `SELECT current_user AS active_user, r.rolsuper, r.rolbypassrls
         FROM pg_roles r WHERE r.rolname = current_user`
      ),
    ]);
    console.log(`   ${verRes.rows[0].version}`);
    const roleMeta = roleRes.rows[0];
    console.log(
      `   Runtime DB role: ${roleMeta?.active_user ?? 'unknown'} (super=${Boolean(roleMeta?.rolsuper)}, bypassrls=${Boolean(roleMeta?.rolbypassrls)})`
    );
    if (roleMeta?.rolbypassrls) {
      console.log(
        '   NOTE: Pooled runtime connects with BYPASSRLS; portal reads downgrade via withRlsTransaction() and least-privilege NOBYPASSRLS cutover steps are documented in docs/DATABASE_SECURITY_MODEL.md.'
      );
    }

    console.log('\n2. Applied vs Repository Migrations:');
    const localFiles = (await fs.readdir(path.join(repoRoot, 'supabase', 'migrations')))
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    if (localFiles.length === 0) {
      certificationFailures.push('No canonical migration files found under supabase/migrations.');
    }

    const appliedRes = await client.query(
      'SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version'
    );
    const appliedVersions = new Set(appliedRes.rows.map((r) => String(r.version)));
    const pendingMigrations = [];
    for (const file of localFiles) {
      const version = file.split('_')[0];
      const applied = appliedVersions.has(version);
      if (!applied) pendingMigrations.push(file);
      console.log(`   [${applied ? 'APPLIED' : 'PENDING'}] ${file}`);
    }
    if (pendingMigrations.length > 0) {
      certificationFailures.push(`Pending repository migrations not applied: ${pendingMigrations.join(', ')}`);
    }

    console.log('\n3. Public Schema RLS Verification:');
    const rlsRes = await client.query(
      `SELECT tablename, rowsecurity
       FROM pg_tables
       WHERE schemaname = 'public'
       ORDER BY tablename`
    );
    const missingRls = rlsRes.rows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
    console.log(`   Total public tables: ${rlsRes.rows.length}, Missing RLS: ${missingRls.length}`);
    if (missingRls.length > 0) {
      certificationFailures.push(`Public tables missing RLS: ${missingRls.join(', ')}`);
    }

    console.log('\n4. Effective Data API Write Privileges (anon & authenticated):');
    const effPrivRes = await client.query(
      `SELECT t.tablename AS table_name,
              has_any_column_privilege('anon', format('%I.%I', t.schemaname, t.tablename), 'INSERT') AS anon_insert,
              has_any_column_privilege('anon', format('%I.%I', t.schemaname, t.tablename), 'UPDATE') AS anon_update,
              has_table_privilege('anon', format('%I.%I', t.schemaname, t.tablename), 'DELETE') AS anon_delete,
              has_any_column_privilege('authenticated', format('%I.%I', t.schemaname, t.tablename), 'INSERT') AS auth_insert,
              has_any_column_privilege('authenticated', format('%I.%I', t.schemaname, t.tablename), 'UPDATE') AS auth_update,
              has_table_privilege('authenticated', format('%I.%I', t.schemaname, t.tablename), 'DELETE') AS auth_delete
       FROM pg_tables t
       WHERE t.schemaname = 'public'
       ORDER BY t.tablename`
    );

    const anonWriteTables = [];
    const authWriteTables = [];
    for (const row of effPrivRes.rows) {
      const anonOps = [];
      if (row.anon_insert) anonOps.push('INSERT');
      if (row.anon_update) anonOps.push('UPDATE');
      if (row.anon_delete) anonOps.push('DELETE');
      if (anonOps.length > 0) {
        anonWriteTables.push(`${row.table_name} (${anonOps.join(', ')})`);
      }

      const authOps = [];
      if (row.auth_insert) authOps.push('INSERT');
      if (row.auth_update) authOps.push('UPDATE');
      if (row.auth_delete) authOps.push('DELETE');
      if (authOps.length > 0) {
        authWriteTables.push({ table: row.table_name, ops: authOps });
        console.log(`   authenticated -> ${row.table_name}: ${authOps.join(', ')}`);
      }
    }

    if (anonWriteTables.length > 0) {
      certificationFailures.push(`anon role has write privileges on: ${anonWriteTables.join('; ')}`);
    }

    const colPrivRes = await client.query(
      `SELECT table_name, column_name, privilege_type
       FROM information_schema.column_privileges
       WHERE grantee = 'authenticated'
         AND table_schema = 'public'
         AND privilege_type = 'UPDATE'`
    );
    const notifUpdateCols = colPrivRes.rows
      .filter((r) => r.table_name === 'notifications')
      .map((r) => String(r.column_name));
    if (notifUpdateCols.length > 0) {
      console.log(`   authenticated column UPDATE -> notifications: ${notifUpdateCols.join(', ')}`);
    }

    for (const entry of authWriteTables) {
      if (entry.table === 'notifications') {
        if (entry.ops.includes('INSERT') || entry.ops.includes('DELETE')) {
          certificationFailures.push(`authenticated role must not have INSERT/DELETE on public.notifications`);
        }
        const unexpectedCols = notifUpdateCols.filter((c) => !NOTIFICATIONS_ALLOWED_UPDATE_ONLY.has(c));
        if (unexpectedCols.length > 0 || notifUpdateCols.length === 0) {
          certificationFailures.push(
            `public.notifications UPDATE for authenticated must be column-restricted to is_read/read_at (found: ${notifUpdateCols.join(', ') || 'none'})`
          );
        }
      } else {
        certificationFailures.push(
          `authenticated role has direct Data API write grants on public.${entry.table} (${entry.ops.join(', ')})`
        );
      }
    }

    console.log('\n5. Security Definer Functions & Effective Execution Privileges:');
    const fnRes = await client.query(
      `SELECT n.nspname AS schema_name,
              p.proname AS function_name,
              pg_get_function_identity_arguments(p.oid) AS arguments,
              pg_get_userbyid(p.proowner) AS owner_name,
              p.prosecdef AS security_definer,
              p.proconfig,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_can_execute,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'app_security')
         AND p.prosecdef = true
       ORDER BY n.nspname, p.proname`
    );

    const privilegedPublicFns = new Set([
      'app_activate_academic_session',
      'app_next_sequence_number',
    ]);

    for (const fn of fnRes.rows) {
      const cfg = Array.isArray(fn.proconfig) ? fn.proconfig : [];
      const hasPinnedSearchPath = cfg.some((item) => /^search_path=/i.test(String(item)));
      console.log(
        `   ${fn.schema_name}.${fn.function_name}(${fn.arguments}): owner=${fn.owner_name}, searchPath=${hasPinnedSearchPath ? 'pinned' : 'UNPINNED'}, public=${fn.public_can_execute}, anon=${fn.anon_can_execute}, authenticated=${fn.authenticated_can_execute}, service_role=${fn.service_role_can_execute}`
      );
      if (!hasPinnedSearchPath) {
        certificationFailures.push(
          `SECURITY DEFINER function ${fn.schema_name}.${fn.function_name} lacks pinned SET search_path`
        );
      }
      if (fn.anon_can_execute || fn.public_can_execute) {
        certificationFailures.push(
          `SECURITY DEFINER function ${fn.schema_name}.${fn.function_name} allows PUBLIC/anon EXECUTE`
        );
      }
      if (privilegedPublicFns.has(fn.function_name) && fn.authenticated_can_execute) {
        certificationFailures.push(
          `Privileged function public.${fn.function_name} allows authenticated EXECUTE`
        );
      }
    }

    console.log('\n6. Migration 010/011 Financial & Constraint Compatibility Audit (Read-Only):');
    const [
      envDistRes,
      dupProviderPayRes,
      dupProviderRefundRes,
      dupOrderRes,
      refundEnvMismatchRes,
      checksRes,
      fkRes,
    ] = await Promise.all([
      client.query(
        `SELECT 'fee_payments' AS tbl, environment, status, count(*)::int AS cnt
         FROM public.fee_payments
         GROUP BY environment, status
         UNION ALL
         SELECT 'payment_intents', environment, status, count(*)::int
         FROM public.payment_intents
         GROUP BY environment, status
         UNION ALL
         SELECT 'refunds', environment, status, count(*)::int
         FROM public.refunds
         GROUP BY environment, status
         UNION ALL
         SELECT 'payment_reconciliations', environment, state, count(*)::int
         FROM public.payment_reconciliations
         GROUP BY environment, state
         ORDER BY 1, 2, 3`
      ),
      client.query(
        `SELECT provider_payment_id, environment, count(*)::int AS cnt
         FROM public.fee_payments
         WHERE provider_payment_id IS NOT NULL
         GROUP BY provider_payment_id, environment
         HAVING count(*) > 1`
      ),
      client.query(
        `SELECT provider_refund_id, environment, count(*)::int AS cnt
         FROM public.refunds
         WHERE provider_refund_id IS NOT NULL
         GROUP BY provider_refund_id, environment
         HAVING count(*) > 1`
      ),
      client.query(
        `SELECT provider_order_id, count(*)::int AS cnt
         FROM public.payment_attempts
         GROUP BY provider_order_id
         HAVING count(*) > 1`
      ),
      client.query(
        `SELECT count(*)::int AS mismatch_cnt
         FROM public.refunds r
         JOIN public.fee_payments fp ON fp.id = r.payment_id AND fp.school_id = r.school_id
         WHERE r.environment IS DISTINCT FROM fp.environment`
      ),
      client.query(
        `SELECT c.conrelid::regclass::text AS table_name,
                c.conname AS constraint_name,
                pg_get_constraintdef(c.oid) AS definition
         FROM pg_constraint c
         WHERE c.connamespace = 'public'::regnamespace
           AND c.contype = 'c'
           AND c.conrelid::regclass::text IN ('fee_payments', 'payment_intents', 'refunds', 'student_fees', 'payment_reconciliations')
         ORDER BY 1, 2`
      ),
      client.query(
        `SELECT count(*)::int AS fk_cnt
         FROM pg_constraint
         WHERE conrelid = 'public.refunds'::regclass
           AND conname = 'refunds_payment_env_fk'`
      ),
    ]);

    for (const row of envDistRes.rows) {
      console.log(`   [${row.tbl}] env=${row.environment} state=${row.status}: ${row.cnt}`);
    }
    if (dupProviderPayRes.rows.length > 0) {
      certificationFailures.push(
        `Duplicate fee_payments (provider_payment_id, environment): ${dupProviderPayRes.rows.map((r) => `${r.provider_payment_id}/${r.environment}(${r.cnt})`).join(', ')}`
      );
    }
    if (dupProviderRefundRes.rows.length > 0) {
      certificationFailures.push(
        `Duplicate refunds (provider_refund_id, environment): ${dupProviderRefundRes.rows.map((r) => `${r.provider_refund_id}/${r.environment}(${r.cnt})`).join(', ')}`
      );
    }
    if (dupOrderRes.rows.length > 0) {
      certificationFailures.push(
        `Duplicate payment_attempts provider_order_id: ${dupOrderRes.rows.map((r) => `${r.provider_order_id}(${r.cnt})`).join(', ')}`
      );
    }
    const envMismatchCnt = Number(refundEnvMismatchRes.rows[0]?.mismatch_cnt ?? 0);
    console.log(`   Refund-vs-Payment environment mismatches : ${envMismatchCnt}`);
    if (envMismatchCnt > 0) {
      certificationFailures.push(
        `Found ${envMismatchCnt} refund(s) whose environment disagrees with parent fee_payments.environment.`
      );
    }

    const requiredCheckPatterns = [
      { table: 'fee_payments', pattern: /\bamount_paise\b/i, label: 'fee_payments.amount_paise CHECK' },
      { table: 'fee_payments', pattern: /\bcurrency\b/i, label: 'fee_payments.currency CHECK' },
      { table: 'fee_payments', pattern: /\bmethod\b/i, label: 'fee_payments.method CHECK' },
      { table: 'fee_payments', pattern: /\bstatus\b/i, label: 'fee_payments.status CHECK' },
      { table: 'refunds', pattern: /\bamount_paise\b/i, label: 'refunds.amount_paise CHECK' },
      { table: 'refunds', pattern: /\bmethod\b/i, label: 'refunds.method CHECK' },
      { table: 'refunds', pattern: /\bstatus\b/i, label: 'refunds.status CHECK' },
      { table: 'refunds', pattern: /\benvironment\b/i, label: 'refunds.environment CHECK' },
      { table: 'payment_intents', pattern: /\bamount_paise\b/i, label: 'payment_intents.amount_paise CHECK' },
      { table: 'payment_intents', pattern: /\bstatus\b/i, label: 'payment_intents.status CHECK' },
      { table: 'student_fees', pattern: /discount_paise/i, label: 'student_fees balance CHECK' },
    ];
    for (const req of requiredCheckPatterns) {
      const ok = checksRes.rows.some(
        (r) =>
          String(r.table_name).replace(/^public\./, '') === req.table &&
          req.pattern.test(String(r.definition))
      );
      if (!ok) {
        certificationFailures.push(`Missing required financial invariant constraint: ${req.label}`);
      }
    }
    const hasRefundEnvFk = Number(fkRes.rows[0]?.fk_cnt ?? 0) > 0;
    console.log(`   refunds_payment_env_fk constraint present: ${hasRefundEnvFk ? 'YES' : 'NO'}`);
    if (!hasRefundEnvFk) {
      certificationFailures.push(
        'Missing composite foreign key refunds_payment_env_fk (apply Migration 011).'
      );
    }

    console.log('\n7. Core Record Counts & Account Provisioning Coverage (Read-Only):');
    const countsRes = await client.query(
      `SELECT 'schools' AS entity, count(*)::int AS cnt FROM public.schools
       UNION ALL SELECT 'profiles', count(*)::int FROM public.profiles
       UNION ALL SELECT 'school_memberships_active', count(*)::int FROM public.school_memberships WHERE status = 'active' AND revoked_at IS NULL
       UNION ALL SELECT 'academic_sessions', count(*)::int FROM public.academic_sessions
       UNION ALL SELECT 'classes', count(*)::int FROM public.classes
       UNION ALL SELECT 'teachers_total', count(*)::int FROM public.teachers
       UNION ALL SELECT 'teachers_with_login', count(*)::int FROM public.teachers WHERE profile_id IS NOT NULL
       UNION ALL SELECT 'students_total', count(*)::int FROM public.students
       UNION ALL SELECT 'students_with_login', count(*)::int FROM public.students WHERE profile_id IS NOT NULL
       UNION ALL SELECT 'guardians_total', count(*)::int FROM public.guardians
       UNION ALL SELECT 'guardians_with_login', count(*)::int FROM public.guardians WHERE profile_id IS NOT NULL
       UNION ALL SELECT 'student_enrollments', count(*)::int FROM public.student_enrollments
       UNION ALL SELECT 'admissions', count(*)::int FROM public.admissions
       UNION ALL SELECT 'media_assets', count(*)::int FROM public.media_assets
       UNION ALL SELECT 'exams', count(*)::int FROM public.exams
       UNION ALL SELECT 'student_fees', count(*)::int FROM public.student_fees
       UNION ALL SELECT 'fee_payments', count(*)::int FROM public.fee_payments
       UNION ALL SELECT 'user_sessions', count(*)::int FROM public.user_sessions`
    );
    for (const row of countsRes.rows) {
      console.log(`   ${row.entity.padEnd(28)} ${row.cnt}`);
    }

    console.log('\n=== Verification Summary ===');
    console.log('   Schema & Catalog Inspection : PASSED');
    if (certificationFailures.length > 0) {
      console.error(`   Security Release Certification: FAILED (${certificationFailures.length} issue(s))`);
      for (const failure of certificationFailures) {
        console.error(`     - ${failure}`);
      }
      throw new Error(`Security release certification failed with ${certificationFailures.length} issue(s).`);
    }
    console.log('   Security Release Certification: PASSED');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Live Supabase verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
