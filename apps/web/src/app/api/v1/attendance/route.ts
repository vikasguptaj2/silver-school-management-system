import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ERROR_CODES } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { bulkMarkSectionAttendance, getSectionAttendanceRoster } from '@/server/modules/attendance/attendance.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const bulkSchema = z.object({
  academicSessionId: z.string().uuid(),
  sectionId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  correctionReason: z.string().trim().max(500).optional(),
  records: z.array(z.object({
    enrollmentId: z.string().uuid().optional(),
    studentId: z.string().uuid().optional(),
    status: z.enum(['present', 'absent', 'late', 'leave', 'half_day']),
    remarks: z.string().trim().max(255).optional(),
  })).min(1).max(200),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const academicSessionId = sp.get('academicSessionId');
    const sectionId = sp.get('sectionId');
    const classId = sp.get('classId');
    const date = sp.get('date') || new Date().toISOString().slice(0, 10);

    if (academicSessionId && sectionId) {
      const roster = await getSectionAttendanceRoster({ actor, academicSessionId, sectionId, date });
      return jsonOk(camelizeRows(roster), requestId);
    }

    // Scoped admin date monitor
    requirePermission(actor, 'attendance.read');
    const values: unknown[] = [actor.schoolId, date];
    let filterSql = '';
    if (classId) {
      values.push(classId);
      filterSql += ` AND co.class_id = $${values.length}`;
    }
    if (academicSessionId) {
      values.push(academicSessionId);
      filterSql += ` AND se.academic_session_id = $${values.length}`;
    }

    const res = await dbQuery(
      `SELECT a.id, a.attendance_date::text AS date, a.status, a.remarks, a.is_locked,
              a.enrollment_id, se.academic_session_id, se.section_id,
              st.id AS student_id, st.first_name, st.last_name, st.admission_number,
              c.name AS class_name, sec.name AS section_name
       FROM public.attendance a
       JOIN public.student_enrollments se ON se.id = a.enrollment_id
       JOIN public.students st ON st.id = se.student_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       WHERE a.school_id = $1 AND a.attendance_date = $2::date${filterSql}
       ORDER BY c.display_order ASC, st.first_name ASC`,
      values
    );

    const formatted = camelizeRows(res.rows).map((r) => ({
      ...r,
      student: {
        id: r.studentId,
        firstName: r.firstName,
        lastName: r.lastName,
        admissionNumber: r.admissionNumber,
        class: { name: `${r.className} - ${r.sectionName}` },
      },
    }));

    return jsonOk(formatted, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'attendance.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = bulkSchema.parse(await req.json().catch(() => null));

    let sectionId = body.sectionId;
    if (!sectionId && body.classId) {
      const sec = await dbQuery<{ id: string }>(
        `SELECT sec.id FROM public.sections sec
         JOIN public.class_offerings co ON co.id = sec.class_offering_id
         WHERE co.school_id = $1 AND co.academic_session_id = $2 AND co.class_id = $3
         ORDER BY sec.name ASC LIMIT 1`,
        [actor.schoolId, body.academicSessionId, body.classId]
      );
      sectionId = sec.rows[0]?.id;
    }

    if (!sectionId) {
      throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: 'sectionId is required.', httpStatus: 400 });
    }

    const resolvedRecords: { enrollmentId: string; status: 'present' | 'absent' | 'late' | 'leave' | 'half_day'; remarks?: string }[] = [];
    for (const r of body.records) {
      let enrId = r.enrollmentId;
      if (!enrId && r.studentId) {
        const er = await dbQuery<{ id: string }>(
          `SELECT id FROM public.student_enrollments
           WHERE school_id = $1 AND academic_session_id = $2 AND student_id = $3 LIMIT 1`,
          [actor.schoolId, body.academicSessionId, r.studentId]
        );
        enrId = er.rows[0]?.id;
      }
      if (!enrId) {
        throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: 'Invalid student enrollment reference.', httpStatus: 400 });
      }
      resolvedRecords.push({ enrollmentId: enrId, status: r.status, remarks: r.remarks });
    }

    const saved = await bulkMarkSectionAttendance({
      actor,
      academicSessionId: body.academicSessionId,
      sectionId,
      date: body.date,
      correctionReason: body.correctionReason,
      records: resolvedRecords,
      requestId,
    });
    return jsonOk(saved, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'attendance.bulk_mark' });
  }
}
