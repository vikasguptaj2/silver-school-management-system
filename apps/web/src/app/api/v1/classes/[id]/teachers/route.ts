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
    const sp = req.nextUrl.searchParams;
    const academicSessionId = sp.get('academicSessionId') || undefined;
    const offeringId = sp.get('offeringId') || sp.get('classOfferingId') || undefined;

    const conditions = [
      'ta.school_id = $1',
      '(co.class_id = $2 OR co.id = $2)',
      academicSessionId ? 'ta.academic_session_id = $3' : 'sess.is_default = true',
      "ta.status = 'active'",
    ];
    const params: unknown[] = academicSessionId ? [actor.schoolId, id, academicSessionId] : [actor.schoolId, id];
    if (offeringId) {
      conditions.push(`ta.class_offering_id = $${params.length + 1}`);
      params.push(offeringId);
    }

    const res = await dbQuery<{
      id: string;
      teacher_id: string;
      employee_code: string;
      first_name: string;
      last_name: string;
      specialization: string;
      subject_id: string | null;
      subject_name: string | null;
      subject_code: string | null;
      section_id: string;
      section_name: string;
      academic_session_id: string;
      session_name: string;
      assignment_type: string;
    }>(
      `SELECT ta.id, ta.teacher_id, t.employee_code, t.first_name, t.last_name, t.specialization,
              ta.subject_id, sub.name AS subject_name, sub.code AS subject_code,
              ta.section_id, sec.name AS section_name,
              ta.academic_session_id, sess.name AS session_name, ta.assignment_type
       FROM public.teacher_allocations ta
       JOIN public.teachers t ON t.id = ta.teacher_id
       JOIN public.academic_sessions sess ON sess.id = ta.academic_session_id
       JOIN public.class_offerings co ON co.id = ta.class_offering_id
       JOIN public.sections sec ON sec.id = ta.section_id
       LEFT JOIN public.subjects sub ON sub.id = ta.subject_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY sec.name ASC, t.first_name ASC`,
      params
    );

    const formatted = res.rows.map((row) => ({
      id: row.id,
      teacherId: row.teacher_id,
      employeeCode: row.employee_code,
      firstName: row.first_name,
      lastName: row.last_name,
      subjectName: row.subject_name,
      sectionId: row.section_id,
      sectionName: row.section_name,
      assignmentType: row.assignment_type,
      teacher: {
        id: row.teacher_id,
        firstName: row.first_name,
        lastName: row.last_name,
        employeeCode: row.employee_code,
        specialization: row.specialization,
      },
      subject: row.subject_id ? { id: row.subject_id, name: row.subject_name, code: row.subject_code } : null,
      academicSession: { id: row.academic_session_id, name: row.session_name },
    }));
    return jsonOk(formatted, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.teachers' });
  }
}
