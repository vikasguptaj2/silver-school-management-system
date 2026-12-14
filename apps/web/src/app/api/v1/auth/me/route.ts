import { NextRequest } from 'next/server';
import { serializeActorForClient } from '@/server/auth/auth.service';
import { requireActor } from '@/server/auth/guards';
import { dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false, allowMustChangePassword: true });
    const serialized = serializeActorForClient(actor);

    if (actor.mustChangePassword) {
      return jsonOk(
        {
          user: serialized,
          profile: {
            fullName: actor.fullName,
            email: actor.email,
          },
        },
        requestId
      );
    }

    let extraProfile: Record<string, unknown> = {};
    if (actor.activeRole === 'teacher' && actor.teacherId) {
      const [tRes, allocRes] = await Promise.all([
        dbQuery<{
          id: string;
          employee_code: string;
          first_name: string;
          last_name: string;
          specialization: string;
        }>(
          `SELECT id, employee_code, first_name, last_name, specialization
           FROM public.teachers WHERE id = $1 AND school_id = $2 LIMIT 1`,
          [actor.teacherId, actor.schoolId]
        ),
        dbQuery<{
          id: string;
          academic_session_id: string;
          session_name: string;
          class_offering_id: string;
          class_id: string;
          class_name: string;
          stream_name: string | null;
          section_id: string;
          section_name: string;
          room_number: string | null;
          subject_id: string | null;
          subject_name: string | null;
          subject_code: string | null;
          assignment_type: string;
        }>(
          `SELECT ta.id, ta.academic_session_id, sess.name AS session_name,
                  ta.class_offering_id, co.class_id, c.name AS class_name, st.name AS stream_name,
                  ta.section_id, sec.name AS section_name, sec.room_number,
                  ta.subject_id, sub.name AS subject_name, sub.code AS subject_code,
                  ta.assignment_type
           FROM public.teacher_allocations ta
           JOIN public.academic_sessions sess ON sess.id = ta.academic_session_id
           JOIN public.class_offerings co ON co.id = ta.class_offering_id
           JOIN public.classes c ON c.id = co.class_id
           LEFT JOIN public.streams st ON st.id = co.stream_id
           JOIN public.sections sec ON sec.id = ta.section_id
           LEFT JOIN public.subjects sub ON sub.id = ta.subject_id
           WHERE ta.school_id = $1 AND ta.teacher_id = $2 AND ta.status = 'active'
           ORDER BY (sess.is_default = true) DESC, (sess.status = 'active') DESC, sess.start_date DESC, c.display_order ASC, sec.name ASC`,
          [actor.schoolId, actor.teacherId]
        ),
      ]);

      const t = tRes.rows[0];
      if (t) {
        extraProfile = {
          id: t.id,
          firstName: t.first_name,
          lastName: t.last_name,
          employeeCode: t.employee_code,
          specialization: t.specialization,
          allocations: allocRes.rows.map((a) => ({
            id: a.id,
            academicSessionId: a.academic_session_id,
            classOfferingId: a.class_offering_id,
            classId: a.class_id,
            sectionId: a.section_id,
            sectionName: a.section_name,
            roomNumber: a.room_number,
            subjectId: a.subject_id,
            assignmentType: a.assignment_type,
            academicSession: { id: a.academic_session_id, name: a.session_name },
            class: { id: a.class_id, name: `${a.class_name} (${a.section_name})`, stream: a.stream_name || 'General' },
            subject: a.subject_id ? { id: a.subject_id, name: a.subject_name, code: a.subject_code } : null,
          })),
        };
      }
    }

    return jsonOk(
      {
        user: serialized,
        profile: {
          fullName: actor.fullName,
          email: actor.email,
          studentId: actor.studentId,
          teacherId: actor.teacherId,
          guardianId: actor.guardianId,
          ...extraProfile,
        },
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'auth.me' });
  }
}
