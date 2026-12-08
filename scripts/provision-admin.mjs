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
  const adminPassword = cli.password || process.env.ADMIN_PASSWORD || '';
  const adminFullName = (cli.name || process.env.ADMIN_FULL_NAME || 'School Administrator').trim();
  const adminPhone = (cli.phone || process.env.ADMIN_PHONE || '').trim() || null;
  const adminStaffCode = (cli['staff-code'] || process.env.ADMIN_STAFF_CODE || 'ADMIN-01').trim();

  const schoolCode = (cli['school-code'] || process.env.SCHOOL_CODE || 'SDICUSASA').trim().toUpperCase();
  const schoolName = (cli['school-name'] || process.env.SCHOOL_NAME || 'SDICUSASA Senior Secondary School').trim();
  const schoolShortName = (cli['school-short-name'] || process.env.SCHOOL_SHORT_NAME || schoolCode).trim();
  const schoolBoard = (cli.board || process.env.SCHOOL_BOARD || 'Uttar Pradesh Board').trim();
  const allowExistingUpdate = cli['update-existing'] === 'true';

  if (!adminEmail || !adminEmail.includes('@')) {
    throw new Error('Valid administrator email is required (ADMIN_EMAIL or --email=...).');
  }
  if (!adminPassword || adminPassword.length < 12) {
    throw new Error('Administrator temporary password must be at least 12 characters (ADMIN_PASSWORD or --password=...).');
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  const supabaseAdmin = createClient(supabaseUrl, supabaseSecretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const schemaCheck = await client.query(`SELECT to_regclass('public.schools') AS tbl`);
    if (!schemaCheck.rows[0]?.tbl) {
      throw new Error(
        'Canonical database schema not found. Push supabase/migrations/202612080001..0003.sql to your Supabase project first (do NOT run local_postgres_init.sql against hosted Supabase).'
      );
    }

    // Check existing profile/auth linkage first
    const existingProfileRes = await client.query(
      `SELECT id FROM public.profiles WHERE lower(email) = $1 LIMIT 1`,
      [adminEmail]
    );
    let userId = existingProfileRes.rows[0]?.id ?? null;

    if (userId && !allowExistingUpdate) {
      console.log(`Existing profile found for ${adminEmail}; verifying owner membership without resetting credentials (pass --update-existing=true to update).`);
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
      } else {
        userId = created.user.id;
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
          }),
        ]
      );

      await client.query(
        `INSERT INTO public.profiles (id, email, full_name, phone, status, must_change_password)
         VALUES ($1, $2, $3, $4, 'active', true)
         ON CONFLICT (id) DO UPDATE SET
           full_name = COALESCE(NULLIF($3, ''), public.profiles.full_name),
           phone = COALESCE($4, public.profiles.phone),
           status = 'active',
           updated_at = now()`,
        [userId, adminEmail, adminFullName, adminPhone]
      );

      await client.query(
        `INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions)
         VALUES ($1, $2, 'owner', 'active', '["*"]'::jsonb)
         ON CONFLICT (school_id, user_id, role) DO UPDATE SET
           status = 'active',
           revoked_at = NULL,
           updated_at = now()`,
        [schoolId, userId]
      );

      await client.query(
        `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
         VALUES ($1, $2, $3, 'email', true)
         ON CONFLICT (school_id, identifier_normalized) DO NOTHING`,
        [schoolId, userId, adminEmail]
      );

      if (adminStaffCode) {
        await client.query(
          `INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type, is_active)
           VALUES ($1, $2, $3, 'staff_code', true)
           ON CONFLICT (school_id, identifier_normalized) DO NOTHING`,
          [schoolId, userId, adminStaffCode.toLowerCase()]
        );
      }

      const sessCheck = await client.query(
        `SELECT id FROM public.academic_sessions WHERE school_id = $1 LIMIT 1`,
        [schoolId]
      );
      if (sessCheck.rowCount === 0) {
        const now = new Date();
        const calYear = now.getFullYear();
        const calMonth = now.getMonth() + 1;
        const defaultStartYear = calMonth >= 4 ? calYear : calYear - 1;
        const requestedSession = (cli.session || process.env.INITIAL_ACADEMIC_SESSION || '').trim();
        const yearMatch = requestedSession.match(/^(\d{4})/);
        const startYear = yearMatch ? Number(yearMatch[1]) : defaultStartYear;
        const endYear = startYear + 1;
        const sessionName = requestedSession || `${startYear}-${String(endYear).slice(-2)}`;
        const startDate = `${startYear}-04-01`;
        const endDate = `${endYear}-03-31`;

        await client.query(
          `INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
           VALUES ($1, $2, $3::date, $4::date, 'active', true)`,
          [schoolId, sessionName, startDate, endDate]
        );
      }

      await client.query(
        `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, result, changes_json)
         VALUES ($1, $2, 'owner', 'admin.bootstrap_provisioned', 'profile', $2::text, 'success', $3::jsonb)`,
        [schoolId, userId, JSON.stringify({ schoolCode, email: adminEmail, staffCode: adminStaffCode || null })]
      );

      await client.query('COMMIT');
      console.log(`Provisioned owner administrator cleanly for school '${schoolCode}' (${adminEmail}, userId=${userId}).`);
      console.log('NOTE: User is flagged must_change_password=true and will be prompted to set a private password after signing in.');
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
