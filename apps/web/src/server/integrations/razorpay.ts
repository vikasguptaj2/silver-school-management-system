import crypto from 'node:crypto';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getRazorpayKeyEnvironment, getServerEnv, isRazorpayConfigured } from '../config/env';
import { DomainError } from '../observability/http';

export type RazorpayEnvironment = 'test' | 'live';

export type RazorpayErrorKind =
  | 'auth_failure'
  | 'rate_limited'
  | 'invalid_request'
  | 'not_found'
  | 'provider_unavailable'
  | 'invalid_response';

export class RazorpayProviderError extends DomainError {
  readonly errorKind: RazorpayErrorKind;
  readonly providerHttpStatus: number | null;
  readonly providerCode: string | null;
  readonly uncertain: boolean;

  constructor(params: {
    message: string;
    errorKind: RazorpayErrorKind;
    httpStatus: number;
    retryable: boolean;
    uncertain: boolean;
    providerHttpStatus?: number | null;
    providerCode?: string | null;
  }) {
    super({
      code:
        params.errorKind === 'rate_limited'
          ? ERROR_CODES.RATE_LIMITED
          : params.errorKind === 'invalid_request'
            ? ERROR_CODES.VALIDATION_FAILED
            : params.errorKind === 'not_found'
              ? ERROR_CODES.RESOURCE_NOT_FOUND
              : ERROR_CODES.PROVIDER_UNAVAILABLE,
      message: params.message,
      httpStatus: params.httpStatus,
      retryable: params.retryable,
    });
    this.name = 'RazorpayProviderError';
    this.errorKind = params.errorKind;
    this.providerHttpStatus = params.providerHttpStatus ?? null;
    this.providerCode = params.providerCode ?? null;
    this.uncertain = params.uncertain;
  }
}

export interface RazorpayOrderResult {
  id: string;
  amount: number;
  amount_paid?: number;
  amount_due?: number;
  currency: string;
  receipt: string;
  status: string;
  attempts?: number;
  notes?: Record<string, string>;
}

export interface RazorpayPaymentFetchResult {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string;
  method: string;
  captured: boolean;
  fee?: number;
  tax?: number;
  vpa?: string;
  error_code?: string | null;
  error_description?: string | null;
  notes?: Record<string, string>;
  acquirer_data?: Record<string, unknown>;
}

export interface RazorpayRefundResult {
  id: string;
  payment_id?: string;
  amount: number;
  currency?: string;
  status: string;
  speed_requested?: string;
  speed_processed?: string;
  notes?: Record<string, string>;
  acquirer_data?: Record<string, unknown>;
}

export function getActiveRazorpayEnvironment(): RazorpayEnvironment {
  return getRazorpayCredentials().environment;
}

function getRazorpayCredentials() {
  if (!isRazorpayConfigured()) {
    throw new DomainError({
      code: ERROR_CODES.PROVIDER_UNAVAILABLE,
      message: 'Razorpay UPI gateway credentials are not configured.',
      httpStatus: 503,
      retryable: true,
    });
  }
  const env = getServerEnv();
  const keyId = env.NEXT_PUBLIC_RAZORPAY_KEY_ID!.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET!.trim();
  const keyEnv = getRazorpayKeyEnvironment();
  if (!keyEnv) {
    throw new DomainError({
      code: ERROR_CODES.PROVIDER_UNAVAILABLE,
      message: 'Invalid Razorpay Key ID format. Expected rzp_test_* or rzp_live_*.',
      httpStatus: 503,
    });
  }

  if (env.APP_ENV !== 'production' && keyEnv === 'live') {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Live Razorpay mode is strictly prohibited in non-production environments.',
      httpStatus: 403,
    });
  }

  if (env.APP_ENV === 'production' && keyEnv !== 'live') {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Test Razorpay keys are strictly prohibited in production.',
      httpStatus: 403,
    });
  }

  return {
    keyId,
    keySecret,
    environment: keyEnv,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET?.trim() || undefined,
    prevWebhookSecret: env.RAZORPAY_PREVIOUS_WEBHOOK_SECRET?.trim() || undefined,
  };
}

function basicAuthHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

async function razorpayRequest<T>(params: {
  path: string;
  method: 'GET' | 'POST';
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  timeoutMs?: number;
  operation: string;
  isWrite?: boolean;
}): Promise<T> {
  const creds = getRazorpayCredentials();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 10_000);
  try {
    let res: Response;
    try {
      res = await fetch(`https://api.razorpay.com${params.path}`, {
        method: params.method,
        headers: {
          Authorization: basicAuthHeader(creds.keyId, creds.keySecret),
          ...(params.body ? { 'Content-Type': 'application/json' } : {}),
          ...(params.headers ?? {}),
        },
        ...(params.body ? { body: JSON.stringify(params.body) } : {}),
        signal: controller.signal,
      });
    } catch (err: unknown) {
      const aborted = err instanceof Error && err.name === 'AbortError';
      throw new RazorpayProviderError({
        message: aborted
          ? `Razorpay ${params.operation} timed out; outcome requires status verification.`
          : `Razorpay ${params.operation} network error; outcome requires status verification.`,
        errorKind: 'provider_unavailable',
        httpStatus: 503,
        retryable: true,
        uncertain: Boolean(params.isWrite) || true,
      });
    }

    const rawText = await res.text().catch(() => '');
    let parsedJson: unknown = null;
    if (rawText) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        parsedJson = null;
      }
    }

    if (!res.ok) {
      const rzpErr =
        parsedJson && typeof parsedJson === 'object' && 'error' in parsedJson
          ? ((parsedJson as { error?: { code?: string; description?: string } }).error ?? null)
          : null;
      const providerCode = rzpErr?.code ?? null;
      const providerDesc = rzpErr?.description?.trim();

      if (res.status === 401 || res.status === 403) {
        throw new RazorpayProviderError({
          message: 'Razorpay authentication or authorization failed.',
          errorKind: 'auth_failure',
          httpStatus: 503,
          retryable: false,
          uncertain: false,
          providerHttpStatus: res.status,
          providerCode,
        });
      }
      if (res.status === 404) {
        throw new RazorpayProviderError({
          message: providerDesc || `Razorpay ${params.operation} resource was not found.`,
          errorKind: 'not_found',
          httpStatus: 404,
          retryable: false,
          uncertain: false,
          providerHttpStatus: res.status,
          providerCode,
        });
      }
      if (res.status === 429) {
        throw new RazorpayProviderError({
          message: 'Razorpay rate limit exceeded; retry shortly.',
          errorKind: 'rate_limited',
          httpStatus: 429,
          retryable: true,
          uncertain: Boolean(params.isWrite),
          providerHttpStatus: res.status,
          providerCode,
        });
      }
      if (res.status >= 400 && res.status < 500) {
        throw new RazorpayProviderError({
          message: providerDesc || `Razorpay rejected ${params.operation} request.`,
          errorKind: 'invalid_request',
          httpStatus: 422,
          retryable: false,
          uncertain: false,
          providerHttpStatus: res.status,
          providerCode,
        });
      }
      throw new RazorpayProviderError({
        message: providerDesc || `Razorpay ${params.operation} upstream unavailable.`,
        errorKind: 'provider_unavailable',
        httpStatus: 503,
        retryable: true,
        uncertain: Boolean(params.isWrite),
        providerHttpStatus: res.status,
        providerCode,
      });
    }

    if (!parsedJson || typeof parsedJson !== 'object') {
      throw new RazorpayProviderError({
        message: `Razorpay returned an invalid ${params.operation} response.`,
        errorKind: 'invalid_response',
        httpStatus: 502,
        retryable: true,
        uncertain: Boolean(params.isWrite),
        providerHttpStatus: res.status,
      });
    }

    return parsedJson as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  receipt: string;
  notes: Record<string, string>;
}): Promise<{ order: RazorpayOrderResult; keyId: string; environment: RazorpayEnvironment }> {
  const creds = getRazorpayCredentials();
  const order = await razorpayRequest<RazorpayOrderResult>({
    path: '/v1/orders',
    method: 'POST',
    operation: 'order creation',
    isWrite: true,
    timeoutMs: 10_000,
    body: {
      amount: params.amountPaise,
      currency: 'INR',
      receipt: params.receipt,
      payment_capture: 1,
      notes: params.notes,
    },
  });
  return { order, keyId: creds.keyId, environment: creds.environment };
}

export async function fetchRazorpayOrder(orderId: string): Promise<RazorpayOrderResult> {
  return razorpayRequest<RazorpayOrderResult>({
    path: `/v1/orders/${encodeURIComponent(orderId)}`,
    method: 'GET',
    operation: 'order lookup',
    timeoutMs: 10_000,
  });
}

export async function fetchRazorpayOrderByReceipt(receipt: string): Promise<RazorpayOrderResult | null> {
  const data = await razorpayRequest<{ items?: RazorpayOrderResult[] }>({
    path: `/v1/orders?receipt=${encodeURIComponent(receipt)}&count=5`,
    method: 'GET',
    operation: 'order lookup by receipt',
    timeoutMs: 10_000,
  });
  return Array.isArray(data.items) && data.items.length > 0 ? data.items[0]! : null;
}

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentFetchResult> {
  return razorpayRequest<RazorpayPaymentFetchResult>({
    path: `/v1/payments/${encodeURIComponent(paymentId)}`,
    method: 'GET',
    operation: 'payment lookup',
    timeoutMs: 10_000,
  });
}

export async function fetchRazorpayOrderPayments(orderId: string): Promise<RazorpayPaymentFetchResult[]> {
  const data = await razorpayRequest<{ items?: RazorpayPaymentFetchResult[] }>({
    path: `/v1/orders/${encodeURIComponent(orderId)}/payments`,
    method: 'GET',
    operation: 'order payments lookup',
    timeoutMs: 10_000,
  });
  return Array.isArray(data.items) ? data.items : [];
}

export async function createRazorpayRefund(params: {
  providerPaymentId: string;
  amountPaise: number;
  notes?: Record<string, string>;
  idempotencyKey?: string;
}): Promise<RazorpayRefundResult> {
  return razorpayRequest<RazorpayRefundResult>({
    path: `/v1/payments/${encodeURIComponent(params.providerPaymentId)}/refund`,
    method: 'POST',
    operation: 'refund creation',
    isWrite: true,
    timeoutMs: 12_000,
    headers: params.idempotencyKey ? { 'X-Razorpay-Idempotency': params.idempotencyKey } : undefined,
    body: {
      amount: params.amountPaise,
      speed: 'normal',
      notes: params.notes ?? {},
    },
  });
}

export async function fetchRazorpayRefund(refundId: string): Promise<RazorpayRefundResult> {
  return razorpayRequest<RazorpayRefundResult>({
    path: `/v1/refunds/${encodeURIComponent(refundId)}`,
    method: 'GET',
    operation: 'refund lookup',
    timeoutMs: 10_000,
  });
}

export async function fetchRazorpayPaymentRefunds(providerPaymentId: string): Promise<RazorpayRefundResult[]> {
  const data = await razorpayRequest<{ items?: RazorpayRefundResult[] }>({
    path: `/v1/payments/${encodeURIComponent(providerPaymentId)}/refunds`,
    method: 'GET',
    operation: 'payment refunds lookup',
    timeoutMs: 10_000,
  });
  return Array.isArray(data.items) ? data.items : [];
}

function constantTimeHexEquals(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyRazorpayCheckoutSignature(params: {
  storedOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): boolean {
  const creds = getRazorpayCredentials();
  const expected = crypto
    .createHmac('sha256', creds.keySecret)
    .update(`${params.storedOrderId}|${params.razorpayPaymentId}`)
    .digest('hex');
  return constantTimeHexEquals(expected, params.razorpaySignature.trim());
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer, headerSignature: string | null): boolean {
  if (!headerSignature) return false;
  const creds = getRazorpayCredentials();
  if (!creds.webhookSecret) return false;

  const expectedPrimary = crypto
    .createHmac('sha256', creds.webhookSecret)
    .update(rawBody)
    .digest('hex');

  if (constantTimeHexEquals(expectedPrimary, headerSignature.trim())) {
    return true;
  }

  if (creds.prevWebhookSecret) {
    const expectedPrev = crypto
      .createHmac('sha256', creds.prevWebhookSecret)
      .update(rawBody)
      .digest('hex');
    return constantTimeHexEquals(expectedPrev, headerSignature.trim());
  }
  return false;
}
