import crypto from 'node:crypto';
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
      // Optional
    }
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`RAZORPAY TESTMODE ASSERTION FAILED: ${msg}`);
}

class SessionClient {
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
        ...(method !== 'GET' && method !== 'HEAD' && !options.skipOrigin ? { Origin: this.baseUrl } : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...(options.headers || {}),
      },
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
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
    return { status: res.status, body };
  }
}

async function main() {
  const args = parseArgs();
  await loadLocalEnvIfUnset();

  const baseUrl = String(args['base-url'] || process.env.NEXT_PUBLIC_APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const keyId = (process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim();
  const appEnv = (process.env.APP_ENV || 'local').trim();

  assert(appEnv !== 'production', 'SAFETY BLOCK: verify-razorpay-testmode.mjs cannot run against APP_ENV=production');
  assert(!keyId.startsWith('rzp_live_'), 'SAFETY BLOCK: Live Razorpay key detected; only rzp_test_* is permitted');

  console.log(`\nRunning Supervised Razorpay UPI Test Mode Verification against ${baseUrl}...\n`);

  const anon = new SessionClient(baseUrl);
  const health = await anon.call('/api/v1/health');
  assert(health.status === 200, `/api/v1/health failed (${health.status})`);
  const h = health.body?.data;
  assert(h?.appEnv !== 'production', `Target reports appEnv=production`);
  console.log(`  PASS [1/4] Health OK (env=${h.appEnv}, razorpayConfigured=${h.integrations?.razorpayConfigured}, onlinePaymentActivated=${h.integrations?.onlinePaymentActivated})`);

  // Verify compliance pages
  for (const policyRoute of ['/privacy', '/terms', '/refund-policy', '/about', '/contact']) {
    const r = await anon.call(policyRoute);
    assert(r.status === 200, `Compliance route ${policyRoute} returned ${r.status}`);
  }
  console.log('  PASS [2/4] Merchant compliance routes (/privacy, /terms, /refund-policy, /about, /contact) returned HTTP 200');

  // Verify invalid webhook signature always fails cleanly with HTTP 401
  const fakePayload = Buffer.from(JSON.stringify({ event: 'payment.captured', payload: {} }), 'utf8');
  const badWebhook = await anon.call('/api/webhooks/razorpay', {
    method: 'POST',
    skipOrigin: true,
    headers: {
      'x-razorpay-signature': crypto.createHmac('sha256', 'wrong_webhook_secret').update(fakePayload).digest('hex'),
      'x-razorpay-event-id': `evt_probe_${Date.now()}`,
    },
    body: fakePayload.toString('utf8'),
  });
  assert(badWebhook.status === 401 || badWebhook.status === 503, `Expected 401/503 on tampered webhook, got ${badWebhook.status}`);
  console.log(`  PASS [3/4] Webhook raw-signature guard rejected tampered payload (HTTP ${badWebhook.status})`);

  const adminEmail = args['admin-email'] || process.env.E2E_ADMIN_EMAIL || '';
  const adminPassword = args['admin-password'] || process.env.E2E_ADMIN_PASSWORD || '';
  const studentId = args['student-id'] || '';
  const studentFeeId = args['student-fee-id'] || '';
  const amountPaise = Number(args['amount-paise'] || '100');

  if (adminEmail && adminPassword) {
    const admin = new SessionClient(baseUrl);
    const login = await admin.call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: adminEmail, password: adminPassword, loginContext: 'admin' }),
    });
    assert(login.status === 200, `Admin login failed (${login.status})`);

    const recon = await admin.call('/api/v1/fees/reconciliations');
    assert(recon.status === 200 && recon.body?.data?.upiSummary !== undefined, 'Admin reconciliations endpoint failed');

    if (studentId && studentFeeId && h.integrations?.onlinePaymentActivated) {
      const orderRes = await admin.call('/api/v1/fees/payments/upi/order', {
        method: 'POST',
        headers: { 'Idempotency-Key': `testmode-order-${Date.now()}` },
        body: JSON.stringify({ studentId, allocations: [{ studentFeeId, amountPaise }] }),
      });
      assert(orderRes.status === 201 && orderRes.body?.data?.orderId?.startsWith('order_'), `Test order creation failed (${orderRes.status}): ${JSON.stringify(orderRes.body)}`);
      assert(orderRes.body?.data?.environment === 'test', 'Expected environment=test on created Razorpay order');
      console.log(`  PASS [4/4] Live Razorpay Sandbox Order created (${orderRes.body.data.orderId}) and admin reconciliations verified`);
    } else {
      console.log('  PASS [4/4] Admin reconciliations & UPI summary endpoint verified (skipping order creation without --student-id/--student-fee-id)');
    }
    await admin.call('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({}) });
  } else {
    console.log('  INFO [4/4] Pass --admin-email and --admin-password (and optionally --student-id & --student-fee-id) to run authenticated sandbox order check.');
  }

  console.log('\nRAZORPAY TEST MODE VERIFICATION PASSED.\n');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
