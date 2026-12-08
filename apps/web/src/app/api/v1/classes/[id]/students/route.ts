import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const res = await dbQuery(
      `SELECT st.id, st.admission_number, st.first_name, st.last_name, se.roll_number, se.status
       FROM public.student_enrollments se
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.students st ON st.id = se.student_id
       WHERE se.school_id = $1 AND co.class_id = $2 AND sess.is_default = true AND se.status IN ('active', 'prepared')
       ORDER BY se.roll_number ASC NULLS LAST, st.first_name ASC`,
      [actor.schoolId, id]
    );
    return jsonOk(camelizeRows(res.rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.students' });
  }
}
