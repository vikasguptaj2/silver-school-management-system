import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { extractSupabaseUrlProjectRef } from './lib/demo-seed-guard.mjs';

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
  if (!cond) throw new Error(`RAZORPAY SANDBOX CHECK FAILED: ${msg}`);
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
        if (str.includes(question)) {
          origWrite.call(this, question);
        } else if (str === '\r\n' || str === '\n' || str === '\r') {
          origWrite.call(this, str);
        } else {
          origWrite.call(this, '*');
        }
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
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

const STAGES = [
  { id: 1, key: 'config_smoke', label: 'Config, health & merchant compliance smoke' },
  { id: 2, key: 'auth_finance', label: 'Authenticated finance reconciliation & school isolation' },
  { id: 3, key: 'order_creation', label: 'Sandbox UPI order creation' },
  { id: 4, key: 'supervised_checkout', label: 'Supervised test-mode checkout completion' },
  { id: 5, key: 'captured_verify', label: 'Server capture signature verify & ledger post' },
  { id: 6, key: 'webhook_delivery', label: 'Signed webhook delivery & replay idempotency' },
  { id: 7, key: 'receipt_generation', label: 'Official receipt generation & integrity' },
  { id: 8, key: 'refund_completion', label: 'Full/partial sandbox refund completion' },
  { id: 9, key: 'ledger_reconciliation', label: 'Ledger reconciliation & estimated net proceeds' },
];

async function main() {
  const args = parseArgs();
  await loadLocalEnvIfUnset();

  if ('admin-password' in args || 'password' in args) {
    throw new Error(
      'SECURITY BLOCK: Passing passwords via CLI flags (--admin-password/--password) is forbidden. Use E2E_ADMIN_PASSWORD env var or interactive prompt.'
    );
  }

  const smokeOnly = args['smoke-only'] === 'true';
  const baseUrl = String(args['base-url'] || process.env.NEXT_PUBLIC_APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const requestedProjectRef = String(args['project-ref'] || '').trim().toLowerCase();
  const requestedSchoolCode = String(args['school-code'] || '').trim().toUpperCase();
  const keyId = (process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim();
  const appEnv = (process.env.APP_ENV || 'local').trim().toLowerCase();
  const configuredRef = extractSupabaseUrlProjectRef(process.env.NEXT_PUBLIC_SUPABASE_URL || '');

  assert(appEnv !== 'production', 'verify-razorpay-testmode.mjs cannot run against APP_ENV=production');
  assert(!keyId.startsWith('rzp_live_'), 'Live Razorpay key detected; only rzp_test_* is allowed in sandbox verification');
  if (requestedProjectRef && configuredRef && requestedProjectRef !== configuredRef) {
    throw new Error(
      `ISOLATED TARGET MISMATCH: --project-ref (${requestedProjectRef}) !== configured NEXT_PUBLIC_SUPABASE_URL ref (${configuredRef}).`
    );
  }

  const stageResults = Object.fromEntries(
    STAGES.map((st) => [st.key, { ...st, status: 'NOT_VERIFIED', detail: 'Not executed' }])
  );
  const recordStage = (key, status, detail) => {
    stageResults[key] = { ...stageResults[key], status, detail };
    console.log(`  [${status}] Stage ${stageResults[key].id}/9 (${stageResults[key].label}): ${detail}`);
  };

  console.log(`\nRunning 9-Stage Razorpay Sandbox Verification against ${baseUrl} (mode=${smokeOnly ? 'smoke-only' : 'full'})...\n`);

  const anon = new SessionClient(baseUrl);
  let healthData = null;

  // Stage 1: Config, health & merchant compliance smoke
  try {
    const health = await anon.call('/api/v1/health');
    assert(health.status === 200, `/api/v1/health returned HTTP ${health.status}`);
    healthData = health.body?.data;
    assert(healthData?.appEnv !== 'production', 'Target reports appEnv=production');

    for (const policyRoute of ['/privacy', '/terms', '/refund-policy', '/about', '/contact']) {
      const r = await anon.call(policyRoute);
      assert(r.status === 200, `Compliance route ${policyRoute} returned HTTP ${r.status}`);
    }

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
    assert(
      badWebhook.status === 401 || badWebhook.status === 503,
      `Expected 401/503 on tampered webhook, got HTTP ${badWebhook.status}`
    );

    recordStage(
      'config_smoke',
      'PASSED',
      `appEnv=${healthData.appEnv}, onlinePaymentActivated=${healthData.integrations?.onlinePaymentActivated}, webhookGuard=${badWebhook.status}`
    );
  } catch (err) {
    recordStage('config_smoke', 'FAILED', err instanceof Error ? err.message : String(err));
  }

  // Stage 2: Authenticated Finance Read & Target Isolation
  const admin = new SessionClient(baseUrl);
  let loggedIn = false;
  const adminEmail = String(args['admin-email'] || process.env.E2E_ADMIN_EMAIL || '').trim();
  let adminPassword = String(process.env.E2E_ADMIN_PASSWORD || '');

  if (adminEmail && !adminPassword && !smokeOnly && process.stdin.isTTY) {
    adminPassword = await promptLine(`Enter password for ${adminEmail}: `, { hidden: true });
  }

  if (!adminEmail || !adminPassword) {
    recordStage(
      'auth_finance',
      smokeOnly ? 'SKIPPED' : 'NOT_VERIFIED',
      smokeOnly
        ? 'Skipped in --smoke-only mode without E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD.'
        : 'Requires --admin-email / E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (or interactive prompt).'
    );
  } else {
    try {
      const login = await admin.call('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: adminEmail,
          password: adminPassword,
          ...(requestedSchoolCode ? { schoolCode: requestedSchoolCode } : {}),
          loginContext: 'admin',
        }),
      });
      assert(login.status === 200, `Admin login failed (${login.status})`);
      loggedIn = true;

      const me = await admin.call('/api/v1/auth/me');
      assert(me.status === 200, `/api/v1/auth/me returned ${me.status}`);
      const activeSchoolCode = String(me.body?.data?.user?.schoolCode || '').toUpperCase();
      if (requestedSchoolCode) {
        assert(
          activeSchoolCode === requestedSchoolCode,
          `School mismatch: expected ${requestedSchoolCode}, authenticated ${activeSchoolCode}`
        );
      }

      const recon = await admin.call('/api/v1/fees/reconciliations');
      assert(recon.status === 200 && recon.body?.data?.upiSummary !== undefined, 'GET /api/v1/fees/reconciliations failed');
      const s = recon.body.data.upiSummary;
      recordStage(
        'auth_finance',
        'PASSED',
        `School=${activeSchoolCode || 'resolved'}, gross=${s.grossPaise}, estProceeds=${s.estimatedNetProceedsAfterRefundsPaise ?? s.netSettlementPaise}`
      );
    } catch (err) {
      recordStage('auth_finance', 'FAILED', err instanceof Error ? err.message : String(err));
    }
  }

  // Remaining Stages 3..9
  const studentId = String(args['student-id'] || '').trim();
  const studentFeeId = String(args['student-fee-id'] || '').trim();
  const amountPaise = Number(args['amount-paise'] || '100');
  const markRemaining = (reason, status = smokeOnly ? 'SKIPPED' : 'NOT_VERIFIED') => {
    for (const st of STAGES.slice(2)) {
      if (stageResults[st.key].status === 'NOT_VERIFIED') {
        recordStage(st.key, status, reason);
      }
    }
  };

  if (smokeOnly) {
    markRemaining('Skipped intentionally because --smoke-only=true.', 'SKIPPED');
  } else if (!loggedIn) {
    markRemaining('Requires completed Stage 2 authentication.', 'NOT_VERIFIED');
  } else if (!requestedProjectRef || !requestedSchoolCode) {
    markRemaining('Requires explicit --project-ref=<ref> and --school-code=<code> for sandbox writes.', 'FAILED');
  } else if (!healthData?.integrations?.onlinePaymentActivated) {
    markRemaining('ENABLE_ONLINE_PAYMENT is disabled on target server (cash-only mode active).', 'NOT_VERIFIED');
  } else if (!studentId || !studentFeeId) {
    markRemaining('Requires --student-id and --student-fee-id to execute test order flow.', 'NOT_VERIFIED');
  } else {
    let createdOrder = null;
    try {
      const orderRes = await admin.call('/api/v1/fees/payments/upi/order', {
        method: 'POST',
        headers: { 'Idempotency-Key': `sandbox-order-${Date.now()}` },
        body: JSON.stringify({ studentId, allocations: [{ studentFeeId, amountPaise }] }),
      });
      assert(
        orderRes.status === 201 && orderRes.body?.data?.orderId?.startsWith('order_') && orderRes.body?.data?.environment === 'test',
        `Sandbox order creation failed (${orderRes.status}): ${JSON.stringify(orderRes.body)}`
      );
      createdOrder = orderRes.body.data;
      recordStage('order_creation', 'PASSED', `orderId=${createdOrder.orderId}, intentId=${createdOrder.intentId}`);
    } catch (err) {
      recordStage('order_creation', 'FAILED', err instanceof Error ? err.message : String(err));
    }

    let checkoutPaymentId = String(args['razorpay-payment-id'] || process.env.E2E_RAZORPAY_PAYMENT_ID || '').trim();
    let checkoutSignature = String(args['razorpay-signature'] || process.env.E2E_RAZORPAY_SIGNATURE || '').trim();

    if (createdOrder && (!checkoutPaymentId || !checkoutSignature) && args['interactive'] === 'true' && process.stdin.isTTY) {
      console.log(`\n  Interactive Checkout Instructions: complete Razorpay test UPI payment for order ${createdOrder.orderId} (${amountPaise} paise).`);
      checkoutPaymentId = await promptLine('  Enter resulting razorpay_payment_id (pay_...): ');
      checkoutSignature = await promptLine('  Enter resulting razorpay_signature: ');
    }

    if (!createdOrder || !checkoutPaymentId || !checkoutSignature) {
      recordStage(
        'supervised_checkout',
        'NOT_VERIFIED',
        'Supervised Razorpay test-mode checkout confirmation not supplied (--interactive=true or --razorpay-payment-id/--razorpay-signature).'
      );
      markRemaining('Requires completed Stage 4 supervised checkout capture.', 'NOT_VERIFIED');
    } else {
      recordStage('supervised_checkout', 'PASSED', `paymentId=${checkoutPaymentId}`);

      let postedPayment = null;
      try {
        const verifyRes = await admin.call('/api/v1/fees/payments/upi/verify', {
          method: 'POST',
          body: JSON.stringify({
            intentId: createdOrder.intentId,
            razorpayOrderId: createdOrder.orderId,
            razorpayPaymentId: checkoutPaymentId,
            razorpaySignature: checkoutSignature,
          }),
        });
        assert(verifyRes.status === 200 || verifyRes.status === 201, `Verify returned ${verifyRes.status}: ${JSON.stringify(verifyRes.body)}`);
        postedPayment = verifyRes.body?.data;
        assert(postedPayment?.paymentId && postedPayment?.status === 'posted', `Unexpected verify state: ${JSON.stringify(postedPayment)}`);
        recordStage('captured_verify', 'PASSED', `paymentId=${postedPayment.paymentId}, receipt=${postedPayment.receiptNumber}`);
      } catch (err) {
        recordStage('captured_verify', 'FAILED', err instanceof Error ? err.message : String(err));
      }

      // Stage 6: Live Signed Webhook Delivery (if webhook secret configured locally for sandbox script)
      const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
      if (postedPayment && webhookSecret) {
        try {
          const whPayload = JSON.stringify({
            event: 'payment.captured',
            payload: {
              payment: {
                entity: {
                  id: checkoutPaymentId,
                  order_id: createdOrder.orderId,
                  amount: amountPaise,
                  currency: 'INR',
                  method: 'upi',
                  status: 'captured',
                  captured: true,
                },
              },
            },
          });
          const whSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(whPayload, 'utf8')).digest('hex');
          const whEvtId = `evt_sandbox_${Date.now()}`;
          const wh1 = await anon.call('/api/webhooks/razorpay', {
            method: 'POST',
            skipOrigin: true,
            headers: { 'x-razorpay-signature': whSig, 'x-razorpay-event-id': whEvtId },
            body: whPayload,
          });
          const wh2 = await anon.call('/api/webhooks/razorpay', {
            method: 'POST',
            skipOrigin: true,
            headers: { 'x-razorpay-signature': whSig, 'x-razorpay-event-id': whEvtId },
            body: whPayload,
          });
          assert(wh1.status === 200 && wh2.status === 200 && wh2.body?.data?.duplicate === true, 'Webhook idempotency check failed');
          recordStage('webhook_delivery', 'PASSED', `Delivered and idempotently deduplicated (${whEvtId})`);
        } catch (err) {
          recordStage('webhook_delivery', 'FAILED', err instanceof Error ? err.message : String(err));
        }
      } else {
        recordStage('webhook_delivery', 'NOT_VERIFIED', 'Requires captured payment and RAZORPAY_WEBHOOK_SECRET to verify live webhook delivery.');
      }

      // Stage 7: Official Receipt Generation
      if (postedPayment?.paymentId) {
        try {
          const rcptRes = await admin.call(`/api/v1/receipts/${encodeURIComponent(postedPayment.paymentId)}`);
          assert(rcptRes.status === 200 && rcptRes.body?.data?.receiptNumber === postedPayment.receiptNumber, 'Receipt retrieval mismatch');
          recordStage('receipt_generation', 'PASSED', `receiptNumber=${rcptRes.body.data.receiptNumber}`);
        } catch (err) {
          recordStage('receipt_generation', 'FAILED', err instanceof Error ? err.message : String(err));
        }
      } else {
        recordStage('receipt_generation', 'NOT_VERIFIED', 'Requires posted payment from Stage 5.');
      }

      // Stage 8: Full/Partial Sandbox Refund Completion
      if (postedPayment?.paymentId && args['verify-refund'] === 'true') {
        try {
          const refundPaise = Number(args['refund-paise'] || String(amountPaise));
          const refRes = await admin.call(`/api/v1/fees/payments/${encodeURIComponent(postedPayment.paymentId)}/refund`, {
            method: 'POST',
            headers: { 'Idempotency-Key': `sandbox-refund-${Date.now()}` },
            body: JSON.stringify({ amountPaise: refundPaise, reason: 'Sandbox full/partial refund verification' }),
          });
          assert(refRes.status === 200 || refRes.status === 202, `Refund API returned ${refRes.status}: ${JSON.stringify(refRes.body)}`);
          let refData = refRes.body?.data;
          if (refData?.status !== 'confirmed' && refData?.refundId) {
            const syncRes = await admin.call('/api/v1/fees/payments/upi/status', {
              method: 'POST',
              body: JSON.stringify({ refundId: refData.refundId }),
            });
            assert(syncRes.status === 200, `Refund status refresh returned ${syncRes.status}`);
            refData = syncRes.body?.data;
          }
          assert(refData?.status === 'confirmed', `Refund status remained ${refData?.status}; wait for refund.processed webhook or re-run refresh.`);
          recordStage('refund_completion', 'PASSED', `refundId=${refData.refundId}, providerRefundId=${refData.providerRefundId}`);
        } catch (err) {
          recordStage('refund_completion', 'FAILED', err instanceof Error ? err.message : String(err));
        }
      } else {
        recordStage('refund_completion', 'NOT_VERIFIED', 'Pass --verify-refund=true to execute end-to-end sandbox refund completion.');
      }

      // Stage 9: Ledger Reconciliation Check
      try {
        const finalRecon = await admin.call('/api/v1/fees/reconciliations');
        assert(finalRecon.status === 200 && finalRecon.body?.data?.upiSummary, 'Final reconciliations fetch failed');
        const matchedPay = (finalRecon.body.data.recentPayments || []).find((p) => p.id === postedPayment?.paymentId);
        assert(Boolean(matchedPay), 'Posted sandbox payment missing from recentPayments ledger');
        recordStage('ledger_reconciliation', 'PASSED', `Verified payment ${postedPayment.paymentId} in ledger & upiSummary`);
      } catch (err) {
        recordStage('ledger_reconciliation', 'FAILED', err instanceof Error ? err.message : String(err));
      }
    }
  }

  if (loggedIn) {
    await admin.call('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({}) }).catch(() => undefined);
  }

  const allStatuses = STAGES.map((st) => stageResults[st.key].status);
  const passedCount = allStatuses.filter((s) => s === 'PASSED').length;
  const failedCount = allStatuses.filter((s) => s === 'FAILED').length;
  const skippedCount = allStatuses.filter((s) => s === 'SKIPPED').length;
  const notVerifiedCount = allStatuses.filter((s) => s === 'NOT_VERIFIED').length;

  console.log('\n=== Razorpay 9-Stage Sandbox Verification Summary ===');
  for (const st of STAGES) {
    const r = stageResults[st.key];
    console.log(`   Stage ${st.id}/9 [${r.status.padEnd(12)}] ${st.label}`);
  }
  console.log(`   Totals: PASSED=${passedCount}, FAILED=${failedCount}, SKIPPED=${skippedCount}, NOT_VERIFIED=${notVerifiedCount}`);

  if (failedCount > 0) {
    throw new Error(`RAZORPAY SANDBOX VERIFICATION FAILED (${failedCount} stage(s) failed).`);
  }
  if (smokeOnly) {
    console.log('\nRAZORPAY TEST-MODE SMOKE CHECK PASSED (FULL 9-STAGE SANDBOX E2E: NOT_VERIFIED).\n');
    return;
  }
  if (passedCount !== STAGES.length) {
    throw new Error(
      `RAZORPAY 9-STAGE SANDBOX VERIFICATION INCOMPLETE (${passedCount}/9 PASSED, ${skippedCount} SKIPPED, ${notVerifiedCount} NOT_VERIFIED).`
    );
  }
  console.log('\nRAZORPAY 9-STAGE SANDBOX VERIFICATION PASSED (ALL 9 STAGES VERIFIED).\n');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
