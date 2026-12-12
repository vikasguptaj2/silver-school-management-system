import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');

const repoRoot = path.resolve(import.meta.dirname, '..');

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

function resolveVerifiedSsl(connectionString) {
  if (/sslmode=disable/i.test(connectionString)) return false;
  try {
    const host = new URL(connectionString).hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return undefined;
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
  } catch {
    return { rejectUnauthorized: true };
  }
}

function extractRefFromSupabaseUrl(urlStr) {
  try {
    const host = new URL(urlStr).hostname;
    return host.split('.')[0] || null;
  } catch {
    return null;
  }
}

function extractRefFromDatabaseUrl(dbUrl) {
  try {
    const u = new URL(dbUrl);
    const matchDirect = u.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    if (matchDirect) return matchDirect[1];
    const userParts = decodeURIComponent(u.username || '').split('.');
    if (userParts.length > 1 && userParts[0] === 'postgres') return userParts[1];
    return u.hostname;
  } catch {
    return null;
  }
}

async function main() {
  await loadLocalEnvIfUnset();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!supabaseUrl || !databaseUrl) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and DATABASE_URL must be configured in apps/web/.env.local.');
  }

  const apiRef = extractRefFromSupabaseUrl(supabaseUrl);
  const dbRef = extractRefFromDatabaseUrl(databaseUrl);
  console.log(`Supabase API project ref: ${apiRef}`);
  console.log(`PostgreSQL target host/ref: ${dbRef}`);
  if (apiRef && dbRef && apiRef !== dbRef && !/supabase\.com/i.test(databaseUrl)) {
    console.warn(`WARNING: API ref (${apiRef}) differs from DB ref (${dbRef}). Verify both point to the same project.`);
  }

  const ssl = resolveVerifiedSsl(databaseUrl);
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

  try {
    console.log('\n1. PostgreSQL Version:');
    const verRes = await client.query('SELECT version() AS version');
    console.log(`   ${verRes.rows[0].version}`);

    console.log('\n2. Applied vs Repository Migrations:');
    const localFiles = (await fs.readdir(path.join(repoRoot, 'supabase', 'migrations')))
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    const appliedRes = await client
      .query('SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version')
      .catch(() => ({ rows: [] }));
    const appliedVersions = new Set(appliedRes.rows.map((r) => String(r.version)));
    for (const file of localFiles) {
      const version = file.split('_')[0];
      const status = appliedVersions.has(version) ? 'APPLIED' : 'PENDING';
      console.log(`   [${status}] ${file}`);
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
      console.warn(`   WARNING: Tables without RLS: ${missingRls.join(', ')}`);
    }

    console.log('\n4. Direct Data API Write Privileges (authenticated role):');
    const grantsRes = await client.query(
      `SELECT table_name, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privs
       FROM information_schema.role_table_grants
       WHERE grantee = 'authenticated'
         AND table_schema = 'public'
         AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
       GROUP BY table_name
       ORDER BY table_name`
    );
    for (const row of grantsRes.rows) {
      console.log(`   ${row.table_name}: ${row.privs}`);
    }

    console.log('\n5. Core Record Counts (Read-Only):');
    const countsRes = await client.query(
      `SELECT 'schools' AS entity, count(*)::int AS cnt FROM public.schools
       UNION ALL SELECT 'profiles', count(*)::int FROM public.profiles
       UNION ALL SELECT 'academic_sessions', count(*)::int FROM public.academic_sessions
       UNION ALL SELECT 'classes', count(*)::int FROM public.classes
       UNION ALL SELECT 'teachers', count(*)::int FROM public.teachers
       UNION ALL SELECT 'students', count(*)::int FROM public.students
       UNION ALL SELECT 'guardians', count(*)::int FROM public.guardians
       UNION ALL SELECT 'student_enrollments', count(*)::int FROM public.student_enrollments
       UNION ALL SELECT 'admissions', count(*)::int FROM public.admissions
       UNION ALL SELECT 'media_assets', count(*)::int FROM public.media_assets
       UNION ALL SELECT 'exams', count(*)::int FROM public.exams
       UNION ALL SELECT 'student_fees', count(*)::int FROM public.student_fees
       UNION ALL SELECT 'fee_payments', count(*)::int FROM public.fee_payments
       UNION ALL SELECT 'user_sessions', count(*)::int FROM public.user_sessions`
    );
    for (const row of countsRes.rows) {
      console.log(`   ${row.entity.padEnd(22)} ${row.cnt}`);
    }

    console.log('\n6. Security Definer Functions:');
    const fnRes = await client.query(
      `SELECT n.nspname AS schema, p.proname AS name, p.prosecdef AS security_definer, p.proconfig
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'app_security')
         AND p.proname IN ('app_activate_academic_session', 'app_next_sequence_number', 'is_school_admin', 'has_permission', 'is_teacher_for_exam_subject_enrollment')
       ORDER BY n.nspname, p.proname`
    );
    for (const fn of fnRes.rows) {
      console.log(`   ${fn.schema}.${fn.name}: secdef=${fn.security_definer}, config=${JSON.stringify(fn.proconfig)}`);
    }

    console.log('\nRead-only live Supabase verification finished cleanly.');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Live Supabase verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
