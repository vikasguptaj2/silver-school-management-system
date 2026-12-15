import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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
  enrollmentLifecycleActionSchema,
  loginAliasSchema,
  mediaSignUploadSchema,
  mediaFinalizeSchema,
} from '@sdicusasa/shared';
import {
  assertAuthRuntimeConfigured,
  getCookieSecret,
  getServerEnv,
  isLocalIsolatedDatabaseUrl,
  isLocalPgAuthFallbackAllowed,
  isOnlinePaymentActivated,
  isRazorpayConfigured,
  resetServerEnvCacheForTests,
} from '../config/env';
import { validateUploadPolicy, verifyUploadedResource } from '../integrations/cloudinary';
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from '../integrations/razorpay';
import { redactSensitiveData } from '../observability/logger';
import { escapeCsvCell } from '../modules/operations/ops.service';
import { REPORT_DEFINITIONS, renderReportCsv } from '../modules/reports/reports.service';
import {
  type AuthenticatedActor,
  generateStrongTempPassword,
  resolveLoginContextAuthorization,
  shouldUseSecureCookies,
  verifySignedSessionToken,
} from '../auth/auth.service';
import {
  assertStudentAcademicAccess,
  assertStudentDocumentAccess,
  assertStudentFinanceAccess,
  assertStudentProfileAccess,
} from '../authorization';
import { signAdmissionUploadToken, verifyAdmissionUploadToken } from '../modules/media/media.service';
import {
  clearObsoleteSupabaseAuthCookies,
  createSupabaseEphemeralAuthClient,
  findObsoleteSupabaseAuthCookieNames,
} from '../integrations/supabase';
import { extractSessionStartYear } from '../modules/academics/session-year';
import {
  isStructureCompatibleWithPeriod,
  normalizePeriodKeyForSession,
} from '../modules/finance/finance.service';

let baselineEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  baselineEnv = { ...process.env };
  resetServerEnvCacheForTests();
});

afterEach(() => {
  process.env = { ...baselineEnv };
  resetServerEnvCacheForTests();
});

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
    process.env.DEMO_MODE = 'false';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_local123456';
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

function makeActorFixture(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: 'aaaaaaaa-0001-0001-0001-000000000099',
    email: 'fixture@sdicusasa.test',
    fullName: 'Fixture User',
    schoolId: '11111111-1111-1111-1111-111111111111',
    schoolCode: 'SDICUSASA',
    activeRole: 'student',
    availableRoles: ['student'],
    permissions: new Set<string>(),
    mustChangePassword: false,
    studentId: null,
    teacherId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map<string, string>(),
    sessionId: 'sess-fixture',
    ...overrides,
  };
}

describe('Fail-Closed Auth Runtime & Cloudinary Verification', () => {
  beforeEach(() => {
    resetServerEnvCacheForTests();
    process.env.APP_ENV = 'local';
    process.env.DEMO_MODE = 'false';
    process.env.AUTH_COOKIE_SECRET = 'test_cookie_secret_32_characters_minimum_001';
    delete process.env.DATABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.ALLOW_LOCAL_PG_AUTH_FALLBACK;
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    delete process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  });

  it('requires Supabase Auth by default and allows local PG fallback strictly opt-in on isolated local DB', () => {
    // Missing Supabase auth fails closed even when APP_ENV=local
    expect(isLocalPgAuthFallbackAllowed()).toBe(false);
    expect(() => assertAuthRuntimeConfigured()).toThrow(/Supabase authentication is not configured/i);

    // Enabling flag without an isolated localhost DB URL still fails closed
    process.env.ALLOW_LOCAL_PG_AUTH_FALLBACK = 'true';
    resetServerEnvCacheForTests();
    expect(isLocalPgAuthFallbackAllowed()).toBe(false);
    expect(() => assertAuthRuntimeConfigured()).toThrow(/Supabase authentication is not configured/i);

    // Remote / Supabase host is rejected for local fallback
    process.env.DATABASE_URL = 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres';
    resetServerEnvCacheForTests();
    expect(isLocalIsolatedDatabaseUrl(process.env.DATABASE_URL)).toBe(false);
    expect(isLocalPgAuthFallbackAllowed()).toBe(false);

    // Explicit opt-in with isolated localhost DB enables fallback when APP_ENV=local
    process.env.DATABASE_URL = 'postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev';
    resetServerEnvCacheForTests();
    expect(isLocalIsolatedDatabaseUrl(process.env.DATABASE_URL)).toBe(true);
    expect(assertAuthRuntimeConfigured()).toBe('local_pg_fallback');

    process.env.APP_ENV = 'production';
    resetServerEnvCacheForTests();
    expect(isLocalPgAuthFallbackAllowed()).toBe(false);
    expect(() => assertAuthRuntimeConfigured()).toThrow(/Supabase authentication is not configured/i);

    process.env.APP_ENV = 'staging';
    resetServerEnvCacheForTests();
    expect(() => assertAuthRuntimeConfigured()).toThrow(/Supabase authentication is not configured/i);

    process.env.APP_ENV = 'demo';
    resetServerEnvCacheForTests();
    expect(() => assertAuthRuntimeConfigured()).toThrow(/Supabase authentication is not configured/i);

    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_valid_key_12345';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_valid_key_12345';
    resetServerEnvCacheForTests();
    expect(assertAuthRuntimeConfigured()).toBe('supabase');
  });

  it('requires configured AUTH_COOKIE_SECRET across demo, staging, and production', () => {
    delete process.env.AUTH_COOKIE_SECRET;
    for (const tier of ['demo', 'staging', 'production'] as const) {
      process.env.APP_ENV = tier;
      resetServerEnvCacheForTests();
      expect(() => getCookieSecret()).toThrow(/AUTH_COOKIE_SECRET/i);
    }
  });

  it('fails closed when verifying Cloudinary uploads without configuration and binds admission upload tokens', async () => {
    await expect(
      verifyUploadedResource('sdicusasa/admissions/doc-1', 'raw', 'authenticated')
    ).rejects.toThrow(/not configured/i);

    const token = signAdmissionUploadToken({
      assetId: 'asset-1',
      schoolId: 'school-1',
      publicId: 'sdicusasa/admissions/asset-1',
      ttlSeconds: 300,
    });

    expect(() =>
      verifyAdmissionUploadToken(token, {
        assetId: 'asset-1',
        schoolId: 'school-1',
        publicId: 'sdicusasa/admissions/asset-1',
      })
    ).not.toThrow();

    expect(() =>
      verifyAdmissionUploadToken(token, {
        assetId: 'asset-2',
        schoolId: 'school-1',
        publicId: 'sdicusasa/admissions/asset-1',
      })
    ).toThrow(/Invalid upload authorization token/i);

    expect(() =>
      verifyAdmissionUploadToken(undefined, {
        assetId: 'asset-1',
        schoolId: 'school-1',
        publicId: 'sdicusasa/admissions/asset-1',
      })
    ).toThrow(/required/i);

    const parsed = mediaFinalizeSchema.safeParse({
      assetId: '11111111-1111-4111-8111-111111111111',
      publicId: 'sdicusasa/admissions/1111',
      resourceType: 'raw',
      format: 'pdf',
      bytes: 12345,
      secureUrl: 'https://res.cloudinary.com/demo/raw/upload/v1/doc.pdf',
      uploadToken: token,
    });
    expect(parsed.success).toBe(true);
  });
});

describe('Resource-Specific Student Authorization Guards', () => {
  const targetStudentId = 'b2000001-0000-0000-0000-000000000001';
  const otherStudentId = 'b2000001-0000-0000-0000-000000000002';

  it('restricts accountant strictly to finance operations', async () => {
    const accountant = makeActorFixture({
      activeRole: 'accountant',
      availableRoles: ['accountant'],
      permissions: new Set(['finance.read', 'finance.manage', 'finance.refund']),
    });

    expect(() => assertStudentFinanceAccess(accountant, targetStudentId)).not.toThrow();
    await expect(assertStudentProfileAccess(accountant, targetStudentId)).rejects.toThrow(/Access denied/i);
    await expect(assertStudentAcademicAccess(accountant, targetStudentId)).rejects.toThrow(/denied/i);
    await expect(assertStudentDocumentAccess(accountant, targetStudentId, 'admission_document')).rejects.toThrow(/not authorized/i);
  });

  it('restricts exam_officer to academics/report cards and denies finance/profile/admission docs', async () => {
    const examOfficer = makeActorFixture({
      activeRole: 'exam_officer',
      availableRoles: ['exam_officer'],
      permissions: new Set(['exams.manage', 'academics.manage']),
    });

    await expect(assertStudentAcademicAccess(examOfficer, targetStudentId)).resolves.toBeUndefined();
    await expect(assertStudentDocumentAccess(examOfficer, targetStudentId, 'report_card')).resolves.toBeUndefined();
    expect(() => assertStudentFinanceAccess(examOfficer, targetStudentId)).toThrow(/denied/i);
    await expect(assertStudentProfileAccess(examOfficer, targetStudentId)).rejects.toThrow(/denied/i);
    await expect(assertStudentDocumentAccess(examOfficer, targetStudentId, 'admission_document')).rejects.toThrow(/not authorized/i);
  });

  it('restricts admission_officer to admissions/profiles and denies academic/finance ledgers', async () => {
    const admissionOfficer = makeActorFixture({
      activeRole: 'admission_officer',
      availableRoles: ['admission_officer'],
      permissions: new Set(['admissions.manage', 'students.read', 'students.manage']),
    });

    await expect(assertStudentProfileAccess(admissionOfficer, targetStudentId)).resolves.toBeUndefined();
    await expect(assertStudentDocumentAccess(admissionOfficer, targetStudentId, 'admission_document')).resolves.toBeUndefined();
    expect(() => assertStudentFinanceAccess(admissionOfficer, targetStudentId)).toThrow(/denied/i);
    await expect(assertStudentAcademicAccess(admissionOfficer, targetStudentId)).rejects.toThrow(/denied/i);
  });

  it('enforces guardian scope separation (academics_only vs fees_only vs full) and cross-child isolation', async () => {
    const academicsGuardian = makeActorFixture({
      activeRole: 'guardian',
      availableRoles: ['guardian'],
      guardianId: 'g-1',
      linkedStudentIds: new Set([targetStudentId]),
      linkedStudentScopes: new Map([[targetStudentId, 'academics_only']]),
    });

    await expect(assertStudentProfileAccess(academicsGuardian, targetStudentId)).resolves.toBeUndefined();
    await expect(assertStudentAcademicAccess(academicsGuardian, targetStudentId)).resolves.toBeUndefined();
    await expect(assertStudentDocumentAccess(academicsGuardian, targetStudentId, 'report_card')).resolves.toBeUndefined();
    expect(() => assertStudentFinanceAccess(academicsGuardian, targetStudentId)).toThrow(/denied/i);
    await expect(assertStudentDocumentAccess(academicsGuardian, targetStudentId, 'admission_document')).rejects.toThrow(/not authorized/i);
    await expect(assertStudentProfileAccess(academicsGuardian, otherStudentId)).rejects.toThrow(/denied/i);

    const feesGuardian = makeActorFixture({
      activeRole: 'guardian',
      availableRoles: ['guardian'],
      guardianId: 'g-2',
      linkedStudentIds: new Set([targetStudentId]),
      linkedStudentScopes: new Map([[targetStudentId, 'fees_only']]),
    });

    expect(() => assertStudentFinanceAccess(feesGuardian, targetStudentId)).not.toThrow();
    await expect(assertStudentAcademicAccess(feesGuardian, targetStudentId)).rejects.toThrow(/denied/i);
  });
});

describe('Multi-Year Lifecycle, Promotion Scale & Billing Helpers (ERP-02 / ERP-03 / ERP-06 / ERP-13)', () => {
  it('derives sequence start years dynamically without hardcoded year literals', () => {
    expect(extractSessionStartYear('2026–27')).toBe(2026);
    expect(extractSessionStartYear('2029-30')).toBe(2029);
    expect(extractSessionStartYear('2035-04-01')).toBe(2035);
    expect(extractSessionStartYear('2035-02-15')).toBe(2034);
    const dynamicFallback = extractSessionStartYear(undefined);
    expect(Number.isInteger(dynamicFallback)).toBe(true);
    expect(dynamicFallback).toBeGreaterThanOrEqual(2025);
  });

  it('validates large promotion batches (>100 students) and mid-year lifecycle transitions', () => {
    const srcSess = '11111111-1111-4111-8111-111111111111';
    const tgtSess = '22222222-2222-4222-8222-222222222222';
    const items = Array.from({ length: 250 }, (_, idx) => ({
      sourceEnrollmentId: `33333333-3333-4333-8333-${String(idx + 1).padStart(12, '0')}`,
      decision: (idx % 5 === 0
        ? 'retain'
        : idx % 7 === 0
        ? 'change_stream'
        : idx % 11 === 0
        ? 'withdraw'
        : 'promote') as 'promote' | 'retain' | 'change_stream' | 'withdraw',
    }));

    expect(
      promotionExecuteSchema.safeParse({
        sourceSessionId: srcSess,
        targetSessionId: tgtSess,
        items,
      }).success
    ).toBe(true);

    expect(
      enrollmentLifecycleActionSchema.safeParse({
        action: 'stream_change',
        studentId: srcSess,
        targetOfferingId: tgtSess,
        targetSectionId: '44444444-4444-4444-8444-444444444444',
        reason: 'Approved switch from Science to Commerce',
      }).success
    ).toBe(true);

    expect(
      enrollmentLifecycleActionSchema.safeParse({
        action: 'withdraw',
        studentId: srcSess,
        reason: 'no',
      }).success
    ).toBe(false);
  });

  it('enforces fee frequency compatibility and academic-year month period resolution', () => {
    expect(isStructureCompatibleWithPeriod('monthly', 'April')).toBe(true);
    expect(isStructureCompatibleWithPeriod('monthly', '2028-02')).toBe(true);
    expect(isStructureCompatibleWithPeriod('monthly', 'ANNUAL')).toBe(false);

    expect(isStructureCompatibleWithPeriod('one_time', 'ADMISSION')).toBe(true);
    expect(isStructureCompatibleWithPeriod('one_time', '2026-08')).toBe(false);

    expect(isStructureCompatibleWithPeriod('annual', 'ANNUAL')).toBe(true);
    expect(isStructureCompatibleWithPeriod('annual', '2026-08')).toBe(false);

    expect(isStructureCompatibleWithPeriod('quarterly', 'TERM-1')).toBe(true);
    expect(isStructureCompatibleWithPeriod('term', 'Q2')).toBe(true);
    expect(isStructureCompatibleWithPeriod('quarterly', 'April')).toBe(false);

    expect(normalizePeriodKeyForSession('2026–27', 'April')).toEqual({
      periodKey: '2026-04',
      monthLabel: 'April 2026',
    });
    expect(normalizePeriodKeyForSession('2026–27', 'February')).toEqual({
      periodKey: '2027-02',
      monthLabel: 'February 2027',
    });
    expect(normalizePeriodKeyForSession('2028–29', '2029-01')).toEqual({
      periodKey: '2029-01',
      monthLabel: 'January 2029',
    });
  });
});

describe('Three Login Options Role Validation, Temp Credentials & Razorpay Deferral', () => {
  it('enforces server-side loginContext role and identifier matching without privilege elevation', () => {
    expect(
      resolveLoginContextAuthorization({
        loginContext: 'admin',
        identifierType: 'email',
        availableRoles: ['owner'],
      })
    ).toBe('owner');

    // Teacher credentials entered via Admin option must fail cleanly
    expect(() =>
      resolveLoginContextAuthorization({
        loginContext: 'admin',
        identifierType: 'employee_code',
        availableRoles: ['teacher'],
      })
    ).toThrow(/not authorized for the Administrator portal/i);

    // Even a dual-role user entering an Employee Code via Admin tab is rejected
    expect(() =>
      resolveLoginContextAuthorization({
        loginContext: 'admin',
        identifierType: 'employee_code',
        availableRoles: ['owner', 'teacher'],
      })
    ).toThrow(/registered administrator email/i);

    // Dual-role user choosing Teacher with employee_code stays scoped to teacher role
    expect(
      resolveLoginContextAuthorization({
        loginContext: 'teacher',
        identifierType: 'employee_code',
        availableRoles: ['owner', 'teacher'],
      })
    ).toBe('teacher');

    // Teacher option requires Employee ID
    expect(() =>
      resolveLoginContextAuthorization({
        loginContext: 'teacher',
        identifierType: 'email',
        availableRoles: ['teacher'],
      })
    ).toThrow(/Employee ID/i);

    // Student option requires permanent Admission Number
    expect(
      resolveLoginContextAuthorization({
        loginContext: 'student',
        identifierType: 'admission_number',
        availableRoles: ['student'],
      })
    ).toBe('student');

    expect(() =>
      resolveLoginContextAuthorization({
        loginContext: 'student',
        identifierType: 'phone',
        availableRoles: ['student', 'guardian'],
      })
    ).toThrow(/Admission Number/i);

    // Parent / Guardian option rejects Student Admission Number and allows Guardian ID/Phone/Email
    expect(() =>
      resolveLoginContextAuthorization({
        loginContext: 'parent',
        identifierType: 'admission_number',
        availableRoles: ['guardian'],
      })
    ).toThrow(/Guardian Login ID/i);

    expect(
      resolveLoginContextAuthorization({
        loginContext: 'parent',
        identifierType: 'staff_code',
        availableRoles: ['guardian'],
      })
    ).toBe('guardian');

    expect(
      loginAliasSchema.safeParse({
        identifier: 'ADM-2026-0001',
        password: 'password123',
        loginContext: 'student',
      }).success
    ).toBe(true);

    expect(
      loginAliasSchema.safeParse({
        identifier: 'ADM-2026-0001',
        password: 'password123',
        loginContext: 'superadmin',
      }).success
    ).toBe(false);
  });

  it('generates strong temporary passwords and defers online Razorpay checkout when disabled', () => {
    const temp = generateStrongTempPassword();
    expect(temp.length).toBeGreaterThanOrEqual(12);
    expect(/[A-Z]/.test(temp) || /[a-z]/.test(temp)).toBe(true);
    expect(/\d/.test(temp)).toBe(true);

    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_deferred123';
    process.env.RAZORPAY_KEY_SECRET = 'secret_deferred_key';
    delete process.env.ENABLE_ONLINE_PAYMENT;
    resetServerEnvCacheForTests();
    expect(isRazorpayConfigured()).toBe(true);
    expect(isOnlinePaymentActivated()).toBe(false);

    process.env.ENABLE_ONLINE_PAYMENT = 'true';
    resetServerEnvCacheForTests();
    expect(isOnlinePaymentActivated()).toBe(true);
  });

  it('identifies and scrubs obsolete Supabase SSR auth cookies cleanly without affecting app cookies', () => {
    const cookieJar = new Map<string, { value: string; maxAge?: number }>([
      ['sb-wagvcxzrdxquekkqnnog-auth-token.0', { value: 'chunk0' }],
      ['sb-wagvcxzrdxquekkqnnog-auth-token.1', { value: 'chunk1' }],
      ['sb-wagvcxzrdxquekkqnnog-auth-token-code-verifier', { value: 'verifier' }],
      ['supabase-auth-token', { value: 'legacy' }],
      ['sms_session', { value: 'compact-session' }],
      ['sdic_theme', { value: 'slate' }],
    ]);

    expect(findObsoleteSupabaseAuthCookieNames(Array.from(cookieJar.keys()))).toEqual([
      'sb-wagvcxzrdxquekkqnnog-auth-token.0',
      'sb-wagvcxzrdxquekkqnnog-auth-token.1',
      'sb-wagvcxzrdxquekkqnnog-auth-token-code-verifier',
      'supabase-auth-token',
    ]);

    const cleared = clearObsoleteSupabaseAuthCookies(
      {
        getAll: () => Array.from(cookieJar.entries()).map(([name, v]) => ({ name, value: v.value })),
        set: (name, value, options) => {
          cookieJar.set(name, { value, maxAge: options?.maxAge });
        },
      },
      false
    );

    expect(cleared).toHaveLength(4);
    for (const name of cleared) {
      expect(cookieJar.get(name)?.value).toBe('');
      expect(cookieJar.get(name)?.maxAge).toBe(0);
    }
    expect(cookieJar.get('sms_session')?.value).toBe('compact-session');
    expect(cookieJar.get('sdic_theme')?.value).toBe('slate');

    // Read-only Server Component cookie jars must not throw during cleanup
    expect(() =>
      clearObsoleteSupabaseAuthCookies(
        {
          getAll: () => [{ name: 'sb-wagvcxzrdxquekkqnnog-auth-token.0', value: 'chunk0' }],
          set: () => {
            throw new Error('Cookies can only be modified in a Server Action or Route Handler');
          },
        },
        false
      )
    ).not.toThrow();
  });

  it('creates an ephemeral non-cookie-persisting Supabase client when configured', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://wagvcxzrdxquekkqnnog.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key';
    resetServerEnvCacheForTests();

    const client = createSupabaseEphemeralAuthClient();
    expect(client).not.toBeNull();
  });

  it('enforces Secure cookies on HTTPS origins (including APP_ENV=demo on Vercel) while keeping localhost HTTP testable', () => {
    process.env.APP_ENV = 'local';
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    delete process.env.VERCEL;
    resetServerEnvCacheForTests();
    expect(shouldUseSecureCookies()).toBe(false);

    process.env.APP_ENV = 'demo';
    process.env.NEXT_PUBLIC_APP_URL = 'https://silver-school-management-system.vercel.app';
    resetServerEnvCacheForTests();
    expect(shouldUseSecureCookies()).toBe(true);
  });

  it('starts up and authenticates cleanly with zero Razorpay credentials when cash-only mode is active', () => {
    process.env.APP_ENV = 'staging';
    process.env.DEMO_MODE = 'false';
    process.env.NEXT_PUBLIC_APP_URL = 'https://silver-school-management-system.vercel.app';
    process.env.AUTH_COOKIE_SECRET = 'staging_cookie_secret_minimum_32_characters_ok';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://wagvcxzrdxquekkqnnog.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key';
    process.env.ENABLE_ONLINE_PAYMENT = 'false';
    delete process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    resetServerEnvCacheForTests();

    expect(() => getServerEnv()).not.toThrow();
    expect(assertAuthRuntimeConfigured()).toBe('supabase');
    expect(isRazorpayConfigured()).toBe(false);
    expect(isOnlinePaymentActivated()).toBe(false);
  });

  it('verifies Migration 010/011 Razorpay hardening invariants, CSV proceeds labels, and Merchant/Runbook deliverables', () => {
    const repoRootDir = path.resolve(process.cwd(), '..', '..');
    const mig10Path = path.join(
      repoRootDir,
      'supabase',
      'migrations',
      '202612140003_sms2_razorpay_production_hardening.sql'
    );
    const mig11Path = path.join(
      repoRootDir,
      'supabase',
      'migrations',
      '202612140004_sms2_refund_env_and_audit_integrity.sql'
    );
    const runbookPath = path.join(
      repoRootDir,
      'docs',
      'PAYMENT_STATE_MACHINE_AND_RAZORPAY_RUNBOOK.md'
    );
    const prodDocPath = path.join(repoRootDir, 'docs', 'PRODUCTION_DEPLOYMENT.md');

    const mig10Sql = fs.readFileSync(mig10Path, 'utf8');
    expect(mig10Sql).toContain("status IN ('requested', 'pending', 'confirmed', 'failed', 'reversed', 'uncertain')");
    expect(mig10Sql).toContain('gateway_fee_paise');
    expect(mig10Sql).toContain('gateway_tax_paise');
    expect(mig10Sql).toContain('net_settlement_paise');
    expect(mig10Sql).toContain('uq_refunds_provider_refund_env');
    expect(mig10Sql).toContain('uq_payment_reconciliations_open_issue');

    const mig11Sql = fs.readFileSync(mig11Path, 'utf8');
    expect(mig11Sql).toContain('fee_payments_school_id_env_unique');
    expect(mig11Sql).toContain('refunds_payment_env_fk');

    const runbook = fs.readFileSync(runbookPath, 'utf8');
    expect(runbook).toContain('/api/webhooks/razorpay');
    expect(runbook).toContain('payment.captured');
    expect(runbook).toContain('order.paid');
    expect(runbook).toContain('payment.failed');
    expect(runbook).toContain('refund.processed');
    expect(runbook).toContain('refund.failed');
    expect(runbook).toContain('5 seconds');
    expect(runbook).toContain('24–48 hour overlap');
    expect(runbook).toContain('RAZORPAY_PREVIOUS_WEBHOOK_SECRET');
    expect(runbook).toContain('Estimated Net Proceeds');

    const prodDoc = fs.readFileSync(prodDocPath, 'utf8');
    expect(prodDoc).toContain('order.paid');
    expect(prodDoc).toContain('refund.failed');
    expect(prodDoc).toContain('202612140004_sms2_refund_env_and_audit_integrity.sql');

    // CSV columns must label calculated proceeds clearly and never present them as settled bank payouts
    const colLabels = REPORT_DEFINITIONS.fees_collection.columns.map((c) => c.label);
    expect(colLabels).toContain('Estimated Net Proceeds (INR)');
    expect(colLabels).toContain('Confirmed Refunds (INR)');
    expect(colLabels).toContain('Pending Refunds (INR)');
    expect(colLabels).not.toContain('Net Settlement (INR)');

    // Previous academic-year billing periods (e.g. '2025-26') remain valid alongside active periods
    const prevNorm = normalizePeriodKeyForSession('2025–26', 'April');
    expect(prevNorm.periodKey).toBe('2025-04');
    expect(isStructureCompatibleWithPeriod('monthly', prevNorm.periodKey)).toBe(true);
  });

  it('verifies Migration 012 rollover graduation fix, staging NOBYPASSRLS plan, and deployment doc parity', () => {
    const repoRootDir = path.resolve(process.cwd(), '..', '..');
    const mig12Path = path.join(
      repoRootDir,
      'supabase',
      'migrations',
      '202612150001_sms2_graduation_rollover.sql'
    );
    const rehearsalSqlPath = path.join(repoRootDir, 'supabase', 'staging_nobypassrls_rehearsal.sql');
    const prodDocPath = path.join(repoRootDir, 'docs', 'PRODUCTION_DEPLOYMENT.md');
    const demoGuidePath = path.join(repoRootDir, 'docs', 'CLIENT_DEMO_WALKTHROUGH.md');

    const mig12Sql = fs.readFileSync(mig12Path, 'utf8');
    expect(mig12Sql).toContain('CREATE OR REPLACE FUNCTION public.app_activate_academic_session');
    expect(mig12Sql).toContain("to_status = 'graduated_prepared'");
    expect(mig12Sql).toContain("SET status = 'graduated'");
    expect(mig12Sql).toContain("identity_status = 'graduated'");
    expect(mig12Sql).toContain('REVOKE ALL ON FUNCTION public.app_activate_academic_session(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated');

    const rehearsalSql = fs.readFileSync(rehearsalSqlPath, 'utf8');
    expect(rehearsalSql).toContain('NOBYPASSRLS');
    expect(rehearsalSql).toContain('GRANT anon, authenticated TO sms_app_runtime');
    expect(rehearsalSql).toContain('Do NOT weaken any anon or authenticated RLS policy');

    const prodDoc = fs.readFileSync(prodDocPath, 'utf8');
    expect(prodDoc).toContain('202612150001_sms2_graduation_rollover.sql');
    expect(prodDoc).toContain('Node.js');

    const demoGuide = fs.readFileSync(demoGuidePath, 'utf8');
    expect(demoGuide).toContain('/admin/setup');
    expect(demoGuide).toContain('/admin/promotion');
  });
});
