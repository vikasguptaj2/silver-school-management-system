import { NextRequest } from 'next/server';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requirePermission(actor, 'academics.manage');
    const { id } = await context.params;
    const res = await dbQuery(
      `SELECT ta.id, ta.teacher_id, t.employee_code, t.first_name, t.last_name, sub.name AS subject_name
       FROM public.teacher_allocations ta
       JOIN public.teachers t ON t.id = ta.teacher_id
       JOIN public.academic_sessions sess ON sess.id = ta.academic_session_id
       JOIN public.class_offerings co ON co.id = ta.class_offering_id
       LEFT JOIN public.subjects sub ON sub.id = ta.subject_id
       WHERE ta.school_id = $1 AND co.class_id = $2 AND sess.is_default = true AND ta.status = 'active'`,
      [actor.schoolId, id]
    );
    return jsonOk(camelizeRows(res.rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.teachers' });
  }
}
