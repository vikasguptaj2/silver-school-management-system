import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { assertStudentAcademicAccess, assertTeacherSectionScope, hasPermission, requirePermission } from '../../authorization';
import { dbQuery, withRlsTransaction, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';

export async function getSectionAttendanceRoster(params: {
  actor: AuthenticatedActor;
  academicSessionId: string;
  sectionId: string;
  date: string;
}) {
  await assertTeacherSectionScope(params.actor, params.academicSessionId, params.sectionId, 'attendance_read');

  const sessRes = await dbQuery<{ status: string }>(
    `SELECT status FROM public.academic_sessions WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.academicSessionId, params.actor.schoolId]
  );
  const sessStatus = sessRes.rows[0]?.status;
  const cohortStatuses =
    sessStatus === 'archived' || sessStatus === 'closing'
      ? ['active', 'completed', 'retained', 'graduated']
      : ['active', 'prepared'];

  const res = await dbQuery(
    `SELECT se.id AS enrollment_id, se.student_id, st.admission_number, st.first_name, st.last_name,
            se.roll_number, att.id AS attendance_id, att.status, att.remarks, att.is_locked
     FROM public.student_enrollments se
     JOIN public.students st ON st.id = se.student_id
     LEFT JOIN public.attendance att
       ON att.enrollment_id = se.id
      AND att.school_id = se.school_id
      AND att.attendance_date = $4::date
     WHERE se.school_id = $1
       AND se.academic_session_id = $2
       AND se.section_id = $3
       AND se.status = ANY($5::text[])
     ORDER BY se.roll_number ASC NULLS LAST, st.first_name ASC`,
    [params.actor.schoolId, params.academicSessionId, params.sectionId, params.date, cohortStatuses]
  );

  return res.rows.map((r) => ({
    ...r,
    status: r.status ?? 'unmarked',
  }));
}

export async function bulkMarkSectionAttendance(params: {
  actor: AuthenticatedActor;
  academicSessionId: string;
  sectionId: string;
  date: string;
  records: { enrollmentId: string; status: 'present' | 'absent' | 'late' | 'leave' | 'half_day'; remarks?: string }[];
  correctionReason?: string;
  requestId: string;
}) {
  await assertTeacherSectionScope(params.actor, params.academicSessionId, params.sectionId, 'attendance');

  if (params.records.length === 0) {
    throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: 'Attendance records cannot be empty.', httpStatus: 422 });
  }

  return withTransaction(async (client) => {
    const sessRes = await client.query<{ status: string; start_date: string; end_date: string }>(
      `SELECT status, start_date::text, end_date::text
       FROM public.academic_sessions
       WHERE id = $1 AND school_id = $2
       LIMIT 1`,
      [params.academicSessionId, params.actor.schoolId]
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Academic session not found.', httpStatus: 404 });
    }
    if (sess.status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Archived academic session attendance cannot be edited directly.',
        httpStatus: 409,
      });
    }
    if (sess.status === 'draft') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Cannot mark attendance for an unactivated draft academic session.',
        httpStatus: 409,
      });
    }
    if (params.date < sess.start_date || params.date > sess.end_date) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Attendance date ${params.date} is outside session dates (${sess.start_date} to ${sess.end_date}).`,
        httpStatus: 422,
      });
    }

    const holidayRes = await client.query<{ name: string }>(
      `SELECT name
       FROM public.holidays
       WHERE school_id = $1
         AND academic_session_id = $2
         AND is_restricted = false
         AND $3::date BETWEEN start_date AND COALESCE(end_date, start_date)
       LIMIT 1`,
      [params.actor.schoolId, params.academicSessionId, params.date]
    );
    if (holidayRes.rows[0]) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: `Cannot mark attendance on declared school holiday (${holidayRes.rows[0].name}).`,
        httpStatus: 422,
      });
    }

    // Verify all enrollmentIds actually belong to the scoped active section + session
    const enrollmentIds = params.records.map((r) => r.enrollmentId);
    const validRes = await client.query<{ id: string }>(
      `SELECT id FROM public.student_enrollments
       WHERE school_id = $1
         AND academic_session_id = $2
         AND section_id = $3
         AND status IN ('active', 'prepared', 'completed', 'retained')
         AND id = ANY($4::uuid[])`,
      [params.actor.schoolId, params.academicSessionId, params.sectionId, enrollmentIds]
    );
    const validSet = new Set(validRes.rows.map((r) => r.id));
    for (const id of enrollmentIds) {
      if (!validSet.has(id)) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'One or more students do not belong to the authorized section.',
          httpStatus: 403,
        });
      }
    }

    const saved = [];
    for (const row of params.records) {
      const existing = await client.query<{ id: string; status: string; is_locked: boolean }>(
        `SELECT id, status, is_locked FROM public.attendance
         WHERE school_id = $1 AND enrollment_id = $2 AND attendance_date = $3::date
         FOR UPDATE`,
        [params.actor.schoolId, row.enrollmentId, params.date]
      );

      const prev = existing.rows[0];
      if (prev) {
        if (prev.is_locked && !hasPermission(params.actor, 'attendance.manage')) {
          throw new DomainError({
            code: ERROR_CODES.SESSION_LOCKED,
            message: 'Locked attendance record requires administrator correction.',
            httpStatus: 409,
          });
        }
        if (prev.status !== row.status) {
          await client.query(
            `INSERT INTO public.attendance_corrections (school_id, attendance_id, old_status, new_status, reason, corrected_by)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              params.actor.schoolId,
              prev.id,
              prev.status,
              row.status,
              params.correctionReason || 'Updated via attendance register',
              params.actor.userId,
            ]
          );
        }
        const upd = await client.query(
          `UPDATE public.attendance
           SET status = $2, remarks = $3, recorded_by = $4, version = version + 1, updated_at = now()
           WHERE id = $1 RETURNING *`,
          [prev.id, row.status, row.remarks ?? null, params.actor.userId]
        );
        saved.push(upd.rows[0]);
      } else {
        const ins = await client.query(
          `INSERT INTO public.attendance (school_id, enrollment_id, academic_session_id, attendance_date, status, remarks, recorded_by)
           VALUES ($1, $2, $3, $4::date, $5, $6, $7)
           RETURNING *`,
          [params.actor.schoolId, row.enrollmentId, params.academicSessionId, params.date, row.status, row.remarks ?? null, params.actor.userId]
        );
        saved.push(ins.rows[0]);
      }
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'attendance.bulk_mark',
      resourceType: 'section',
      resourceId: params.sectionId,
      requestId: params.requestId,
      changes: { date: params.date, count: saved.length },
    });

    return { date: params.date, count: saved.length, records: saved };
  });
}

export async function getStudentAttendanceSummary(params: {
  actor: AuthenticatedActor;
  studentId: string;
  academicSessionId?: string;
}) {
  if (params.actor.activeRole === 'teacher') {
    // Verify teacher actually teaches this student in the target session (fixes SEC-F07)
    const enrCheck = await dbQuery<{ academic_session_id: string; section_id: string }>(
      `SELECT se.academic_session_id, se.section_id
       FROM public.student_enrollments se
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       WHERE se.school_id = $1 AND se.student_id = $2
         ${params.academicSessionId ? 'AND se.academic_session_id = $3' : 'AND sess.is_default = true'}
       LIMIT 1`,
      params.academicSessionId ? [params.actor.schoolId, params.studentId, params.academicSessionId] : [params.actor.schoolId, params.studentId]
    );
    if (!enrCheck.rows[0]) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Enrollment not found.', httpStatus: 404 });
    }
    await assertTeacherSectionScope(params.actor, enrCheck.rows[0].academic_session_id, enrCheck.rows[0].section_id);
  } else if (
    params.actor.activeRole === 'student' ||
    params.actor.activeRole === 'guardian'
  ) {
    await assertStudentAcademicAccess(params.actor, params.studentId);
  } else {
    requirePermission(params.actor, 'attendance.read');
  }

  const { enr, records } = await withRlsTransaction(
    { userId: params.actor.userId, role: 'authenticated' },
    async (client) => {
      const enrRes = await client.query<{ id: string; academic_session_id: string; session_name: string }>(
        `SELECT se.id, se.academic_session_id, sess.name AS session_name
         FROM public.student_enrollments se
         JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
         WHERE se.school_id = $1 AND se.student_id = $2
           ${params.academicSessionId ? 'AND se.academic_session_id = $3' : 'AND sess.is_default = true'}
         LIMIT 1`,
        params.academicSessionId
          ? [params.actor.schoolId, params.studentId, params.academicSessionId]
          : [params.actor.schoolId, params.studentId]
      );

      const enrRow = enrRes.rows[0];
      if (!enrRow) {
        return { enr: null, records: [] as { id: string; attendance_date: string; status: string; remarks: string | null }[] };
      }

      const recordsRes = await client.query<{ id: string; attendance_date: string; status: string; remarks: string | null }>(
        `SELECT id, attendance_date::text, status, remarks
         FROM public.attendance
         WHERE school_id = $1 AND enrollment_id = $2
         ORDER BY attendance_date DESC`,
        [params.actor.schoolId, enrRow.id]
      );

      return { enr: enrRow, records: recordsRes.rows };
    }
  );

  if (!enr) {
    return {
      studentId: params.studentId,
      enrollmentId: null,
      academicSessionId: params.academicSessionId ?? null,
      totalDays: 0,
      presentDays: 0,
      absentDays: 0,
      lateDays: 0,
      leaveDays: 0,
      percentage: null,
      records: [],
    };
  }
  let presentDays = 0;
  let absentDays = 0;
  let lateDays = 0;
  let leaveDays = 0;

  for (const r of records) {
    if (r.status === 'present' || r.status === 'half_day') presentDays++;
    else if (r.status === 'late') {
      lateDays++;
      presentDays++;
    } else if (r.status === 'leave') {
      leaveDays++;
    } else if (r.status === 'absent') {
      absentDays++;
    }
  }

  const totalMarked = records.length;
  const percentage = totalMarked > 0 ? Math.round((presentDays / totalMarked) * 1000) / 10 : null;

  return {
    studentId: params.studentId,
    enrollmentId: enr.id,
    academicSessionId: enr.academic_session_id,
    sessionName: enr.session_name,
    totalDays: totalMarked,
    presentDays,
    absentDays,
    lateDays,
    leaveDays,
    percentage,
    records,
  };
}

export async function listAttendanceCorrections(params: {
  actor: AuthenticatedActor;
  date?: string;
  limit?: number;
}) {
  requirePermission(params.actor, 'attendance.read');
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
  const values: unknown[] = [params.actor.schoolId];
  let dateFilter = '';
  if (params.date) {
    values.push(params.date);
    dateFilter = `AND att.attendance_date = $${values.length}::date`;
  }
  values.push(limit);

  const res = await dbQuery(
    `SELECT ac.id,
            ac.attendance_id,
            ac.old_status,
            ac.new_status,
            ac.reason,
            ac.corrected_by,
            ac.created_at::text,
            att.attendance_date::text AS attendance_date,
            att.is_locked,
            st.id AS student_id,
            st.first_name,
            st.last_name,
            st.admission_number,
            c.name AS class_name,
            sec.name AS section_name,
            u.full_name AS corrected_by_name,
            u.email AS corrected_by_email
     FROM public.attendance_corrections ac
     JOIN public.attendance att ON att.id = ac.attendance_id AND att.school_id = ac.school_id
     JOIN public.student_enrollments se ON se.id = att.enrollment_id
     JOIN public.students st ON st.id = se.student_id
     JOIN public.class_offerings co ON co.id = se.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     JOIN public.sections sec ON sec.id = se.section_id
     LEFT JOIN public.profiles u ON u.id = ac.corrected_by
     WHERE ac.school_id = $1 ${dateFilter}
     ORDER BY ac.created_at DESC
     LIMIT $${values.length}`,
    values
  );

  return res.rows;
}

export async function toggleAttendanceDateLock(params: {
  actor: AuthenticatedActor;
  date: string;
  isLocked: boolean;
  classId?: string;
  sectionId?: string;
  reason?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'attendance.manage');

  return withTransaction(async (client) => {
    const values: unknown[] = [params.actor.schoolId, params.date, params.isLocked];
    const extraFilters: string[] = [];
    if (params.classId) {
      values.push(params.classId);
      extraFilters.push(`co.class_id = $${values.length}`);
    }
    if (params.sectionId) {
      values.push(params.sectionId);
      extraFilters.push(`se.section_id = $${values.length}`);
    }
    const whereExtra = extraFilters.length > 0 ? `AND ${extraFilters.join(' AND ')}` : '';

    const updRes = await client.query<{ id: string }>(
      `UPDATE public.attendance att
       SET is_locked = $3, version = att.version + 1, updated_at = now()
       FROM public.student_enrollments se
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       WHERE att.enrollment_id = se.id
         AND att.school_id = $1
         AND att.attendance_date = $2::date
         AND sess.status <> 'archived'
         ${whereExtra}
       RETURNING att.id`,
      values
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: params.isLocked ? 'attendance.date_locked' : 'attendance.date_unlocked',
      resourceType: 'attendance',
      requestId: params.requestId,
      changes: {
        date: params.date,
        isLocked: params.isLocked,
        classId: params.classId ?? null,
        sectionId: params.sectionId ?? null,
        affectedCount: updRes.rowCount ?? 0,
        reason: params.reason ?? null,
      },
    });

    return {
      date: params.date,
      isLocked: params.isLocked,
      affectedCount: updRes.rowCount ?? 0,
    };
  });
}

export async function applyAdminAttendanceCorrection(params: {
  actor: AuthenticatedActor;
  attendanceId: string;
  newStatus: 'present' | 'absent' | 'late' | 'leave' | 'half_day';
  remarks?: string;
  reason: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'attendance.manage');
  if (params.reason.trim().length < 5) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Correction reason must be at least 5 characters.',
      httpStatus: 422,
    });
  }

  return withTransaction(async (client) => {
    const existingRes = await client.query<{
      id: string;
      status: string;
      remarks: string | null;
      is_locked: boolean;
      attendance_date: string;
      session_status: string;
    }>(
      `SELECT att.id, att.status, att.remarks, att.is_locked, att.attendance_date::text, sess.status AS session_status
       FROM public.attendance att
       JOIN public.academic_sessions sess ON sess.id = att.academic_session_id
       WHERE att.id = $1 AND att.school_id = $2
       FOR UPDATE OF att`,
      [params.attendanceId, params.actor.schoolId]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'Attendance record not found.',
        httpStatus: 404,
      });
    }
    if (existing.session_status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Archived academic session attendance cannot be corrected.',
        httpStatus: 409,
      });
    }

    const updatedRes = await client.query(
      `UPDATE public.attendance
       SET status = $2,
           remarks = COALESCE($3, remarks),
           recorded_by = $4,
           version = version + 1,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [existing.id, params.newStatus, params.remarks ?? null, params.actor.userId]
    );

    const corrRes = await client.query(
      `INSERT INTO public.attendance_corrections
         (school_id, attendance_id, old_status, new_status, reason, corrected_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        params.actor.schoolId,
        existing.id,
        existing.status,
        params.newStatus,
        params.reason.trim(),
        params.actor.userId,
      ]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'attendance.admin_corrected',
      resourceType: 'attendance',
      resourceId: existing.id,
      requestId: params.requestId,
      changes: {
        attendanceDate: existing.attendance_date,
        wasLocked: existing.is_locked,
        oldStatus: existing.status,
        newStatus: params.newStatus,
        reason: params.reason.trim(),
      },
    });

    return {
      record: updatedRes.rows[0],
      correction: corrRes.rows[0],
    };
  });
}
