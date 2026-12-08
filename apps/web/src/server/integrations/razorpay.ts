import crypto from 'node:crypto';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getServerEnv, isRazorpayConfigured } from '../config/env';
import { DomainError } from '../observability/http';

export interface RazorpayOrderResult {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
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
  acquirer_data?: Record<string, unknown>;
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
  const keyId = env.NEXT_PUBLIC_RAZORPAY_KEY_ID!;
  const keySecret = env.RAZORPAY_KEY_SECRET!;
  const environment = keyId.startsWith('rzp_live_') ? ('live' as const) : ('test' as const);

  if (env.APP_ENV !== 'production' && environment === 'live') {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Live Razorpay mode is strictly prohibited in non-production environments.',
      httpStatus: 403,
    });
  }

  return { keyId, keySecret, environment, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET, prevWebhookSecret: env.RAZORPAY_PREVIOUS_WEBHOOK_SECRET };
}

function basicAuthHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  receipt: string;
  notes: Record<string, string>;
}): Promise<{ order: RazorpayOrderResult; keyId: string; environment: 'test' | 'live' }> {
  const creds = getRazorpayCredentials();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: basicAuthHeader(creds.keyId, creds.keySecret),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: params.amountPaise,
        currency: 'INR',
        receipt: params.receipt,
        payment_capture: 1,
        notes: params.notes,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Unable to create Razorpay UPI payment order right now.',
        httpStatus: 503,
        retryable: true,
      });
    }

    const order = (await res.json()) as RazorpayOrderResult;
    return { order, keyId: creds.keyId, environment: creds.environment };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentFetchResult> {
  const creds = getRazorpayCredentials();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: { Authorization: basicAuthHeader(creds.keyId, creds.keySecret) },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Could not verify payment status with Razorpay.',
        httpStatus: 503,
        retryable: true,
      });
    }
    return (await res.json()) as RazorpayPaymentFetchResult;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRazorpayOrderPayments(orderId: string): Promise<RazorpayPaymentFetchResult[]> {
  const creds = getRazorpayCredentials();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}/payments`, {
      method: 'GET',
      headers: { Authorization: basicAuthHeader(creds.keyId, creds.keySecret) },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: RazorpayPaymentFetchResult[] };
    return Array.isArray(data.items) ? data.items : [];
  } finally {
    clearTimeout(timer);
  }
}

export async function createRazorpayRefund(params: {
  providerPaymentId: string;
  amountPaise: number;
  notes?: Record<string, string>;
}): Promise<{ id: string; status: string; amount: number }> {
  const creds = getRazorpayCredentials();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.providerPaymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(creds.keyId, creds.keySecret),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: params.amountPaise,
          speed: 'normal',
          notes: params.notes ?? {},
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Razorpay refund initiation failed.',
        httpStatus: 503,
        retryable: true,
      });
    }
    return (await res.json()) as { id: string; status: string; amount: number };
  } finally {
    clearTimeout(timer);
  }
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
