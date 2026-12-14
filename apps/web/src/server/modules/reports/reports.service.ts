import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import { dbQuery } from '../../db/pool';
import { DomainError } from '../../observability/http';
import { getSchoolLocalDateIso } from '../../utils/school-date';
import { escapeCsvCell } from '../operations/ops.service';

export { getSchoolLocalDateIso };

export const DEFAULT_REPORT_PAGE_SIZE = 100;
export const MAX_REPORT_PAGE_SIZE = 500;
export const MAX_CSV_EXPORT_ROWS = 50000;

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
      { key: 'environment', label: 'Mode' },
      { key: 'amountRupees', label: 'Gross Captured Amount (INR)' },
      { key: 'gatewayFeeRupees', label: 'Gateway Fee Incl. Tax (INR)' },
      { key: 'confirmedRefundRupees', label: 'Confirmed Refunds (INR)' },
      { key: 'pendingRefundRupees', label: 'Pending Refunds (INR)' },
      { key: 'netSettlementRupees', label: 'Estimated Net Proceeds (INR)' },
      { key: 'status', label: 'Payment Status' },
      { key: 'razorpayPaymentId', label: 'Gateway Ref' },
      { key: 'utrNumber', label: 'UTR / Bank Ref' },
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
  admissions: {
    key: 'admissions',
    title: 'Admissions & Conversion Register',
    permission: 'admissions.manage',
    columns: [
      { key: 'applicationNumber', label: 'Application No' },
      { key: 'studentName', label: 'Applicant Name' },
      { key: 'applyingForClass', label: 'Applying Class' },
      { key: 'sessionName', label: 'Academic Session' },
      { key: 'parentName', label: 'Guardian / Parent' },
      { key: 'status', label: 'Application Status' },
      { key: 'admissionNumber', label: 'Converted Adm No' },
      { key: 'submittedAt', label: 'Submitted Date' },
    ],
  },
  promotions: {
    key: 'promotions',
    title: 'Annual Promotion & Lifecycle Register',
    permission: 'promotions.manage',
    columns: [
      { key: 'sourceSession', label: 'From Session' },
      { key: 'targetSession', label: 'To Session' },
      { key: 'admissionNumber', label: 'Admission No' },
      { key: 'studentName', label: 'Student Name' },
      { key: 'fromClass', label: 'From Class' },
      { key: 'decision', label: 'Decision' },
      { key: 'itemStatus', label: 'Execution Status' },
      { key: 'batchStatus', label: 'Batch Status' },
      { key: 'executedAt', label: 'Executed Date' },
    ],
  },
} as const;

export type ReportTypeKey = keyof typeof REPORT_DEFINITIONS;

function formatRupees(paise: unknown): string {
  return (Number(paise || 0) / 100).toFixed(2);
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

interface ReportQuerySpec {
  selectSql: string;
  filterParams: unknown[];
  mapRow: (row: Record<string, unknown>) => Record<string, unknown>;
}

function buildReportQuerySpec(key: ReportTypeKey, schoolId: string, sessionId: string | null): ReportQuerySpec {
  switch (key) {
    case 'enrollment':
      return {
        selectSql: `
          SELECT st.admission_number,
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
          ORDER BY sess.start_date DESC, c.display_order ASC, st.first_name ASC, se.id ASC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => ({
          admissionNumber: r.admission_number,
          studentName: r.student_name,
          sessionName: r.session_name,
          className: r.class_name,
          sectionName: r.section_name,
          rollNumber: r.roll_number || '--',
          status: r.status,
          gender: r.gender,
          enrolledAt: r.enrolled_at,
        }),
      };

    case 'attendance':
      return {
        selectSql: `
          SELECT st.admission_number,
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
          GROUP BY se.id, st.admission_number, st.first_name, st.last_name, sess.name, sess.start_date, c.name, c.display_order, sec.name
          ORDER BY sess.start_date DESC, c.display_order ASC, st.first_name ASC, se.id ASC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => {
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
        },
      };

    case 'results':
      return {
        selectSql: `
          SELECT ex.name AS exam_name,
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
          ORDER BY rc.published_at DESC, c.display_order ASC, st.first_name ASC, rc.id ASC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => {
          const snap = (r.snapshot_json || {}) as {
            totalObtained?: number;
            totalMax?: number;
            percentage?: number;
            resultStatus?: string;
          };
          const pct = Number(snap.percentage ?? 0);
          const status =
            typeof snap.resultStatus === 'string' && snap.resultStatus.trim()
              ? snap.resultStatus.trim()
              : pct >= 33
                ? 'PASS'
                : 'NEEDS IMPROVEMENT';
          return {
            examName: r.exam_name,
            sessionName: r.session_name,
            admissionNumber: r.admission_number,
            studentName: r.student_name,
            className: r.class_name,
            totalObtained: snap.totalObtained ?? 0,
            totalMax: snap.totalMax ?? 0,
            percentage: pct.toFixed(1),
            resultStatus: status,
            publishedAt: r.published_at,
          };
        },
      };

    case 'fees_collection':
      return {
        selectSql: `
          SELECT r.receipt_number,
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
                 fp.environment,
                 fp.amount_paise,
                 fp.gateway_fee_paise,
                 fp.net_settlement_paise,
                 COALESCE((
                   SELECT SUM(rf.amount_paise)
                   FROM public.refunds rf
                   WHERE rf.school_id = fp.school_id AND rf.payment_id = fp.id AND rf.status = 'confirmed'
                 ), 0) AS confirmed_refund_paise,
                 COALESCE((
                   SELECT SUM(rf.amount_paise)
                   FROM public.refunds rf
                   WHERE rf.school_id = fp.school_id AND rf.payment_id = fp.id AND rf.status IN ('requested', 'pending', 'uncertain')
                 ), 0) AS pending_refund_paise,
                 fp.status,
                 fp.provider_payment_id AS razorpay_payment_id,
                 fp.utr_number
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
          ORDER BY fp.collection_date DESC, fp.posted_at DESC, fp.id DESC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => ({
          receiptNumber: r.receipt_number || '--',
          collectionDate: r.collection_date,
          admissionNumber: r.admission_number,
          studentName: r.student_name,
          sessionName: r.session_name || '--',
          method: r.method,
          environment: r.method === 'cash' ? 'counter' : r.environment,
          amountRupees: formatRupees(r.amount_paise),
          gatewayFeeRupees: r.method === 'upi' ? formatRupees(r.gateway_fee_paise) : '0.00',
          confirmedRefundRupees: formatRupees(r.confirmed_refund_paise ?? 0),
          pendingRefundRupees: formatRupees(r.pending_refund_paise ?? 0),
          netSettlementRupees:
            r.method === 'upi'
              ? formatRupees(
                  Number(r.net_settlement_paise ?? Number(r.amount_paise) - Number(r.gateway_fee_paise ?? 0)) -
                    Number(r.confirmed_refund_paise ?? 0)
                )
              : formatRupees(Number(r.amount_paise) - Number(r.confirmed_refund_paise ?? 0)),
          status: r.status,
          razorpayPaymentId: r.razorpay_payment_id || '--',
          utrNumber: r.utr_number || '--',
        }),
      };

    case 'fee_dues':
      return {
        selectSql: `
          SELECT st.admission_number,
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
          ORDER BY sf.due_date ASC, st.first_name ASC, sf.id ASC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => ({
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
        }),
      };

    case 'cash_closing':
      return {
        selectSql: `
          SELECT cc.closing_date::text,
                 cc.system_cash_paise,
                 cc.declared_cash_paise,
                 cc.variance_paise,
                 cc.notes,
                 p.full_name AS closed_by_name
          FROM public.cash_closings cc
          LEFT JOIN public.profiles p ON p.id = cc.closed_by
          WHERE cc.school_id = $1
          ORDER BY cc.closing_date DESC, cc.id DESC
        `,
        filterParams: [schoolId],
        mapRow: (r) => ({
          closingDate: r.closing_date,
          systemCashRupees: formatRupees(r.system_cash_paise),
          declaredCashRupees: formatRupees(r.declared_cash_paise),
          varianceRupees: formatRupees(r.variance_paise),
          notes: r.notes || '--',
          closedByName: r.closed_by_name || '--',
        }),
      };

    case 'fee_matrix':
      return {
        selectSql: `
          SELECT st.admission_number,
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
          GROUP BY st.id, st.admission_number, st.first_name, st.last_name, c.name, c.display_order, sec.name, sess.id, sess.name, sess.start_date
          ORDER BY sess.start_date DESC, COALESCE(c.display_order, 999) ASC, st.first_name ASC, st.admission_number ASC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => ({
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
        }),
      };

    case 'reconciliation':
      return {
        selectSql: `
          SELECT created_at::date::text,
                 issue_type,
                 state,
                 provider_order_id,
                 provider_payment_id,
                 expected_amount_paise,
                 captured_amount_paise,
                 resolution_note
          FROM public.payment_reconciliations
          WHERE school_id = $1
          ORDER BY created_at DESC, id DESC
        `,
        filterParams: [schoolId],
        mapRow: (r) => ({
          createdAt: r.created_at,
          issueType: r.issue_type,
          state: r.state,
          providerOrderId: r.provider_order_id || '--',
          providerPaymentId: r.provider_payment_id,
          expectedRupees: formatRupees(r.expected_amount_paise),
          capturedRupees: formatRupees(r.captured_amount_paise),
          resolutionNote: r.resolution_note || '--',
        }),
      };

    case 'admissions':
      return {
        selectSql: `
          SELECT a.application_number,
                 trim(concat(a.student_first_name, ' ', a.student_last_name)) AS student_name,
                 a.applying_for_class,
                 sess.name AS session_name,
                 a.parent_name,
                 a.status,
                 st.admission_number,
                 a.created_at::date::text AS submitted_at
          FROM public.admissions a
          JOIN public.academic_sessions sess ON sess.id = a.academic_session_id
          LEFT JOIN public.students st ON st.id = a.converted_student_id AND st.school_id = a.school_id
          WHERE a.school_id = $1
            AND ($2::uuid IS NULL OR a.academic_session_id = $2::uuid)
          ORDER BY a.created_at DESC, a.id DESC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => ({
          applicationNumber: r.application_number,
          studentName: r.student_name,
          applyingForClass: r.applying_for_class,
          sessionName: r.session_name,
          parentName: r.parent_name,
          status: r.status,
          admissionNumber: r.admission_number || '--',
          submittedAt: r.submitted_at,
        }),
      };

    case 'promotions':
      return {
        selectSql: `
          SELECT s_from.name AS source_session,
                 s_to.name AS target_session,
                 st.admission_number,
                 trim(concat(st.first_name, ' ', st.last_name)) AS student_name,
                 c_from.name AS from_class,
                 pi.decision,
                 pi.status AS item_status,
                 pb.status AS batch_status,
                 COALESCE(pb.executed_at::date::text, pb.created_at::date::text) AS executed_at
          FROM public.promotion_items pi
          JOIN public.promotion_batches pb ON pb.id = pi.batch_id AND pb.school_id = pi.school_id
          JOIN public.academic_sessions s_from ON s_from.id = pb.source_session_id
          JOIN public.academic_sessions s_to ON s_to.id = pb.target_session_id
          JOIN public.student_enrollments se_from ON se_from.id = pi.source_enrollment_id
          JOIN public.students st ON st.id = se_from.student_id
          JOIN public.class_offerings co_from ON co_from.id = se_from.class_offering_id
          JOIN public.classes c_from ON c_from.id = co_from.class_id
          WHERE pi.school_id = $1
            AND ($2::uuid IS NULL OR pb.source_session_id = $2::uuid OR pb.target_session_id = $2::uuid)
          ORDER BY pb.created_at DESC, st.admission_number ASC, pi.id ASC
        `,
        filterParams: [schoolId, sessionId],
        mapRow: (r) => ({
          sourceSession: r.source_session,
          targetSession: r.target_session,
          admissionNumber: r.admission_number,
          studentName: r.student_name,
          fromClass: r.from_class,
          decision: r.decision,
          itemStatus: r.item_status,
          batchStatus: r.batch_status,
          executedAt: r.executed_at,
        }),
      };
  }
}

export async function generateReport(params: {
  actor: AuthenticatedActor;
  reportType: string;
  academicSessionId?: string;
  page?: number;
  pageSize?: number;
  forExport?: boolean;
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
  const forExport = Boolean(params.forExport);
  const page = forExport ? 1 : Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = forExport
    ? MAX_CSV_EXPORT_ROWS
    : Math.min(MAX_REPORT_PAGE_SIZE, Math.max(10, Math.floor(params.pageSize ?? DEFAULT_REPORT_PAGE_SIZE)));
  const offset = (page - 1) * pageSize;
  const fetchLimit = forExport ? MAX_CSV_EXPORT_ROWS + 1 : pageSize;

  const spec = buildReportQuerySpec(def.key, params.actor.schoolId, sessionId);
  const limitParamIdx = spec.filterParams.length + 1;
  const offsetParamIdx = spec.filterParams.length + 2;

  const [countRes, rowsRes] = await Promise.all([
    dbQuery<{ total_count: string }>(
      `SELECT count(*)::text AS total_count FROM (${spec.selectSql}) _report_cnt`,
      spec.filterParams
    ),
    dbQuery<Record<string, unknown>>(
      `SELECT * FROM (${spec.selectSql}) _report_rows LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
      [...spec.filterParams, fetchLimit, offset]
    ),
  ]);

  const totalCount = Number(countRes.rows[0]?.total_count ?? 0);
  const rawRows = forExport && rowsRes.rows.length > MAX_CSV_EXPORT_ROWS
    ? rowsRes.rows.slice(0, MAX_CSV_EXPORT_ROWS)
    : rowsRes.rows;
  const truncated = forExport ? totalCount > MAX_CSV_EXPORT_ROWS : totalCount > offset + rawRows.length;
  const rows = rawRows.map((row) => spec.mapRow(row));
  const totalPages = forExport ? 1 : Math.max(1, Math.ceil(totalCount / pageSize));

  return {
    reportType: def.key,
    title: def.title,
    generatedAt: new Date().toISOString(),
    schoolDate: getSchoolLocalDateIso(),
    columns: def.columns,
    rows,
    pagination: {
      page,
      pageSize,
      totalCount,
      totalPages,
      returnedCount: rows.length,
      truncated,
      exportCap: MAX_CSV_EXPORT_ROWS,
      isCompleteExport: forExport && !truncated,
    },
  };
}
