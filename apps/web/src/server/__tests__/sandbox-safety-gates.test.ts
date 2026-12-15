import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { runSandboxVerification } from '../../../../../scripts/verify-razorpay-testmode.mjs';

interface RecordedRequest {
  method: string;
  path: string;
}

function createJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

function createSandboxMockFetch(overrides: {
  healthData?: Record<string, unknown>;
  healthStatus?: number;
  policyStatus?: number;
  loginStatus?: number;
  meSchoolCode?: string;
  meStatus?: number;
  reconStatus?: number;
  orderStatus?: number;
  verifyStatus?: number;
  webhookStatus?: number;
} = {}) {
  const requests: RecordedRequest[] = [];

  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? new URL(input) : input instanceof URL ? input : new URL(input.url);
    const method = (init?.method || 'GET').toUpperCase();
    requests.push({ method, path: url.pathname });

    if (url.pathname === '/api/v1/health') {
      return createJsonResponse(overrides.healthStatus ?? 200, {
        data: {
          status: 'healthy',
          database: 'connected',
          databaseIdentity: 'supabase:demo123ref',
          schoolCode: 'SDICUSASA',
          databaseTls: { mode: 'verify-full', caConfigured: true, verified: true },
          appEnv: 'staging',
          integrations: {
            supabaseAuth: true,
            cloudinary: true,
            cloudinaryFolderMode: 'dynamic',
            razorpayConfigured: true,
            razorpayMode: 'test',
            razorpayWebhookConfigured: true,
            onlinePaymentActivated: true,
          },
          ...(overrides.healthData ?? {}),
        },
      });
    }

    if (['/privacy', '/terms', '/refund-policy', '/about', '/contact'].includes(url.pathname)) {
      return createJsonResponse(overrides.policyStatus ?? 200, '<html>ok</html>');
    }

    if (url.pathname === '/api/webhooks/razorpay') {
      if (overrides.webhookStatus === 200) {
        return createJsonResponse(200, { data: { duplicate: true } });
      }
      return createJsonResponse(401, { error: 'invalid signature' });
    }

    if (url.pathname === '/api/v1/auth/login') {
      return createJsonResponse(overrides.loginStatus ?? 200, { data: { ok: true } });
    }

    if (url.pathname === '/api/v1/auth/me') {
      return createJsonResponse(overrides.meStatus ?? 200, {
        data: { user: { id: 'u1', schoolCode: overrides.meSchoolCode ?? 'SDICUSASA', role: 'admin' } },
      });
    }

    if (url.pathname === '/api/v1/fees/reconciliations') {
      return createJsonResponse(overrides.reconStatus ?? 200, {
        data: {
          upiSummary: {
            grossPaise: 10000,
            estimatedNetProceedsAfterRefundsPaise: 10000,
          },
          recentPayments: [{ id: 'pay-db-1' }],
        },
      });
    }

    if (url.pathname === '/api/v1/fees/payments/upi/order') {
      return createJsonResponse(overrides.orderStatus ?? 201, {
        data: {
          orderId: 'order_sandbox_1',
          intentId: 'intent_sandbox_1',
          environment: 'test',
        },
      });
    }

    if (url.pathname === '/api/v1/fees/payments/upi/verify') {
      return createJsonResponse(overrides.verifyStatus ?? 200, {
        data: {
          paymentId: 'pay-db-1',
          status: 'posted',
          receiptNumber: 'RCPT-001',
        },
      });
    }

    if (url.pathname.startsWith('/api/v1/receipts/')) {
      return createJsonResponse(200, {
        data: { receiptNumber: 'RCPT-001' },
      });
    }

    if (url.pathname === '/api/v1/auth/logout') {
      return createJsonResponse(200, { data: { ok: true } });
    }

    return createJsonResponse(404, { error: `Unexpected route ${url.pathname}` });
  };

  return { fetchImpl, requests };
}

const MUTATION_PATHS = [
  '/api/v1/fees/payments/upi/order',
  '/api/v1/fees/payments/upi/verify',
];

function expectZeroFinancialMutations(requests: RecordedRequest[]) {
  const writes = requests.filter(
    (r) =>
      MUTATION_PATHS.includes(r.path) ||
      (r.path.startsWith('/api/v1/fees/payments/') && r.path.endsWith('/refund'))
  );
  expect(writes).toEqual([]);
}

const baseSandboxArgs = {
  'base-url': 'http://127.0.0.1:3000',
  'project-ref': 'demo123ref',
  'school-code': 'SDICUSASA',
  'authorize-sandbox-writes': 'true',
  'admin-email': 'admin@gmail.com',
  'student-id': 'stu-1',
  'student-fee-id': 'fee-1',
  'amount-paise': '100',
};

const baseSandboxEnv = {
  APP_ENV: 'staging',
  NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_test_demo123456',
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo123ref.supabase.co',
  E2E_ADMIN_PASSWORD: 'StrongDemoPassword123',
};

describe('Razorpay Sandbox Verifier Safety Gates (Task 1 & Task 2)', () => {
  it('blocks ALL financial mutations when Stage 1 fails (policy check or health check)', async () => {
    const { fetchImpl, requests } = createSandboxMockFetch({ policyStatus: 500 });
    const res = await runSandboxVerification({
      args: baseSandboxArgs,
      env: baseSandboxEnv,
      fetchImpl,
      log: () => undefined,
      throwOnFailure: false,
    });

    expect(res.stage1Passed).toBe(false);
    expect(res.loggedIn).toBe(false);
    expect(res.stageResults.config_smoke.status).toBe('FAILED');
    expectZeroFinancialMutations(requests);
  });

  it('does NOT set loggedIn=true and blocks mutations when /api/v1/auth/me or school verification fails', async () => {
    const { fetchImpl, requests } = createSandboxMockFetch({ meSchoolCode: 'OTHER_SCHOOL' });
    const res = await runSandboxVerification({
      args: baseSandboxArgs,
      env: baseSandboxEnv,
      fetchImpl,
      log: () => undefined,
      throwOnFailure: false,
    });

    expect(res.stage1Passed).toBe(true);
    expect(res.loggedIn).toBe(false);
    expect(res.stageResults.auth_finance.status).toBe('FAILED');
    expectZeroFinancialMutations(requests);
  });

  it('does NOT set loggedIn=true and blocks mutations when GET /api/v1/fees/reconciliations fails', async () => {
    const { fetchImpl, requests } = createSandboxMockFetch({ reconStatus: 403 });
    const res = await runSandboxVerification({
      args: baseSandboxArgs,
      env: baseSandboxEnv,
      fetchImpl,
      log: () => undefined,
      throwOnFailure: false,
    });

    expect(res.stage1Passed).toBe(true);
    expect(res.loggedIn).toBe(false);
    expect(res.stageResults.auth_finance.status).toBe('FAILED');
    expectZeroFinancialMutations(requests);
  });

  it('blocks ALL financial mutations without explicit --authorize-sandbox-writes=true', async () => {
    const { fetchImpl, requests } = createSandboxMockFetch();
    const { 'authorize-sandbox-writes': _omit, ...argsWithoutAuthz } = baseSandboxArgs;
    void _omit;

    const res = await runSandboxVerification({
      args: argsWithoutAuthz,
      env: baseSandboxEnv,
      fetchImpl,
      log: () => undefined,
      throwOnFailure: false,
    });

    expect(res.stage1Passed).toBe(true);
    expect(res.loggedIn).toBe(true);
    expect(res.stageResults.order_creation.status).toBe('FAILED');
    expect(res.stageResults.order_creation.detail).toContain('--authorize-sandbox-writes=true');
    expectZeroFinancialMutations(requests);
  });

  it('blocks writes if target /api/v1/health reports wrong databaseIdentity, appEnv=production, or razorpayMode=live', async () => {
    const wrongDb = createSandboxMockFetch({
      healthData: { databaseIdentity: 'supabase:liveprodref' },
    });
    const r1 = await runSandboxVerification({
      args: baseSandboxArgs,
      env: baseSandboxEnv,
      fetchImpl: wrongDb.fetchImpl,
      log: () => undefined,
      throwOnFailure: false,
    });
    expect(r1.stageResults.config_smoke.status).toBe('FAILED');
    expectZeroFinancialMutations(wrongDb.requests);

    const liveKeyTarget = createSandboxMockFetch({
      healthData: {
        integrations: {
          supabaseAuth: true,
          cloudinary: true,
          cloudinaryFolderMode: 'dynamic',
          razorpayConfigured: true,
          razorpayMode: 'live',
          razorpayWebhookConfigured: true,
          onlinePaymentActivated: true,
        },
      },
    });
    const r2 = await runSandboxVerification({
      args: baseSandboxArgs,
      env: baseSandboxEnv,
      fetchImpl: liveKeyTarget.fetchImpl,
      log: () => undefined,
      throwOnFailure: false,
    });
    expect(r2.stageResults.config_smoke.status).toBe('FAILED');
    expectZeroFinancialMutations(liveKeyTarget.requests);
  });

  it('keeps provider Razorpay Dashboard webhook delivery NOT_VERIFIED even when synthetic webhook HMAC replay passes', async () => {
    const { fetchImpl, requests } = createSandboxMockFetch();
    const secret = 'test_webhook_secret_for_unit_test_only';
    const orderSign = crypto.createHmac('sha256', 'k').update('order_sandbox_1|pay_test_1').digest('hex');

    let webhookCall = 0;
    const customFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? new URL(input) : input instanceof URL ? input : new URL(input.url);
      if (url.pathname === '/api/webhooks/razorpay') {
        webhookCall += 1;
        // Call 1 = tampered probe in Stage 1 (401); Call 2 & 3 = synthetic replay in Stage 6 (200)
        if (webhookCall === 1) {
          requests.push({ method: 'POST', path: url.pathname });
          return createJsonResponse(401, { error: 'bad sig' });
        }
        requests.push({ method: 'POST', path: url.pathname });
        return createJsonResponse(200, { data: { duplicate: webhookCall === 3 } });
      }
      return fetchImpl(input, init);
    };

    const res = await runSandboxVerification({
      args: {
        ...baseSandboxArgs,
        'razorpay-payment-id': 'pay_test_1',
        'razorpay-signature': orderSign,
      },
      env: {
        ...baseSandboxEnv,
        RAZORPAY_WEBHOOK_SECRET: secret,
      },
      fetchImpl: customFetch,
      log: () => undefined,
      throwOnFailure: false,
    });

    expect(res.stageResults.order_creation.status).toBe('PASSED');
    expect(res.stageResults.synthetic_webhook_replay.label).toContain('Synthetic signed-webhook');
    expect(res.stageResults.synthetic_webhook_replay.status).toBe('PASSED');
    expect(res.providerWebhookDelivery.status).toBe('NOT_VERIFIED');
  });
});
