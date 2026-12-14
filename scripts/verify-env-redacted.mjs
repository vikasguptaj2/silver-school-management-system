import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  extractDatabaseProjectRef,
  extractSupabaseUrlProjectRef,
} from './lib/demo-seed-guard.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');

async function loadLocalEnvIntoObject() {
  const candidates = [
    path.join(repoRoot, 'apps', 'web', '.env.local'),
    path.join(repoRoot, '.env.local'),
  ];
  const merged = { ...process.env };
  let loadedPath = null;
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
        if (!(key in process.env)) merged[key] = val;
      }
      loadedPath = path.relative(repoRoot, filePath).replace(/\\/g, '/');
      break;
    } catch {
      // Optional local file
    }
  }
  return { env: merged, loadedPath };
}

function isPlaceholder(val) {
  if (!val) return true;
  const s = String(val).trim();
  return (
    !s ||
    s.includes('replace_with_') ||
    s.includes('your_cloud_name') ||
    s.includes('your_api_key') ||
    s.includes('your_api_secret')
  );
}

function resolveSslCaStatus(caValue) {
  const raw = String(caValue || '').trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
  if (raw.includes('-----BEGIN CERTIFICATE-----')) {
    return { configured: true, source: 'inline_pem' };
  }
  const candidates = [
    raw,
    path.resolve(repoRoot, raw || 'supabase/certs/supabase-ca.crt'),
    path.resolve(repoRoot, 'supabase/certs/supabase-ca.crt'),
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fsSync.existsSync(p) && fsSync.statSync(p).isFile()) {
        return { configured: true, source: path.relative(repoRoot, p).replace(/\\/g, '/') };
      }
    } catch {
      // ignore
    }
  }
  return { configured: false, source: 'missing' };
}

function describeDatabaseTargetSafe(rawUrl) {
  if (!rawUrl) return { present: false, ref: null, port: null, poolerMode: 'missing' };
  try {
    const parsed = new URL(rawUrl);
    const ref = extractDatabaseProjectRef(rawUrl);
    const port = parsed.port || '5432';
    const isPooler = parsed.hostname.toLowerCase().includes('pooler.supabase.com');
    const poolerMode = isPooler && port === '6543'
      ? 'supabase_transaction_pooler_6543'
      : isPooler
        ? `supabase_pooler_${port}`
        : `direct_${port}`;
    return { present: true, ref, port, poolerMode };
  } catch {
    return { present: true, ref: null, port: null, poolerMode: 'unparseable' };
  }
}

async function main() {
  const { env, loadedPath } = await loadLocalEnvIntoObject();

  console.log('\n=== Redacted Environment & Secret Hygiene Verification ===');
  console.log(`Env source checked: ${loadedPath || 'process.env only'}`);

  const appEnv = String(env.APP_ENV || 'local').trim();
  const appUrl = String(env.NEXT_PUBLIC_APP_URL || '').trim();
  const dbInfo = describeDatabaseTargetSafe(env.DATABASE_URL);
  const supaRef = extractSupabaseUrlProjectRef(env.NEXT_PUBLIC_SUPABASE_URL || '');
  const caStatus = resolveSslCaStatus(env.DATABASE_SSL_CA);
  const sslMode = String(env.DATABASE_SSL_MODE || '').trim() || 'unset';

  const requiredHostedKeys = [
    'APP_ENV',
    'NEXT_PUBLIC_APP_URL',
    'DATABASE_URL',
    'DATABASE_SSL_MODE',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_SECRET_KEY',
    'AUTH_COOKIE_SECRET',
    'CRON_SECRET',
    'NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
    'CLOUDINARY_UPLOAD_FOLDER',
    'CLOUDINARY_FOLDER_MODE',
    'ENABLE_ONLINE_PAYMENT',
    'ENABLE_MEDIA_ORPHAN_CLEANUP',
  ];

  const missingNames = [];
  const rows = [];

  for (const key of requiredHostedKeys) {
    const val = env[key];
    const hasReal = !isPlaceholder(val);
    let status = hasReal ? 'SET' : val ? 'PLACEHOLDER' : 'MISSING';
    let note = '';

    if (key === 'AUTH_COOKIE_SECRET' || key === 'CRON_SECRET') {
      const len = String(val || '').trim().length;
      if (hasReal && len < 32) {
        status = 'WEAK';
        note = 'length < 32 chars';
      } else if (hasReal) {
        note = `len=${len}`;
      }
    } else if (key === 'DATABASE_URL') {
      note = dbInfo.present
        ? `ref=${dbInfo.ref || 'unknown'}, mode=${dbInfo.poolerMode}`
        : 'missing';
    } else if (key === 'DATABASE_SSL_MODE') {
      note = sslMode === 'verify-full' ? 'verify-full (strict)' : `value=${sslMode}`;
    } else if (key === 'NEXT_PUBLIC_SUPABASE_URL') {
      note = `ref=${supaRef || 'unknown'}`;
    } else if (key === 'APP_ENV') {
      note = `tier=${appEnv}`;
    } else if (key === 'ENABLE_ONLINE_PAYMENT' || key === 'ENABLE_MEDIA_ORPHAN_CLEANUP') {
      note = `flag=${String(val || 'unset').trim()}`;
    } else if (key === 'NEXT_PUBLIC_APP_URL') {
      try {
        note = `origin=${new URL(appUrl).origin}`;
      } catch {
        note = 'invalid URL';
      }
    }

    if (status === 'MISSING' || status === 'PLACEHOLDER' || status === 'WEAK') {
      missingNames.push(key);
    }
    rows.push({ key, status, note });
  }

  // Optional / Vercel Supabase Integration compatibility visibility (never switches away from DATABASE_URL)
  const vercelSupabaseCompatKeys = [
    'POSTGRES_URL',
    'POSTGRES_PRISMA_URL',
    'POSTGRES_URL_NON_POOLING',
    'SUPABASE_SERVICE_ROLE_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  ];
  const integrationDrift = [];
  for (const k of vercelSupabaseCompatKeys) {
    const raw = env[k];
    if (!raw) {
      rows.push({ key: k, status: 'ABSENT_OPTIONAL', note: 'Vercel integration only (DATABASE_URL authoritative)' });
      continue;
    }
    const ref = k.startsWith('POSTGRES') ? extractDatabaseProjectRef(raw) : null;
    if (ref && dbInfo.ref && ref !== dbInfo.ref) {
      integrationDrift.push(`${k} ref=${ref} !== DATABASE_URL ref=${dbInfo.ref}`);
    }
    rows.push({
      key: k,
      status: 'PRESENT_IGNORED',
      note: ref ? `ref=${ref} (DATABASE_URL remains authoritative)` : 'present (SMS2 uses SUPABASE_SECRET_KEY / PUBLISHABLE_KEY)',
    });
  }

  // Razorpay keys (deferred when ENABLE_ONLINE_PAYMENT != 'true'; required when enabled)
  const onlineEnabled = String(env.ENABLE_ONLINE_PAYMENT || 'false').trim() === 'true';
  for (const rk of ['NEXT_PUBLIC_RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']) {
    const raw = env[rk];
    const isSet = !isPlaceholder(raw);
    if (onlineEnabled) {
      let status = isSet ? 'SET' : raw ? 'PLACEHOLDER' : 'MISSING';
      let note = 'online payments active';
      if (rk === 'NEXT_PUBLIC_RAZORPAY_KEY_ID' && isSet) {
        const keyStr = String(raw).trim();
        if (appEnv === 'production' && !keyStr.startsWith('rzp_live_')) {
          status = 'INVALID_ENV';
          note = 'production requires rzp_live_*';
        } else if (appEnv !== 'production' && keyStr.startsWith('rzp_live_')) {
          status = 'INVALID_ENV';
          note = 'live key forbidden outside production';
        } else {
          note = keyStr.startsWith('rzp_live_') ? 'mode=live' : 'mode=test';
        }
      }
      if (status !== 'SET') {
        missingNames.push(rk);
      }
      rows.push({ key: rk, status, note });
    } else {
      rows.push({
        key: rk,
        status: isSet ? 'DEFERRED_CONFIGURED' : 'DEFERRED_OMITTED',
        note: `ENABLE_ONLINE_PAYMENT=${String(env.ENABLE_ONLINE_PAYMENT || 'false')}`,
      });
    }
  }

  rows.push({
    key: 'DATABASE_SSL_CA',
    status: caStatus.configured ? 'SET' : 'MISSING',
    note: caStatus.source,
  });

  console.log('\nKey Presence Matrix (strictly redacted):');
  for (const r of rows) {
    console.log(`  ${r.key.padEnd(38)} ${r.status.padEnd(20)} ${r.note}`);
  }

  // Hygiene check: .gitignore & .env.example
  const gitignore = await fs.readFile(path.join(repoRoot, '.gitignore'), 'utf8');
  const envExample = await fs.readFile(path.join(repoRoot, '.env.example'), 'utf8');
  const gitignoreOk = gitignore.includes('.env.*') && gitignore.includes('!.env.example');
  const exampleSafe = !/sb_secret_[A-Za-z0-9]|rzp_live_[A-Za-z0-9]|-----BEGIN /i.test(envExample);

  console.log('\nSecurity & Target Consistency Checks:');
  console.log(`  .gitignore excludes .env* safely     : ${gitignoreOk ? 'PASS' : 'FAIL'}`);
  console.log(`  .env.example contains placeholders   : ${exampleSafe ? 'PASS' : 'FAIL'}`);
  console.log(`  Supabase Auth & DB ref match         : ${supaRef && dbInfo.ref && supaRef === dbInfo.ref ? `PASS (${supaRef})` : `MISMATCH (${supaRef} vs ${dbInfo.ref})`}`);
  console.log(`  Missing/weak required hosted keys    : ${missingNames.length === 0 ? 'NONE' : missingNames.join(', ')}`);
  if (integrationDrift.length > 0) {
    console.warn(`  WARN integration ref mismatch        : ${integrationDrift.join('; ')}`);
  }

  if (!gitignoreOk || !exampleSafe || missingNames.length > 0 || (supaRef && dbInfo.ref && supaRef !== dbInfo.ref)) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Redacted env verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
