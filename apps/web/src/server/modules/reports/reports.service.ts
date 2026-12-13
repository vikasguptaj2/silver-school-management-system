import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import { dbQuery } from '../../db/pool';
import { DomainError } from '../../observability/http';
import { escapeCsvCell } from '../operations/ops.service';

export const REPORT_DEFINITIONS = {
  enrollment: {
    key: 'enrollment',
    title: 'Student Enrollment Register',
    permission: 'students.read',
    columns: [
      { key: 'admissionNumber', label: 'Admission No' },
      { key: 'studentName', label: 'Student Name' },
      { key: 'sessionName', label: 'Academic Session' },
      { key: 'className', label: 'Class' },
      { key: 'sectionName', label: 'Section' },
      { key: 'rollNumber', label: 'Roll No' },
      { key: 'status', label: 'Enrollment Status' },
      { key: 'gender', label: 'Gender' },
      { key: 'enrolledAt', label: 'Enrolled Date' },
    ],
  },
  attendance: {
    key: 'attendance',
    title: 'Session Attendance Summary',
    permission: 'attendance.read',
    columns: [
      { key: 'admissionNumber', label: 'Admission No' },
      { key: 'studentName', label: 'Student Name' },
      { key: 'sessionName', label: 'Academic Session' },
      { key: 'className', label: 'Class' },
      { key: 'sectionName', label: 'Section' },
      { key: 'totalMarkedDays', label: 'Marked Days' },
      { key: 'presentDays', label: 'Present Days' },
      { key: 'absentDays', label: 'Absent Days' },
      { key: 'lateDays', label: 'Late Days' },
      { key: 'leaveDays', label: 'Leave Days' },
      { key: 'attendancePercent', label: 'Attendance %' },
    ],
  },
  results: {
    key: 'results',
    title: 'Published Examination Results',
    permission: 'exams.manage',
    columns: [
      { key: 'examName', label: 'Examination' },
      { key: 'sessionName', label: 'Academic Session' },
      { key: 'admissionNumber', label: 'Admission No' },
      { key: 'studentName', label: 'Student Name' },
      { key: 'className', label: 'Class' },
      { key: 'totalObtained', label: 'Total Obtained' },
      { key: 'totalMax', label: 'Total Max' },
      { key: 'percentage', label: 'Percentage %' },
      { key: 'resultStatus', label: 'Outcome' },
      { key: 'publishedAt', label: 'Published Date' },
    ],
  },
  fees_collection: {
    key: 'fees_collection',
    title: 'Fee Collections & Receipts',
    permission: 'finance.read',
    columns: [
      { key: 'receiptNumber', label: 'Receipt No' },
      { key: 'collectionDate', label: 'Collection Date' },
      { key: 'admissionNumber', label: 'Admission No' },
      { key: 'studentName', label: 'Student Name' },
      { key: 'sessionName', label: 'Academic Session' },
      { key: 'method', label: 'Payment Method' },
      { key: 'amountRupees', label: 'Amount (INR)' },
      { key: 'status', label: 'Payment Status' },
      { key: 'razorpayPaymentId', label: 'Gateway Ref' },
    ],
  },
  fee_dues: {
    key: 'fee_dues',
    title: 'Pending & Partial Fee Dues',
    permission: 'finance.read',
    columns: [
      { key: 'admissionNumber', label: 'Admission No' },
      { key: 'studentName', label: 'Student Name' },
      { key: 'className', label: 'Class' },
      { key: 'sessionName', label: 'Academic Session' },
      { key: 'periodKey', label: 'Period Key' },
      { key: 'description', label: 'Fee Description' },
      { key: 'amountRupees', label: 'Billed (INR)' },
      { key: 'paidRupees', label: 'Paid (INR)' },
      { key: 'balanceRupees', label: 'Balance Due (INR)' },
      { key: 'dueDate', label: 'Due Date' },
      { key: 'status', label: 'Charge Status' },
    ],
  },
  cash_closing: {
    key: 'cash_closing',
    title: 'Daily Counter Cash Closings',
    permission: 'finance.read',
    columns: [
      { key: 'closingDate', label: 'Closing Date' },
      { key: 'systemCashRupees', label: 'System Expected (INR)' },
      { key: 'declaredCashRupees', label: 'Physical Declared (INR)' },
      { key: 'varianceRupees', label: 'Variance (INR)' },
      { key: 'notes', label: 'Closing Notes' },
      { key: 'closedByName', label: 'Closed By' },
    ],
  },
  fee_matrix: {
    key: 'fee_matrix',
    title: 'Annual Student Fee Matrix Summary',
    permission: 'finance.read',
    columns: [
      { key: 'admissionNumber', label: 'Admission No' },
      { key: 'studentName', label: 'Student Name' },
      { key: 'className', label: 'Class' },
      { key: 'sectionName', label: 'Section' },
      { key: 'sessionName', label: 'Academic Session' },
      { key: 'totalCharges', label: 'Fee Items' },
      { key: 'paidCount', label: 'Paid Items' },
      { key: 'dueCount', label: 'Due/Partial Items' },
      { key: 'billedRupees', label: 'Billed (INR)' },
      { key: 'discountRupees', label: 'Discount (INR)' },
      { key: 'paidRupees', label: 'Paid (INR)' },
      { key: 'balanceRupees', label: 'Balance Due (INR)' },
    ],
  },
  reconciliation: {
    key: 'reconciliation',
    title: 'Razorpay UPI Reconciliation Exceptions',
    permission: 'finance.read',
    columns: [
      { key: 'createdAt', label: 'Detected Date' },
      { key: 'issueType', label: 'Issue Type' },
      { key: 'state', label: 'State' },
      { key: 'providerOrderId', label: 'Order ID' },
      { key: 'providerPaymentId', label: 'Payment ID' },
      { key: 'expectedRupees', label: 'Expected (INR)' },
      { key: 'capturedRupees', label: 'Captured (INR)' },
      { key: 'resolutionNote', label: 'Resolution Note' },
    ],
  },
} as const;

export type ReportTypeKey = keyof typeof REPORT_DEFINITIONS;

function formatRupees(paise: unknown): string {
  return (Number(paise || 0) / 100).toFixed(2);
}

export function getSchoolLocalDateIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export function renderReportCsv(
  columns: readonly { key: string; label: string }[],
  rows: Record<string, unknown>[]
): string {
  const header = columns.map((c) => escapeCsvCell(c.label)).join(',');
  const lines = rows.map((row) =>
    columns.map((c) => escapeCsvCell(row[c.key] ?? '')).join(',')
  );
  return [header, ...lines].join('\r\n');
}

export async function generateReport(params: {
  actor: AuthenticatedActor;
  reportType: string;
  academicSessionId?: string;
}) {
  const def = REPORT_DEFINITIONS[params.reportType as ReportTypeKey];
  if (!def) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: `Unsupported report type: ${params.reportType}`,
      httpStatus: 422,
    });
  }

  requirePermission(params.actor, def.permission);

  const sessionId = params.academicSessionId || null;
  let rows: Record<string, unknown>[] = [];

  if (def.key === 'enrollment') {
    const res = await dbQuery<{
      admission_number: string;
      student_name: string;
      session_name: string;
      class_name: string;
      section_name: string;
      roll_number: string | null;
      status: string;
      gender: string;
      enrolled_at: string;
    }>(
      `SELECT st.admission_number,
              trim(concat(st.first_name, ' ', st.last_name)) AS student_name,
              sess.name AS session_name,
              c.name AS class_name,
              sec.name AS section_name,
              se.roll_number,
              se.status,
              st.gender,
              se.created_at::date::text AS enrolled_at
       FROM public.student_enrollments se
       JOIN public.students st ON st.id = se.student_id AND st.school_id = se.school_id
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       WHERE se.school_id = $1
         AND ($2::uuid IS NULL OR se.academic_session_id = $2::uuid)
       ORDER BY sess.start_date DESC, c.display_order ASC, st.first_name ASC
       LIMIT 2000`,
      [params.actor.schoolId, sessionId]
    );
    rows = res.rows.map((r) => ({
      admissionNumber: r.admission_number,
      studentName: r.student_name,
      sessionName: r.session_name,
      className: r.class_name,
      sectionName: r.section_name,
      rollNumber: r.roll_number || '--',
      status: r.status,
      gender: r.gender,
      enrolledAt: r.enrolled_at,
    }));
  } else if (def.key === 'attendance') {
    const res = await dbQuery<{
      admission_number: string;
      student_name: string;
      session_name: string;
      class_name: string;
      section_name: string;
      total_days: string | number;
      present_days: string | number;
      absent_days: string | number;
      late_days: string | number;
      leave_days: string | number;
    }>(
      `SELECT st.admission_number,
              trim(concat(st.first_name, ' ', st.last_name)) AS student_name,
              sess.name AS session_name,
              c.name AS class_name,
              sec.name AS section_name,
              count(att.id) AS total_days,
              count(att.id) FILTER (WHERE att.status IN ('present', 'half_day', 'late')) AS present_days,
              count(att.id) FILTER (WHERE att.status = 'absent') AS absent_days,
              count(att.id) FILTER (WHERE att.status = 'late') AS late_days,
              count(att.id) FILTER (WHERE att.status = 'leave') AS leave_days
       FROM public.student_enrollments se
       JOIN public.students st ON st.id = se.student_id AND st.school_id = se.school_id
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       LEFT JOIN public.attendance att ON att.enrollment_id = se.id AND att.school_id = se.school_id
       WHERE se.school_id = $1
         AND ($2::uuid IS NULL OR se.academic_session_id = $2::uuid)
       GROUP BY st.admission_number, st.first_name, st.last_name, sess.name, sess.start_date, c.name, c.display_order, sec.name
       ORDER BY sess.start_date DESC, c.display_order ASC, st.first_name ASC
       LIMIT 2000`,
      [params.actor.schoolId, sessionId]
    );
    rows = res.rows.map((r) => {
      const total = Number(r.total_days || 0);
      const present = Number(r.present_days || 0);
      return {
        admissionNumber: r.admission_number,
        studentName: r.student_name,
        sessionName: r.session_name,
        className: r.class_name,
        sectionName: r.section_name,
        totalMarkedDays: total,
        presentDays: present,
        absentDays: Number(r.absent_days || 0),
        lateDays: Number(r.late_days || 0),
        leaveDays: Number(r.leave_days || 0),
        attendancePercent: total > 0 ? ((present / total) * 100).toFixed(1) : '0.0',
      };
    });
  } else if (def.key === 'results') {
    const res = await dbQuery<{
      exam_name: string;
      session_name: string;
      admission_number: string;
      student_name: string;
      class_name: string;
      published_at: string;
      snapshot_json: {
        totalObtained?: number;
        totalMax?: number;
        percentage?: number;
      };
    }>(
      `SELECT ex.name AS exam_name,
              sess.name AS session_name,
              st.admission_number,
              trim(concat(st.first_name, ' ', st.last_name)) AS student_name,
              c.name AS class_name,
              rc.published_at::date::text AS published_at,
              rc.snapshot_json
       FROM public.report_cards rc
       JOIN public.exams ex ON ex.id = rc.exam_id AND ex.school_id = rc.school_id AND rc.publish_version = ex.publish_version
       JOIN public.academic_sessions sess ON sess.id = ex.academic_session_id
       JOIN public.student_enrollments se ON se.id = rc.enrollment_id
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       WHERE rc.school_id = $1
         AND ($2::uuid IS NULL OR ex.academic_session_id = $2::uuid)
       ORDER BY rc.published_at DESC, c.display_order ASC, st.first_name ASC
       LIMIT 2000`,
      [params.actor.schoolId, sessionId]
    );
    rows = res.rows.map((r) => {
      const snap = r.snapshot_json || {};
      const pct = Number(snap.percentage ?? 0);
      return {
        examName: r.exam_name,
        sessionName: r.session_name,
        admissionNumber: r.admission_number,
        studentName: r.student_name,
        className: r.class_name,
        totalObtained: snap.totalObtained ?? 0,
        totalMax: snap.totalMax ?? 0,
        percentage: pct.toFixed(1),
        resultStatus: pct >= 33 ? 'PASS' : 'NEEDS IMPROVEMENT',
        publishedAt: r.published_at,
      };
    });
  } else if (def.key === 'fees_collection') {
    const res = await dbQuery<{
      receipt_number: string | null;
      collection_date: string;
      admission_number: string;
      student_name: string;
      session_name: string | null;
      method: string;
      amount_paise: string | number;
      status: string;
      razorpay_payment_id: string | null;
    }>(
      `SELECT r.receipt_number,
              fp.collection_date::text,
              st.admission_number,
              trim(concat(st.first_name, ' ', st.last_name)) AS student_name,
              (
                SELECT string_agg(DISTINCT sess.name, ', ' ORDER BY sess.name)
                FROM public.payment_allocations pa
                JOIN public.student_fees sf ON sf.id = pa.student_fee_id AND sf.school_id = pa.school_id
                JOIN public.academic_sessions sess ON sess.id = sf.academic_session_id
                WHERE pa.school_id = fp.school_id AND pa.payment_id = fp.id AND pa.is_reversal = false
              ) AS session_name,
              fp.method,
              fp.amount_paise,
              fp.status,
              fp.provider_payment_id AS razorpay_payment_id
       FROM public.fee_payments fp
       JOIN public.students st ON st.id = fp.student_id AND st.school_id = fp.school_id
       LEFT JOIN public.receipts r ON r.payment_id = fp.id AND r.school_id = fp.school_id
       WHERE fp.school_id = $1
         AND ($2::uuid IS NULL OR EXISTS (
           SELECT 1
           FROM public.payment_allocations pa
           JOIN public.student_fees sf ON sf.id = pa.student_fee_id AND sf.school_id = pa.school_id
           WHERE pa.school_id = fp.school_id
             AND pa.payment_id = fp.id
             AND sf.academic_session_id = $2::uuid
         ))
       ORDER BY fp.collection_date DESC, fp.created_at DESC
       LIMIT 2000`,
      [params.actor.schoolId, sessionId]
    );
    rows = res.rows.map((r) => ({
      receiptNumber: r.receipt_number || '--',
      collectionDate: r.collection_date,
      admissionNumber: r.admission_number,
      studentName: r.student_name,
      sessionName: r.session_name || '--',
      method: r.method,
      amountRupees: formatRupees(r.amount_paise),
      status: r.status,
      razorpayPaymentId: r.razorpay_payment_id || '--',
    }));
  } else if (def.key === 'fee_dues') {
    const res = await dbQuery<{
      admission_number: string;
      student_name: string;
      class_name: string | null;
      session_name: string;
      period_key: string;
      description_snapshot: string;
      amount_paise: string | number;
      paid_paise: string | number;
      balance_paise: string | number;
      due_date: string;
      status: string;
    }>(
      `SELECT st.admission_number,
              trim(concat(st.first_name, ' ', st.last_name)) AS student_name,
              c.name AS class_name,
              sess.name AS session_name,
              sf.period_key,
              sf.description_snapshot,
              sf.amount_paise,
              sf.paid_paise,
              (sf.amount_paise - sf.discount_paise - sf.paid_paise) AS balance_paise,
              sf.due_date::text,
              sf.status
       FROM public.student_fees sf
       JOIN public.students st ON st.id = sf.student_id AND st.school_id = sf.school_id
       JOIN public.academic_sessions sess ON sess.id = sf.academic_session_id
       LEFT JOIN public.student_enrollments se ON se.id = sf.enrollment_id
       LEFT JOIN public.class_offerings co ON co.id = se.class_offering_id
       LEFT JOIN public.classes c ON c.id = co.class_id
       WHERE sf.school_id = $1
         AND sf.status IN ('due', 'partial')
         AND (sf.amount_paise - sf.discount_paise - sf.paid_paise) > 0
         AND ($2::uuid IS NULL OR sf.academic_session_id = $2::uuid)
       ORDER BY sf.due_date ASC, st.first_name ASC
       LIMIT 2000`,
      [params.actor.schoolId, sessionId]
    );
    rows = res.rows.map((r) => ({
      admissionNumber: r.admission_number,
      studentName: r.student_name,
      className: r.class_name || '--',
      sessionName: r.session_name,
      periodKey: r.period_key,
      description: r.description_snapshot,
      amountRupees: formatRupees(r.amount_paise),
      paidRupees: formatRupees(r.paid_paise),
      balanceRupees: formatRupees(r.balance_paise),
      dueDate: r.due_date,
      status: r.status,
    }));
  } else if (def.key === 'cash_closing') {
    const res = await dbQuery<{
      closing_date: string;
      system_cash_paise: string | number;
      declared_cash_paise: string | number;
      variance_paise: string | number;
      notes: string | null;
      closed_by_name: string | null;
    }>(
      `SELECT cc.closing_date::text,
              cc.system_cash_paise,
              cc.declared_cash_paise,
              cc.variance_paise,
              cc.notes,
              p.full_name AS closed_by_name
       FROM public.cash_closings cc
       LEFT JOIN public.profiles p ON p.id = cc.closed_by
       WHERE cc.school_id = $1
       ORDER BY cc.closing_date DESC
       LIMIT 365`,
      [params.actor.schoolId]
    );
    rows = res.rows.map((r) => ({
      closingDate: r.closing_date,
      systemCashRupees: formatRupees(r.system_cash_paise),
      declaredCashRupees: formatRupees(r.declared_cash_paise),
      varianceRupees: formatRupees(r.variance_paise),
      notes: r.notes || '--',
      closedByName: r.closed_by_name || '--',
    }));
  } else if (def.key === 'fee_matrix') {
    const res = await dbQuery<{
      admission_number: string;
      student_name: string;
      class_name: string | null;
      section_name: string | null;
      session_name: string;
      total_charges: string | number;
      paid_count: string | number;
      due_count: string | number;
      billed_paise: string | number;
      discount_paise: string | number;
      paid_paise: string | number;
      balance_paise: string | number;
    }>(
      `SELECT st.admission_number,
              trim(concat(st.first_name, ' ', st.last_name)) AS student_name,
              c.name AS class_name,
              sec.name AS section_name,
              sess.name AS session_name,
              count(sf.id) AS total_charges,
              count(sf.id) FILTER (WHERE sf.status = 'paid') AS paid_count,
              count(sf.id) FILTER (WHERE sf.status IN ('due', 'partial')) AS due_count,
              COALESCE(sum(sf.amount_paise), 0) AS billed_paise,
              COALESCE(sum(sf.discount_paise), 0) AS discount_paise,
              COALESCE(sum(sf.paid_paise), 0) AS paid_paise,
              COALESCE(sum(GREATEST(0, sf.amount_paise - sf.discount_paise - sf.paid_paise)), 0) AS balance_paise
       FROM public.student_fees sf
       JOIN public.students st ON st.id = sf.student_id AND st.school_id = sf.school_id
       JOIN public.academic_sessions sess ON sess.id = sf.academic_session_id
       LEFT JOIN public.student_enrollments se ON se.id = sf.enrollment_id
       LEFT JOIN public.class_offerings co ON co.id = se.class_offering_id
       LEFT JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.sections sec ON sec.id = se.section_id
       WHERE sf.school_id = $1
         AND ($2::uuid IS NULL OR sf.academic_session_id = $2::uuid)
       GROUP BY st.admission_number, st.first_name, st.last_name, c.name, c.display_order, sec.name, sess.name, sess.start_date
       ORDER BY sess.start_date DESC, COALESCE(c.display_order, 999) ASC, st.first_name ASC
       LIMIT 2000`,
      [params.actor.schoolId, sessionId]
    );
    rows = res.rows.map((r) => ({
      admissionNumber: r.admission_number,
      studentName: r.student_name,
      className: r.class_name || '--',
      sectionName: r.section_name || '--',
      sessionName: r.session_name,
      totalCharges: Number(r.total_charges || 0),
      paidCount: Number(r.paid_count || 0),
      dueCount: Number(r.due_count || 0),
      billedRupees: formatRupees(r.billed_paise),
      discountRupees: formatRupees(r.discount_paise),
      paidRupees: formatRupees(r.paid_paise),
      balanceRupees: formatRupees(r.balance_paise),
    }));
  } else if (def.key === 'reconciliation') {
    const res = await dbQuery<{
      created_at: string;
      issue_type: string;
      state: string;
      provider_order_id: string | null;
      provider_payment_id: string;
      expected_amount_paise: string | number | null;
      captured_amount_paise: string | number | null;
      resolution_note: string | null;
    }>(
      `SELECT created_at::date::text,
              issue_type,
              state,
              provider_order_id,
              provider_payment_id,
              expected_amount_paise,
              captured_amount_paise,
              resolution_note
       FROM public.payment_reconciliations
       WHERE school_id = $1
       ORDER BY created_at DESC
       LIMIT 500`,
      [params.actor.schoolId]
    );
    rows = res.rows.map((r) => ({
      createdAt: r.created_at,
      issueType: r.issue_type,
      state: r.state,
      providerOrderId: r.provider_order_id || '--',
      providerPaymentId: r.provider_payment_id,
      expectedRupees: formatRupees(r.expected_amount_paise),
      capturedRupees: formatRupees(r.captured_amount_paise),
      resolutionNote: r.resolution_note || '--',
    }));
  }

  return {
    reportType: def.key,
    title: def.title,
    generatedAt: new Date().toISOString(),
    schoolDate: getSchoolLocalDateIso(),
    columns: def.columns,
    rows,
  };
}
