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

import { resetServerEnvCacheForTests } from '../config/env';
import { requireActor } from '../authorization';
import { resolvePgSslOption, resolvePoolMaxConnections } from '../db/pool';
import {
  generateStudentFeesFromStructure,
  isStructureCompatibleWithPeriod,
  normalizePeriodKeyForSession,
} from '../modules/finance/finance.service';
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
