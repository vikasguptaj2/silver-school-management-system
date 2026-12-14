import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { hasTeacherTaskScope, requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows, dbQuery } from '@/server/db/pool';
import { getExamSubjectMarksRoster } from '@/server/modules/results/results.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    if (actor.activeRole === 'student' || actor.activeRole === 'guardian') {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Exam marks entry roster is restricted to faculty and exam administrators.',
        httpStatus: 403,
      });
    }

    const examSubjectId = req.nextUrl.searchParams.get('examSubjectId');
    if (examSubjectId) {
      const sectionId = req.nextUrl.searchParams.get('sectionId') || undefined;
      const data = await getExamSubjectMarksRoster({ actor, examSubjectId, sectionId });
      return jsonOk(
        {
          examSubject: camelizeRow(data.examSubject as Record<string, unknown>),
          roster: camelizeRows(data.roster as Record<string, unknown>[]).map((r) => ({
            ...r,
            marksObtained: r.marksObtained !== null && r.marksObtained !== undefined ? Number(r.marksObtained) : null,
          })),
        },
        requestId
      );
    }

    const examId = req.nextUrl.searchParams.get('examId');
    if (!examId) {
      return jsonOk([], requestId);
    }

    const values: unknown[] = [actor.schoolId, examId];
    let teacherFilter = '';
    if (actor.activeRole === 'teacher') {
      if (!hasTeacherTaskScope(actor, 'marks')) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Teacher marks entry permission required.',
          httpStatus: 403,
        });
      }
      if (!actor.teacherId) return jsonOk([], requestId);
      values.push(actor.teacherId);
      teacherFilter = `AND EXISTS (
        SELECT 1 FROM public.teacher_allocations ta
        WHERE ta.school_id = es.school_id
          AND ta.academic_session_id = ex.academic_session_id
          AND ta.class_offering_id = es.class_offering_id
          AND (ta.subject_id = es.subject_id OR ta.assignment_type = 'class_teacher')
          AND ta.teacher_id = $3
          AND ta.status = 'active'
      )`;
    }

    const res = await dbQuery(
      `SELECT es.id, es.exam_id, ex.is_published, ex.status AS exam_status,
              es.class_offering_id, co.class_id, c.name AS class_name,
              es.subject_id, sub.name AS subject_name, sub.code AS subject_code,
              es.max_marks, es.pass_marks, es.exam_date::text
       FROM public.exam_subjects es
       JOIN public.exams ex ON ex.id = es.exam_id
       JOIN public.class_offerings co ON co.id = es.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.subjects sub ON sub.id = es.subject_id
       WHERE es.school_id = $1 AND es.exam_id = $2 ${teacherFilter}
       ORDER BY c.display_order ASC, sub.name ASC`,
      values
    );

    return jsonOk(
      camelizeRows(res.rows).map((r) => ({
        ...r,
        class: { id: r.classId, name: r.className },
        subject: { id: r.subjectId, name: r.subjectName, code: r.subjectCode },
      })),
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'results.subjects.list' });
  }
}
