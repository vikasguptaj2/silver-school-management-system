import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  evaluateDemoSeedSafety,
  isSyntheticDemoEmail,
} from './lib/demo-seed-guard.mjs';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');
const { createClient } = require('@supabase/supabase-js');

let cloudinaryV2 = null;
try {
  cloudinaryV2 = require('cloudinary').v2;
} catch {
  cloudinaryV2 = null;
}

const repoRoot = path.resolve(import.meta.dirname, '..');

// Valid 1x1 PNG sample buffer for optional live Cloudinary admission verification demo
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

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
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env)) {
          process.env[key] = val;
        }
      }
      break;
    } catch {
      // Ignore missing file
    }
  }
}

function parseCliArgs() {
  const args = {};
  for (const token of process.argv.slice(2)) {
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq === -1) {
      args[token.slice(2)] = 'true';
    } else {
      args[token.slice(2, eq)] = token.slice(eq + 1);
    }
  }
  return args;
}

function resolvePgSslOption(connectionString) {
  if (/sslmode=disable/i.test(connectionString)) return false;
  try {
    const host = new URL(connectionString).hostname.toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') {
      const caPath =
        process.env.PGSSLROOTCERT ||
        process.env.DATABASE_SSL_CA ||
        path.join(repoRoot, 'supabase', 'certs', 'supabase-ca.crt');
      if (caPath && caPath.includes('-----BEGIN CERTIFICATE-----')) {
        return { rejectUnauthorized: true, ca: caPath.replace(/\\n/g, '\n') };
      }
      if (caPath) {
        try {
          if (fsSync.statSync(caPath).isFile()) {
            return { rejectUnauthorized: true, ca: fsSync.readFileSync(caPath, 'utf8') };
          }
        } catch {
          // Use default TLS trust store
        }
      }
      return { rejectUnauthorized: true };
    }
  } catch {
    // Fallback
  }
  return undefined;
}

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function buildDemoPersonName(index, gender) {
  const maleFirst = [
    'Aarav', 'Vivaan', 'Aditya', 'Rohan', 'Karan', 'Pranav', 'Siddharth', 'Harsh',
    'Utkarsh', 'Nikhil', 'Mayank', 'Devansh', 'Yash', 'Ayush', 'Shubham', 'Manish',
  ];
  const femaleFirst = [
    'Ananya', 'Diya', 'Priya', 'Nandini', 'Kavya', 'Shreya', 'Sakshi', 'Aditi',
    'Ishita', 'Riya', 'Pooja', 'Neha', 'Tanvi', 'Pallavi', 'Kritika', 'Aarti',
  ];
  const lastNames = [
    'Verma', 'Sharma', 'Yadav', 'Tiwari', 'Mishra', 'Pandey', 'Singh', 'Chauhan',
    'Gupta', 'Srivastava', 'Dubey', 'Pathak', 'Tripathi', 'Kulkarni', 'Patel', 'Maurya',
  ];
  const pool = gender === 'female' ? femaleFirst : maleFirst;
  return {
    firstName: pool[index % pool.length],
    lastName: lastNames[(index * 3 + 1) % lastNames.length],
  };
}

function getISTRecentSchoolDates(count = 5) {
  const dates = [];
  const cursor = new Date();
  while (dates.length < count) {
    const dow = cursor.getUTCDay();
    if (dow !== 0) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return dates;
}

async function ensureAuthUser({
  supabaseAdmin,
  client,
  existingAuthByEmail,
  email,
  password,
  fullName,
  role,
  schoolCode,
  resetPassword,
}) {
  const normalized = email.trim().toLowerCase();
  if (!isSyntheticDemoEmail(normalized)) {
    throw new Error(
      `SAFETY BLOCK: Refusing to provision or alter non-demo user '${normalized}'. Only @silverdemo.invalid users may be touched.`
    );
  }
  const profRes = await client.query(
    `SELECT id FROM public.profiles WHERE lower(email) = $1 LIMIT 1`,
    [normalized]
  );
  if (profRes.rowCount > 0) {
    const existingId = profRes.rows[0].id;
    if (resetPassword && isSyntheticDemoEmail(normalized)) {
      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(existingId, {
        password,
        email_confirm: true,
      });
      if (updErr) {
        throw new Error(`Supabase Auth password reset failed for ${normalized}: ${updErr.message}`);
      }
    }
    return { userId: existingId, created: false };
  }

  let authUserId = existingAuthByEmail.get(normalized)?.id ?? null;
  let created = false;
  if (!authUserId) {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: normalized,
      password,
      email_confirm: true,
      app_metadata: { role, school_code: schoolCode },
      user_metadata: { full_name: fullName },
    });
    if (error || !data?.user) {
      throw new Error(`Supabase Auth createUser failed for ${normalized}: ${error?.message || 'unknown error'}`);
    }
    authUserId = data.user.id;
    existingAuthByEmail.set(normalized, data.user);
    created = true;
  } else if (resetPassword) {
    const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
      password,
      email_confirm: true,
    });
    if (updErr) {
      throw new Error(`Supabase Auth password reset failed for ${normalized}: ${updErr.message}`);
    }
  }

  await client.query(
    `INSERT INTO public.profiles (id, email, full_name, status, must_change_password)
     VALUES ($1, $2, $3, 'active', false)
     ON CONFLICT (id) DO UPDATE SET
       full_name = COALESCE(NULLIF($3, ''), public.profiles.full_name),
       status = 'active',
       updated_at = now()`,
    [authUserId, normalized, fullName]
  );

  return { userId: authUserId, created };
}

async function runBoundedDemoCleanup({ client, school, supabaseAdmin, dryRun }) {
  const stuRes = await client.query(
    `SELECT id, profile_id FROM public.students WHERE school_id = $1 AND admission_number LIKE 'ADM-DEMO-%'`,
    [school.id]
  );
  const admRes = await client.query(
    `SELECT id FROM public.admissions WHERE school_id = $1 AND application_number LIKE 'APP-DEMO-%'`,
    [school.id]
  );
  const teachRes = await client.query(
    `SELECT id, profile_id FROM public.teachers WHERE school_id = $1 AND employee_code LIKE 'EMP-DEMO-%'`,
    [school.id]
  );
  const grdRes = await client.query(
    `SELECT id, profile_id FROM public.guardians WHERE school_id = $1 AND lower(email) LIKE '%@silverdemo.invalid'`,
    [school.id]
  );
  const profRes = await client.query(
    `SELECT DISTINCT p.id, lower(p.email) AS email
     FROM public.profiles p
     JOIN public.school_memberships sm ON sm.user_id = p.id AND sm.school_id = $1
     WHERE lower(p.email) LIKE '%@silverdemo.invalid'`,
    [school.id]
  );

  const demoStudentIds = stuRes.rows.map((r) => r.id);
  const demoAdmIds = admRes.rows.map((r) => r.id);
  const demoTeacherIds = teachRes.rows.map((r) => r.id);
  const demoGuardianIds = grdRes.rows.map((r) => r.id);
  const demoProfiles = profRes.rows.filter((r) => isSyntheticDemoEmail(r.email));
  const demoUserIds = demoProfiles.map((r) => r.id);

  if (dryRun) {
    console.log('\n[DRY RUN] Bounded Demo Cleanup Preview:');
    console.log(`  School Code         : ${school.code}`);
    console.log(`  Demo Teachers Found : ${demoTeacherIds.length}`);
    console.log(`  Demo Students Found : ${demoStudentIds.length}`);
    console.log(`  Demo Admissions Found: ${demoAdmIds.length}`);
    console.log(`  Demo Guardians Found: ${demoGuardianIds.length}`);
    console.log(`  Demo Auth Profiles  : ${demoUserIds.length}`);
    console.log('  Writes Performed    : 0 (dry-run)\n');
    return;
  }

  await client.query('BEGIN');
  if (demoAdmIds.length > 0) {
    await client.query(
      `DELETE FROM public.admission_document_versions
       WHERE school_id = $1
         AND admission_document_id IN (
           SELECT id FROM public.admission_documents WHERE school_id = $1 AND admission_id = ANY($2::uuid[])
         )`,
      [school.id, demoAdmIds]
    );
    await client.query(
      `DELETE FROM public.admission_documents WHERE school_id = $1 AND admission_id = ANY($2::uuid[])`,
      [school.id, demoAdmIds]
    );
    await client.query(
      `DELETE FROM public.admission_status_history WHERE school_id = $1 AND admission_id = ANY($2::uuid[])`,
      [school.id, demoAdmIds]
    );
    await client.query(
      `DELETE FROM public.admissions WHERE school_id = $1 AND id = ANY($2::uuid[])`,
      [school.id, demoAdmIds]
    );
  }

  if (demoStudentIds.length > 0) {
    await client.query(
      `DELETE FROM public.student_documents WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.receipts
       WHERE school_id = $1
         AND payment_id IN (SELECT id FROM public.fee_payments WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.payment_allocations
       WHERE school_id = $1
         AND (
           payment_id IN (SELECT id FROM public.fee_payments WHERE school_id = $1 AND student_id = ANY($2::uuid[]))
           OR student_fee_id IN (SELECT id FROM public.student_fees WHERE school_id = $1 AND student_id = ANY($2::uuid[]))
         )`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.refunds
       WHERE school_id = $1
         AND payment_id IN (SELECT id FROM public.fee_payments WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.fee_payments WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.payment_attempts
       WHERE school_id = $1
         AND intent_id IN (SELECT id FROM public.payment_intents WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.payment_intents WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.fee_adjustments
       WHERE school_id = $1
         AND student_fee_id IN (SELECT id FROM public.student_fees WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.student_fees WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.student_marks
       WHERE school_id = $1
         AND enrollment_id IN (SELECT id FROM public.student_enrollments WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.attendance
       WHERE school_id = $1
         AND enrollment_id IN (SELECT id FROM public.student_enrollments WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.homework_submissions
       WHERE school_id = $1
         AND enrollment_id IN (SELECT id FROM public.student_enrollments WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.certificates WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.report_cards WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.student_subjects
       WHERE school_id = $1
         AND enrollment_id IN (SELECT id FROM public.student_enrollments WHERE school_id = $1 AND student_id = ANY($2::uuid[]))`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.student_guardians WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `UPDATE public.student_enrollments SET previous_enrollment_id = NULL WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.student_enrollments WHERE school_id = $1 AND student_id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
    await client.query(
      `DELETE FROM public.students WHERE school_id = $1 AND id = ANY($2::uuid[])`,
      [school.id, demoStudentIds]
    );
  }

  if (demoGuardianIds.length > 0) {
    await client.query(
      `DELETE FROM public.student_guardians WHERE school_id = $1 AND guardian_id = ANY($2::uuid[])`,
      [school.id, demoGuardianIds]
    );
    await client.query(
      `DELETE FROM public.guardians WHERE school_id = $1 AND id = ANY($2::uuid[])`,
      [school.id, demoGuardianIds]
    );
  }

  if (demoTeacherIds.length > 0) {
    await client.query(
      `DELETE FROM public.homework WHERE school_id = $1 AND teacher_id = ANY($2::uuid[])`,
      [school.id, demoTeacherIds]
    );
    await client.query(
      `DELETE FROM public.timetable_slots WHERE school_id = $1 AND teacher_id = ANY($2::uuid[])`,
      [school.id, demoTeacherIds]
    );
    await client.query(
      `DELETE FROM public.teacher_allocations WHERE school_id = $1 AND teacher_id = ANY($2::uuid[])`,
      [school.id, demoTeacherIds]
    );
    await client.query(
      `DELETE FROM public.teachers WHERE school_id = $1 AND id = ANY($2::uuid[])`,
      [school.id, demoTeacherIds]
    );
  }

  if (demoUserIds.length > 0) {
    await client.query(
      `DELETE FROM public.login_identifiers WHERE school_id = $1 AND user_id = ANY($2::uuid[])`,
      [school.id, demoUserIds]
    );
    await client.query(
      `DELETE FROM public.user_sessions WHERE school_id = $1 AND user_id = ANY($2::uuid[])`,
      [school.id, demoUserIds]
    );
    await client.query(
      `DELETE FROM public.notifications WHERE school_id = $1 AND user_id = ANY($2::uuid[])`,
      [school.id, demoUserIds]
    );
    await client.query(
      `DELETE FROM public.school_memberships WHERE school_id = $1 AND user_id = ANY($2::uuid[])`,
      [school.id, demoUserIds]
    );
    // Remove profiles only if not belonging to any other school
    await client.query(
      `DELETE FROM public.profiles p
       WHERE p.id = ANY($1::uuid[])
         AND lower(p.email) LIKE '%@silverdemo.invalid'
         AND NOT EXISTS (SELECT 1 FROM public.school_memberships sm WHERE sm.user_id = p.id)`,
      [demoUserIds]
    );
  }

  await client.query('COMMIT');

  let authDeletedCount = 0;
  for (const prof of demoProfiles) {
    const checkStillActive = await client.query(
      `SELECT 1 FROM public.profiles WHERE id = $1 LIMIT 1`,
      [prof.id]
    );
    if (checkStillActive.rowCount === 0) {
      const { error } = await supabaseAdmin.auth.admin.deleteUser(prof.id);
      if (!error) authDeletedCount++;
    }
  }

  console.log('\n====================================================================');
  console.log(`Bounded demo cleanup completed cleanly for school '${school.code}'`);
  console.log(`  Removed Demo Students  : ${demoStudentIds.length}`);
  console.log(`  Removed Demo Teachers  : ${demoTeacherIds.length}`);
  console.log(`  Removed Demo Admissions: ${demoAdmIds.length}`);
  console.log(`  Removed Demo Guardians : ${demoGuardianIds.length}`);
  console.log(`  Removed Auth Accounts  : ${authDeletedCount} (@silverdemo.invalid only)`);
  console.log('====================================================================\n');
}

async function main() {
  await loadLocalEnvIfUnset();
  const cli = parseCliArgs();

  const safety = evaluateDemoSeedSafety({ cli, env: process.env });
  const resetDemoPasswords = safety.resetDemoPasswords;
  const demoPassword = safety.suppliedPassword;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;
  const databaseUrl = process.env.DATABASE_URL;

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: resolvePgSslOption(databaseUrl),
  });
  const supabaseAdmin = createClient(supabaseUrl, supabaseSecretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const client = await pool.connect();
  const credentialsSummary = [];

  try {
    const schoolRes = await client.query(
      `SELECT id, code, name FROM public.schools WHERE upper(code) = $1 LIMIT 1`,
      [safety.schoolCode]
    );
    const school = schoolRes.rows[0];
    if (!school) {
      throw new Error(
        `Target school '${safety.schoolCode}' was not found. Provision the target school explicitly before seeding.`
      );
    }

    if (safety.cleanupDemo) {
      await runBoundedDemoCleanup({
        client,
        school,
        supabaseAdmin,
        dryRun: safety.dryRun,
      });
      return;
    }

    if (safety.dryRun) {
      const counts = await client.query(
        `SELECT
           (SELECT count(*)::int FROM public.academic_sessions WHERE school_id = $1) AS sessions_count,
           (SELECT count(*)::int FROM public.teachers WHERE school_id = $1 AND employee_code LIKE 'EMP-DEMO-%') AS demo_teachers,
           (SELECT count(*)::int FROM public.students WHERE school_id = $1 AND admission_number LIKE 'ADM-DEMO-%') AS demo_students,
           (SELECT count(*)::int FROM public.admissions WHERE school_id = $1 AND application_number LIKE 'APP-DEMO-%') AS demo_admissions,
           (SELECT count(*)::int FROM public.guardians WHERE school_id = $1 AND lower(email) LIKE '%@silverdemo.invalid') AS demo_guardians`,
        [school.id]
      );
      const c = counts.rows[0] || {};
      console.log('\n====================================================================');
      console.log(`[DRY RUN] Target verified cleanly — NO database or Auth writes performed`);
      console.log(`  Project Target       : ${safety.projectRef}`);
      console.log(`  School               : ${school.code} (${school.name})`);
      console.log(`  Existing Sessions    : ${c.sessions_count ?? 0}`);
      console.log(`  Existing Demo Teachers: ${c.demo_teachers ?? 0} (target: 12 EMP-DEMO-01..12)`);
      console.log(`  Existing Demo Students: ${c.demo_students ?? 0} (target: 120 ADM-DEMO-001..120)`);
      console.log(`  Existing Demo Admissions: ${c.demo_admissions ?? 0} (target: 8 APP-DEMO-2026-001..008)`);
      console.log(`  Existing Demo Guardians: ${c.demo_guardians ?? 0} (target: 100 @silverdemo.invalid)`);
      console.log('====================================================================\n');
      return;
    }

    const adminMem = await client.query(
      `SELECT sm.user_id, p.email
       FROM public.school_memberships sm
       JOIN public.profiles p ON p.id = sm.user_id
       WHERE sm.school_id = $1 AND sm.status = 'active' AND sm.role IN ('owner', 'admin')
       ORDER BY CASE WHEN sm.role = 'owner' THEN 0 ELSE 1 END, sm.created_at ASC
       LIMIT 1`,
      [school.id]
    );
    const adminUserId = adminMem.rows[0]?.user_id;
    if (!adminUserId) {
      throw new Error(`No school owner/admin membership found for '${school.code}'. Run scripts/provision-admin.mjs first.`);
    }

    const existingAuthByEmail = new Map();
    let page = 1;
    while (true) {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 500 });
      if (error) throw new Error(`Unable to list Supabase Auth users: ${error.message}`);
      const batch = data?.users || [];
      for (const u of batch) {
        if (u.email) existingAuthByEmail.set(u.email.toLowerCase(), u);
      }
      if (batch.length < 500) break;
      page += 1;
    }

    await client.query('BEGIN');

    // -------------------------------------------------------------------------
    // 1. Academic Sessions (2025-26 Archived, 2026-27 Active Default, 2027-28 Draft)
    // -------------------------------------------------------------------------
    const sessionDefs = [
      { name: '2025-26', start: '2025-04-01', end: '2026-03-31', status: 'archived', makeDefaultIfNone: false },
      { name: '2026-27', start: '2026-04-01', end: '2027-03-31', status: 'active', makeDefaultIfNone: true },
      { name: '2027-28', start: '2027-04-01', end: '2028-03-31', status: 'draft', makeDefaultIfNone: false },
    ];
    const hasDefaultRes = await client.query(
      `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
      [school.id]
    );
    const alreadyHasDefault = hasDefaultRes.rowCount > 0;

    const sessionsByName = new Map();
    for (const s of sessionDefs) {
      let existing = await client.query(
        `SELECT id, name, status, is_default FROM public.academic_sessions WHERE school_id = $1 AND name = $2 LIMIT 1`,
        [school.id, s.name]
      );
      if (existing.rowCount === 0) {
        const isDef = !alreadyHasDefault && s.makeDefaultIfNone;
        existing = await client.query(
          `INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
           VALUES ($1, $2, $3::date, $4::date, $5, $6)
           RETURNING id, name, status, is_default`,
          [school.id, s.name, s.start, s.end, isDef ? 'active' : s.status, isDef]
        );
      }
      sessionsByName.set(s.name, existing.rows[0]);
    }
    const sessPrev = sessionsByName.get('2025-26');
    const sessCurr = sessionsByName.get('2026-27');

    // -------------------------------------------------------------------------
    // 2. Streams, Classes 1-12, Offerings, Sections A & B, Core Subjects, Periods
    // -------------------------------------------------------------------------
    const streamMap = new Map();
    for (const [code, name] of [
      ['GEN', 'General'],
      ['SCI', 'Science'],
      ['COM', 'Commerce'],
      ['ART', 'Arts'],
    ]) {
      const sr = await client.query(
        `INSERT INTO public.streams (school_id, code, name, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (school_id, code) DO UPDATE SET status = 'active'
         RETURNING id`,
        [school.id, code, name]
      );
      streamMap.set(code, sr.rows[0].id);
    }

    const classesByGrade = new Map();
    for (let grade = 1; grade <= 12; grade++) {
      const code = `CLS-${String(grade).padStart(2, '0')}`;
      const name = `Class ${grade}`;
      const cr = await client.query(
        `INSERT INTO public.classes (school_id, code, name, numeric_grade, display_order, is_terminal, status)
         VALUES ($1, $2, $3, $4, $4, $5, 'active')
         ON CONFLICT (school_id, code) DO UPDATE SET status = 'active'
         RETURNING id, code, name`,
        [school.id, code, name, grade, grade === 12]
      );
      classesByGrade.set(grade, cr.rows[0]);
    }
    for (let grade = 1; grade <= 11; grade++) {
      await client.query(
        `UPDATE public.classes SET next_class_id = $3
         WHERE school_id = $1 AND id = $2 AND next_class_id IS NULL`,
        [school.id, classesByGrade.get(grade).id, classesByGrade.get(grade + 1).id]
      );
    }

    // Offerings & Sections across all 3 sessions
    const offeringMap = new Map(); // key: `${sessionId}:${grade}:${streamCode}`
    const sectionMap = new Map(); // key: `${offeringId}:${sectionName}`
    for (const sess of [sessPrev, sessCurr, sessionsByName.get('2027-28')]) {
      for (let grade = 1; grade <= 12; grade++) {
        const cls = classesByGrade.get(grade);
        const streamsForGrade = grade >= 11 ? ['SCI', 'COM', 'ART'] : ['GEN'];
        for (const sc of streamsForGrade) {
          const streamId = streamMap.get(sc);
          let off = await client.query(
            `SELECT id FROM public.class_offerings
             WHERE school_id = $1 AND academic_session_id = $2 AND class_id = $3
               AND COALESCE(stream_id, '00000000-0000-0000-0000-000000000000'::uuid) = $4::uuid
             LIMIT 1`,
            [school.id, sess.id, cls.id, streamId]
          );
          if (off.rowCount === 0) {
            off = await client.query(
              `INSERT INTO public.class_offerings (school_id, academic_session_id, class_id, stream_id, capacity, status)
               VALUES ($1, $2, $3, $4, 60, 'active')
               RETURNING id`,
              [school.id, sess.id, cls.id, streamId]
            );
          }
          const offeringId = off.rows[0].id;
          offeringMap.set(`${sess.id}:${grade}:${sc}`, offeringId);

          const secNames = grade <= 10 || sc === 'SCI' ? ['A', 'B'] : ['A'];
          for (const secName of secNames) {
            const secRes = await client.query(
              `INSERT INTO public.sections (school_id, class_offering_id, name, capacity, status)
               VALUES ($1, $2, $3, 45, 'active')
               ON CONFLICT (school_id, class_offering_id, name) DO UPDATE SET status = 'active'
               RETURNING id`,
              [school.id, offeringId, secName]
            );
            sectionMap.set(`${offeringId}:${secName}`, secRes.rows[0].id);
          }
        }
      }
    }

    // Subjects & Class-Subjects mapping
    const subjectMap = new Map();
    const subjectCatalog = [
      ['HINDI', 'Hindi', false],
      ['ENG', 'English', false],
      ['MATH', 'Mathematics', false],
      ['SCI', 'Science', false],
      ['SST', 'Social Studies', false],
      ['PHY', 'Physics', true],
      ['CHEM', 'Chemistry', true],
      ['BIO', 'Biology', true],
      ['ACC', 'Accountancy', true],
      ['BST', 'Business Studies', true],
      ['ECON', 'Economics', true],
      ['HIST', 'History', true],
      ['COMP', 'Computer Science', true],
    ];
    for (const [code, name, isOpt] of subjectCatalog) {
      const sr = await client.query(
        `INSERT INTO public.subjects (school_id, code, name, is_optional, status)
         VALUES ($1, $2, $3, $4, 'active')
         ON CONFLICT (school_id, code) DO UPDATE SET status = 'active'
         RETURNING id, code, name`,
        [school.id, code, name, isOpt]
      );
      subjectMap.set(code, sr.rows[0]);
    }

    for (const sess of [sessPrev, sessCurr]) {
      for (let grade = 1; grade <= 12; grade++) {
        if (grade <= 10) {
          const offId = offeringMap.get(`${sess.id}:${grade}:GEN`);
          const codes = grade <= 5 ? ['HINDI', 'ENG', 'MATH', 'SCI'] : ['HINDI', 'ENG', 'MATH', 'SCI', 'SST'];
          for (const sc of codes) {
            await client.query(
              `INSERT INTO public.class_subjects (school_id, class_offering_id, subject_id, max_marks, pass_marks, is_mandatory)
               VALUES ($1, $2, $3, 100, 33, true)
               ON CONFLICT (school_id, class_offering_id, subject_id) DO NOTHING`,
              [school.id, offId, subjectMap.get(sc).id]
            );
          }
        } else {
          const streamSubjects = {
            SCI: ['HINDI', 'ENG', 'PHY', 'CHEM', 'MATH'],
            COM: ['HINDI', 'ENG', 'ACC', 'BST', 'ECON'],
            ART: ['HINDI', 'ENG', 'HIST', 'ECON'],
          };
          for (const [sc, codes] of Object.entries(streamSubjects)) {
            const offId = offeringMap.get(`${sess.id}:${grade}:${sc}`);
            for (const subCode of codes) {
              await client.query(
                `INSERT INTO public.class_subjects (school_id, class_offering_id, subject_id, max_marks, pass_marks, is_mandatory)
                 VALUES ($1, $2, $3, 100, 33, true)
                 ON CONFLICT (school_id, class_offering_id, subject_id) DO NOTHING`,
                [school.id, offId, subjectMap.get(subCode).id]
              );
            }
          }
        }
      }
    }

    const periodsList = [];
    for (const [order, name, start, end, isBreak] of [
      [1, 'Period 1', '08:00', '08:45', false],
      [2, 'Period 2', '08:45', '09:30', false],
      [3, 'Period 3', '09:30', '10:15', false],
      [4, 'Recess Break', '10:15', '10:40', true],
      [5, 'Period 4', '10:40', '11:25', false],
      [6, 'Period 5', '11:25', '12:10', false],
      [7, 'Period 6', '12:10', '12:55', false],
    ]) {
      const pr = await client.query(
        `INSERT INTO public.school_periods (school_id, name, period_order, start_time, end_time, is_break)
         VALUES ($1, $2, $3, $4::time, $5::time, $6)
         ON CONFLICT (school_id, period_order) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, period_order, is_break`,
        [school.id, name, order, start, end, isBreak]
      );
      if (!pr.rows[0].is_break) periodsList.push(pr.rows[0]);
    }

    // -------------------------------------------------------------------------
    // 3. 12 Fictional Teachers (with Auth accounts, allocations & office roles)
    // -------------------------------------------------------------------------
    const demoTeacherSpecs = [
      { code: 'EMP-DEMO-01', first: 'Raghvendra', last: 'Tiwari', gender: 'male', spec: 'Mathematics', qual: 'M.Sc., B.Ed.', subj: 'MATH', role: 'teacher' },
      { code: 'EMP-DEMO-02', first: 'Meenakshi', last: 'Verma', gender: 'female', spec: 'English Literature', qual: 'M.A., B.Ed.', subj: 'ENG', role: 'teacher' },
      { code: 'EMP-DEMO-03', first: 'Sandeep', last: 'Kulkarni', gender: 'male', spec: 'Physics', qual: 'M.Sc., B.Ed.', subj: 'PHY', role: 'teacher' },
      { code: 'EMP-DEMO-04', first: 'Ananya', last: 'Mishra', gender: 'female', spec: 'Hindi & Sanskrit', qual: 'M.A., B.Ed.', subj: 'HINDI', role: 'teacher' },
      { code: 'EMP-DEMO-05', first: 'Pradeep', last: 'Sharma', gender: 'male', spec: 'General Science', qual: 'M.Sc., B.Ed.', subj: 'SCI', role: 'teacher' },
      { code: 'EMP-DEMO-06', first: 'Sunita', last: 'Chauhan', gender: 'female', spec: 'Chemistry', qual: 'M.Sc., B.Ed.', subj: 'CHEM', role: 'teacher' },
      { code: 'EMP-DEMO-07', first: 'Vivek', last: 'Pandey', gender: 'male', spec: 'Social Studies', qual: 'M.A., B.Ed.', subj: 'SST', role: 'teacher' },
      { code: 'EMP-DEMO-08', first: 'Kavita', last: 'Joshi', gender: 'female', spec: 'Commerce & Accountancy', qual: 'M.Com., B.Ed.', subj: 'ACC', role: 'teacher' },
      { code: 'EMP-DEMO-09', first: 'Harshvardhan', last: 'Dubey', gender: 'male', spec: 'Economics & History', qual: 'M.A., B.Ed.', subj: 'ECON', role: 'teacher' },
      { code: 'EMP-DEMO-10', first: 'Nidhi', last: 'Gupta', gender: 'female', spec: 'Computer Science', qual: 'M.C.A., B.Ed.', subj: 'COMP', role: 'exam_officer' },
      { code: 'EMP-DEMO-11', first: 'Rajesh', last: 'Srivastava', gender: 'male', spec: 'Business Studies', qual: 'M.Com.', subj: 'BST', role: 'accountant' },
      { code: 'EMP-DEMO-12', first: 'Shalini', last: 'Singh', gender: 'female', spec: 'Primary Education', qual: 'B.A., D.El.Ed.', subj: 'HINDI', role: 'admission_officer' },
    ];

    const teachersList = [];
    for (let i = 0; i < demoTeacherSpecs.length; i++) {
      const t = demoTeacherSpecs[i];
      const email = `${t.code.toLowerCase()}@silverdemo.invalid`;
      const fullName = `${t.first} ${t.last}`;
      const { userId } = await ensureAuthUser({
        supabaseAdmin,
        client,
        existingAuthByEmail,
        email,
        password: demoPassword,
        fullName,
        role: t.role,
        schoolCode: school.code,
        resetPassword: resetDemoPasswords,
      });

      await client.query(
        `INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions)
         VALUES ($1, $2, 'teacher', 'active', '["academics.teacher"]'::jsonb)
         ON CONFLICT (school_id, user_id, role) DO UPDATE SET
           status = 'active',
           permissions = EXCLUDED.permissions,
           revoked_at = NULL`,
        [school.id, userId]
      );
      if (t.role !== 'teacher') {
        const extraPerms =
          t.role === 'accountant'
            ? '["finance.read","finance.manage","finance.refund","students.read","reports.export"]'
            : t.role === 'admission_officer'
              ? '["admissions.manage","students.read","students.manage"]'
              : '["exams.manage","academics.manage","students.read","reports.export"]';
        await client.query(
          `INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions)
           VALUES ($1, $2, $3, 'active', $4::jsonb)
           ON CONFLICT (school_id, user_id, role) DO UPDATE SET
             status = 'active',
             permissions = EXCLUDED.permissions,
             revoked_at = NULL`,
          [school.id, userId, t.role, extraPerms]
        );
      }

      for (const [ident, idType] of [
        [email, 'email'],
        [t.code.toLowerCase(), 'employee_code'],
      ]) {
        await client.query(
          `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
           VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (school_id, identifier_normalized) DO UPDATE SET is_active = true`,
          [school.id, userId, ident, idType]
        );
      }

      const phone = `970000${String(1000 + i).slice(-4)}`;
      const tRes = await client.query(
        `INSERT INTO public.teachers (
           school_id, profile_id, employee_code, first_name, last_name, date_of_birth,
           gender, phone, qualification, specialization, experience_years, joining_date,
           address_line1, city, state, pincode, status
         ) VALUES (
           $1, $2, $3, $4, $5, '1988-06-15'::date,
           $6, $7, $8, $9, $10, '2022-04-01'::date,
           'Faculty Campus Quarter', 'Ballia', 'Uttar Pradesh', '221712', 'active'
         )
         ON CONFLICT (school_id, employee_code) DO UPDATE SET profile_id = EXCLUDED.profile_id, status = 'active'
         RETURNING id, employee_code, first_name, last_name`,
        [school.id, userId, t.code, t.first, t.last, t.gender, phone, t.qual, t.spec, 5 + (i % 7)]
      );
      teachersList.push({ ...tRes.rows[0], userId, email, subj: t.subj, role: t.role });
      if (i < 2 || t.role !== 'teacher') {
        credentialsSummary.push({
          portal: t.role === 'teacher' ? 'Teacher' : `Office (${t.role})`,
          loginId: `${t.code} / ${email}`,
          notes: fullName,
        });
      }
    }

    // Assign each Grade 1-12 Sec A/B across 2025-26 & 2026-27 to the 12 teachers
    for (const sess of [sessPrev, sessCurr]) {
      for (let grade = 1; grade <= 12; grade++) {
        const streamCodes = grade >= 11 ? ['SCI', 'COM', 'ART'] : ['GEN'];
        for (const sc of streamCodes) {
          const offId = offeringMap.get(`${sess.id}:${grade}:${sc}`);
          const secNames = grade <= 10 || sc === 'SCI' ? ['A', 'B'] : ['A'];
          for (const secName of secNames) {
            const secId = sectionMap.get(`${offId}:${secName}`);
            const tIdx = (grade + (secName === 'B' ? 5 : 0) + (sc === 'COM' ? 2 : sc === 'ART' ? 4 : 0)) % teachersList.length;
            const mainTeacher = teachersList[tIdx];

            // Class teacher allocation (safe against partial unique index)
            const existingCt = await client.query(
              `SELECT 1 FROM public.teacher_allocations
               WHERE school_id = $1 AND teacher_id = $2 AND academic_session_id = $3
                 AND section_id = $4 AND assignment_type = 'class_teacher' AND subject_id IS NULL AND status = 'active'`,
              [school.id, mainTeacher.id, sess.id, secId]
            );
            if (existingCt.rowCount === 0) {
              await client.query(
                `INSERT INTO public.teacher_allocations
                   (school_id, teacher_id, academic_session_id, class_offering_id, section_id, subject_id, assignment_type, assigned_by)
                 VALUES ($1, $2, $3, $4, $5, NULL, 'class_teacher', $6)`,
                [school.id, mainTeacher.id, sess.id, offId, secId, adminUserId]
              );
            }

            // Subject teacher allocation for Math/English/Subject
            const subObj = subjectMap.get(mainTeacher.subj) || subjectMap.get('MATH');
            const existingSub = await client.query(
              `SELECT 1 FROM public.teacher_allocations
               WHERE school_id = $1 AND teacher_id = $2 AND academic_session_id = $3
                 AND section_id = $4 AND assignment_type = 'subject_teacher' AND subject_id = $5 AND status = 'active'`,
              [school.id, mainTeacher.id, sess.id, secId, subObj.id]
            );
            if (existingSub.rowCount === 0) {
              await client.query(
                `INSERT INTO public.teacher_allocations
                   (school_id, teacher_id, academic_session_id, class_offering_id, section_id, subject_id, assignment_type, assigned_by)
                 VALUES ($1, $2, $3, $4, $5, $6, 'subject_teacher', $7)`,
                [school.id, mainTeacher.id, sess.id, offId, secId, subObj.id, adminUserId]
              );
            }
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // 4. 120 Fictional Enrolled Students (Classes 1-12) + 2025-26 History
    // -------------------------------------------------------------------------
    const demoStudents = [];
    const featuredConfigs = [
      { idx: 1, grade: 10, stream: 'GEN', sec: 'A', gender: 'male' },
      { idx: 2, grade: 5, stream: 'GEN', sec: 'A', gender: 'female' },
      { idx: 3, grade: 12, stream: 'SCI', sec: 'A', gender: 'female' },
      { idx: 4, grade: 1, stream: 'GEN', sec: 'A', gender: 'male' },
    ];

    for (let n = 1; n <= 120; n++) {
      const admNo = `ADM-DEMO-${String(n).padStart(3, '0')}`;
      const feat = featuredConfigs.find((f) => f.idx === n);
      let grade = feat ? feat.grade : Math.ceil(n / 10);
      if (grade > 12) grade = 12;
      let streamCode = 'GEN';
      let secName = n % 2 === 1 ? 'A' : 'B';
      if (grade >= 11) {
        const mod = n % 3;
        streamCode = feat ? feat.stream : mod === 1 ? 'SCI' : mod === 2 ? 'COM' : 'ART';
        secName = streamCode === 'SCI' && n % 2 === 0 ? 'B' : 'A';
      }
      if (feat) secName = feat.sec;

      const gender = feat ? feat.gender : n % 2 === 0 ? 'female' : 'male';
      const person = buildDemoPersonName(n + 10, gender);
      const dobYear = 2026 - (grade + 5);
      const dob = `${dobYear}-${String(((n % 9) + 1)).padStart(2, '0')}-${String(((n % 20) + 5)).padStart(2, '0')}`;

      let profileId = null;
      if (n <= 3) {
        const stuEmail = `student.${n}@silverdemo.invalid`;
        const authRes = await ensureAuthUser({
          supabaseAdmin,
          client,
          existingAuthByEmail,
          email: stuEmail,
          password: demoPassword,
          fullName: `${person.firstName} ${person.lastName}`,
          role: 'student',
          schoolCode: school.code,
          resetPassword: resetDemoPasswords,
        });
        profileId = authRes.userId;
        await client.query(
          `INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions)
           VALUES ($1, $2, 'student', 'active', '["student.self"]'::jsonb)
           ON CONFLICT (school_id, user_id, role) DO UPDATE SET status = 'active', revoked_at = NULL`,
          [school.id, profileId]
        );
        for (const [ident, idType] of [
          [stuEmail, 'email'],
          [admNo.toLowerCase(), 'admission_number'],
        ]) {
          await client.query(
            `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
             VALUES ($1, $2, $3, $4, true)
             ON CONFLICT (school_id, identifier_normalized) DO UPDATE SET is_active = true`,
            [school.id, profileId, ident, idType]
          );
        }
        credentialsSummary.push({
          portal: 'Student',
          loginId: `${admNo} / ${stuEmail}`,
          notes: `${person.firstName} ${person.lastName} (Class ${grade})`,
        });
      }

      const stuRes = await client.query(
        `INSERT INTO public.students (
           school_id, profile_id, admission_number, first_name, last_name, date_of_birth,
           gender, initial_admitted_at, contact_phone, address_line1, city, state, pincode, identity_status
         ) VALUES (
           $1, $2, $3, $4, $5, $6::date,
           $7, '2025-04-01'::date, $8, 'Sample Residential Ward', 'Ballia', 'Uttar Pradesh', '221712', 'active'
         )
         ON CONFLICT (school_id, admission_number) DO UPDATE SET
           profile_id = COALESCE(EXCLUDED.profile_id, public.students.profile_id)
         RETURNING id, admission_number, first_name, last_name`,
        [
          school.id,
          profileId,
          admNo,
          person.firstName,
          person.lastName,
          dob,
          gender,
          `96000${String(10000 + n).slice(-5)}`,
        ]
      );
      const studentRow = stuRes.rows[0];

      // Previous academic year enrollment (2025-26) for Grades >= 2
      let prevEnrId = null;
      if (grade >= 2) {
        const prevGrade = grade - 1;
        const prevStream = prevGrade >= 11 ? streamCode : 'GEN';
        const prevOffId = offeringMap.get(`${sessPrev.id}:${prevGrade}:${prevStream}`);
        const prevSecName = prevGrade <= 10 || prevStream === 'SCI' ? secName : 'A';
        const prevSecId = sectionMap.get(`${prevOffId}:${prevSecName}`);
        const prevRoll = `D${String(n).padStart(3, '0')}`;

        let prevEnr = await client.query(
          `SELECT id FROM public.student_enrollments
           WHERE school_id = $1 AND student_id = $2 AND academic_session_id = $3 LIMIT 1`,
          [school.id, studentRow.id, sessPrev.id]
        );
        if (prevEnr.rowCount === 0) {
          prevEnr = await client.query(
            `INSERT INTO public.student_enrollments (
               school_id, student_id, academic_session_id, class_offering_id, section_id,
               roll_number, enrolled_at, status, entry_type, completed_at, created_by
             ) VALUES (
               $1, $2, $3, $4, $5, $6, '2025-04-01'::date, 'completed', 'new_admission', '2026-03-31'::timestamptz, $7
             )
             RETURNING id`,
            [school.id, studentRow.id, sessPrev.id, prevOffId, prevSecId, prevRoll, adminUserId]
          );
        }
        prevEnrId = prevEnr.rows[0].id;
      }

      // Active 2026-27 enrollment
      const currOffId = offeringMap.get(`${sessCurr.id}:${grade}:${streamCode}`);
      const currSecId = sectionMap.get(`${currOffId}:${secName}`);
      const currRoll = `D${String(n).padStart(3, '0')}`;
      let currEnr = await client.query(
        `SELECT id FROM public.student_enrollments
         WHERE school_id = $1 AND student_id = $2 AND academic_session_id = $3 LIMIT 1`,
        [school.id, studentRow.id, sessCurr.id]
      );
      if (currEnr.rowCount === 0) {
        currEnr = await client.query(
          `INSERT INTO public.student_enrollments (
             school_id, student_id, academic_session_id, class_offering_id, section_id,
             roll_number, enrolled_at, status, entry_type, previous_enrollment_id, created_by
           ) VALUES (
             $1, $2, $3, $4, $5, $6, '2026-04-01'::date, 'active', $7, $8, $9
           )
           RETURNING id`,
          [
            school.id,
            studentRow.id,
            sessCurr.id,
            currOffId,
            currSecId,
            currRoll,
            prevEnrId ? 'promotion' : 'new_admission',
            prevEnrId,
            adminUserId,
          ]
        );
      }

      demoStudents.push({
        index: n,
        ...studentRow,
        grade,
        streamCode,
        secName,
        currOfferingId: currOffId,
        currSectionId: currSecId,
        currEnrollmentId: currEnr.rows[0].id,
        prevOfferingId: grade >= 2 ? offeringMap.get(`${sessPrev.id}:${grade - 1}:${grade - 1 >= 11 ? streamCode : 'GEN'}`) : null,
        prevEnrollmentId: prevEnrId,
      });
    }

    // -------------------------------------------------------------------------
    // 5. 100 Fictional Guardian Records (with Featured Multi-Child & Scoped Parents)
    // -------------------------------------------------------------------------
    for (let g = 1; g <= 100; g++) {
      const grdPhone = `980000${String(g).padStart(4, '0')}`;
      const isFeatured1 = g === 1;
      const isFeatured2 = g === 2;
      const isFeatured3 = g === 3;
      const email = isFeatured1
        ? 'parent.demo@silverdemo.invalid'
        : isFeatured2
          ? 'parent.acad@silverdemo.invalid'
          : isFeatured3
            ? 'parent.fees@silverdemo.invalid'
            : `guardian.${String(g).padStart(3, '0')}@silverdemo.invalid`;
      const person = buildDemoPersonName(g + 200, g % 3 === 0 ? 'female' : 'male');
      const fullName = `${person.firstName} ${person.lastName}`;

      let grdProfileId = null;
      if (g <= 3) {
        const authRes = await ensureAuthUser({
          supabaseAdmin,
          client,
          existingAuthByEmail,
          email,
          password: demoPassword,
          fullName,
          role: 'guardian',
          schoolCode: school.code,
          resetPassword: resetDemoPasswords,
        });
        grdProfileId = authRes.userId;
        await client.query(
          `INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions)
           VALUES ($1, $2, 'guardian', 'active', '["guardian.self"]'::jsonb)
           ON CONFLICT (school_id, user_id, role) DO UPDATE SET status = 'active', revoked_at = NULL`,
          [school.id, grdProfileId]
        );
        const grdCode = `grd-${String(g).padStart(3, '0')}`;
        for (const [ident, idType] of [
          [email, 'email'],
          [grdPhone, 'phone'],
          [grdCode, 'staff_code'],
        ]) {
          await client.query(
            `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
             VALUES ($1, $2, $3, $4, true)
             ON CONFLICT (school_id, identifier_normalized) DO UPDATE SET is_active = true`,
            [school.id, grdProfileId, ident, idType]
          );
        }
        credentialsSummary.push({
          portal: isFeatured1 ? 'Parent (Multi-Child Full)' : isFeatured2 ? 'Parent (Academics Only)' : 'Parent (Fees Only)',
          loginId: `${grdCode.toUpperCase()} / ${email} / ${grdPhone}`,
          notes: fullName,
        });
      }

      let grdRes = await client.query(
        `SELECT id FROM public.guardians WHERE school_id = $1 AND lower(email) = $2 LIMIT 1`,
        [school.id, email]
      );
      if (grdRes.rowCount === 0) {
        grdRes = await client.query(
          `INSERT INTO public.guardians (school_id, profile_id, full_name, email, phone, address_line1, city, state, status)
           VALUES ($1, $2, $3, $4, $5, 'Guardian Demo Locality', 'Ballia', 'Uttar Pradesh', 'active')
           RETURNING id`,
          [school.id, grdProfileId, fullName, email, grdPhone]
        );
      } else if (grdProfileId) {
        await client.query(
          `UPDATE public.guardians SET profile_id = COALESCE(profile_id, $2) WHERE id = $1`,
          [grdRes.rows[0].id, grdProfileId]
        );
      }
      const guardianId = grdRes.rows[0].id;

      // Link guardians to students cleanly
      if (isFeatured1) {
        for (const stu of [demoStudents[0], demoStudents[1]]) {
          await client.query(
            `INSERT INTO public.student_guardians (school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at)
             VALUES ($1, $2, $3, 'father', 'verified', 'full', true, $4, now())
             ON CONFLICT (school_id, student_id, guardian_id) DO NOTHING`,
            [school.id, stu.id, guardianId, adminUserId]
          );
        }
      } else if (isFeatured2) {
        await client.query(
          `INSERT INTO public.student_guardians (school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at)
           VALUES ($1, $2, $3, 'mother', 'verified', 'academics_only', true, $4, now())
           ON CONFLICT (school_id, student_id, guardian_id) DO NOTHING`,
          [school.id, demoStudents[2].id, guardianId, adminUserId]
        );
      } else if (isFeatured3) {
        await client.query(
          `INSERT INTO public.student_guardians (school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at)
           VALUES ($1, $2, $3, 'father', 'verified', 'fees_only', true, $4, now())
           ON CONFLICT (school_id, student_id, guardian_id) DO NOTHING`,
          [school.id, demoStudents[3].id, guardianId, adminUserId]
        );
      } else {
        const stuIndex = g + 1; // Links 4..100 cleanly + overlaps some sibling pairs cleanly
        const targetStu = demoStudents[Math.min(demoStudents.length - 1, stuIndex)];
        await client.query(
          `INSERT INTO public.student_guardians (school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at)
           VALUES ($1, $2, $3, 'father', 'verified', 'full', true, $4, now())
           ON CONFLICT (school_id, student_id, guardian_id) DO NOTHING`,
          [school.id, targetStu.id, guardianId, adminUserId]
        );
      }
    }

    // -------------------------------------------------------------------------
    // 6. Fee Categories, Class 1-12 Structures, Charges & Cash Receipts
    // -------------------------------------------------------------------------
    const feeCats = new Map();
    for (const [code, name, desc] of [
      ['TUITION', 'Monthly Tuition Fee', 'Recurring monthly academic tuition fee'],
      ['ANNUAL', 'Annual Development Fee', 'Yearly academic facilities charge'],
      ['EXAM', 'Examination Fee', 'Term examination administration charge'],
      ['ADMISSION', 'Admission & Registration Fee', 'One-time admission charge'],
    ]) {
      const fcRes = await client.query(
        `INSERT INTO public.fee_categories (school_id, code, name, description, is_active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (school_id, code) DO UPDATE SET is_active = true
         RETURNING id`,
        [school.id, code, name, desc]
      );
      feeCats.set(code, fcRes.rows[0].id);
    }
    const tuitionCatId = feeCats.get('TUITION');

    const structureMap = new Map();
    for (const sess of [sessPrev, sessCurr]) {
      const dueStr = sess.name === '2025-26' ? '2025-04-10' : '2026-04-10';
      for (let grade = 1; grade <= 12; grade++) {
        const basePaise = (600 + grade * 100) * 100;
        const streamCodes = grade >= 11 ? ['SCI', 'COM', 'ART'] : ['GEN'];
        for (const sc of streamCodes) {
          const offId = offeringMap.get(`${sess.id}:${grade}:${sc}`);
          let fsRes = await client.query(
            `SELECT id, amount_paise FROM public.fee_structures
             WHERE school_id = $1 AND academic_session_id = $2 AND class_offering_id = $3 AND fee_category_id = $4 AND is_active = true
             LIMIT 1`,
            [school.id, sess.id, offId, tuitionCatId]
          );
          if (fsRes.rowCount === 0) {
            fsRes = await client.query(
              `INSERT INTO public.fee_structures (
                 school_id, academic_session_id, class_offering_id, fee_category_id,
                 amount_paise, frequency, due_day_of_month, due_date, is_active, version
               ) VALUES ($1, $2, $3, $4, $5, 'monthly', 10, $6::date, true, 1)
               RETURNING id, amount_paise`,
              [school.id, sess.id, offId, tuitionCatId, basePaise, dueStr]
            );
          }
          structureMap.set(`${sess.id}:${offId}`, fsRes.rows[0]);
        }
      }
    }

    // Issue charges & counter receipts cleanly (Apr-Jun paid for sample, Jul due for live counter demo)
    const currPeriods = [
      { key: '2026-04', label: 'April 2026', due: '2026-04-10', paidForMod: 1 },
      { key: '2026-05', label: 'May 2026', due: '2026-05-10', paidForMod: 2 },
      { key: '2026-06', label: 'June 2026', due: '2026-06-10', paidForMod: 0 },
      { key: '2026-07', label: 'July 2026', due: '2026-07-10', paidForMod: 0 },
    ];
    for (const stu of demoStudents) {
      const struct = structureMap.get(`${sessCurr.id}:${stu.currOfferingId}`);
      const amountPaise = Number(struct.amount_paise);

      for (const p of currPeriods) {
        const shouldPay = p.paidForMod > 0 && (p.paidForMod === 1 || stu.index % 2 === 0);
        const sfRes = await client.query(
          `INSERT INTO public.student_fees (
             school_id, student_id, enrollment_id, academic_session_id, fee_structure_id,
             fee_category_id, period_key, month_label, description_snapshot,
             amount_paise, discount_paise, paid_paise, status, due_date
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9,
             $10, 0, $11, $12, $13::date
           )
           ON CONFLICT (school_id, enrollment_id, fee_category_id, period_key) DO NOTHING
           RETURNING id`,
          [
            school.id,
            stu.id,
            stu.currEnrollmentId,
            sessCurr.id,
            struct.id,
            tuitionCatId,
            p.key,
            p.label,
            `Monthly Tuition Fee — ${p.label}`,
            amountPaise,
            shouldPay ? amountPaise : 0,
            shouldPay ? 'paid' : 'due',
            p.due,
          ]
        );

        if (shouldPay && sfRes.rowCount > 0) {
          const studentFeeId = sfRes.rows[0].id;
          const idem = `demo-cash-${stu.admission_number}-${p.key}`;
          const fpRes = await client.query(
            `INSERT INTO public.fee_payments (
               school_id, student_id, method, environment, amount_paise, status,
               collected_by, collection_date, idempotency_key, remarks
             ) VALUES (
               $1, $2, 'cash', 'test', $3, 'posted',
               $4, $5::date, $6, 'Sample demo counter cash payment'
             )
             ON CONFLICT (school_id, idempotency_key) DO NOTHING
             RETURNING id`,
            [school.id, stu.id, amountPaise, adminUserId, p.due, idem]
          );
          if (fpRes.rowCount > 0) {
            const paymentId = fpRes.rows[0].id;
            await client.query(
              `INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise)
               VALUES ($1, $2, $3, $4)`,
              [school.id, paymentId, studentFeeId, amountPaise]
            );
            const rcptNo = `RCPT-DEMO-2026-${String(stu.index).padStart(3, '0')}-${p.key.slice(-2)}`;
            await client.query(
              `INSERT INTO public.receipts (school_id, payment_id, receipt_number, snapshot_json)
               VALUES ($1, $2, $3, $4::jsonb)
               ON CONFLICT (school_id, receipt_number) DO NOTHING`,
              [
                school.id,
                paymentId,
                rcptNo,
                JSON.stringify({
                  receiptNumber: rcptNo,
                  studentName: `${stu.first_name} ${stu.last_name}`,
                  admissionNumber: stu.admission_number,
                  method: 'cash',
                  amountPaise,
                  allocations: [{ feeId: studentFeeId, label: `Monthly Tuition Fee — ${p.label}`, amountPaise }],
                }),
              ]
            );
          }
        }
      }

      // Historical 2025-26 Fee record (paid) for multi-year fee history verification
      if (stu.prevEnrollmentId && stu.prevOfferingId) {
        const histStruct = structureMap.get(`${sessPrev.id}:${stu.prevOfferingId}`);
        const histPaise = Number(histStruct.amount_paise);
        const hSf = await client.query(
          `INSERT INTO public.student_fees (
             school_id, student_id, enrollment_id, academic_session_id, fee_structure_id,
             fee_category_id, period_key, month_label, description_snapshot,
             amount_paise, discount_paise, paid_paise, status, due_date
           ) VALUES (
             $1, $2, $3, $4, $5, $6, '2026-01', 'January 2026', 'Monthly Tuition Fee — January 2026',
             $7, 0, $7, 'paid', '2026-01-10'::date
           )
           ON CONFLICT (school_id, enrollment_id, fee_category_id, period_key) DO NOTHING
           RETURNING id`,
          [school.id, stu.id, stu.prevEnrollmentId, sessPrev.id, histStruct.id, tuitionCatId, histPaise]
        );
        if (hSf.rowCount > 0) {
          const idem = `demo-hist-cash-${stu.admission_number}-2026-01`;
          const fpRes = await client.query(
            `INSERT INTO public.fee_payments (
               school_id, student_id, method, environment, amount_paise, status,
               collected_by, collection_date, idempotency_key, remarks
             ) VALUES (
               $1, $2, 'cash', 'test', $3, 'posted',
               $4, '2026-01-10'::date, $5, 'Historical 2025-26 demo payment'
             )
             ON CONFLICT (school_id, idempotency_key) DO NOTHING
             RETURNING id`,
            [school.id, stu.id, histPaise, adminUserId, idem]
          );
          if (fpRes.rowCount > 0) {
            const paymentId = fpRes.rows[0].id;
            await client.query(
              `INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise)
               VALUES ($1, $2, $3, $4)`,
              [school.id, paymentId, hSf.rows[0].id, histPaise]
            );
            const rcptNo = `RCPT-DEMO-2025-${String(stu.index).padStart(3, '0')}`;
            await client.query(
              `INSERT INTO public.receipts (school_id, payment_id, receipt_number, snapshot_json)
               VALUES ($1, $2, $3, $4::jsonb)
               ON CONFLICT (school_id, receipt_number) DO NOTHING`,
              [
                school.id,
                paymentId,
                rcptNo,
                JSON.stringify({
                  receiptNumber: rcptNo,
                  studentName: `${stu.first_name} ${stu.last_name}`,
                  admissionNumber: stu.admission_number,
                  method: 'cash',
                  amountPaise: histPaise,
                  allocations: [{ feeId: hSf.rows[0].id, label: 'Monthly Tuition Fee — January 2026', amountPaise: histPaise }],
                }),
              ]
            );
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // 7. Weekly Timetable, Attendance, Homework, Exams & Published Report Cards
    // -------------------------------------------------------------------------
    const activeTeacherBusy = new Set();
    const subjCycle = ['HINDI', 'ENG', 'MATH', 'SCI'];
    for (let grade = 1; grade <= 12; grade++) {
      const sc = grade >= 11 ? 'SCI' : 'GEN';
      const offId = offeringMap.get(`${sessCurr.id}:${grade}:${sc}`);
      const secId = sectionMap.get(`${offId}:A`);
      for (let day = 1; day <= 6; day++) {
        for (let pIdx = 0; pIdx < 2; pIdx++) {
          const period = periodsList[pIdx];
          if (!period) continue;
          const teacher = teachersList[(grade + day + pIdx) % teachersList.length];
          const tKey = `${day}:${period.id}:${teacher.id}`;
          if (activeTeacherBusy.has(tKey)) continue;
          const sub = subjectMap.get(grade >= 11 ? (pIdx === 0 ? 'PHY' : 'CHEM') : subjCycle[(day + pIdx) % subjCycle.length]);
          await client.query(
            `INSERT INTO public.timetable_slots (
               school_id, academic_session_id, section_id, period_id, day_of_week, subject_id, teacher_id, room_label, status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
             ON CONFLICT DO NOTHING`,
            [school.id, sessCurr.id, secId, period.id, day, sub.id, teacher.id, `Room ${100 + grade}`]
          );
          activeTeacherBusy.add(tKey);
        }
      }
    }

    // Sample Attendance (past 5 school days for Grades 1-9, leaving Grade 10 pending today!)
    const recentDates = getISTRecentSchoolDates(5);
    for (const stu of demoStudents) {
      if (stu.grade <= 9) {
        for (let dIdx = 0; dIdx < recentDates.length; dIdx++) {
          const stVal = (stu.index + dIdx) % 15 === 0 ? 'absent' : (stu.index + dIdx) % 19 === 0 ? 'late' : 'present';
          await client.query(
            `INSERT INTO public.attendance (school_id, enrollment_id, academic_session_id, attendance_date, status, recorded_by)
             VALUES ($1, $2, $3, $4::date, $5, $6)
             ON CONFLICT (school_id, enrollment_id, attendance_date) DO NOTHING`,
            [school.id, stu.currEnrollmentId, sessCurr.id, recentDates[dIdx], stVal, adminUserId]
          );
        }
      }
      if (stu.prevEnrollmentId) {
        await client.query(
          `INSERT INTO public.attendance (school_id, enrollment_id, academic_session_id, attendance_date, status, recorded_by)
           VALUES ($1, $2, $3, '2026-01-15'::date, 'present', $4)
           ON CONFLICT (school_id, enrollment_id, attendance_date) DO NOTHING`,
          [school.id, stu.prevEnrollmentId, sessPrev.id, adminUserId]
        );
      }
    }

    // Sample Homework for Class 10 Sec A & Class 5 Sec A
    for (const featStu of [demoStudents[0], demoStudents[1]]) {
      const tRow = teachersList[0];
      const hwTitle = `DEMO Practice Worksheet — Class ${featStu.grade}`;
      const existingHw = await client.query(
        `SELECT id FROM public.homework WHERE school_id = $1 AND academic_session_id = $2 AND section_id = $3 AND title = $4 LIMIT 1`,
        [school.id, sessCurr.id, featStu.currSectionId, hwTitle]
      );
      if (existingHw.rowCount === 0) {
        await client.query(
          `INSERT INTO public.homework (school_id, academic_session_id, section_id, subject_id, teacher_id, title, instructions, due_date, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'Complete exercises 1 to 10 neatly in the class notebook.', (CURRENT_DATE + 4), 'published')`,
          [school.id, sessCurr.id, featStu.currSectionId, subjectMap.get('MATH').id, tRow.id, hwTitle]
        );
      }
    }

    // Exams & Historical / Current Report Cards
    const examDefs = [
      {
        sess: sessPrev,
        name: '2025-26 Annual Examination (Demo)',
        type: 'annual',
        start: '2026-03-01',
        end: '2026-03-18',
        published: true,
        status: 'published',
      },
      {
        sess: sessCurr,
        name: '2026-27 Half-Yearly Examination (Demo)',
        type: 'half_yearly',
        start: '2026-10-05',
        end: '2026-10-18',
        published: true,
        status: 'published',
      },
      {
        sess: sessCurr,
        name: '2026-27 Unit Test 2 (Demo)',
        type: 'unit_test',
        start: '2026-12-01',
        end: '2026-12-07',
        published: false,
        status: 'draft',
      },
    ];

    for (const exSpec of examDefs) {
      let exRes = await client.query(
        `SELECT id, publish_version FROM public.exams WHERE school_id = $1 AND academic_session_id = $2 AND name = $3 LIMIT 1`,
        [school.id, exSpec.sess.id, exSpec.name]
      );
      let isNewExam = false;
      if (exRes.rowCount === 0) {
        isNewExam = true;
        exRes = await client.query(
          `INSERT INTO public.exams (
             school_id, academic_session_id, name, exam_type, start_date, end_date,
             status, is_published, published_at, published_by, publish_version
           ) VALUES (
             $1, $2, $3, $4, $5::date, $6::date,
             $7, $8, $9, $10, $11
           )
           RETURNING id, publish_version`,
          [
            school.id,
            exSpec.sess.id,
            exSpec.name,
            exSpec.type,
            exSpec.start,
            exSpec.end,
            exSpec.status,
            exSpec.published,
            exSpec.published ? new Date().toISOString() : null,
            exSpec.published ? adminUserId : null,
            exSpec.published ? 1 : 0,
          ]
        );
      }
      const examId = exRes.rows[0].id;

      // Map subjects for Class 5, Class 10, Class 12 SCI so exams & report cards work cleanly
      const targetPairs = [
        { grade: exSpec.sess.id === sessPrev.id ? 9 : 10, sc: 'GEN', subCodes: ['HINDI', 'ENG', 'MATH', 'SCI', 'SST'] },
        { grade: exSpec.sess.id === sessPrev.id ? 4 : 5, sc: 'GEN', subCodes: ['HINDI', 'ENG', 'MATH', 'SCI'] },
        { grade: exSpec.sess.id === sessPrev.id ? 11 : 12, sc: 'SCI', subCodes: ['HINDI', 'ENG', 'PHY', 'CHEM', 'MATH'] },
      ];

      for (const tp of targetPairs) {
        const offId = offeringMap.get(`${exSpec.sess.id}:${tp.grade}:${tp.sc}`);
        const examSubIds = [];
        for (const sc of tp.subCodes) {
          const subObj = subjectMap.get(sc);
          let esRes = await client.query(
            `SELECT id FROM public.exam_subjects WHERE school_id = $1 AND exam_id = $2 AND class_offering_id = $3 AND subject_id = $4 LIMIT 1`,
            [school.id, examId, offId, subObj.id]
          );
          if (esRes.rowCount === 0) {
            esRes = await client.query(
              `INSERT INTO public.exam_subjects (school_id, exam_id, class_offering_id, subject_id, max_marks, pass_marks)
               VALUES ($1, $2, $3, $4, 100, 33)
               RETURNING id`,
              [school.id, examId, offId, subObj.id]
            );
          }
          examSubIds.push({ examSubjectId: esRes.rows[0].id, subName: subObj.name, subCode: subObj.code });
        }

        if (isNewExam && exSpec.published) {
          const enrMatches = demoStudents.filter((s) =>
            exSpec.sess.id === sessPrev.id ? s.prevOfferingId === offId && s.prevEnrollmentId : s.currOfferingId === offId
          );
          for (const stu of enrMatches) {
            const targetEnrId = exSpec.sess.id === sessPrev.id ? stu.prevEnrollmentId : stu.currEnrollmentId;
            const subjectSnap = [];
            let totalObt = 0;
            for (let sIdx = 0; sIdx < examSubIds.length; sIdx++) {
              const esItem = examSubIds[sIdx];
              const score = 68 + ((stu.index * 7 + sIdx * 5) % 28);
              const grade = score >= 91 ? 'A1' : score >= 81 ? 'A2' : score >= 71 ? 'B1' : 'B2';
              totalObt += score;
              await client.query(
                `INSERT INTO public.student_marks (
                   school_id, exam_subject_id, enrollment_id, marks_obtained, assessment_status, submission_state, grade, entered_by
                 ) VALUES ($1, $2, $3, $4, 'present', 'published', $5, $6)
                 ON CONFLICT (school_id, exam_subject_id, enrollment_id) DO NOTHING`,
                [school.id, esItem.examSubjectId, targetEnrId, score, grade, adminUserId]
              );
              subjectSnap.push({
                subject: esItem.subName,
                code: esItem.subCode,
                maxMarks: 100,
                passMarks: 33,
                obtained: score,
                status: 'present',
                grade,
              });
            }
            const totalMax = examSubIds.length * 100;
            const pct = Math.round((totalObt / totalMax) * 10000) / 100;
            await client.query(
              `INSERT INTO public.report_cards (school_id, exam_id, enrollment_id, publish_version, snapshot_json, published_by)
               VALUES ($1, $2, $3, 1, $4::jsonb, $5)
               ON CONFLICT (school_id, exam_id, enrollment_id, publish_version) DO NOTHING`,
              [
                school.id,
                examId,
                targetEnrId,
                JSON.stringify({
                  examName: exSpec.name,
                  publishVersion: 1,
                  studentName: `${stu.first_name} ${stu.last_name}`,
                  admissionNumber: stu.admission_number,
                  className: `Class ${tp.grade}${tp.sc !== 'GEN' ? ` (${tp.sc})` : ''}`,
                  sectionName: stu.secName,
                  totalObtained: totalObt,
                  totalMax,
                  percentage: pct,
                  overallGrade: pct >= 80 ? 'A2' : 'B1',
                  resultStatus: 'PASS',
                  subjects: subjectSnap,
                }),
                adminUserId,
              ]
            );
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // 8. 8 Pending Synthetic Admissions + Verified Demo Cloudinary Docs (if configured)
    // -------------------------------------------------------------------------
    const sampleAssetsByDocType = new Map();
    if (
      cloudinaryV2 &&
      process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
    ) {
      try {
        cloudinaryV2.config({
          cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
          api_key: process.env.CLOUDINARY_API_KEY,
          api_secret: process.env.CLOUDINARY_API_SECRET,
          secure: true,
        });
        const rootPrefix = (process.env.CLOUDINARY_UPLOAD_FOLDER || 'sms-dev').replace(/\/+$/, '');
        for (const docType of ['birth_certificate', 'student_photo']) {
          const folderPath = `${rootPrefix}/schools/${school.code.toLowerCase()}/admissions/2026-27/app-demo-2026-001/${docType}`;
          const up = await cloudinaryV2.uploader.upload(`data:image/png;base64,${SAMPLE_PNG_BASE64}`, {
            public_id: `${folderPath}/demo-sample-${docType}`,
            resource_type: 'image',
            type: 'authenticated',
            overwrite: true,
          });
          sampleAssetsByDocType.set(docType, {
            publicId: up.public_id,
            secureUrl: up.secure_url,
            cloudinaryAssetId: up.asset_id,
            folderPath,
            bytes: up.bytes || 70,
          });
        }
      } catch {
        sampleAssetsByDocType.clear();
      }
    }

    const pendingAppSpecs = [
      { ref: 'APP-DEMO-2026-001', first: 'Ishaan', last: 'Trivedi', cls: 'Class 6', status: 'under_review' },
      { ref: 'APP-DEMO-2026-002', first: 'Meera', last: 'Chaudhary', cls: 'Class 9', status: 'received' },
      { ref: 'APP-DEMO-2026-003', first: 'Kabir', last: 'Rathore', cls: 'Class 11', stream: 'Science', status: 'under_review' },
      { ref: 'APP-DEMO-2026-004', first: 'Saanvi', last: 'Agrawal', cls: 'Class 4', status: 'correction_requested' },
      { ref: 'APP-DEMO-2026-005', first: 'Arjun', last: 'Maurya', cls: 'Class 7', status: 'received' },
      { ref: 'APP-DEMO-2026-006', first: 'Aanya', last: 'Saxena', cls: 'Class 11', stream: 'Commerce', status: 'received' },
      { ref: 'APP-DEMO-2026-007', first: 'Dev', last: 'Chauhan', cls: 'Class 2', status: 'under_review' },
      { ref: 'APP-DEMO-2026-008', first: 'Tanya', last: 'Jaiswal', cls: 'Class 8', status: 'received' },
    ];

    for (let i = 0; i < pendingAppSpecs.length; i++) {
      const a = pendingAppSpecs[i];
      const gradeNum = Number(a.cls.replace('Class ', '')) || 6;
      const sc = a.stream === 'Commerce' ? 'COM' : a.stream === 'Science' ? 'SCI' : 'GEN';
      const offId = offeringMap.get(`${sessCurr.id}:${gradeNum}:${sc}`) || null;
      const insAdm = await client.query(
        `INSERT INTO public.admissions (
           school_id, application_number, status_lookup_token_hash, academic_session_id, class_offering_id,
           applying_for_class, stream, student_first_name, student_last_name, date_of_birth, gender,
           parent_name, parent_relationship, email, phone, address_line1, city, state, pincode,
           previous_class, previous_board, status, admin_remarks
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, '2014-05-12'::date, $10,
           $11, 'father', $12, $13, 'Demo Applicant Colony', 'Ballia', 'Uttar Pradesh', '221712',
           $14, 'U.P. Board', $15, $16
         )
         ON CONFLICT (school_id, application_number) DO NOTHING
         RETURNING id`,
        [
          school.id,
          a.ref,
          sha256Hex(`demo-track-${a.ref}`),
          sessCurr.id,
          offId,
          a.cls,
          a.stream || null,
          a.first,
          a.last,
          i % 2 === 0 ? 'male' : 'female',
          `Guardian of ${a.first} ${a.last}`,
          `applicant.${i + 1}@silverdemo.invalid`,
          `950000${String(1000 + i).slice(-4)}`,
          `Class ${Math.max(1, gradeNum - 1)}`,
          a.status,
          a.status === 'correction_requested' ? 'Please re-upload a clearer Birth Certificate copy.' : null,
        ]
      );

      if (i === 0 && sampleAssetsByDocType.size > 0) {
        let admId = insAdm.rows[0]?.id ?? null;
        if (!admId) {
          const existingAdm = await client.query(
            `SELECT id FROM public.admissions WHERE school_id = $1 AND application_number = $2 LIMIT 1`,
            [school.id, a.ref]
          );
          admId = existingAdm.rows[0]?.id ?? null;
        }
        if (!admId) continue;
        for (const [docType, asset] of sampleAssetsByDocType.entries()) {
          const existingDoc = await client.query(
            `SELECT 1 FROM public.admission_documents
             WHERE school_id = $1 AND admission_id = $2 AND document_type = $3 LIMIT 1`,
            [school.id, admId, docType]
          );
          if (existingDoc.rowCount > 0) continue;

          let ma = await client.query(
            `SELECT id FROM public.media_assets
             WHERE school_id = $1 AND public_id = $2 LIMIT 1`,
            [school.id, asset.publicId]
          );
          if (ma.rowCount === 0) {
            ma = await client.query(
              `INSERT INTO public.media_assets (
                 school_id, purpose, delivery_mode, public_id, asset_folder, document_type,
                 resource_type, format, bytes, secure_url, cloudinary_asset_id, owner_type, owner_id,
                 uploaded_by, status, metadata
               ) VALUES (
                 $1, 'admission_document', 'authenticated', $2, $3, $4,
                 'image', 'png', $5, $6, $7, 'admission', $8,
                 $9, 'verified', '{"seededDemo":true}'::jsonb
               ) RETURNING id`,
              [
                school.id,
                asset.publicId,
                asset.folderPath,
                docType,
                asset.bytes,
                asset.secureUrl,
                asset.cloudinaryAssetId,
                admId,
                adminUserId,
              ]
            );
          }

          const ad = await client.query(
            `INSERT INTO public.admission_documents (
               school_id, admission_id, media_asset_id, document_type, verification_status,
               current_version_number, is_required, verified_by, verified_at
             ) VALUES ($1, $2, $3, $4, 'verified', 1, true, $5, now())
             RETURNING id`,
            [school.id, admId, ma.rows[0].id, docType, adminUserId]
          );
          await client.query(
            `INSERT INTO public.admission_document_versions (
               school_id, admission_document_id, version_number, media_asset_id, document_type,
               verification_status, uploaded_by_context, reviewer_id, reviewed_at, is_active
             ) VALUES ($1, $2, 1, $3, $4, 'verified', 'admin', $5, now(), true)`,
            [school.id, ad.rows[0].id, ma.rows[0].id, docType, adminUserId]
          );
        }
      }
    }

    // -------------------------------------------------------------------------
    // 9. 5 Published Notices & 3 Gallery Albums (Real Public Campus Images)
    // -------------------------------------------------------------------------
    const demoNotices = [
      {
        title: 'Academic Session 2026-27 Classes & Timetable Circular',
        content: 'All students from Classes 1 to 12 are advised to follow the updated period timetable published in Student & Parent portals.',
        category: 'Academic',
        audience: 'public',
        important: true,
      },
      {
        title: 'Admissions Open for Academic Year 2026-27 (Classes 1 to 12)',
        content: 'Online admission applications and document verification are open through our school website Admission Portal.',
        category: 'Admissions',
        audience: 'public',
        important: true,
      },
      {
        title: 'Faculty Exam Evaluation & Marks Review Reminder',
        content: 'Class teachers and subject teachers are requested to submit pending Unit Test 2 marks via the Teacher Portal.',
        category: 'Faculty',
        audience: 'teachers',
        important: false,
      },
      {
        title: 'Monthly Tuition Fee Counter Timing Notice',
        content: 'Fee counter cash collections and official printed receipts are available from 08:30 AM to 01:30 PM on school working days.',
        category: 'Accounts',
        audience: 'guardians',
        important: false,
      },
      {
        title: 'Annual Science Exhibition & Quiz Schedule',
        content: 'Students from Classes 6 to 12 may submit Science project ideas with their respective Science teachers by Friday.',
        category: 'Events',
        audience: 'students',
        important: false,
      },
    ];
    for (const n of demoNotices) {
      const exists = await client.query(
        `SELECT 1 FROM public.notices WHERE school_id = $1 AND title = $2 LIMIT 1`,
        [school.id, n.title]
      );
      if (exists.rowCount === 0) {
        await client.query(
          `INSERT INTO public.notices (
             school_id, academic_session_id, title, content, category, target_audience,
             is_important, status, publish_date, author_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'published', CURRENT_DATE, $8)`,
          [school.id, sessCurr.id, n.title, n.content, n.category, n.audience, n.important, adminUserId]
        );
      }
    }

    const albumDefs = [
      { title: 'Science & Computer Laboratories', category: 'Academic', img: '/images/lab.png', desc: 'Hands-on Physics, Chemistry, and Biology practical sessions.' },
      { title: 'School Library & Reading Hall', category: 'Campus', img: '/images/library.png', desc: 'Quiet study zone with textbooks and reference collections.' },
      { title: 'Annual Sports & Cultural Events', category: 'Sports', img: '/images/sports.png', desc: 'Campus athletics, morning assembly, and cultural celebrations.' },
    ];
    for (const alb of albumDefs) {
      let aRes = await client.query(
        `SELECT id FROM public.gallery_albums WHERE school_id = $1 AND title = $2 LIMIT 1`,
        [school.id, alb.title]
      );
      if (aRes.rowCount === 0) {
        aRes = await client.query(
          `INSERT INTO public.gallery_albums (school_id, title, description, category, cover_image_url, is_published, created_by)
           VALUES ($1, $2, $3, $4, $5, true, $6)
           RETURNING id`,
          [school.id, alb.title, alb.desc, alb.category, alb.img, adminUserId]
        );
        await client.query(
          `INSERT INTO public.gallery_images (school_id, album_id, title, caption, secure_url, resource_type, is_featured)
           VALUES ($1, $2, $3, $4, $5, 'image', true)`,
          [school.id, aRes.rows[0].id, alb.title, alb.desc, alb.img]
        );
      }
    }

    await client.query('COMMIT');

    console.log('\n====================================================================');
    console.log(`Client demo dataset synchronized cleanly for school '${school.code}'`);
    console.log('====================================================================');
    console.log('Summary:');
    console.log('  • Academic Sessions : 2025-26 (archived), 2026-27 (active), 2027-28 (draft)');
    console.log('  • Classes           : Class 1 to Class 12 (with Science/Commerce/Arts streams & Sections A/B)');
    console.log('  • Teachers          : 12 synthetic demo faculty & office staff (EMP-DEMO-01..12)');
    console.log('  • Students          : 120 synthetic enrolled students (ADM-DEMO-001..120) + 2025-26 history');
    console.log('  • Guardians         : 100 synthetic verified parent profiles (multi-child & scoped demos)');
    console.log('  • Admissions        : 8 pending synthetic applications (APP-DEMO-2026-001..008)');
    console.log('  • Exams & Reports   : 2025-26 Annual (published), 2026-27 Half-Yearly (published), Unit Test 2 (draft)');
    console.log('  • Finance           : Class 1-12 fee structures, paid cash receipts & pending dues');
    console.log('  • Website           : 5 circulars & 3 campus gallery albums');
    console.log('\nIsolated Demo Credentials (secret omitted — uses caller-supplied DEMO_USER_PASSWORD / --password):');
    console.log('  Temporary Demo Password : [REDACTED FROM LOGS]');
    for (const row of credentialsSummary) {
      console.log(`  - ${row.portal.padEnd(28)} : ${row.loginId}  (${row.notes})`);
    }
    console.log('====================================================================\n');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Demo seed failed:', err.message);
  process.exit(1);
});
