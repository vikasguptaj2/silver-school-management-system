/**
 * Target isolation and production safety guards for demo data seeding/cleanup.
 * Executed BEFORE any Supabase Auth API calls or PostgreSQL writes.
 */

export const DEMO_EMAIL_DOMAIN = '@silverdemo.invalid';

export function isSyntheticDemoEmail(email) {
  return String(email ?? '').trim().toLowerCase().endsWith(DEMO_EMAIL_DOMAIN);
}

export function extractSupabaseUrlProjectRef(supabaseUrl) {
  if (!supabaseUrl) return null;
  try {
    const parsed = new URL(supabaseUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return 'local';
    }
    const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function extractDatabaseProjectRef(databaseUrl) {
  if (!databaseUrl) return null;
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === 'postgres') {
      return 'local';
    }
    const dbMatch = host.match(/^db\.([a-z0-9-]+)\.supabase\.co$/i);
    if (dbMatch) return dbMatch[1].toLowerCase();

    const user = decodeURIComponent(parsed.username || '');
    const poolerMatch = user.match(/^postgres\.([a-z0-9-]+)$/i);
    if (host.includes('pooler.supabase.com') && poolerMatch) {
      return poolerMatch[1].toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}

export function evaluateDemoSeedSafety(input) {
  const { cli = {}, env = {} } = input || {};
  const dryRun = cli['dry-run'] === 'true';
  const cleanupDemo = cli['cleanup-demo'] === 'true';
  const confirmCleanup = cli['confirm-cleanup'] === 'true';
  const resetDemoPasswords = cli['reset-demo-passwords'] === 'true';

  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  const vercelEnv = String(env.VERCEL_ENV || '').trim().toLowerCase();

  if (appEnv === 'production' || vercelEnv === 'production' || nodeEnv === 'production') {
    throw new Error(
      'SAFETY BLOCK: Demo seed/cleanup is strictly forbidden when APP_ENV, VERCEL_ENV, or NODE_ENV is production.'
    );
  }

  if (!dryRun && String(env.DEMO_MODE || '').trim().toLowerCase() !== 'true') {
    throw new Error(
      'SAFETY BLOCK: DEMO_MODE=true is required for live demo seeding or cleanup. Pass --dry-run to preview safely.'
    );
  }

  if (cleanupDemo && !dryRun && !confirmCleanup) {
    throw new Error(
      'SAFETY BLOCK: --cleanup-demo requires explicit --confirm-cleanup=true (or --dry-run to preview).'
    );
  }

  const schoolCode = String(cli['school-code'] || env.SCHOOL_CODE || '').trim().toUpperCase();
  if (!schoolCode) {
    throw new Error(
      'SAFETY BLOCK: Target school code is required (--school-code=<CODE> or SCHOOL_CODE). Automatic first-school fallback is disabled.'
    );
  }

  const allowedSchoolCodesRaw = String(env.ALLOWED_DEMO_SCHOOL_CODES || '').trim();
  if (allowedSchoolCodesRaw) {
    const allowedSchools = allowedSchoolCodesRaw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (allowedSchools.length > 0 && !allowedSchools.includes(schoolCode)) {
      throw new Error(
        `SAFETY BLOCK: Target school '${schoolCode}' is not in ALLOWED_DEMO_SCHOOL_CODES (${allowedSchools.join(', ')}).`
      );
    }
  }

  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseSecretKey = env.SUPABASE_SECRET_KEY;
  const databaseUrl = env.DATABASE_URL;
  if (!supabaseUrl || !supabaseSecretKey || !databaseUrl) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, or DATABASE_URL in environment.');
  }

  const urlRef = extractSupabaseUrlProjectRef(supabaseUrl);
  const dbRef = extractDatabaseProjectRef(databaseUrl);

  if (!urlRef || !dbRef) {
    throw new Error(
      `SAFETY BLOCK: Unable to resolve both Supabase Auth (${urlRef || 'unknown'}) and PostgreSQL (${dbRef || 'unknown'}) targets from NEXT_PUBLIC_SUPABASE_URL and DATABASE_URL.`
    );
  }

  if ((urlRef === 'local') !== (dbRef === 'local')) {
    throw new Error(
      `SAFETY BLOCK: Mixed local/hosted environment target rejected (Supabase Auth=${urlRef}, DATABASE_URL=${dbRef}). Both must be local or target the exact same isolated hosted Supabase project.`
    );
  }

  const isLocalTarget = urlRef === 'local' && dbRef === 'local';

  if (!isLocalTarget) {
    if (urlRef !== dbRef) {
      throw new Error(
        `SAFETY BLOCK: Environment project ref mismatch (Supabase URL=${urlRef}, DATABASE_URL=${dbRef}). Refusing to mutate mixed targets.`
      );
    }

    const declaredRef = String(cli['project-ref'] || env.DEMO_TARGET_PROJECT_REF || '')
      .trim()
      .toLowerCase();
    if (!declaredRef) {
      throw new Error(
        `SAFETY BLOCK: Targeting remote Supabase (${dbRef}) requires explicit --project-ref=${dbRef} or DEMO_TARGET_PROJECT_REF=${dbRef}.`
      );
    }
    if (declaredRef !== dbRef) {
      throw new Error(
        `SAFETY BLOCK: Declared project ref '${declaredRef}' does not match resolved remote Supabase target '${dbRef}'.`
      );
    }

    const allowedRefsRaw = String(env.ALLOWED_DEMO_PROJECT_REFS || '').trim();
    if (allowedRefsRaw) {
      const allowedRefs = allowedRefsRaw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (allowedRefs.length > 0 && !allowedRefs.includes(dbRef)) {
        throw new Error(
          `SAFETY BLOCK: Target project ref '${dbRef}' is not in ALLOWED_DEMO_PROJECT_REFS (${allowedRefs.join(', ')}).`
        );
      }
    }
  }

  const suppliedPassword = String(cli.password || env.DEMO_USER_PASSWORD || '').trim();
  if (!dryRun && !cleanupDemo) {
    if (!suppliedPassword) {
      throw new Error(
        'SAFETY BLOCK: Set DEMO_USER_PASSWORD or pass --password=<value> before live demo seeding (script never prints passwords).'
      );
    }
    if (suppliedPassword.length < 8) {
      throw new Error('Demo password must be at least 8 characters.');
    }
  }

  return {
    dryRun,
    cleanupDemo,
    confirmCleanup,
    resetDemoPasswords,
    schoolCode,
    projectRef: dbRef || 'local',
    isLocalTarget,
    suppliedPassword,
  };
}
