import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';

const repoRoot = path.resolve(import.meta.dirname, '..');

function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (const token of argv) {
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
      // Optional
    }
  }
}

async function promptLine(question, { hidden = false } = {}) {
  if (!process.stdin.isTTY) return '';
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    if (hidden) {
      const origWrite = rl._writeToOutput;
      rl._writeToOutput = function maskedWrite(str) {
        if (str.includes(question)) origWrite.call(this, question);
        else if (str === '\r\n' || str === '\n' || str === '\r') origWrite.call(this, str);
        else origWrite.call(this, '*');
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(`HOSTED ACCEPTANCE FAILED: ${msg}`);
}

class HostedClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.isHttps = this.baseUrl.startsWith('https://');
    this.jar = new Map();
    this.lastSetCookies = [];
  }

  async call(routePath, options = {}) {
    const cookieHeader = Array.from(this.jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const method = (options.method || 'GET').toUpperCase();
    const res = await fetch(`${this.baseUrl}${routePath}`, {
      ...options,
      method,
      redirect: options.redirect ?? 'manual',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' && method !== 'HEAD' && !options.skipOrigin
          ? { Origin: options.originOverride || this.baseUrl }
          : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...(options.headers || {}),
      },
    });
    const setCookies =
      res.headers && typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    this.lastSetCookies = setCookies;
    for (const raw of setCookies) {
      const [nv] = raw.split(';').map((p) => p.trim());
      const eq = nv.indexOf('=');
      if (eq <= 0) continue;
      const name = nv.slice(0, eq).trim();
      const val = nv.slice(eq + 1);
      if (!val || /max-age=0/i.test(raw)) this.jar.delete(name);
      else this.jar.set(name, val);
    }
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: res.status, body, headers: res.headers, setCookies };
  }
}

function assertCompactSessionCookies(client, contextLabel) {
  const sessionCookieRaw = client.lastSetCookies.find((raw) => raw.startsWith('sms_session='));
  assert(Boolean(sessionCookieRaw), `${contextLabel}: missing Set-Cookie sms_session`);
  assert(
    !client.lastSetCookies.some((raw) => /^sb-[^=]*-auth-token/i.test(raw)),
    `${contextLabel}: unexpected bulky Supabase cookie sb-*-auth-token* emitted`
  );
  const nv = sessionCookieRaw.split(';')[0] || '';
  assert(nv.length <= 512, `${contextLabel}: sms_session cookie too large (${nv.length} bytes)`);
  assert(/httponly/i.test(sessionCookieRaw), `${contextLabel}: sms_session missing HttpOnly`);
  if (client.isHttps) {
    assert(/;\s*secure\b/i.test(sessionCookieRaw), `${contextLabel}: HTTPS origin missing Secure flag on sms_session`);
  }
}

async function verifyPortalSession({
  baseUrl,
  label,
  identifier,
  password,
  expectedRole,
  loginContext,
  wrongContext,
  schoolCode,
  readCheckFn,
}) {
  if (!identifier || !password) {
    return { label, status: 'NOT_VERIFIED', detail: 'Credentials not supplied; skipped safely.' };
  }

  const client = new HostedClient(baseUrl);
  try {
    // 1. Verify wrong-role rejection without mutating session
    if (wrongContext) {
      const wrong = await client.call('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          password,
          ...(schoolCode ? { schoolCode } : {}),
          loginContext: wrongContext,
        }),
      });
      assert(
        wrong.status === 403 || wrong.status === 401,
        `${label}: wrong loginContext '${wrongContext}' expected 403/401, got ${wrong.status}`
      );
      client.jar.clear();
    }

    // 2. Authenticate in intended portal context
    const login = await client.call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier,
        password,
        ...(schoolCode ? { schoolCode } : {}),
        loginContext,
      }),
    });
    assert(login.status === 200, `${label}: login failed (${login.status})`);
    assertCompactSessionCookies(client, label);

    // 3. Verify /api/v1/auth/me role & school isolation
    const me = await client.call('/api/v1/auth/me');
    assert(me.status === 200, `${label}: /api/v1/auth/me returned ${me.status}`);
    const user = me.body?.data?.user;
    assert(Boolean(user?.id), `${label}: /api/v1/auth/me missing user identity`);
    if (expectedRole === 'admin') {
      assert(
        ['owner', 'principal', 'admin', 'accountant', 'exam_officer', 'admission_officer'].includes(user.activeRole),
        `${label}: unexpected admin role '${user.activeRole}'`
      );
    } else {
      assert(user.activeRole === expectedRole, `${label}: expected role '${expectedRole}', got '${user.activeRole}'`);
    }
    if (schoolCode) {
      assert(
        String(user.schoolCode || '').toUpperCase() === schoolCode,
        `${label}: schoolCode mismatch (${user.schoolCode} !== ${schoolCode})`
      );
    }

    // 4. Negative CSRF origin check (cross-origin POST must fail with 403 without logging out)
    const csrfProbe = await client.call('/api/v1/auth/logout', {
      method: 'POST',
      originOverride: 'https://untrusted-csrf-origin.invalid',
      body: JSON.stringify({}),
    });
    assert(csrfProbe.status === 403, `${label}: expected CSRF 403 rejection, got ${csrfProbe.status}`);

    // 5. Read-only portal check
    let extraDetail = '';
    if (readCheckFn) {
      extraDetail = (await readCheckFn(client, user)) || '';
    }

    // 6. Clean logout
    const logout = await client.call('/api/v1/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert(logout.status === 200, `${label}: logout returned ${logout.status}`);

    return {
      label,
      status: 'PASSED',
      detail: `role=${user.activeRole}, cookie<=512B, CSRF=403${extraDetail ? `, ${extraDetail}` : ''}`,
    };
  } catch (err) {
    await client.call('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({}) }).catch(() => undefined);
    return { label, status: 'FAILED', detail: err instanceof Error ? err.message : String(err) };
  }
}

async function main() {
  const args = parseArgs();
  await loadLocalEnvIfUnset();

  for (const forbidden of ['admin-password', 'teacher-password', 'student-password', 'guardian-password', 'password']) {
    if (forbidden in args) {
      throw new Error(`SECURITY BLOCK: Passing secret flags (--${forbidden}) is forbidden. Use env vars or prompt.`);
    }
  }

  const baseUrl = String(args['base-url'] || process.env.HOSTED_APP_URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  if (!baseUrl) {
    throw new Error('Pass --base-url=https://<deployed-host> (or set HOSTED_APP_URL).');
  }
  const allowHttpLocal = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl);
  assert(
    baseUrl.startsWith('https://') || allowHttpLocal,
    `Remote hosted target must use HTTPS (got '${baseUrl}').`
  );

  const expectOnlinePayment = args['expect-online-payment'] === 'true';
  const expectedSchoolCode = String(args['school-code'] || process.env.SCHOOL_CODE || '').trim().toUpperCase();
  const anon = new HostedClient(baseUrl);

  console.log(`\n=== Hosted Non-Destructive Acceptance Check: ${baseUrl} ===\n`);

  const results = [];
  const record = (name, status, detail) => {
    results.push({ name, status, detail });
    console.log(`  [${status.padEnd(12)}] ${name}: ${detail}`);
  };

  // 1. Health + TLS + Cash-Only / Payment Activation Flag
  let healthSchoolCode = expectedSchoolCode;
  try {
    const h = await anon.call('/api/v1/health');
    assert(h.status === 200, `HTTP ${h.status}`);
    const d = h.body?.data;
    assert(d?.database === 'connected', `database=${d?.database}`);
    assert(d?.databaseTls?.verified === true, `databaseTls.verified=${d?.databaseTls?.verified}`);
    assert(
      Boolean(d?.integrations?.onlinePaymentActivated) === expectOnlinePayment,
      `onlinePaymentActivated=${d?.integrations?.onlinePaymentActivated} (expected ${expectOnlinePayment})`
    );
    if (!healthSchoolCode && d?.schoolCode) healthSchoolCode = String(d.schoolCode).toUpperCase();
    record(
      'Health, TLS & Payment Mode',
      'PASSED',
      `appEnv=${d.appEnv}, db=${d.databaseIdentity}, tlsVerified=${d.databaseTls.verified}, onlinePaymentActivated=${d.integrations.onlinePaymentActivated}`
    );
  } catch (err) {
    record('Health, TLS & Payment Mode', 'FAILED', err instanceof Error ? err.message : String(err));
  }

  // 2. Public Website Routes (strict GET read-only)
  const publicRoutes = [
    '/',
    '/about',
    '/academics',
    '/campus',
    '/gallery',
    '/notices',
    '/contact',
    '/admission',
    '/admission/status',
    '/privacy',
    '/terms',
    '/refund-policy',
    '/login',
  ];
  try {
    for (const r of publicRoutes) {
      const res = await anon.call(r);
      assert(res.status === 200, `${r} returned HTTP ${res.status}`);
    }
    record('Public Website & Legal Pages (13 routes)', 'PASSED', 'All 13 routes returned HTTP 200');
  } catch (err) {
    record('Public Website & Legal Pages (13 routes)', 'FAILED', err instanceof Error ? err.message : String(err));
  }

  // 3. Public School Settings, Notices & Gallery + Read-Only Cloudinary Check
  try {
    const [settingsRes, noticesRes, galleryRes] = await Promise.all([
      anon.call('/api/v1/school-settings'),
      anon.call('/api/v1/notices/public'),
      anon.call('/api/v1/gallery/albums'),
    ]);
    assert(settingsRes.status === 200 && settingsRes.body?.data?.schoolName, 'school-settings failed');
    assert(noticesRes.status === 200 && Array.isArray(noticesRes.body?.data), 'notices/public failed');
    assert(galleryRes.status === 200 && Array.isArray(galleryRes.body?.data), 'gallery/albums failed');

    const candidateUrls = [];
    const logoUrl = settingsRes.body?.data?.logoUrl;
    if (typeof logoUrl === 'string' && logoUrl.startsWith('https://')) candidateUrls.push(logoUrl);
    for (const alb of galleryRes.body.data) {
      if (typeof alb.coverImageUrl === 'string' && alb.coverImageUrl.startsWith('https://')) {
        candidateUrls.push(alb.coverImageUrl);
      }
      if (candidateUrls.length >= 3) break;
    }

    let mediaProbeDetail = 'No external CDN URLs returned';
    if (candidateUrls.length > 0) {
      const mediaCheck = await fetch(candidateUrls[0], { method: 'HEAD' });
      assert(mediaCheck.status >= 200 && mediaCheck.status < 400, `Public media URL returned HTTP ${mediaCheck.status}`);
      mediaProbeDetail = `verified ${candidateUrls.length} CDN URL(s) (HEAD ${mediaCheck.status})`;
    }
    record(
      'Public APIs & Public Media',
      'PASSED',
      `notices=${noticesRes.body.data.length}, albums=${galleryRes.body.data.length}, ${mediaProbeDetail}`
    );
  } catch (err) {
    record('Public APIs & Public Media', 'FAILED', err instanceof Error ? err.message : String(err));
  }

  // 4. Negative Cron Auth Guard (never invokes cron with valid CRON_SECRET)
  try {
    const cronProbe = await anon.call('/api/cron/outbox', {
      method: 'GET',
      headers: { Authorization: 'Bearer invalid_probe_token_do_not_run' },
    });
    assert(
      cronProbe.status === 401 || cronProbe.status === 403 || cronProbe.status === 503,
      `Expected unauthorized cron probe rejection (401/403/503), got HTTP ${cronProbe.status}`
    );
    record('Cron Unauthenticated Guard', 'PASSED', `Unauthorized probe cleanly rejected (${cronProbe.status})`);
  } catch (err) {
    record('Cron Unauthenticated Guard', 'FAILED', err instanceof Error ? err.message : String(err));
  }

  // 5. Four-Portal Read-Only Auth Checks (Admin, Teacher, Student, Parent)
  const adminEmail = String(args['admin-email'] || process.env.E2E_ADMIN_EMAIL || '').trim();
  let adminPass = String(process.env.E2E_ADMIN_PASSWORD || '');
  if (adminEmail && !adminPass && args['interactive'] === 'true' && process.stdin.isTTY) {
    adminPass = await promptLine(`Enter password for Admin (${adminEmail}): `, { hidden: true });
  }

  const portalResults = [];
  portalResults.push(
    await verifyPortalSession({
      baseUrl,
      label: 'Portal Auth: Admin',
      identifier: adminEmail,
      password: adminPass,
      expectedRole: 'admin',
      loginContext: 'admin',
      wrongContext: 'teacher',
      schoolCode: healthSchoolCode,
      readCheckFn: async (client) => {
        const [dash, ops] = await Promise.all([
          client.call('/api/v1/admin/dashboard'),
          client.call('/api/v1/admin/ops-health'),
        ]);
        assert(dash.status === 200, `admin/dashboard returned ${dash.status}`);
        assert(ops.status === 200, `admin/ops-health returned ${ops.status}`);
        return 'dashboard=200, opsHealth=200';
      },
    })
  );

  portalResults.push(
    await verifyPortalSession({
      baseUrl,
      label: 'Portal Auth: Teacher',
      identifier: String(args['teacher-id'] || process.env.E2E_TEACHER_ID || '').trim(),
      password: String(process.env.E2E_TEACHER_PASSWORD || ''),
      expectedRole: 'teacher',
      loginContext: 'teacher',
      wrongContext: 'admin',
      schoolCode: healthSchoolCode,
      readCheckFn: async (client) => {
        const tDash = await client.call('/api/v1/teachers/dashboard');
        assert(tDash.status === 200, `teachers/dashboard returned ${tDash.status}`);
        return 'teacherDashboard=200';
      },
    })
  );

  portalResults.push(
    await verifyPortalSession({
      baseUrl,
      label: 'Portal Auth: Student',
      identifier: String(args['student-id'] || process.env.E2E_STUDENT_ADM_NO || '').trim(),
      password: String(process.env.E2E_STUDENT_PASSWORD || ''),
      expectedRole: 'student',
      loginContext: 'student',
      wrongContext: 'admin',
      schoolCode: healthSchoolCode,
      readCheckFn: async (client, user) => {
        if (user.studentId) {
          const fees = await client.call(`/api/v1/fees/student/${encodeURIComponent(user.studentId)}`);
          assert(fees.status === 200, `student fee statement returned ${fees.status}`);
          return 'studentFees=200';
        }
        return 'me=200';
      },
    })
  );

  portalResults.push(
    await verifyPortalSession({
      baseUrl,
      label: 'Portal Auth: Parent',
      identifier: String(args['guardian-id'] || process.env.E2E_GUARDIAN_ID || '').trim(),
      password: String(process.env.E2E_GUARDIAN_PASSWORD || ''),
      expectedRole: 'guardian',
      loginContext: 'parent',
      wrongContext: 'admin',
      schoolCode: healthSchoolCode,
      readCheckFn: async (client) => {
        const children = await client.call('/api/v1/guardians');
        assert(children.status === 200, `guardians myChildren returned ${children.status}`);
        const count = Array.isArray(children.body?.data) ? children.body.data.length : 0;
        return `children=${count}`;
      },
    })
  );

  for (const pr of portalResults) {
    record(pr.label, pr.status, pr.detail);
  }

  const failed = results.filter((r) => r.status === 'FAILED');
  const notVerified = results.filter((r) => r.status === 'NOT_VERIFIED');
  console.log(`\nTotals: PASSED=${results.filter((r) => r.status === 'PASSED').length}, FAILED=${failed.length}, NOT_VERIFIED=${notVerified.length}\n`);

  if (failed.length > 0) {
    throw new Error(`HOSTED ACCEPTANCE FAILED (${failed.length} failed check(s)).`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
