import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');
const { createClient } = require('@supabase/supabase-js');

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
      // Ignore missing optional env file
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

function isPlaceholder(val) {
  if (!val) return true;
  const t = val.trim();
  return !t || t.includes('replace_with_') || t.includes('your_');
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
          const stat = fsSync.statSync(caPath);
          if (stat.isFile()) {
            return { rejectUnauthorized: true, ca: fsSync.readFileSync(caPath, 'utf8') };
          }
        } catch {
          // Use system CA store cleanly
        }
      }
      return { rejectUnauthorized: true };
    }
  } catch {
    // Fallback to pg default
  }
  return undefined;
}

function resolveSessionSpec(requestedRaw) {
  const now = new Date();
  const calYear = now.getFullYear();
  const calMonth = now.getMonth() + 1;
  const defaultStartYear = calMonth >= 4 ? calYear : calYear - 1;
  const requested = (requestedRaw || '').trim();
  const match = requested.match(/^(\d{4})[-–](\d{2,4})?$/);
  const startYear = match ? Number(match[1]) : defaultStartYear;
  const endYear = startYear + 1;
  return {
    name: `${startYear}-${String(endYear).slice(-2)}`,
    startDate: `${startYear}-04-01`,
    endDate: `${endYear}-03-31`,
  };
}

async function promptHiddenPassword(promptLabel) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return '';
  }
  return new Promise((resolve) => {
    process.stdout.write(promptLabel);
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let password = '';

    const cleanup = () => {
      stdin.removeListener('data', onData);
      if (stdin.isTTY) stdin.setRawMode(wasRaw);
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          cleanup();
          process.stdout.write('\n');
          process.exit(1);
        } else if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(password);
          return;
        } else if (ch === '\u0008' || ch === '\u007f') {
          if (password.length > 0) {
            password = password.slice(0, -1);
            process.stdout.write('\b \b');
          }
        } else if (ch >= ' ') {
          password += ch;
          process.stdout.write('*');
        }
      }
    };

    stdin.on('data', onData);
  });
}

async function main() {
  await loadLocalEnvIfUnset();
  const cli = parseCliArgs();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;
  const databaseUrl = process.env.DATABASE_URL;

  if (isPlaceholder(supabaseUrl) || isPlaceholder(supabaseSecretKey) || isPlaceholder(databaseUrl)) {
    throw new Error(
      'Missing required hosted Supabase configuration. Ensure NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, and DATABASE_URL are set in apps/web/.env.local or shell environment.'
    );
  }

  const adminEmail = (cli.email || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  let adminPassword = cli.password || process.env.ADMIN_PASSWORD || '';
  if (!adminPassword) {
    adminPassword = await promptHiddenPassword(
      `Enter initial administrator password (>= 8 chars) for ${adminEmail || 'admin'}: `
    );
  }
  adminPassword = adminPassword.trim();
  const adminFullName = (cli.name || process.env.ADMIN_FULL_NAME || 'School Administrator').trim();
  const adminPhone = (cli.phone || process.env.ADMIN_PHONE || '').trim() || null;
  const adminStaffCode = (cli['staff-code'] || process.env.ADMIN_STAFF_CODE || 'ADMIN-01').trim();

  const schoolCode = (cli['school-code'] || process.env.SCHOOL_CODE || 'SDICUSASA').trim().toUpperCase();
  const schoolName = (cli['school-name'] || process.env.SCHOOL_NAME || 'Samudri Devi Inter College, Usasa, Ballia').trim();
  const schoolShortName = (cli['school-short-name'] || process.env.SCHOOL_SHORT_NAME || 'SDIC USASA').trim();
  const schoolBoard = (cli.board || process.env.SCHOOL_BOARD || 'Affiliated to U.P. Board').trim();
  const allowExistingUpdate = cli['update-existing'] === 'true';
  const markActivated = cli.activated === 'true';
  const sessionSpec = resolveSessionSpec(cli.session || process.env.INITIAL_ACADEMIC_SESSION);

  if (!adminEmail || !adminEmail.includes('@')) {
    throw new Error('Valid administrator email is required (ADMIN_EMAIL or --email=...).');
  }
  if (!adminPassword || adminPassword.length < 8) {
    throw new Error('Administrator temporary password must be at least 8 characters (ADMIN_PASSWORD, --password=..., or interactive TTY input).');
  }

  const ssl = resolvePgSslOption(databaseUrl);
  const pool = new Pool({
    connectionString: databaseUrl,
    ...(ssl !== undefined ? { ssl } : {}),
  });
  const client = await pool.connect();
  const supabaseAdmin = createClient(supabaseUrl, supabaseSecretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const schemaCheck = await client.query(`SELECT to_regclass('public.schools') AS tbl`);
    if (!schemaCheck.rows[0]?.tbl) {
      throw new Error(
        'Canonical database schema not found. Push all canonical migrations in supabase/migrations/ to your remote Supabase project first (e.g. supabase db push --include-all; do NOT run local_postgres_init.sql against hosted Supabase).'
      );
    }

    // Check existing profile/auth linkage first
    const existingProfileRes = await client.query(
      `SELECT id FROM public.profiles WHERE lower(email) = $1 LIMIT 1`,
      [adminEmail]
    );
    let userId = existingProfileRes.rows[0]?.id ?? null;
    let passwordUpdated = false;

    if (userId && !allowExistingUpdate) {
      console.log(`Existing profile found for ${adminEmail}; verifying owner membership without resetting credentials (pass --update-existing=true to update).`);
    } else if (userId && allowExistingUpdate) {
      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
        password: adminPassword,
        email_confirm: true,
        app_metadata: { role: 'owner', school_code: schoolCode },
        user_metadata: { full_name: adminFullName },
      });
      if (updErr) {
        throw new Error(`Supabase Auth password/profile update failed: ${updErr.message}`);
      }
      passwordUpdated = true;
    } else if (!userId) {
      const { data: created, error: authErr } = await supabaseAdmin.auth.admin.createUser({
        email: adminEmail,
        password: adminPassword,
        email_confirm: true,
        app_metadata: { role: 'owner', school_code: schoolCode },
        user_metadata: { full_name: adminFullName },
      });

      if (authErr || !created?.user) {
        // Fallback: lookup existing Supabase Auth user by email if created previously outside profiles
        const { data: listed, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        if (listErr) {
          throw new Error(`Supabase Auth user provisioning failed: ${authErr?.message || listErr.message}`);
        }
        const match = listed.users.find((u) => (u.email || '').toLowerCase() === adminEmail);
        if (!match) {
          throw new Error(`Supabase Auth user creation failed: ${authErr?.message || 'Unknown error'}`);
        }
        userId = match.id;
        const { error: syncErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
          password: adminPassword,
          email_confirm: true,
          app_metadata: { role: 'owner', school_code: schoolCode },
          user_metadata: { full_name: adminFullName },
        });
        if (syncErr) {
          throw new Error(`Supabase Auth user sync failed: ${syncErr.message}`);
        }
        passwordUpdated = true;
      } else {
        userId = created.user.id;
        passwordUpdated = true;
      }
    }

    await client.query('BEGIN');
    try {
      const schoolRes = await client.query(
        `INSERT INTO public.schools (code, name, short_name, board_affiliation, status)
         VALUES ($1, $2, $3, $4, 'active')
         ON CONFLICT (code) DO UPDATE SET updated_at = now()
         RETURNING id`,
        [schoolCode, schoolName, schoolShortName, schoolBoard]
      );
      const schoolId = schoolRes.rows[0].id;

      await client.query(
        `INSERT INTO public.school_settings (school_id, settings_json, curriculum_json, website_content_json, admission_open)
         VALUES ($1, $2::jsonb, '[]'::jsonb, '{}'::jsonb, true)
         ON CONFLICT (school_id) DO NOTHING`,
        [
          schoolId,
          JSON.stringify({
            schoolName,
            shortName: schoolShortName,
            affiliation: schoolBoard,
            email: adminEmail,
            academicSession: sessionSpec.name,
          }),
        ]
      );

      await client.query(
        `INSERT INTO public.profiles (id, email, full_name, phone, status, must_change_password)
         VALUES ($1, $2, $3, $4, 'active', $6::boolean)
         ON CONFLICT (id) DO UPDATE SET
           full_name = COALESCE(NULLIF($3, ''), public.profiles.full_name),
           phone = COALESCE($4, public.profiles.phone),
           status = 'active',
           must_change_password = CASE
             WHEN $6::boolean = false THEN false
             WHEN $5::boolean THEN true
             ELSE public.profiles.must_change_password
           END,
           updated_at = now()`,
        [userId, adminEmail, adminFullName, adminPhone, passwordUpdated, !markActivated]
      );

      await client.query(
        `INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions)
         VALUES ($1, $2, 'owner', 'active', '["*"]'::jsonb)
         ON CONFLICT (school_id, user_id, role) DO UPDATE SET
           status = 'active',
           permissions = '["*"]'::jsonb,
           revoked_at = NULL,
           updated_at = now()`,
        [schoolId, userId]
      );

      await client.query(
        `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
         VALUES ($1, $2, $3, 'email', true)
         ON CONFLICT (school_id, identifier_normalized) DO UPDATE SET
           user_id = EXCLUDED.user_id,
           is_active = true,
           updated_at = now()`,
        [schoolId, userId, adminEmail]
      );

      if (adminStaffCode) {
        await client.query(
          `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
           VALUES ($1, $2, $3, 'staff_code', true)
           ON CONFLICT (school_id, identifier_normalized) DO UPDATE SET
             user_id = EXCLUDED.user_id,
             is_active = true,
             updated_at = now()`,
          [schoolId, userId, adminStaffCode.toLowerCase()]
        );
      }

      const sessCheck = await client.query(
        `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 ORDER BY is_default DESC, start_date DESC LIMIT 1`,
        [schoolId]
      );
      let activeSessionId = sessCheck.rows[0]?.id ?? null;
      if (!activeSessionId) {
        const insSess = await client.query(
          `INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
           VALUES ($1, $2, $3::date, $4::date, 'active', true)
           RETURNING id`,
          [schoolId, sessionSpec.name, sessionSpec.startDate, sessionSpec.endDate]
        );
        activeSessionId = insSess.rows[0].id;
      }

      if (cli['skip-catalog'] !== 'true') {
        const streamSpecs = [
          { code: 'GEN', name: 'General' },
          { code: 'SCI', name: 'Science' },
          { code: 'COM', name: 'Commerce' },
          { code: 'ART', name: 'Arts' },
        ];
        const streamIds = new Map();
        for (const s of streamSpecs) {
          const sr = await client.query(
            `INSERT INTO public.streams (school_id, code, name, status)
             VALUES ($1, $2, $3, 'active')
             ON CONFLICT (school_id, code) DO UPDATE SET status = 'active'
             RETURNING id`,
            [schoolId, s.code, s.name]
          );
          streamIds.set(s.code, sr.rows[0].id);
        }

        const classIds = [];
        for (let grade = 1; grade <= 12; grade++) {
          const code = `CLS-${String(grade).padStart(2, '0')}`;
          const name = `Class ${grade}`;
          const cr = await client.query(
            `INSERT INTO public.classes (school_id, code, name, numeric_grade, display_order, is_terminal, status)
             VALUES ($1, $2, $3, $4, $4, $5, 'active')
             ON CONFLICT (school_id, code) DO UPDATE SET status = 'active'
             RETURNING id`,
            [schoolId, code, name, grade, grade === 12]
          );
          classIds.push(cr.rows[0].id);
        }
        for (let i = 0; i < 11; i++) {
          await client.query(
            `UPDATE public.classes SET next_class_id = $3
             WHERE school_id = $1 AND id = $2 AND next_class_id IS NULL`,
            [schoolId, classIds[i], classIds[i + 1]]
          );
        }

        for (let grade = 1; grade <= 12; grade++) {
          const classId = classIds[grade - 1];
          const codes = grade >= 11 ? ['SCI', 'COM', 'ART'] : ['GEN'];
          for (const sc of codes) {
            const streamId = streamIds.get(sc);
            let off = await client.query(
              `SELECT id FROM public.class_offerings
               WHERE school_id = $1 AND academic_session_id = $2 AND class_id = $3
                 AND COALESCE(stream_id, '00000000-0000-0000-0000-000000000000'::uuid) = $4::uuid
               LIMIT 1`,
              [schoolId, activeSessionId, classId, streamId]
            );
            if (off.rowCount === 0) {
              off = await client.query(
                `INSERT INTO public.class_offerings (school_id, academic_session_id, class_id, stream_id, capacity, status)
                 VALUES ($1, $2, $3, $4, 60, 'active')
                 RETURNING id`,
                [schoolId, activeSessionId, classId, streamId]
              );
            }
            await client.query(
              `INSERT INTO public.sections (school_id, class_offering_id, name, capacity, status)
               VALUES ($1, $2, 'A', 60, 'active')
               ON CONFLICT (school_id, class_offering_id, name) DO NOTHING`,
              [schoolId, off.rows[0].id]
            );
          }
        }

        const feeCats = [
          ['TUITION', 'Monthly Tuition Fee', 'Recurring monthly academic tuition fee'],
          ['ADMISSION', 'Admission & Registration Fee', 'One-time admission charge for new students'],
          ['EXAM', 'Examination Fee', 'Periodic / annual examination fee'],
          ['ANNUAL', 'Annual Development Fee', 'Yearly academic resources fee'],
        ];
        for (const [code, name, desc] of feeCats) {
          await client.query(
            `INSERT INTO public.fee_categories (school_id, code, name, description, is_active)
             VALUES ($1, $2, $3, $4, true)
             ON CONFLICT (school_id, code) DO NOTHING`,
            [schoolId, code, name, desc]
          );
        }

        const subjects = [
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
        for (const [code, name, isOpt] of subjects) {
          await client.query(
            `INSERT INTO public.subjects (school_id, code, name, is_optional, status)
             VALUES ($1, $2, $3, $4, 'active')
             ON CONFLICT (school_id, code) DO NOTHING`,
            [schoolId, code, name, isOpt]
          );
        }

        const periods = [
          [1, 'Period 1', '08:00', '08:45', false],
          [2, 'Period 2', '08:45', '09:30', false],
          [3, 'Period 3', '09:30', '10:15', false],
          [4, 'Recess Break', '10:15', '10:40', true],
          [5, 'Period 4', '10:40', '11:25', false],
          [6, 'Period 5', '11:25', '12:10', false],
          [7, 'Period 6', '12:10', '12:55', false],
        ];
        for (const [order, name, start, end, isBreak] of periods) {
          await client.query(
            `INSERT INTO public.school_periods (school_id, name, period_order, start_time, end_time, is_break)
             VALUES ($1, $2, $3, $4::time, $5::time, $6)
             ON CONFLICT (school_id, period_order) DO NOTHING`,
            [schoolId, name, order, start, end, isBreak]
          );
        }
      }

      await client.query(
        `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, result, changes_json)
         VALUES ($1::uuid, $2::uuid, 'owner', 'admin.bootstrap_provisioned', 'profile', $3::text, 'success', $4::jsonb)`,
        [
          schoolId,
          userId,
          String(userId),
          JSON.stringify({
            schoolCode,
            email: adminEmail,
            staffCode: adminStaffCode || null,
            academicSession: sessionSpec.name,
            passwordUpdated,
          }),
        ]
      );

      await client.query('COMMIT');
      console.log(`Provisioned owner administrator cleanly for school '${schoolCode}' (${adminEmail}, userId=${userId}).`);
      console.log(
        markActivated
          ? 'NOTE: Account marked activated (must_change_password=false).'
          : 'NOTE: User is flagged must_change_password=true and will be prompted to set a private password after signing in.'
      );
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw txErr;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Admin provisioning failed:', err.message);
  process.exit(1);
});
