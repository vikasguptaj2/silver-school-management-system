import { NextRequest } from 'next/server';
import { cleanMonthName, paiseToRupees, parseAcademicSession } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { normalizePeriodKeyForSession } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requirePermission(actor, 'finance.read');

    const sp = req.nextUrl.searchParams;
    const page = Math.max(1, Number(sp.get('page') || 1));
    const limit = Math.min(100, Math.max(1, Number(sp.get('limit') || 25)));
    const offset = (page - 1) * limit;
    const status = sp.get('status') || undefined;
    const search = sp.get('search')?.trim() || undefined;
    const academicSessionId = sp.get('academicSessionId') || undefined;
    const month = sp.get('month')?.trim() || undefined;
    const classOfferingId = sp.get('classOfferingId') || undefined;
    const classId = sp.get('classId') || undefined;
    const sectionId = sp.get('sectionId') || undefined;
    const feeCategoryId = sp.get('feeCategoryId') || undefined;

    const sessRes = await dbQuery<{ id: string; name: string }>(
      academicSessionId
        ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`
        : `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
      academicSessionId ? [actor.schoolId, academicSessionId] : [actor.schoolId]
    );
    const targetSession = sessRes.rows[0];
    const resolvedSessionName = targetSession?.name || parseAcademicSession().sessionName;

    const conditions = ['sf.school_id = $1'];
    const values: unknown[] = [actor.schoolId];
    let idx = 2;

    if (academicSessionId) {
      conditions.push(`sf.academic_session_id = $${idx++}`);
      values.push(academicSessionId);
    } else {
      conditions.push(`sess.is_default = true`);
    }

    if (month && month.toLowerCase() !== 'all') {
      const clean = cleanMonthName(month);
      const norm = normalizePeriodKeyForSession(resolvedSessionName, month);
      conditions.push(`(upper(sf.period_key) = upper($${idx}) OR sf.month_label ILIKE $${idx + 1})`);
      values.push(norm.periodKey, `%${clean || month}%`);
      idx += 2;
    }

    if (status && status !== 'all') {
      if (status === 'due' || status === 'outstanding') {
        conditions.push(`sf.status IN ('due', 'partial')`);
      } else {
        conditions.push(`sf.status = $${idx++}`);
        values.push(status);
      }
    }
    if (classOfferingId) {
      conditions.push(`se.class_offering_id = $${idx++}`);
      values.push(classOfferingId);
    } else if (classId) {
      conditions.push(`co.class_id = $${idx++}`);
      values.push(classId);
    }
    if (sectionId) {
      conditions.push(`se.section_id = $${idx++}`);
      values.push(sectionId);
    }
    if (feeCategoryId) {
      conditions.push(`sf.fee_category_id = $${idx++}`);
      values.push(feeCategoryId);
    }
    if (search) {
      // Server-side SQL search preserves pagination accuracy
      conditions.push(`(st.admission_number ILIKE $${idx} OR st.first_name ILIKE $${idx} OR st.last_name ILIKE $${idx})`);
      values.push(`%${search}%`);
      idx++;
    }

    const whereSql = conditions.join(' AND ');
    const countRes = await dbQuery<{ total: string }>(
      `SELECT count(*)::text AS total
       FROM public.student_fees sf
       JOIN public.academic_sessions sess ON sess.id = sf.academic_session_id
       JOIN public.students st ON st.id = sf.student_id
       JOIN public.student_enrollments se ON se.id = sf.enrollment_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       WHERE ${whereSql}`,
      values
    );

    const rowsRes = await dbQuery(
      `SELECT sf.id, sf.student_id, st.admission_number, (st.first_name || ' ' || st.last_name) AS student_name,
              c.id AS class_id, c.name AS class_name, sec.name AS section_name,
              sf.period_key, sf.month_label, sf.description_snapshot,
              sf.amount_paise::text, sf.discount_paise::text, sf.paid_paise::text, sf.reserved_paise::text,
              sf.status, sf.due_date::text, sess.name AS session_name, fc.name AS category_name,
              (SELECT r.receipt_number
               FROM public.payment_allocations pa
               JOIN public.fee_payments fp ON fp.id = pa.payment_id
               LEFT JOIN public.receipts r ON r.payment_id = fp.id
               WHERE pa.student_fee_id = sf.id AND pa.is_reversal = false
               ORDER BY pa.posted_at DESC LIMIT 1) AS receipt_number,
              (SELECT fp.id
               FROM public.payment_allocations pa
               JOIN public.fee_payments fp ON fp.id = pa.payment_id
               WHERE pa.student_fee_id = sf.id AND pa.is_reversal = false AND fp.status = 'posted'
               ORDER BY pa.posted_at DESC LIMIT 1) AS latest_payment_id,
              (SELECT fp.method
               FROM public.payment_allocations pa
               JOIN public.fee_payments fp ON fp.id = pa.payment_id
               WHERE pa.student_fee_id = sf.id AND pa.is_reversal = false
               ORDER BY pa.posted_at DESC LIMIT 1) AS payment_mode,
              (SELECT fp.collection_date::text
               FROM public.payment_allocations pa
               JOIN public.fee_payments fp ON fp.id = pa.payment_id
               WHERE pa.student_fee_id = sf.id AND pa.is_reversal = false
               ORDER BY pa.posted_at DESC LIMIT 1) AS payment_date
       FROM public.student_fees sf
       JOIN public.academic_sessions sess ON sess.id = sf.academic_session_id
       JOIN public.students st ON st.id = sf.student_id
       JOIN public.student_enrollments se ON se.id = sf.enrollment_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       JOIN public.fee_categories fc ON fc.id = sf.fee_category_id
       WHERE ${whereSql}
       ORDER BY sf.due_date DESC, st.first_name ASC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...values, limit, offset]
    );

    const total = Number(countRes.rows[0]?.total ?? 0);
    const items = camelizeRows(rowsRes.rows as Record<string, unknown>[]).map((r) => {
      const amountPaise = Number(r.amountPaise);
      const discountPaise = Number(r.discountPaise);
      const paidPaise = Number(r.paidPaise);
      const netDuePaise = Math.max(0, amountPaise - discountPaise);
      const balancePaise = Math.max(0, netDuePaise - paidPaise);
      return {
        ...r,
        amountPaise,
        discountPaise,
        paidPaise,
        reservedPaise: Number(r.reservedPaise),
        netDuePaise,
        balancePaise,
        requiredFee: paiseToRupees(netDuePaise),
        balanceRupees: paiseToRupees(balancePaise),
        className: `${r.className} - ${r.sectionName}`,
      };
    });

    return jsonOk(items, requestId, {
      extra: { meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } },
    });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.list' });
  }
}
