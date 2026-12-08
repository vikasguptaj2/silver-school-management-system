import { NextRequest } from 'next/server';
import { guardianInviteSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows, withRlsTransaction } from '@/server/db/pool';
import { inviteAndLinkGuardian } from '@/server/modules/students/students.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';
import { ERROR_CODES } from '@sdicusasa/shared';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    if (actor.activeRole !== 'guardian' || !actor.guardianId) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Guardian profile required.',
        httpStatus: 403,
      });
    }

    const rows = await withRlsTransaction(
      { userId: actor.userId, role: 'authenticated' },
      async (client) => {
        const res = await client.query(
          `SELECT st.id AS student_id, st.admission_number, st.first_name, st.last_name,
                  sg.relationship, sg.access_scope,
                  se.id AS current_enrollment_id, se.academic_session_id,
                  se.section_id AS current_section_id, se.session_name,
                  c.name AS class_name, sec.name AS section_name, se.roll_number
           FROM public.student_guardians sg
           JOIN public.students st ON st.id = sg.student_id
           LEFT JOIN LATERAL (
             SELECT se.id, se.academic_session_id, se.section_id, se.class_offering_id, se.roll_number, sess.name AS session_name
             FROM public.student_enrollments se
             JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
             WHERE se.student_id = st.id AND se.school_id = st.school_id
             ORDER BY (sess.is_default = true) DESC, (se.status = 'active') DESC, sess.start_date DESC
             LIMIT 1
           ) se ON true
           LEFT JOIN public.class_offerings co ON co.id = se.class_offering_id
           LEFT JOIN public.classes c ON c.id = co.class_id
           LEFT JOIN public.sections sec ON sec.id = se.section_id
           WHERE sg.school_id = $1
             AND sg.guardian_id = $2
             AND sg.verification_status = 'verified'
             AND sg.revoked_at IS NULL
             AND (sg.valid_to IS NULL OR sg.valid_to > now())
           ORDER BY sg.is_primary DESC, st.first_name ASC`,
          [actor.schoolId, actor.guardianId]
        );
        return res.rows;
      }
    );

    return jsonOk(camelizeRows(rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'guardians.children' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = guardianInviteSchema.parse(await req.json().catch(() => null));
    const link = await inviteAndLinkGuardian({ actor, ...body, requestId });
    return jsonOk(link, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'guardians.invite' });
  }
}
