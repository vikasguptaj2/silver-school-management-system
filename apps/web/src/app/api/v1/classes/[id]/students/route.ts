import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { hasAnyPermission, hasTeacherTaskScope, requireActor } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const canSchoolWide = hasAnyPermission(actor, ['students.read', 'academics.manage']);
    const isScopedTeacher =
      actor.activeRole === 'teacher' && Boolean(actor.teacherId) && hasTeacherTaskScope(actor, 'roster');
    if (!canSchoolWide && !isScopedTeacher) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'You do not have permission to view class student rosters.',
        httpStatus: 403,
      });
    }

    const { id } = await context.params;
    const sp = req.nextUrl.searchParams;
    const academicSessionId = sp.get('academicSessionId') || undefined;
    const offeringId = sp.get('offeringId') || sp.get('classOfferingId') || undefined;

    if (!canSchoolWide && isScopedTeacher && actor.teacherId) {
      const allocCheck = await dbQuery<{ id: string }>(
        `SELECT ta.id
         FROM public.teacher_allocations ta
         JOIN public.class_offerings co ON co.id = ta.class_offering_id AND co.school_id = ta.school_id
         JOIN public.academic_sessions sess ON sess.id = ta.academic_session_id AND sess.school_id = ta.school_id
         WHERE ta.school_id = $1
           AND ta.teacher_id = $2
           AND ta.status = 'active'
           AND (co.class_id = $3 OR co.id = $3)
           AND ${academicSessionId ? 'ta.academic_session_id = $4' : 'sess.is_default = true'}
         LIMIT 1`,
        academicSessionId ? [actor.schoolId, actor.teacherId, id, academicSessionId] : [actor.schoolId, actor.teacherId, id]
      );
      if (allocCheck.rowCount === 0) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'You are not assigned to any section of this class for the selected academic session.',
          httpStatus: 403,
        });
      }
    }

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
    if (!canSchoolWide && isScopedTeacher && actor.teacherId) {
      conditions.push(`EXISTS (
        SELECT 1 FROM public.teacher_allocations ta
        WHERE ta.school_id = se.school_id
          AND ta.teacher_id = $${params.length + 1}
          AND ta.academic_session_id = se.academic_session_id
          AND ta.section_id = se.section_id
          AND ta.status = 'active'
      )`);
      params.push(actor.teacherId);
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
