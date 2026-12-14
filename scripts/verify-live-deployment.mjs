import fs from 'node:fs/promises';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');

function parseArgs() {
  const args = {};
  for (const token of process.argv.slice(2)) {
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq === -1) args[token.slice(2)] = 'true';
    else args[token.slice(2, eq)] = token.slice(eq + 1);
  }
  return args;
}

async function loadLocalEnvIfUnset() {
  const candidates = [
    path.join(repoRoot, 'apps', 'web', '.env.local'),
    path.join(repoRoot, '.env.local'),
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
        if (!(key in process.env)) process.env[key] = val;
      }
      break;
    } catch {
      // Optional env file
    }
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`LIVE DEPLOYMENT ASSERTION FAILED: ${msg}`);
}

class LiveHttpClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.jar = new Map();
  }

  async call(routePath, options = {}) {
    const cookieHeader = Array.from(this.jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const method = (options.method || 'GET').toUpperCase();
    const res = await fetch(`${this.baseUrl}${routePath}`, {
      ...options,
      method,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' && method !== 'HEAD' && !options.skipOriginHeader
          ? { Origin: this.baseUrl }
          : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...(options.headers || {}),
      },
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const parts = raw.split(';').map((p) => p.trim());
      const [nv, ...attrs] = parts;
      const eq = nv.indexOf('=');
      if (eq <= 0) continue;
      const name = nv.slice(0, eq).trim();
      const val = nv.slice(eq + 1);
      if (val === '' || attrs.some((a) => /^max-age=0$/i.test(a))) this.jar.delete(name);
      else this.jar.set(name, val);
    }
    const contentType = res.headers.get('content-type') || '';
    const body = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
    const text = !body ? await res.text().catch(() => '') : '';
    return { status: res.status, headers: res.headers, setCookies, body, text };
  }
}

async function verifyRoleSession({ baseUrl, isHttps, label, identifier, password, loginContext, expectedPortal }) {
  const client = new LiveHttpClient(baseUrl);
  const loginRes = await client.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier, password, loginContext }),
  });
  assert(loginRes.status === 200, `${label} login failed (${loginRes.status}): ${JSON.stringify(loginRes.body)}`);

  const sessionCookie = loginRes.setCookies.find((c) => c.startsWith('sms_session='));
  assert(Boolean(sessionCookie), `${label} login did not emit compact sms_session cookie`);
  assert(/;\s*httponly/i.test(sessionCookie), `${label} sms_session cookie missing HttpOnly flag`);
  assert(/;\s*samesite=lax/i.test(sessionCookie), `${label} sms_session cookie missing SameSite=Lax flag`);
  if (isHttps) {
    assert(/;\s*secure/i.test(sessionCookie), `${label} sms_session cookie missing Secure flag over HTTPS`);
  }

  const obsoleteChunkCookie = loginRes.setCookies.find((c) => /^sb-.*auth-token/i.test(c) && !/max-age=0/i.test(c));
  assert(!obsoleteChunkCookie, `${label} emitted un-cleared Supabase SSR chunk cookie`);

  assert(
    loginRes.body?.data?.portalPath === expectedPortal,
    `${label} portalPath mismatch: expected ${expectedPortal}, got ${loginRes.body?.data?.portalPath}`
  );

  // Verify /auth/me succeeds with cookie
  const meRes = await client.call('/api/v1/auth/me');
  assert(meRes.status === 200 && meRes.body?.data?.user?.id, `${label} /auth/me check failed`);

  // Verify cross-origin CSRF rejection (Origin mismatch must fail 403)
  const csrfProbe = await client.call('/api/v1/auth/switch-role', {
    method: 'POST',
    skipOriginHeader: true,
    headers: { Origin: 'https://untrusted-cross-site.example' },
    body: JSON.stringify({ role: loginRes.body.data.user.activeRole }),
  });
  assert(csrfProbe.status === 403, `${label} cross-origin CSRF probe returned ${csrfProbe.status} (expected 403)`);

  // Clean logout (non-mutating session teardown)
  const outRes = await client.call('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({}) });
  assert(outRes.status === 200, `${label} logout failed (${outRes.status})`);
}

async function main() {
  const args = parseArgs();
  await loadLocalEnvIfUnset();

  const baseUrl = String(args['base-url'] || process.env.LIVE_BASE_URL || '').trim().replace(/\/$/, '');
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    throw new Error('Pass --base-url=https://<your-deployed-app-url> (or set LIVE_BASE_URL).');
  }
  const isHttps = baseUrl.startsWith('https://');
  const anon = new LiveHttpClient(baseUrl);

  console.log(`\nRunning Non-Destructive Live Deployment Acceptance against ${baseUrl}...\n`);

  // 1. Public pages, merchant policy pages & navigation
  const publicRoutes = [
    '/',
    '/about',
    '/academics',
    '/gallery',
    '/notices',
    '/contact',
    '/admission',
    '/login',
    '/privacy',
    '/terms',
    '/refund-policy',
  ];
  for (const route of publicRoutes) {
    const res = await anon.call(route);
    assert(res.status === 200, `Public route ${route} returned HTTP ${res.status}`);
  }
  console.log(`  PASS [1/6] All ${publicRoutes.length} public website, merchant policy & login routes returned HTTP 200`);

  // 2. Health, TLS, Supabase & Cloudinary readiness
  const healthRes = await anon.call('/api/v1/health');
  assert(healthRes.status === 200, `/api/v1/health returned HTTP ${healthRes.status}`);
  const h = healthRes.body?.data;
  assert(h?.database === 'connected', `Database not connected: ${JSON.stringify(h)}`);
  assert(Boolean(h?.databaseTls?.verified), `Database TLS not verified: ${JSON.stringify(h?.databaseTls)}`);
  assert(Boolean(h?.integrations?.supabaseAuth), 'Supabase Auth integration disabled on deployment');
  assert(Boolean(h?.integrations?.cloudinary), 'Cloudinary integration disabled on deployment');
  const allowOnline = args['allow-online-payment'] === 'true';
  if (!allowOnline) {
    assert(h?.integrations?.onlinePaymentActivated === false, 'Expected onlinePaymentActivated=false unless --allow-online-payment=true is explicitly passed');
  }
  console.log(
    `  PASS [2/6] Health OK (env=${h.appEnv}, db=${h.databaseIdentity}, school=${h.schoolCode}, tls=${h.databaseTls.mode}, onlinePayment=${Boolean(h?.integrations?.onlinePaymentActivated)})`
  );

  // 3. School Settings & Public Notices APIs
  const [settingsRes, noticesRes] = await Promise.all([
    anon.call('/api/v1/school-settings'),
    anon.call('/api/v1/notices/public'),
  ]);
  assert(settingsRes.status === 200 && settingsRes.body?.data?.schoolCode, 'Public school-settings API failed');
  assert(noticesRes.status === 200, 'Public notices API failed');
  console.log(
    `  PASS [3/6] Public school-settings (${settingsRes.body.data.schoolCode} / ${settingsRes.body.data.activeAcademicSession?.name}) & notices OK`
  );

  // 4. Cron Bearer Authentication & Safe Execution
  const cronNoAuth = await anon.call('/api/cron/outbox');
  assert(cronNoAuth.status === 401 || cronNoAuth.status === 403, `Unauthenticated cron /outbox returned ${cronNoAuth.status}`);
  const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl);
  const cronSecret = String(
    args['cron-secret'] || process.env.LIVE_CRON_SECRET || (isLoopback ? process.env.CRON_SECRET : '') || ''
  ).trim();
  if (cronSecret && !cronSecret.includes('replace_with_')) {
    const [outboxRes, reconRes] = await Promise.all([
      anon.call('/api/cron/outbox', { headers: { Authorization: `Bearer ${cronSecret}` } }),
      anon.call('/api/cron/reconcile-payments', { headers: { Authorization: `Bearer ${cronSecret}` } }),
    ]);
    assert(outboxRes.status === 200, `Authorized /api/cron/outbox failed (${outboxRes.status})`);
    assert(reconRes.status === 200, `Authorized /api/cron/reconcile-payments failed (${reconRes.status})`);
    console.log('  PASS [4/6] Cron endpoints reject anonymous callers & execute cleanly with CRON_SECRET');
  } else {
    console.log('  PASS [4/6] Cron endpoints reject anonymous callers cleanly (pass --cron-secret=... or LIVE_CRON_SECRET to invoke live cron)');
  }

  // 5. Role-Based Login, Secure Cookies & Cross-Origin CSRF Protection
  const roles = [
    {
      label: 'Admin',
      identifier: args['admin-email'] || process.env.E2E_ADMIN_EMAIL || '',
      password: args['admin-password'] || process.env.E2E_ADMIN_PASSWORD || '',
      loginContext: 'admin',
      expectedPortal: '/admin',
    },
    {
      label: 'Teacher',
      identifier: args['teacher-id'] || process.env.E2E_TEACHER_ID || '',
      password: args['teacher-password'] || process.env.E2E_TEACHER_PASSWORD || '',
      loginContext: 'teacher',
      expectedPortal: '/teacher',
    },
    {
      label: 'Student',
      identifier: args['student-id'] || process.env.E2E_STUDENT_ADM_NO || '',
      password: args['student-password'] || process.env.E2E_STUDENT_PASSWORD || '',
      loginContext: 'student',
      expectedPortal: '/student',
    },
    {
      label: 'Parent',
      identifier: args['guardian-id'] || process.env.E2E_GUARDIAN_ID || '',
      password: args['guardian-password'] || process.env.E2E_GUARDIAN_PASSWORD || '',
      loginContext: 'parent',
      expectedPortal: '/parent',
    },
  ].filter((r) => r.identifier && r.password);

  assert(roles.length > 0, 'Supply at least Admin credentials (E2E_ADMIN_EMAIL + E2E_ADMIN_PASSWORD or --admin-email=...) to verify live cookies & CSRF');
  for (const r of roles) {
    await verifyRoleSession({ baseUrl, isHttps, ...r });
  }
  console.log(`  PASS [5/6] ${roles.length} portal login(s), cookie attributes (HttpOnly/SameSite/Secure=${isHttps}), and CSRF rejection verified`);

  // 6. Anonymous private media block check (requires an existing or nonexistent UUID -> 403/404, never 200)
  const privProbe = await anon.call('/api/v1/media/00000000-0000-0000-0000-000000000000/access');
  assert([401, 403, 404].includes(privProbe.status), `Anonymous private media probe returned unexpected ${privProbe.status}`);
  console.log('  PASS [6/6] Anonymous media access probe safely blocked cleanly\n');
  console.log('Non-Destructive Live Deployment Acceptance PASSED!');
}

main().catch((err) => {
  console.error('Live deployment verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
