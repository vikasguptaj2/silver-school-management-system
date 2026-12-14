import type { PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '../auth/auth.service';

const mockState = vi.hoisted(() => ({
  queries: [] as Array<{ text: string; params: unknown[] }>,
  schoolId: '11111111-1111-1111-1111-111111111111',
  sessionId: '22222222-2222-2222-2222-222222222222',
  // Reports mock controls
  reportTotalCount: 2500,
  reportRows: [] as Array<Record<string, unknown>>,
  // Timetable mock controls
  sectionConflict: false,
  teacherConflict: false,
  // Finance refund & statement mock controls
  paymentAmountPaise: 100000,
  alreadyRefundedPaise: 60000,
  paymentStatus: 'partially_refunded',
  lastRefund: null as {
    id: string;
    paymentId: string;
    amountPaise: number;
    reason: string;
    idempotencyKey: string;
  } | null,
  allocationRows: [
    { id: 'alloc-1', student_fee_id: 'sf-1', reversible_paise: '40000' },
  ] as Array<{ id: string; student_fee_id: string; reversible_paise: string }>,
  feeStatementRows: [] as Array<Record<string, unknown>>,
  // Homework mock controls
  attachmentStatus: 'verified' as string,
  homeworkSessionStatus: 'active' as 'active' | 'archived',
  submissionAttachmentOwner: { owner_type: 'student' as string | null, owner_id: 'stu-1' as string | null },
}));

vi.mock('../db/pool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/pool')>();
  const runSql = async (text: string, params: unknown[] = []) => {
    mockState.queries.push({ text, params });

    if (text.includes('SELECT count(*)::text AS total_count FROM (')) {
      return { rows: [{ total_count: String(mockState.reportTotalCount) }], rowCount: 1 };
    }
    if (text.includes('SELECT * FROM (')) {
      const limit = Number(params[params.length - 2] ?? 100);
      const sliced = mockState.reportRows.slice(0, limit);
      return { rows: sliced, rowCount: sliced.length };
    }
    if (text.includes('FROM public.sections sec') && text.includes('JOIN public.academic_sessions sess')) {
      return { rows: [{ session_status: 'active', school_id: mockState.schoolId }], rowCount: 1 };
    }
    if (text.includes('FROM public.school_periods WHERE id = $1')) {
      return { rows: [{ id: String(params[0]) }], rowCount: 1 };
    }
    if (text.includes('FROM public.subjects WHERE id = $1')) {
      return { rows: [{ id: String(params[0]) }], rowCount: 1 };
    }
    if (text.includes('FROM public.teachers WHERE id = $1')) {
      return { rows: [{ id: String(params[0]) }], rowCount: 1 };
    }
    if (text.includes('SELECT id FROM public.timetable_slots')) {
      return {
        rows: mockState.sectionConflict ? [{ id: 'slot-conflict-1' }] : [],
        rowCount: mockState.sectionConflict ? 1 : 0,
      };
    }
    if (text.includes('FROM public.timetable_slots ts')) {
      return {
        rows: mockState.teacherConflict ? [{ class_name: 'Class 8', section_name: 'A' }] : [],
        rowCount: mockState.teacherConflict ? 1 : 0,
      };
    }
    if (text.includes('INSERT INTO public.timetable_slots')) {
      return { rows: [{ id: 'new-slot-1' }], rowCount: 1 };
    }
    if (text.includes('FROM public.homework hw') && text.includes('JOIN public.academic_sessions sess')) {
      return {
        rows: [
          {
            id: String(params[0]),
            academic_session_id: mockState.sessionId,
            section_id: 'sec-1',
            status: 'published',
            session_status: mockState.homeworkSessionStatus,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('SELECT owner_type, owner_id') && text.includes('FROM public.media_assets')) {
      return { rows: [mockState.submissionAttachmentOwner], rowCount: 1 };
    }
    if (text.includes('UPDATE public.homework_submissions')) {
      return {
        rows: [{ id: String(params[0]), status: 'reviewed', teacher_feedback: String(params[2]) }],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.student_fees sf')) {
      return { rows: mockState.feeStatementRows, rowCount: mockState.feeStatementRows.length };
    }
    if (text.includes('FROM public.fee_payments fp') && text.includes('LEFT JOIN public.receipts r')) {
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('FROM public.media_assets') && text.includes('FOR UPDATE')) {
      return {
        rows: [
          {
            id: String(params[0]),
            school_id: mockState.schoolId,
            purpose: 'homework_submission',
            status: mockState.attachmentStatus,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.fee_payments') && text.includes('FOR UPDATE')) {
      return {
        rows: [
          {
            id: String(params[0]),
            method: 'cash',
            environment: 'test',
            amount_paise: String(mockState.paymentAmountPaise),
            status: mockState.paymentStatus,
            provider_payment_id: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.refunds') && text.includes('refunded_paise')) {
      return {
        rows: [{ refunded_paise: String(mockState.alreadyRefundedPaise) }],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.refunds') && text.includes('confirmed_paise')) {
      return {
        rows: [{ confirmed_paise: String(mockState.alreadyRefundedPaise) }],
        rowCount: 1,
      };
    }
    if (text.includes('FROM public.refunds') && text.includes('FOR UPDATE')) {
      const ref = mockState.lastRefund;
      return {
        rows: ref
          ? [
              {
                id: ref.id,
                payment_id: ref.paymentId,
                method: 'cash',
                environment: 'test',
                amount_paise: String(ref.amountPaise),
                reason: ref.reason,
                status: 'requested',
                idempotency_key: ref.idempotencyKey,
                provider_refund_id: null,
              },
            ]
          : [],
        rowCount: ref ? 1 : 0,
      };
    }
    if (text.includes('INSERT INTO public.refunds')) {
      mockState.lastRefund = {
        id: 'ref-1',
        paymentId: String(params[1]),
        amountPaise: Number(params[4]),
        reason: String(params[5]),
        idempotencyKey: String(params[7]),
      };
      return { rows: [{ id: 'ref-1' }], rowCount: 1 };
    }
    if (text.includes('FROM public.payment_allocations') && text.includes('is_reversal = false')) {
      return {
        rows: mockState.allocationRows,
        rowCount: mockState.allocationRows.length,
      };
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    ...actual,
    dbQuery: vi.fn(runSql),
    claimIdempotencyKey: vi.fn(async () => ({ claimed: true, replayResponse: null })),
    completeIdempotencyKey: vi.fn(async () => undefined),
    writeAuditLog: vi.fn(async () => undefined),
    enqueueOutboxEvent: vi.fn(async () => undefined),
    withRlsTransaction: vi.fn(
      async <T>(_ctx: unknown, fn: (client: PoolClient) => Promise<T>): Promise<T> =>
        fn({ query: runSql } as unknown as PoolClient)
    ),
    withTransaction: vi.fn(
      async <T>(fn: (client: PoolClient) => Promise<T>): Promise<T> =>
        fn({ query: runSql } as unknown as PoolClient)
    ),
  };
});

import { getStudentFeeStatement, refundOrReversePayment } from '../modules/finance/finance.service';
import { createTimetableSlot, reviewHomeworkSubmission, submitStudentHomework } from '../modules/operations/ops.service';
import { generateReport, MAX_CSV_EXPORT_ROWS, renderReportCsv } from '../modules/reports/reports.service';
import { getSchoolLocalDateIso } from '../utils/school-date';

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: 'user-1',
    schoolId: mockState.schoolId,
    schoolCode: 'SDICUSASA',
    email: 'admin@gmail.com',
    fullName: 'School Admin',
    activeRole: 'admin',
    availableRoles: ['admin'],
    permissions: new Set(['*']),
    sessionId: 'sess-1',
    mustChangePassword: false,
    teacherId: null,
    studentId: null,
    guardianId: null,
    linkedStudentIds: new Set<string>(),
    linkedStudentScopes: new Map<string, string>(),
    ...overrides,
  };
}

describe('P03–P08 Enterprise Controls (Timetable, Homework, Finance Refunds, Complete Reports)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.queries.length = 0;
    mockState.reportTotalCount = 2500;
    mockState.reportRows = [];
    mockState.sectionConflict = false;
    mockState.teacherConflict = false;
    mockState.paymentAmountPaise = 100000;
    mockState.alreadyRefundedPaise = 60000;
    mockState.paymentStatus = 'partially_refunded';
    mockState.lastRefund = null;
    mockState.allocationRows = [{ id: 'alloc-1', student_fee_id: 'sf-1', reversible_paise: '40000' }];
    mockState.feeStatementRows = [];
    mockState.attachmentStatus = 'verified';
    mockState.homeworkSessionStatus = 'active';
    mockState.submissionAttachmentOwner = { owner_type: 'student', owner_id: 'stu-1' };
  });

  it('ERP-024: reports expose totalCount, paginate previews cleanly, export >2000 rows without silent truncation, honor resultStatus & scope admissions/promotions', async () => {
    // Generate 2500 rows for un-truncated export verification (> prior 2000 cap)
    mockState.reportRows = Array.from({ length: 2500 }, (_, i) => ({
      admission_number: `ADM-${2500 - i}`,
      student_name: `Student ${i + 1}`,
      session_name: '2026-27',
      class_name: 'Class 6',
      section_name: 'A',
      roll_number: String(i + 1),
      status: 'active',
      gender: 'female',
      enrolled_at: '2026-04-01',
    }));

    const admin = makeActor();
    const preview = await generateReport({
      actor: admin,
      reportType: 'enrollment',
      page: 2,
      pageSize: 50,
    });
    expect(preview.pagination.totalCount).toBe(2500);
    expect(preview.pagination.totalPages).toBe(50);
    expect(preview.rows).toHaveLength(50);
    expect(preview.pagination.truncated).toBe(true); // preview page doesn't contain all 2500 rows

    const csvReport = await generateReport({
      actor: admin,
      reportType: 'enrollment',
      forExport: true,
    });
    expect(csvReport.rows).toHaveLength(2500);
    expect(csvReport.pagination.truncated).toBe(false);
    expect(csvReport.pagination.isCompleteExport).toBe(true);

    // Explicit truncation indicator if total exceeds MAX_CSV_EXPORT_ROWS
    mockState.reportTotalCount = MAX_CSV_EXPORT_ROWS + 10;
    const cappedExport = await generateReport({
      actor: admin,
      reportType: 'enrollment',
      forExport: true,
    });
    expect(cappedExport.pagination.truncated).toBe(true);
    expect(cappedExport.pagination.isCompleteExport).toBe(false);

    // Results report respects snapshot_json.resultStatus (FAIL even if overall >= 33%)
    mockState.reportTotalCount = 1;
    mockState.reportRows = [
      {
        exam_name: 'Half Yearly',
        session_name: '2026-27',
        admission_number: 'ADM-001',
        student_name: 'Test Student',
        class_name: 'Class 8',
        published_at: '2026-10-01',
        snapshot_json: {
          totalObtained: 250,
          totalMax: 400,
          percentage: 62.5,
          resultStatus: 'FAIL',
        },
      },
    ];
    const resRep = await generateReport({ actor: admin, reportType: 'results' });
    expect(resRep.rows[0]!.resultStatus).toBe('FAIL');

    // CSV formula-injection escaping
    const csv = renderReportCsv([{ key: 'studentName', label: 'Student' }], [{ studentName: '=cmd|test' }]);
    expect(csv).toContain("'=cmd|test");

    // Admissions & Promotions report permission gating
    const accountant = makeActor({
      activeRole: 'accountant',
      availableRoles: ['accountant'],
      permissions: new Set(['finance.read']),
    });
    await expect(generateReport({ actor: accountant, reportType: 'admissions' })).rejects.toMatchObject({ httpStatus: 403 });
    await expect(generateReport({ actor: accountant, reportType: 'promotions' })).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('ERP-012 & ERP-013: blocks timetable section/teacher double-booking conflicts and rejects quarantined homework submission files', async () => {
    const admin = makeActor();
    mockState.sectionConflict = true;
    await expect(
      createTimetableSlot({
        actor: admin,
        academicSessionId: mockState.sessionId,
        sectionId: 'sec-1',
        periodId: 'per-1',
        dayOfWeek: 1,
        requestId: 'tt-1',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });

    mockState.sectionConflict = false;
    mockState.teacherConflict = true;
    await expect(
      createTimetableSlot({
        actor: admin,
        academicSessionId: mockState.sessionId,
        sectionId: 'sec-1',
        periodId: 'per-1',
        dayOfWeek: 1,
        teacherId: 'teach-1',
        requestId: 'tt-2',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });

    mockState.teacherConflict = false;
    const okSlot = await createTimetableSlot({
      actor: admin,
      academicSessionId: mockState.sessionId,
      sectionId: 'sec-1',
      periodId: 'per-1',
      dayOfWeek: 1,
      teacherId: 'teach-1',
      requestId: 'tt-3',
    });
    expect(okSlot).toMatchObject({ id: 'new-slot-1' });

    const student = makeActor({
      activeRole: 'student',
      availableRoles: ['student'],
      studentId: 'stu-1',
      permissions: new Set(['student.self']),
    });
    mockState.attachmentStatus = 'quarantined';
    await expect(
      submitStudentHomework({
        actor: student,
        homeworkId: 'hw-1',
        submissionText: 'Completed work',
        attachmentAssetId: '99999999-9999-9999-9999-999999999999',
        requestId: 'hw-sub-1',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('ERP-017: prevents cumulative over-refunds past original payment amount and formats IST school local date', async () => {
    const accountant = makeActor({
      activeRole: 'accountant',
      availableRoles: ['accountant'],
      permissions: new Set(['finance.manage', 'finance.refund']),
    });

    // ₹1,000 payment with ₹600 already refunded -> second ₹500 refund must be rejected (422)
    await expect(
      refundOrReversePayment({
        actor: accountant,
        paymentId: 'pay-1',
        amountPaise: 50000,
        reason: 'Duplicate cumulative refund attempt',
        idempotencyKey: 'ref-over',
        requestId: 'req-ref-1',
      })
    ).rejects.toMatchObject({ httpStatus: 422 });

    // Remaining ₹400 succeeds and marks full 'reversed'
    const okRefund = await refundOrReversePayment({
      actor: accountant,
      paymentId: 'pay-1',
      amountPaise: 40000,
      reason: 'Final remaining cash reversal',
      idempotencyKey: 'ref-exact',
      requestId: 'req-ref-2',
    });
    expect(okRefund).toMatchObject({ status: 'confirmed', paymentStatus: 'reversed' });

    // IST school date helper always outputs YYYY-MM-DD
    expect(getSchoolLocalDateIso(new Date('2026-12-14T20:00:00Z'))).toBe('2026-12-15');
  });

  it('RC-03 & RC-04: reverses multi-allocation cumulative partial refunds accurately, excludes cancelled statement rows, and blocks cross-student or archived homework mutations', async () => {
    const accountant = makeActor({
      activeRole: 'accountant',
      availableRoles: ['accountant'],
      permissions: new Set(['finance.read', 'finance.manage', 'finance.refund']),
    });

    // Multi-charge payment (sf-1 60,000 + sf-2 40,000 = 100,000), 1st refund already took 20,000 from sf-2.
    // 2nd partial refund of 50,000 must consume remaining 20,000 from alloc-2 and 30,000 from alloc-1.
    mockState.paymentAmountPaise = 100000;
    mockState.alreadyRefundedPaise = 20000;
    mockState.allocationRows = [
      { id: 'alloc-2', student_fee_id: 'sf-2', reversible_paise: '20000' },
      { id: 'alloc-1', student_fee_id: 'sf-1', reversible_paise: '60000' },
    ];
    const multiRefund = await refundOrReversePayment({
      actor: accountant,
      paymentId: 'pay-multi',
      amountPaise: 50000,
      reason: 'Cumulative refund across allocations',
      idempotencyKey: 'ref-multi-2',
      requestId: 'req-ref-multi',
    });
    expect(multiRefund).toMatchObject({ status: 'confirmed', paymentStatus: 'partially_refunded' });
    const revInserts = mockState.queries.filter((q) => q.text.includes('INSERT INTO public.payment_allocations'));
    expect(revInserts).toHaveLength(2);
    expect(revInserts[0]!.params).toEqual([mockState.schoolId, 'pay-multi', 'sf-2', 20000, 'alloc-2']);
    expect(revInserts[1]!.params).toEqual([mockState.schoolId, 'pay-multi', 'sf-1', 30000, 'alloc-1']);

    // Cancelled fees do not inflate student statement balances
    mockState.feeStatementRows = [
      {
        id: 'sf-cancelled',
        enrollment_id: 'enr-1',
        academic_session_id: mockState.sessionId,
        session_name: '2026-27',
        category_name: 'Tuition',
        period_key: '2026-04',
        month_label: 'April 2026',
        description_snapshot: 'Cancelled Fee',
        amount_paise: '150000',
        discount_paise: '0',
        paid_paise: '0',
        reserved_paise: '0',
        status: 'cancelled',
        due_date: '2026-04-30',
      },
      {
        id: 'sf-active',
        enrollment_id: 'enr-1',
        academic_session_id: mockState.sessionId,
        session_name: '2026-27',
        category_name: 'Tuition',
        period_key: '2026-05',
        month_label: 'May 2026',
        description_snapshot: 'May Fee',
        amount_paise: '150000',
        discount_paise: '10000',
        paid_paise: '40000',
        reserved_paise: '0',
        status: 'partial',
        due_date: '2026-05-31',
      },
    ];
    const stmt = await getStudentFeeStatement({ actor: accountant, studentId: 'stu-1' });
    expect(stmt.summary).toEqual({
      totalDuePaise: 140000,
      totalPaidPaise: 40000,
      totalOutstandingPaise: 100000,
    });
    expect(stmt.charges[0]!.balancePaise).toBe(0);

    // Cross-student homework attachment fails 403
    const student = makeActor({
      activeRole: 'student',
      availableRoles: ['student'],
      studentId: 'stu-1',
      permissions: new Set(['student.self']),
    });
    mockState.attachmentStatus = 'verified';
    mockState.submissionAttachmentOwner = { owner_type: 'student', owner_id: 'other-student-99' };
    await expect(
      submitStudentHomework({
        actor: student,
        homeworkId: 'hw-1',
        submissionText: 'Attempt using peer attachment',
        attachmentAssetId: '99999999-9999-9999-9999-999999999999',
        requestId: 'hw-idor-1',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    // Review homework in archived academic session rejects 409 SESSION_LOCKED
    mockState.homeworkSessionStatus = 'archived';
    await expect(
      reviewHomeworkSubmission({
        actor: makeActor(),
        homeworkId: 'hw-1',
        submissionId: 'sub-1',
        teacherFeedback: 'Too late to review archived term',
        requestId: 'hw-arch-1',
      })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });
});
