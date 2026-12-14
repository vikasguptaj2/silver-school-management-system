import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const harness = {
  actor: null as null | {
    userId: string;
    schoolId: string;
    schoolCode: string;
    email: string;
    fullName: string;
    activeRole: string;
    availableRoles: string[];
    permissions: Set<string>;
    sessionId: string | null;
    mustChangePassword: boolean;
    teacherId: string | null;
    studentId: string | null;
    guardianId: string | null;
    linkedStudentIds: Set<string>;
    linkedStudentScopes: Map<string, string>;
  },
  txQueries: [] as Array<{ text: string; params: unknown[] }>,
  examRow: null as null | {
    id: string;
    name: string;
    academic_session_id: string;
    publish_version: number;
    status: string;
    is_published: boolean;
    session_status: string;
  },
  readinessRow: {
    expected_count: '4',
    recorded_count: '4',
    missing_count: '0',
    not_entered_count: '0',
    draft_count: '0',
    correction_count: '0',
    unreviewed_count: '0',
    sample_gaps: null as string[] | null,
  },
  promoTargetSessionStatus: 'draft' as 'draft' | 'active',
  promoPreparedGradSources: [] as string[],
  outboxSlices: [] as Array<
    Array<{
      id: string;
      school_id: string | null;
      event_type: string;
      event_key: string;
      payload_json: Record<string, unknown>;
      attempt_count: number;
    }>
  >,
  outboxRemainingCount: 0,
  unresolvedIntentCount: 0,
  staleIntents: [] as Record<string, unknown>[],
};

vi.mock('../auth/auth.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/auth.service')>();
  return {
    ...actual,
    getSessionActor: vi.fn(async () => harness.actor),
  };
});

vi.mock('../db/pool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/pool')>();
  const runSql = async (text: string, params: unknown[] = []) => {
    harness.txQueries.push({ text, params });

    if (text.includes('FROM public.exams e') && text.includes('FOR UPDATE OF e')) {
      return {
        rows: harness.examRow ? [harness.examRow] : [],
        rowCount: harness.examRow ? 1 : 0,
      };
    }
    if (text.includes('SELECT id FROM public.exam_subjects')) {
      return { rows: [{ id: 'es-1' }], rowCount: 1 };
    }
    if (text.includes('WITH expected_matrix AS')) {
      return { rows: [harness.readinessRow], rowCount: 1 };
    }
    if (text.includes('FROM public.academic_sessions') && text.includes('ANY($2::uuid[])')) {
      return {
        rows: [
          { id: 'sess-src', name: '2026-27', status: 'active', start_date: '2026-04-01' },
          {
            id: 'sess-tgt',
            name: '2027-28',
            status: harness.promoTargetSessionStatus,
            start_date: '2027-04-01',
          },
        ],
        rowCount: 2,
      };
    }
    if (text.includes('FROM public.academic_sessions') && text.includes('start_date::text')) {
      return {
        rows: [
          {
            name: '2026-27',
            status: 'active',
            start_date: '2026-04-01',
            end_date: '2027-03-31',
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.exam_terms')) {
      return { rows: [{ name: 'Mid Term' }], rowCount: 1 };
    }
    if (text.includes('FROM public.fee_structures fs')) {
      return {
        rows: [
          {
            id: 'fs-annual-1',
            class_offering_id: 'off-1',
            fee_category_id: 'cat-1',
            category_name: 'Annual Development Fee',
            amount_paise: '500000',
            frequency: 'annual',
            due_date: '2026-04-15',
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.student_enrollments se') && text.includes('c.is_terminal')) {
      return {
        rows: [
          {
            id: 'enr-12-a',
            student_id: 'stu-12-a',
            admission_number: 'ADM-2026-0099',
            first_name: 'Riya',
            last_name: 'Verma',
            status: 'active',
            version: 1,
            class_offering_id: 'off-12',
            section_id: 'sec-12a',
            class_id: 'cls-12',
            class_name: 'Class 12',
            stream_id: 'str-sci',
            display_order: 12,
            is_terminal: true,
            next_class_id: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.promotion_items pi') && text.includes("pi.decision = 'graduate'")) {
      return {
        rows: harness.promoPreparedGradSources.map((id) => ({ source_enrollment_id: id })),
        rowCount: harness.promoPreparedGradSources.length,
      };
    }
    if (text.includes('INSERT INTO public.promotion_batches')) {
      return { rows: [{ id: 'batch-1' }], rowCount: 1 };
    }
    if (text.includes('FROM public.idempotency_records')) {
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('INSERT INTO public.idempotency_records')) {
      return { rows: [{ id: 'idem-1' }], rowCount: 1 };
    }
    if (text.includes('SELECT code FROM public.schools')) {
      return { rows: [{ code: 'SDICUSASA' }], rowCount: 1 };
    }
    if (text.includes('AS cnt') && text.includes('FROM public.payment_intents')) {
      return { rows: [{ cnt: String(harness.unresolvedIntentCount ?? 0) }], rowCount: 1 };
    }
    if (text.includes('FROM public.payment_intents pi')) {
      return { rows: harness.staleIntents ?? [], rowCount: (harness.staleIntents ?? []).length };
    }
    if (text.includes('WITH due AS (')) {
      const nextSlice = harness.outboxSlices.shift() ?? [];
      return { rows: nextSlice, rowCount: nextSlice.length };
    }
    if (text.includes('UPDATE public.outbox_events') && text.includes('RETURNING id')) {
      return { rows: [{ id: String(params[0] ?? 'evt-1') }], rowCount: 1 };
    }
    if (text.includes('UPDATE public.outbox_events')) {
      return { rows: [], rowCount: 1 };
    }
    if (text.includes('AS remaining') && text.includes('FROM public.outbox_events')) {
      return { rows: [{ remaining: String(harness.outboxRemainingCount) }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    ...actual,
    dbQuery: vi.fn(runSql),
    writeAuditLog: vi.fn(async () => undefined),
    enqueueOutboxEvent: vi.fn(async () => undefined),
    claimIdempotencyKey: vi.fn(async () => ({ claimed: true })),
    completeIdempotencyKey: vi.fn(async () => undefined),
    withTransaction: vi.fn(
      async <T>(fn: (client: { query: typeof runSql }) => Promise<T>): Promise<T> =>
        fn({ query: runSql })
    ),
  };
});

import { isOnlinePaymentActivated, resetServerEnvCacheForTests } from '../config/env';
import { verifyCronSecretRequest } from '../auth/cron';
import { requireActor } from '../authorization';
import { GET as healthGet } from '../../app/api/v1/health/route';
import { resolvePgSslOption, resolvePoolMaxConnections } from '../db/pool';
import {
  generateStudentFeesFromStructure,
  isStructureCompatibleWithPeriod,
  normalizePeriodKeyForSession,
  reconcileStaleUpiPaymentsJob,
} from '../modules/finance/finance.service';
import { processDueOutboxBatch } from '../modules/operations/ops.service';
import { executePromotionBatch, previewPromotionBatch } from '../modules/promotion/promotion.service';
import { evaluateExamReadinessIssues, publishExamResults } from '../modules/results/results.service';

describe('TASK 03 — Exam Completeness Matrix & Publication Lock', () => {
  const adminActor = {
    userId: 'admin-1',
    schoolId: 'school-1',
    schoolCode: 'SDICUSASA',
    email: 'admin@gmail.com',
    fullName: 'Admin User',
    activeRole: 'owner',
    availableRoles: ['owner'],
    permissions: new Set(['*']),
    sessionId: 'sess-admin',
    mustChangePassword: false,
    teacherId: null,
    studentId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map<string, string>(),
  };

  beforeEach(() => {
    harness.txQueries = [];
    harness.examRow = {
      id: 'exam-1',
      name: 'Annual Final 2027',
      academic_session_id: 'sess-src',
      publish_version: 0,
      status: 'reviewed',
      is_published: false,
      session_status: 'active',
    };
    harness.readinessRow = {
      expected_count: '4',
      recorded_count: '4',
      missing_count: '0',
      not_entered_count: '0',
      draft_count: '0',
      correction_count: '0',
      unreviewed_count: '0',
      sample_gaps: null,
    };
  });

  it('detects missing matrix entries, draft marks, not_entered marks, and unreviewed state', () => {
    expect(
      evaluateExamReadinessIssues(
        {
          expectedCount: 240,
          recordedCount: 180,
          missingCount: 60,
          notEnteredCount: 0,
          draftCount: 0,
          correctionCount: 0,
          unreviewedCount: 0,
          sampleGaps: ['ADM-2026-0001 (Class 8-A): Mathematics'],
        },
        { requireReviewedState: true }
      )
    ).toMatch(/60 of 240 expected student-subject mark records are missing/i);

    expect(
      evaluateExamReadinessIssues(
        {
          expectedCount: 240,
          recordedCount: 240,
          missingCount: 0,
          notEnteredCount: 0,
          draftCount: 5,
          correctionCount: 0,
          unreviewedCount: 5,
          sampleGaps: [],
        },
        { requireReviewedState: false }
      )
    ).toMatch(/still saved as draft/i);

    expect(
      evaluateExamReadinessIssues(
        {
          expectedCount: 240,
          recordedCount: 240,
          missingCount: 0,
          notEnteredCount: 0,
          draftCount: 0,
          correctionCount: 0,
          unreviewedCount: 10,
          sampleGaps: [],
        },
        { requireReviewedState: true }
      )
    ).toMatch(/have not yet been verified via examination review/i);

    expect(
      evaluateExamReadinessIssues(
        {
          expectedCount: 240,
          recordedCount: 240,
          missingCount: 0,
          notEnteredCount: 0,
          draftCount: 0,
          correctionCount: 0,
          unreviewedCount: 0,
          sampleGaps: [],
        },
        { requireReviewedState: true }
      )
    ).toBeNull();
  });

  it('blocks publishExamResults unless exam is reviewed and matrix is 100% complete', async () => {
    harness.examRow!.status = 'submitted';
    await expect(
      publishExamResults({ actor: adminActor, examId: 'exam-1', requestId: 'req-1' })
    ).rejects.toMatchObject({ httpStatus: 409 });

    harness.examRow!.status = 'reviewed';
    harness.readinessRow.missing_count = '2';
    await expect(
      publishExamResults({ actor: adminActor, examId: 'exam-1', requestId: 'req-2' })
    ).rejects.toMatchObject({ httpStatus: 422 });
  });
});

describe('TASK 04 — Strict Financial Billing Periods & Structure Bypass Fix', () => {
  const financeActor = {
    userId: 'fin-1',
    schoolId: 'school-1',
    schoolCode: 'SDICUSASA',
    email: 'acc@gmail.com',
    fullName: 'Accountant',
    activeRole: 'accountant',
    availableRoles: ['accountant'],
    permissions: new Set(['finance.manage', 'finance.read']),
    sessionId: 'sess-fin',
    mustChangePassword: false,
    teacherId: null,
    studentId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map<string, string>(),
  };

  it('rejects out-of-session dates, invalid months, invalid quarters, and normalizes canonical keys', () => {
    expect(() =>
      normalizePeriodKeyForSession(
        { name: '2026–27', startDate: '2026-04-01', endDate: '2027-03-31' },
        '2029-04'
      )
    ).toThrow(/outside academic session/i);

    expect(() =>
      normalizePeriodKeyForSession(
        { name: '2026–27', startDate: '2026-04-01', endDate: '2027-03-31' },
        '2026-99'
      )
    ).toThrow(/Invalid billing month/i);

    expect(() =>
      normalizePeriodKeyForSession(
        { name: '2026–27', startDate: '2026-04-01', endDate: '2027-03-31' },
        'January 2026'
      )
    ).toThrow(/outside academic session/i);

    expect(() =>
      normalizePeriodKeyForSession('2026–27', 'Q5')
    ).toThrow(/Q1, Q2, Q3, and Q4/i);

    expect(() =>
      normalizePeriodKeyForSession('2026–27', 'ARBITRARY_KEY')
    ).toThrow(/Unsupported billing period/i);

    expect(normalizePeriodKeyForSession('2026–27', 'YEARLY')).toEqual({
      periodKey: 'ANNUAL',
      monthLabel: 'Annual Charge',
    });
    expect(normalizePeriodKeyForSession('2026–27', 'one_time')).toEqual({
      periodKey: 'ADMISSION',
      monthLabel: 'Admission Charge',
    });
    expect(normalizePeriodKeyForSession('2026–27', 'quarter-2')).toEqual({
      periodKey: 'Q2',
      monthLabel: 'Quarter 2',
    });

    expect(isStructureCompatibleWithPeriod('monthly', 'ARBITRARY_KEY')).toBe(false);
    expect(isStructureCompatibleWithPeriod('monthly', '2026-99')).toBe(false);
    expect(isStructureCompatibleWithPeriod('quarterly', 'Q5')).toBe(false);
    expect(isStructureCompatibleWithPeriod('quarterly', 'Q4')).toBe(true);
  });

  it('rejects incompatible period even when feeStructureId is explicitly provided', async () => {
    await expect(
      generateStudentFeesFromStructure({
        actor: financeActor,
        academicSessionId: 'sess-src',
        feeStructureId: 'fs-annual-1',
        periodKey: '2026-04',
        idempotencyKey: 'idem-fee-mismatch-1',
        requestId: 'req-fee-1',
      })
    ).rejects.toMatchObject({ httpStatus: 422 });
  });
});

describe('TASK 05 — Terminal Graduation vs Immediate Exits', () => {
  const promoActor = {
    userId: 'admin-1',
    schoolId: 'school-1',
    schoolCode: 'SDICUSASA',
    email: 'admin@gmail.com',
    fullName: 'Admin',
    activeRole: 'owner',
    availableRoles: ['owner'],
    permissions: new Set(['promotions.manage', 'students.manage']),
    sessionId: 'sess-admin',
    mustChangePassword: false,
    teacherId: null,
    studentId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map<string, string>(),
  };

  beforeEach(() => {
    harness.txQueries = [];
    harness.promoTargetSessionStatus = 'draft';
    harness.promoPreparedGradSources = [];
  });

  it('keeps active Class 12 enrollment operational when preparing future draft graduation and blocks mid-year draft transfer', async () => {
    const res = (await executePromotionBatch({
      actor: promoActor,
      sourceSessionId: 'sess-src',
      targetSessionId: 'sess-tgt',
      items: [{ sourceEnrollmentId: 'enr-12-a', decision: 'graduate', reason: 'Class 12 graduation plan' }],
      idempotencyKey: 'idem-grad-prep-1',
      requestId: 'req-grad-1',
    })) as { summary: { committed: number } };

    expect(res.summary.committed).toBe(1);
    const closedEnrollmentNow = harness.txQueries.some((q) =>
      q.text.includes("SET status = $2, completed_at = now()")
    );
    const closedIdentityNow = harness.txQueries.some((q) =>
      q.text.includes('UPDATE public.students SET identity_status')
    );
    expect(closedEnrollmentNow).toBe(false);
    expect(closedIdentityNow).toBe(false);

    const badTransferPreview = await previewPromotionBatch({
      actor: promoActor,
      sourceSessionId: 'sess-src',
      targetSessionId: 'sess-tgt',
      items: [{ sourceEnrollmentId: 'enr-12-a', decision: 'transfer' }],
    });
    expect(badTransferPreview.ready).toBe(false);
    expect(badTransferPreview.items[0]!.errors[0]).toMatch(/Student Lifecycle/i);
  });
});

describe('TASK 06 & TASK 07 — DB TLS Verification, Pool Sizing & Temp-Password Lock', () => {
  const baselineEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...baselineEnv };
    resetServerEnvCacheForTests();
  });

  it('enforces certificate verification for remote databases and respects DATABASE_POOL_MAX', () => {
    const ssl = resolvePgSslOption('postgresql://postgres:secret@db.wagvcxzrdxquekkqnnog.supabase.co:5432/postgres');
    expect(ssl).toMatchObject({ rejectUnauthorized: true });

    const sslWithCa = resolvePgSslOption(
      'postgresql://postgres:secret@db.wagvcxzrdxquekkqnnog.supabase.co:5432/postgres',
      { caInput: '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----' }
    );
    expect(sslWithCa).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
    });

    expect(() =>
      resolvePgSslOption(
        'postgresql://postgres:secret@db.wagvcxzrdxquekkqnnog.supabase.co:5432/postgres?sslmode=disable',
        { appEnv: 'production' }
      )
    ).toThrow(/SECURITY VIOLATION/i);

    expect(resolvePoolMaxConnections(6, 'production')).toBe(6);
    expect(resolvePoolMaxConnections(undefined, 'production')).toBe(10);
    expect(resolvePoolMaxConnections(undefined, 'development')).toBe(15);
  });

  it('blocks even GET requests when mustChangePassword=true unless explicitly allowlisted', async () => {
    harness.actor = {
      userId: 'u-temp',
      schoolId: 'school-1',
      schoolCode: 'SDICUSASA',
      email: 'temp@gmail.com',
      fullName: 'Temp User',
      activeRole: 'owner',
      availableRoles: ['owner'],
      permissions: new Set(['*']),
      sessionId: 'sess-temp',
      mustChangePassword: true,
      teacherId: null,
      studentId: null,
      guardianId: null,
      linkedStudentIds: new Set<string>(),
      linkedStudentScopes: new Map<string, string>(),
    };

    const getReq = new Request('http://localhost:3000/api/v1/students', { method: 'GET' }) as unknown as NextRequest;
    await expect(requireActor(getReq)).rejects.toMatchObject({ httpStatus: 403 });

    const meReq = new Request('http://localhost:3000/api/v1/auth/me', { method: 'GET' }) as unknown as NextRequest;
    await expect(
      requireActor(meReq, { verifyCsrf: false, allowMustChangePassword: true })
    ).resolves.toMatchObject({ userId: 'u-temp', mustChangePassword: true });
  });
});

describe('Vercel Deployment & Bounded Cron Reliability', () => {
  const baselineEnv = { ...process.env };

  beforeEach(() => {
    harness.txQueries = [];
    harness.outboxSlices = [];
    harness.outboxRemainingCount = 0;
    harness.unresolvedIntentCount = 0;
    harness.staleIntents = [];
  });

  afterEach(() => {
    process.env = { ...baselineEnv };
    resetServerEnvCacheForTests();
  });

  it('configures only Hobby-compatible daily cron schedules in apps/web/vercel.json', () => {
    const candidates = [
      path.join(process.cwd(), 'vercel.json'),
      path.join(process.cwd(), 'apps', 'web', 'vercel.json'),
    ];
    const vercelJsonPath = candidates.find((p) => fs.existsSync(p));
    expect(vercelJsonPath).toBeDefined();
    const parsed = JSON.parse(fs.readFileSync(vercelJsonPath!, 'utf8')) as {
      crons: Array<{ path: string; schedule: string }>;
    };
    expect(parsed.crons).toHaveLength(2);
    for (const cron of parsed.crons) {
      const [minute, hour] = cron.schedule.trim().split(/\s+/);
      expect(/^\d+$/.test(minute || '')).toBe(true);
      expect(/^\d+$/.test(hour || '')).toBe(true);
    }
    expect(parsed.crons.find((c) => c.path === '/api/cron/outbox')?.schedule).toBe('0 20 * * *');
    expect(parsed.crons.find((c) => c.path === '/api/cron/reconcile-payments')?.schedule).toBe('30 2 * * *');
  });

  it('rejects missing, placeholder, or invalid CRON_SECRET headers and distinguishes disabled checkout vs existing unresolved intents', async () => {
    process.env.CRON_SECRET = 'cron-secret-value-at-least-32-chars-ok';
    process.env.ENABLE_ONLINE_PAYMENT = 'false';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_present123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_present123';
    resetServerEnvCacheForTests();

    const noAuthReq = new Request('http://localhost:3000/api/cron/outbox') as unknown as NextRequest;
    expect(() => verifyCronSecretRequest(noAuthReq)).toThrow(/Unauthorized/i);

    const badAuthReq = new Request('http://localhost:3000/api/cron/outbox', {
      headers: { Authorization: 'Bearer wrong-token' },
    }) as unknown as NextRequest;
    expect(() => verifyCronSecretRequest(badAuthReq)).toThrow(/Unauthorized/i);

    const okAuthReq = new Request('http://localhost:3000/api/cron/outbox', {
      headers: { Authorization: 'Bearer cron-secret-value-at-least-32-chars-ok' },
    }) as unknown as NextRequest;
    expect(() => verifyCronSecretRequest(okAuthReq)).not.toThrow();

    // Case 1: Disabled + 0 unresolved intents -> safe no-op
    expect(isOnlinePaymentActivated()).toBe(false);
    harness.unresolvedIntentCount = 0;
    const noPendingRes = await reconcileStaleUpiPaymentsJob();
    expect(noPendingRes).toMatchObject({
      skipped: true,
      reason: 'online_payment_disabled_no_pending',
      checked: 0,
      unresolvedReservedCount: 0,
    });
    expect(harness.txQueries.some((q) => q.text.includes('UPDATE public.payment_intents'))).toBe(false);

    // Case 2: Disabled + unresolved intents exist + Razorpay unavailable -> preserve intents untouched
    delete process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    resetServerEnvCacheForTests();
    harness.unresolvedIntentCount = 2;
    const unavailableRes = await reconcileStaleUpiPaymentsJob();
    expect(unavailableRes).toMatchObject({
      skipped: true,
      razorpayConfigured: false,
      reason: 'razorpay_unavailable_preserving_intents',
      unresolvedReservedCount: 2,
      uncertainSkipped: 2,
    });
    expect(harness.txQueries.some((q) => q.text.includes('UPDATE public.student_fees'))).toBe(false);

    // Case 3: Disabled checkout + existing unresolved live intent without provider_order_id + Razorpay configured -> preserves recovery pipeline & marks uncertain safely
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_present123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_present123';
    resetServerEnvCacheForTests();
    harness.unresolvedIntentCount = 1;
    harness.staleIntents = [
      {
        id: 'intent-1',
        school_id: 'school-1',
        student_id: 'stu-1',
        payer_profile_id: 'user-1',
        amount_paise: '50000',
        requested_allocations: [{ studentFeeId: 'fee-1', amountPaise: 50000 }],
        environment: 'live',
        reservation_expires_at: new Date(Date.now() - 600_000),
        provider_order_id: null,
      },
    ];
    const recoveryRes = await reconcileStaleUpiPaymentsJob();
    expect(recoveryRes).toMatchObject({
      skipped: false,
      onlinePaymentEnabled: false,
      razorpayConfigured: true,
      checked: 1,
      uncertainSkipped: 1,
      expiredReleased: 0,
    });
    expect(harness.txQueries.some((q) => q.text.includes('UPDATE public.student_fees'))).toBe(false);
  });

  it('drains outbox queues within bounded batch limits and reports remainingDueCount accurately', async () => {
    harness.outboxSlices = [
      [
        {
          id: 'evt-1',
          school_id: 'school-1',
          event_type: 'admission.received',
          event_key: 'adm:1',
          payload_json: { applicationNumber: 'APP-1' },
          attempt_count: 0,
        },
        {
          id: 'evt-2',
          school_id: 'school-1',
          event_type: 'admission.received',
          event_key: 'adm:2',
          payload_json: { applicationNumber: 'APP-2' },
          attempt_count: 0,
        },
      ],
      [
        {
          id: 'evt-3',
          school_id: 'school-1',
          event_type: 'admission.received',
          event_key: 'adm:3',
          payload_json: { applicationNumber: 'APP-3' },
          attempt_count: 0,
        },
        {
          id: 'evt-4',
          school_id: 'school-1',
          event_type: 'admission.received',
          event_key: 'adm:4',
          payload_json: { applicationNumber: 'APP-4' },
          attempt_count: 0,
        },
      ],
    ];
    harness.outboxRemainingCount = 7;

    const limited = await processDueOutboxBatch({
      batchSize: 2,
      maxTotalRecords: 4,
      maxDurationMs: 5000,
    });
    expect(limited.claimed).toBe(4);
    expect(limited.processed).toBe(4);
    expect(limited.remainingDueCount).toBe(7);
    expect(limited.stoppedEarly).toBe(true);
    expect(limited.stopReason).toBe('record_limit');
  });

  it('parses quoted PEM DATABASE_SSL_CA certificates cleanly for Vercel runtime env vars', () => {
    const sslQuotedPem = resolvePgSslOption(
      'postgresql://postgres:secret@db.wagvcxzrdxquekkqnnog.supabase.co:6543/postgres',
      {
        caInput: '"-----BEGIN CERTIFICATE-----\\nVERCEL_PEM_LINE\\n-----END CERTIFICATE-----"',
        sslMode: 'verify-full',
      }
    );
    expect(sslQuotedPem).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nVERCEL_PEM_LINE\n-----END CERTIFICATE-----',
    });
  });

  it('uses canonical ENABLE_ONLINE_PAYMENT strictly and exposes non-secret databaseIdentity/schoolCode in /api/v1/health', async () => {
    process.env.APP_ENV = 'demo';
    process.env.DEMO_MODE = 'false';
    process.env.DATABASE_URL = 'postgresql://postgres:secret_pw@db.wagvcxzrdxquekkqnnog.supabase.co:5432/postgres';
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_present123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_present123';
    process.env.ENABLE_ONLINE_PAYMENT_ACTIVATION = 'true';
    process.env.ENABLE_ONLINE_PAYMENT = 'false';
    resetServerEnvCacheForTests();

    expect(isOnlinePaymentActivated()).toBe(false);

    const healthReq = new Request('http://localhost:3000/api/v1/health') as unknown as NextRequest;
    const res = await healthGet(healthReq);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({
      status: 'healthy',
      database: 'connected',
      databaseIdentity: 'supabase:wagvcxzrdxquekkqnnog',
      schoolCode: 'SDICUSASA',
      integrations: {
        onlinePaymentActivated: false,
      },
    });
    expect(JSON.stringify(body)).not.toContain('secret_pw');
    expect(JSON.stringify(body)).not.toContain('postgresql://');
  });

  it('keeps pnpm-workspace allowBuilds strictly boolean and disables Next standalone output when VERCEL=1', () => {
    const repoRootDir = fs.existsSync(path.join(process.cwd(), 'pnpm-workspace.yaml'))
      ? process.cwd()
      : path.resolve(process.cwd(), '..', '..');
    const workspaceYaml = fs.readFileSync(path.join(repoRootDir, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspaceYaml).not.toContain('set this to true or false');
    expect(workspaceYaml).toMatch(/^\s*esbuild:\s*(true|false)/m);

    const nextConfigText = fs.readFileSync(
      path.join(repoRootDir, 'apps', 'web', 'next.config.ts'),
      'utf8'
    );
    expect(nextConfigText).toContain("process.env.VERCEL !== '1'");
    expect(nextConfigText).toContain('outputFileTracingRoot');
  });
});
