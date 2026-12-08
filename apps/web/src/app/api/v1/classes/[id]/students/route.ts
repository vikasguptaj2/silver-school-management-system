import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const sp = req.nextUrl.searchParams;
    const academicSessionId = sp.get('academicSessionId') || undefined;
    const offeringId = sp.get('offeringId') || sp.get('classOfferingId') || undefined;

    const conditions = [
      'se.school_id = $1',
      '(co.class_id = $2 OR co.id = $2)',
      academicSessionId ? 'se.academic_session_id = $3' : 'sess.is_default = true',
    ];
    const params: unknown[] = academicSessionId ? [actor.schoolId, id, academicSessionId] : [actor.schoolId, id];
    if (offeringId) {
      conditions.push(`se.class_offering_id = $${params.length + 1}`);
      params.push(offeringId);
    }

    const res = await dbQuery(
      `SELECT st.id, st.admission_number, st.first_name, st.last_name, st.contact_phone, st.emergency_contact,
              se.id AS enrollment_id, se.roll_number, se.status, se.class_offering_id, sec.name AS section_name,
              (
                SELECT g.full_name
                FROM public.student_guardians sg
                JOIN public.guardians g ON g.id = sg.guardian_id
                WHERE sg.school_id = st.school_id AND sg.student_id = st.id AND sg.verification_status = 'verified'
                ORDER BY sg.is_primary DESC, sg.created_at ASC
                LIMIT 1
              ) AS father_name
       FROM public.student_enrollments se
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.sections sec ON sec.id = se.section_id
       JOIN public.students st ON st.id = se.student_id
       WHERE ${conditions.join(' AND ')}
         AND se.status IN ('active', 'prepared', 'completed', 'retained', 'graduated')
       ORDER BY sec.name ASC, se.roll_number ASC NULLS LAST, st.first_name ASC`,
      params
    );
    return jsonOk(camelizeRows(res.rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.students' });
  }
}
