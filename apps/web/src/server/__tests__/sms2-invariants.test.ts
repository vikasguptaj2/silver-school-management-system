import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import {
  assertPositivePaise,
  assertValidPaise,
  rupeesToPaise,
  paiseToRupees,
  formatInrFromPaise,
  resolvePortalPath,
  isAdminPortalRole,
  cashPaymentCreateSchema,
  upiOrderCreateSchema,
  promotionExecuteSchema,
  mediaSignUploadSchema,
} from '@sdicusasa/shared';
import { getServerEnv, resetServerEnvCacheForTests } from '../config/env';
import { validateUploadPolicy } from '../integrations/cloudinary';
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from '../integrations/razorpay';
import { redactSensitiveData } from '../observability/logger';
import { escapeCsvCell } from '../modules/operations/ops.service';
import { REPORT_DEFINITIONS, renderReportCsv } from '../modules/reports/reports.service';
import { getCookieSecret } from '../config/env';
import { verifySignedSessionToken } from '../auth/auth.service';

describe('Integer-Paise Financial Arithmetic (PAY-01)', () => {
  it('converts rupee strings cleanly without float precision drift', () => {
    expect(rupeesToPaise('19.99')).toBe(1999);
    expect(rupeesToPaise(1200)).toBe(120000);
    expect(paiseToRupees(170050)).toBe(1700.5);
    expect(formatInrFromPaise(120000)).toContain('1,200');
  });

  it('rejects negative, fractional paise, and non-positive amounts', () => {
    expect(() => assertValidPaise(-1)).toThrow();
    expect(() => assertValidPaise(12.5)).toThrow();
    expect(() => assertPositivePaise(0)).toThrow();
  });
});

describe('Environment & Non-Production Guardrails (SEC / OPS)', () => {
  beforeEach(() => {
    resetServerEnvCacheForTests();
    process.env.APP_ENV = 'local';
    process.env.DEMO_MODE = 'false';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_local123456';
  });

  it('rejects DEMO_MODE=true when APP_ENV=production', () => {
    process.env.APP_ENV = 'production';
    process.env.DEMO_MODE = 'true';
    expect(() => getServerEnv()).toThrow(/DEMO_MODE/);
  });

  it('rejects live Razorpay keys (rzp_live_*) outside production', () => {
    process.env.APP_ENV = 'staging';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_live_forbidden999';
    expect(() => getServerEnv()).toThrow(/rzp_live_\*/);
  });
});

describe('Session Token Signing, Expiry & Role Portal Routing (AUTH)', () => {
  beforeEach(() => {
    resetServerEnvCacheForTests();
    process.env.APP_ENV = 'local';
    process.env.AUTH_COOKIE_SECRET = 'test_cookie_secret_32_characters_minimum_001';
  });

  it('accepts valid HMAC session token and rejects tampered or expired tokens', () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const encoded = Buffer.from(JSON.stringify({ sid: 'sess-1', uid: 'user-1', exp }), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', getCookieSecret()).update(encoded).digest('base64url');
    const valid = `${encoded}.${sig}`;

    expect(verifySignedSessionToken(valid)).toEqual({ sid: 'sess-1', uid: 'user-1', exp });
    expect(verifySignedSessionToken(`${encoded}.tamperedSig`)).toBeNull();

    const expiredExp = Math.floor(Date.now() / 1000) - 10;
    const expEncoded = Buffer.from(JSON.stringify({ sid: 'sess-2', uid: 'user-2', exp: expiredExp }), 'utf8').toString('base64url');
    const expSig = crypto.createHmac('sha256', getCookieSecret()).update(expEncoded).digest('base64url');
    expect(verifySignedSessionToken(`${expEncoded}.${expSig}`)).toBeNull();
  });

  it('resolves authoritative portal routes cleanly across all SMS 2.0 roles', () => {
    expect(isAdminPortalRole('owner')).toBe(true);
    expect(isAdminPortalRole('accountant')).toBe(true);
    expect(isAdminPortalRole('guardian')).toBe(false);
    expect(resolvePortalPath('guardian')).toBe('/parent');
    expect(resolvePortalPath('accountant')).toBe('/admin');
    expect(resolvePortalPath('admission_officer')).toBe('/admin');
    expect(resolvePortalPath('exam_officer')).toBe('/admin');
    expect(resolvePortalPath('teacher')).toBe('/teacher');
    expect(resolvePortalPath('student')).toBe('/student');
  });
});

describe('Media & Upload Policy Validation (MEDIA-02 / MEDIA-03)', () => {
  it('forces authenticated delivery on student photos, admission docs, certificates & report cards', () => {
    const adm = validateUploadPolicy('admission_document', 'application/pdf', 1024 * 500);
    const stu = validateUploadPolicy('student_photo', 'image/jpeg', 1024 * 500);
    const cert = validateUploadPolicy('certificate', 'application/pdf', 1024 * 500);
    const gal = validateUploadPolicy('gallery_image', 'image/webp', 1024 * 500);
    expect(adm.deliveryMode).toBe('authenticated');
    expect(stu.deliveryMode).toBe('authenticated');
    expect(cert.deliveryMode).toBe('authenticated');
    expect(gal.deliveryMode).toBe('public');
  });

  it('rejects unsafe SVG/HTML/executable uploads and oversized files', () => {
    expect(() => validateUploadPolicy('gallery_image', 'image/svg+xml', 1024)).toThrow();
    expect(() => validateUploadPolicy('admission_document', 'text/html', 1024)).toThrow();
    expect(() => validateUploadPolicy('student_photo', 'image/png', 15 * 1024 * 1024)).toThrow();
  });

  it('enforces upload signature Zod boundaries', () => {
    expect(
      mediaSignUploadSchema.safeParse({
        purpose: 'admission_document',
        fileName: 'birth_cert.pdf',
        mimeType: 'application/pdf',
        bytes: 2048,
      }).success
    ).toBe(true);
    expect(
      mediaSignUploadSchema.safeParse({
        purpose: 'admission_document',
        fileName: 'huge.pdf',
        mimeType: 'application/pdf',
        bytes: 25 * 1024 * 1024,
      }).success
    ).toBe(false);
  });
});

describe('Zod Schema Enforcement for Finance & Promotion Payloads', () => {
  it('rejects float or non-positive amounts in cash and UPI payment requests', () => {
    const stuId = '11111111-1111-4111-8111-111111111111';
    const feeId = '22222222-2222-4222-8222-222222222222';
    expect(
      cashPaymentCreateSchema.safeParse({
        studentId: stuId,
        allocations: [{ studentFeeId: feeId, amountPaise: 120000 }],
      }).success
    ).toBe(true);

    expect(
      upiOrderCreateSchema.safeParse({
        studentId: stuId,
        allocations: [{ studentFeeId: feeId, amountPaise: 120.5 }],
      }).success
    ).toBe(false);

    expect(
      cashPaymentCreateSchema.safeParse({
        studentId: stuId,
        allocations: [],
      }).success
    ).toBe(false);
  });

  it('rejects malformed promotion batches without enrollment decision items', () => {
    expect(
      promotionExecuteSchema.safeParse({
        sourceSessionId: '11111111-1111-4111-8111-111111111111',
        targetSessionId: '22222222-2222-4222-8222-222222222222',
        items: [],
      }).success
    ).toBe(false);
  });
});

describe('Razorpay Checkout & Raw Webhook Signature Verification (PAY-02 / PAY-03)', () => {
  beforeEach(() => {
    resetServerEnvCacheForTests();
    process.env.APP_ENV = 'local';
    process.env.DEMO_MODE = 'false';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_local123456';
    process.env.RAZORPAY_KEY_SECRET = 'test_secret_abcdef123456';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_99887766';
  });

  it('verifies valid checkout HMAC and rejects tampered order IDs', () => {
    const orderId = 'order_test_001';
    const paymentId = 'pay_test_001';
    const sig = crypto
      .createHmac('sha256', 'test_secret_abcdef123456')
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    expect(
      verifyRazorpayCheckoutSignature({
        storedOrderId: orderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      })
    ).toBe(true);

    expect(
      verifyRazorpayCheckoutSignature({
        storedOrderId: 'order_tampered',
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      })
    ).toBe(false);
  });

  it('verifies raw-body webhook HMAC and rejects byte-altered payloads', () => {
    const raw = Buffer.from(JSON.stringify({ event: 'payment.captured', amount: 120000 }), 'utf8');
    const sig = crypto.createHmac('sha256', 'whsec_test_99887766').update(raw).digest('hex');
    expect(verifyRazorpayWebhookSignature(raw, sig)).toBe(true);

    const altered = Buffer.from(JSON.stringify({ event: 'payment.captured', amount: 100 }), 'utf8');
    expect(verifyRazorpayWebhookSignature(altered, sig)).toBe(false);
  });
});

describe('Log Redaction & CSV Formula Sanitization (SEC-12)', () => {
  it('redacts sensitive credential, signature, and national ID fields cleanly', () => {
    const clean = redactSensitiveData({
      userId: 'u-1',
      password: 'SecretPassword!',
      aadhaar: '123456789012',
      razorpaySignature: 'hex_sig',
      nested: { cookie: 'sms_session=abc', role: 'admin' },
    }) as Record<string, unknown>;

    expect(clean.userId).toBe('u-1');
    expect(clean.password).toBe('[REDACTED]');
    expect(clean.aadhaar).toBe('[REDACTED]');
    expect(clean.razorpaySignature).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).cookie).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).role).toBe('admin');
  });

  it('escapes leading spreadsheet formula payloads on CSV export', () => {
    expect(escapeCsvCell('=cmd|"/c calc"!A0')).toBe("'=cmd|\"/c calc\"!A0".includes('"') ? `"'=cmd|""/c calc""!A0"` : '');
    expect(escapeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('ADM-DEMO-001')).toBe('ADM-DEMO-001');
  });

  it('renders formula-safe multi-column CSV reports and validates report permission mapping', () => {
    const csv = renderReportCsv(
      [
        { key: 'admissionNumber', label: 'Admission No' },
        { key: 'studentName', label: 'Student Name' },
        { key: 'balanceRupees', label: 'Balance (INR)' },
      ],
      [
        { admissionNumber: 'ADM-001', studentName: '=HYPERLINK("http://evil")', balanceRupees: '1200.00' },
        { admissionNumber: 'ADM-002', studentName: 'Kulkarni, Aarav', balanceRupees: '-500.00' },
      ]
    );

    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Admission No,Student Name,Balance (INR)');
    expect(lines[1]).toBe('ADM-001,"\'=HYPERLINK(""http://evil"")",1200.00');
    expect(lines[2]).toBe('ADM-002,"Kulkarni, Aarav",\'-500.00');

    expect(REPORT_DEFINITIONS.enrollment.permission).toBe('students.read');
    expect(REPORT_DEFINITIONS.attendance.permission).toBe('attendance.read');
    expect(REPORT_DEFINITIONS.results.permission).toBe('exams.manage');
    expect(REPORT_DEFINITIONS.fees_collection.permission).toBe('finance.read');
    expect(REPORT_DEFINITIONS.fee_dues.permission).toBe('finance.read');
    expect(REPORT_DEFINITIONS.cash_closing.permission).toBe('finance.read');
    expect(REPORT_DEFINITIONS.reconciliation.permission).toBe('finance.read');
  });

  it('rejects non-integer paise or malformed allocation payloads in payment schemas', () => {
    expect(() =>
      cashPaymentCreateSchema.parse({
        studentId: '11111111-1111-1111-1111-111111111111',
        studentFeeId: '22222222-2222-2222-2222-222222222222',
        amountPaise: 120.5,
      })
    ).toThrow();

    expect(() =>
      upiOrderCreateSchema.parse({
        studentId: '11111111-1111-1111-1111-111111111111',
        studentFeeIds: [],
      })
    ).toThrow();
  });
});
