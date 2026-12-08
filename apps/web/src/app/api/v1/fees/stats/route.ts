import { NextRequest } from 'next/server';
import { paiseToRupees } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requirePermission(actor, 'finance.read');

    const sessRes = await dbQuery<{ id: string; name: string }>(
      `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
      [actor.schoolId]
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      return jsonOk(
        {
          academicSessionName: '',
          expectedCollection: 0,
          totalPaid: 0,
          totalDue: 0,
          collectionRate: 0,
          paidCount: 0,
          dueCount: 0,
          expectedPaise: 0,
          paidPaise: 0,
          duePaise: 0,
        },
        requestId
      );
    }

    const aggRes = await dbQuery<{
      expected_paise: string;
      paid_paise: string;
      paid_count: string;
      due_count: string;
    }>(
      `SELECT
         COALESCE(SUM(amount_paise - discount_paise), 0)::text AS expected_paise,
         COALESCE(SUM(paid_paise), 0)::text AS paid_paise,
         COUNT(*) FILTER (WHERE status = 'paid')::text AS paid_count,
         COUNT(DISTINCT student_id) FILTER (WHERE (amount_paise - discount_paise - paid_paise) > 0 AND status IN ('due', 'partial'))::text AS due_count
       FROM public.student_fees
       WHERE school_id = $1 AND academic_session_id = $2`,
      [actor.schoolId, sess.id]
    );

    const row = aggRes.rows[0]!;
    const expectedPaise = Number(row.expected_paise);
    const paidPaise = Number(row.paid_paise);
    const duePaise = Math.max(0, expectedPaise - paidPaise);
    const collectionRate = expectedPaise > 0 ? Math.round((paidPaise / expectedPaise) * 100) : 0;

    return jsonOk(
      {
        academicSessionName: sess.name,
        expectedCollection: paiseToRupees(expectedPaise),
        totalPaid: paiseToRupees(paidPaise),
        totalDue: paiseToRupees(duePaise),
        collectionRate,
        paidCount: Number(row.paid_count),
        dueCount: Number(row.due_count),
        expectedPaise,
        paidPaise,
        duePaise,
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.stats' });
  }
}
