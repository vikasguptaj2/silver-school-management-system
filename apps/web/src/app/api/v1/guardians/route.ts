import { NextRequest } from 'next/server';
import { ERROR_CODES, guardianInviteSchema, isAdminPortalRole } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows, withRlsTransaction } from '@/server/db/pool';
import { inviteAndLinkGuardian, listGuardiansForAdmin } from '@/server/modules/students/students.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    if (isAdminPortalRole(actor.activeRole)) {
      const sp = req.nextUrl.searchParams;
      const rows = await listGuardiansForAdmin(actor, {
        search: sp.get('search') || undefined,
        status: sp.get('status') || undefined,
        academicSessionId: sp.get('academicSessionId') || undefined,
      });
      return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId);
    }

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
                  se.status AS current_enrollment_status,
                  c.name AS class_name, sec.name AS section_name, se.roll_number,
                  COALESCE(
                    (
                      SELECT json_agg(
                        json_build_object(
                          'id', se2.id,
                          'academicSessionId', se2.academic_session_id,
                          'sessionName', sess2.name,
                          'sessionStatus', sess2.status,
                          'isDefault', sess2.is_default,
                          'sectionId', se2.section_id,
                          'classOfferingId', se2.class_offering_id,
                          'className', c2.name,
                          'sectionName', sec2.name,
                          'rollNumber', se2.roll_number,
                          'status', se2.status
                        )
                        ORDER BY sess2.start_date DESC
                      )
                      FROM public.student_enrollments se2
                      JOIN public.academic_sessions sess2 ON sess2.id = se2.academic_session_id
                      LEFT JOIN public.class_offerings co2 ON co2.id = se2.class_offering_id
                      LEFT JOIN public.classes c2 ON c2.id = co2.class_id
                      LEFT JOIN public.sections sec2 ON sec2.id = se2.section_id
                      WHERE se2.student_id = st.id
                        AND se2.school_id = st.school_id
                    ),
                    '[]'::json
                  ) AS enrollments
           FROM public.student_guardians sg
           JOIN public.students st ON st.id = sg.student_id
           LEFT JOIN LATERAL (
             SELECT se.id, se.academic_session_id, se.section_id, se.class_offering_id, se.roll_number, se.status, sess.name AS session_name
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
    return jsonOk(camelizeRow(link as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'guardians.invite' });
  }
}
