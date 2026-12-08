import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, adminSetPasswordForUser } from '../../auth/auth.service';
import {
  assertStudentAcademicAccess,
  assertTeacherSectionScope,
  hasAnyPermission,
  hasPermission,
  requireAdminPortal,
  requirePermission,
} from '../../auth/guards';
import { dbQuery, withRlsTransaction, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';
import { extractSessionStartYear, resolveSessionYearCode } from '../academics/session-year';
import { provisionAuthProfileIfNeeded } from '../admissions/admissions.service';

// -----------------------------------------------------------------------------
// CSV Formula-Injection Protection (SEC-12)
// -----------------------------------------------------------------------------
export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const sanitized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (sanitized.includes(',') || sanitized.includes('"') || sanitized.includes('\n')) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

// -----------------------------------------------------------------------------
// Teachers Onboarding & Listing
// -----------------------------------------------------------------------------
export async function listTeachers(actor: AuthenticatedActor) {
  if (actor.activeRole === 'teacher') {
    const res = await dbQuery(
      `SELECT id, employee_code, first_name, middle_name, last_name, qualification, specialization, status
       FROM public.teachers WHERE school_id = $1 AND profile_id = $2`,
      [actor.schoolId, actor.userId]
    );
    return res.rows;
  }
  requirePermission(actor, 'teachers.manage');
  const res = await dbQuery(
    `SELECT t.id, t.employee_code, t.first_name, t.middle_name, t.last_name, t.gender, t.phone,
            t.qualification, t.specialization, t.experience_years, t.joining_date::text, t.status, p.email
     FROM public.teachers t
     LEFT JOIN public.profiles p ON p.id = t.profile_id
     WHERE t.school_id = $1
     ORDER BY t.first_name ASC`,
    [actor.schoolId]
  );
  return res.rows;
}

export async function createTeacherOnboarding(params: {
  actor: AuthenticatedActor;
  email: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  dateOfBirth: string;
  gender: 'male' | 'female' | 'other';
  phone: string;
  qualification: string;
  specialization: string;
  experienceYears?: number;
  joiningDate: string;
  addressLine1: string;
  city: string;
  state: string;
  pincode: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'teachers.manage');

  const empYear = await resolveSessionYearCode(params.actor.schoolId, {
    preferStartDate: params.joiningDate,
  });
  const empRes = await dbQuery<{ code: string }>(
    `SELECT public.app_next_sequence_number($1, 'teacher_emp_code', $2) AS code`,
    [params.actor.schoolId, `EMP-${empYear}-`]
  );
  const employeeCode = empRes.rows[0]!.code;

  const authInfo = await provisionAuthProfileIfNeeded({
    schoolId: params.actor.schoolId,
    email: params.email,
    fullName: `${params.firstName} ${params.lastName}`,
    phone: params.phone,
    role: 'teacher',
    loginIdentifiers: [
      { value: params.email, type: 'email' },
      { value: employeeCode, type: 'employee_code' },
    ],
  });

  return withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO public.teachers (
         school_id, profile_id, employee_code, first_name, middle_name, last_name,
         date_of_birth, gender, phone, qualification, specialization, experience_years,
         joining_date, address_line1, city, state, pincode, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11, $12, $13::date, $14, $15, $16, $17, 'active')
       RETURNING *`,
      [
        params.actor.schoolId,
        authInfo.userId,
        employeeCode,
        params.firstName,
        params.middleName ?? null,
        params.lastName,
        params.dateOfBirth,
        params.gender,
        params.phone,
        params.qualification,
        params.specialization,
        params.experienceYears ?? 0,
        params.joiningDate,
        params.addressLine1,
        params.city,
        params.state,
        params.pincode,
      ]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'teacher.onboard',
      resourceType: 'teacher',
      resourceId: res.rows[0].id,
      requestId: params.requestId,
      changes: { employeeCode },
    });
    return res.rows[0];
  });
}

export async function getTeacherDetail(actor: AuthenticatedActor, teacherId: string) {
  if (actor.activeRole === 'teacher') {
    if (actor.teacherId !== teacherId) {
      throw new DomainError({ code: ERROR_CODES.ACCESS_DENIED, message: 'Access denied.', httpStatus: 403 });
    }
  } else {
    requirePermission(actor, 'teachers.manage');
  }

  const res = await dbQuery(
    `SELECT t.*, p.email
     FROM public.teachers t
     LEFT JOIN public.profiles p ON p.id = t.profile_id
     WHERE t.id = $1 AND t.school_id = $2
     LIMIT 1`,
    [teacherId, actor.schoolId]
  );
  if (res.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Teacher not found.', httpStatus: 404 });
  }
  return res.rows[0];
}

export async function updateTeacherOnboarding(params: {
  actor: AuthenticatedActor;
  teacherId: string;
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
  phone?: string;
  qualification?: string;
  specialization?: string;
  experienceYears?: number;
  addressLine1?: string;
  city?: string;
  state?: string;
  pincode?: string;
  status?: 'active' | 'inactive' | 'suspended' | 'resigned';
  requestId: string;
}) {
  requirePermission(params.actor, 'teachers.manage');

  return withTransaction(async (client) => {
    const existingRes = await client.query<{ id: string; profile_id: string | null; status: string }>(
      `SELECT id, profile_id, status FROM public.teachers WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.teacherId, params.actor.schoolId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Teacher not found.', httpStatus: 404 });
    }

    const sets: string[] = [];
    const values: unknown[] = [params.teacherId, params.actor.schoolId];
    let idx = 3;
    const fields: Array<[string, unknown]> = [
      ['first_name', params.firstName],
      ['middle_name', params.middleName],
      ['last_name', params.lastName],
      ['phone', params.phone],
      ['qualification', params.qualification],
      ['specialization', params.specialization],
      ['experience_years', params.experienceYears],
      ['address_line1', params.addressLine1],
      ['city', params.city],
      ['state', params.state],
      ['pincode', params.pincode],
      ['status', params.status],
    ];
    for (const [col, val] of fields) {
      if (val !== undefined) {
        sets.push(`${col} = $${idx++}`);
        values.push(val);
      }
    }

    if (sets.length > 0) {
      await client.query(
        `UPDATE public.teachers SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND school_id = $2`,
        values
      );
    }

    if (params.status && existing.profile_id) {
      const memberStatus = params.status === 'active' ? 'active' : 'suspended';
      await client.query(
        `UPDATE public.school_memberships
         SET status = $3, updated_at = now()
         WHERE school_id = $1 AND user_id = $2 AND role = 'teacher'`,
        [params.actor.schoolId, existing.profile_id, memberStatus]
      );
      if (params.status !== 'active') {
        await client.query(
          `UPDATE public.user_sessions SET revoked_at = now()
           WHERE school_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
          [params.actor.schoolId, existing.profile_id]
        );
      }
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'teacher.update',
      resourceType: 'teacher',
      resourceId: params.teacherId,
      requestId: params.requestId,
      changes: { status: params.status },
    });

    const updated = await client.query(`SELECT * FROM public.teachers WHERE id = $1`, [params.teacherId]);
    return updated.rows[0];
  });
}

export async function resetTeacherPassword(params: {
  actor: AuthenticatedActor;
  teacherId: string;
  newPassword: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'teachers.manage');
  const res = await dbQuery<{ profile_id: string | null }>(
    `SELECT profile_id FROM public.teachers WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.teacherId, params.actor.schoolId]
  );
  const profileId = res.rows[0]?.profile_id;
  if (!profileId) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Teacher login profile is not provisioned yet.',
      httpStatus: 404,
    });
  }
  await adminSetPasswordForUser({
    actor: params.actor,
    targetUserId: profileId,
    newPassword: params.newPassword,
    resourceType: 'teacher',
    resourceId: params.teacherId,
    requestId: params.requestId,
  });
}

// -----------------------------------------------------------------------------
// Timetable (Conflict-Safe — TIME-01)
// -----------------------------------------------------------------------------
export async function getTimetable(params: {
  actor: AuthenticatedActor;
  academicSessionId?: string;
  sectionId?: string;
  teacherId?: string;
}) {
  const periodsRes = await dbQuery(
    `SELECT id, name, period_order, start_time::text, end_time::text, is_break
     FROM public.school_periods WHERE school_id = $1 ORDER BY period_order ASC`,
    [params.actor.schoolId]
  );

  const values: unknown[] = [params.actor.schoolId];
  const conditions = ['ts.school_id = $1', "ts.status = 'active'"];
  let idx = 2;

  if (params.academicSessionId) {
    conditions.push(`ts.academic_session_id = $${idx++}`);
    values.push(params.academicSessionId);
  } else {
    conditions.push(`sess.is_default = true`);
  }

  if (params.actor.activeRole === 'teacher') {
    conditions.push(`ts.teacher_id = $${idx++}`);
    values.push(params.actor.teacherId ?? '00000000-0000-0000-0000-000000000000');
  } else if (params.actor.activeRole === 'student') {
    conditions.push(`EXISTS (
      SELECT 1 FROM public.student_enrollments se
      WHERE se.school_id = ts.school_id AND se.academic_session_id = ts.academic_session_id
        AND se.section_id = ts.section_id AND se.student_id = $${idx++}
    )`);
    values.push(params.actor.studentId ?? '00000000-0000-0000-0000-000000000000');
  } else if (params.actor.activeRole === 'guardian') {
    if (params.sectionId) {
      conditions.push(`ts.section_id = $${idx++}`);
      values.push(params.sectionId);
    } else {
      conditions.push(`EXISTS (
        SELECT 1 FROM public.student_enrollments se
        WHERE se.school_id = ts.school_id AND se.academic_session_id = ts.academic_session_id
          AND se.section_id = ts.section_id AND se.student_id = ANY($${idx++}::uuid[])
      )`);
      values.push(Array.from(params.actor.linkedStudentIds));
    }
  } else {
    requirePermission(params.actor, 'academics.manage');
    if (params.sectionId) {
      conditions.push(`ts.section_id = $${idx++}`);
      values.push(params.sectionId);
    }
    if (params.teacherId) {
      conditions.push(`ts.teacher_id = $${idx++}`);
      values.push(params.teacherId);
    }
  }

  const slotsRes = await dbQuery(
    `SELECT ts.id, ts.day_of_week, ts.period_id, sp.name AS period_name, sp.start_time::text, sp.end_time::text,
            ts.section_id, sec.name AS section_name, c.name AS class_name,
            ts.subject_id, sub.name AS subject_name,
            ts.teacher_id, (t.first_name || ' ' || t.last_name) AS teacher_name,
            ts.room_label
     FROM public.timetable_slots ts
     JOIN public.academic_sessions sess ON sess.id = ts.academic_session_id
     JOIN public.school_periods sp ON sp.id = ts.period_id
     JOIN public.sections sec ON sec.id = ts.section_id
     JOIN public.class_offerings co ON co.id = sec.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     LEFT JOIN public.subjects sub ON sub.id = ts.subject_id
     LEFT JOIN public.teachers t ON t.id = ts.teacher_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY ts.day_of_week ASC, sp.period_order ASC`,
    values
  );

  return { periods: periodsRes.rows, slots: slotsRes.rows };
}

export async function createTimetableSlot(params: {
  actor: AuthenticatedActor;
  academicSessionId: string;
  sectionId: string;
  periodId: string;
  dayOfWeek: number;
  subjectId?: string | null;
  teacherId?: string | null;
  roomLabel?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  return withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO public.timetable_slots (
         school_id, academic_session_id, section_id, period_id, day_of_week, subject_id, teacher_id, room_label
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        params.actor.schoolId,
        params.academicSessionId,
        params.sectionId,
        params.periodId,
        params.dayOfWeek,
        params.subjectId ?? null,
        params.teacherId ?? null,
        params.roomLabel ?? null,
      ]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'timetable.slot_create',
      resourceType: 'timetable_slot',
      resourceId: res.rows[0].id,
      requestId: params.requestId,
    });
    return res.rows[0];
  });
}

// -----------------------------------------------------------------------------
// Homework (HOME-01)
// -----------------------------------------------------------------------------
export async function listHomework(params: {
  actor: AuthenticatedActor;
  academicSessionId?: string;
  studentId?: string;
}) {
  if (params.actor.activeRole === 'teacher') {
    const res = await dbQuery(
      `SELECT h.*, sub.name AS subject_name, sec.name AS section_name, c.name AS class_name
       FROM public.homework h
       JOIN public.subjects sub ON sub.id = h.subject_id
       JOIN public.sections sec ON sec.id = h.section_id
       JOIN public.class_offerings co ON co.id = sec.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       WHERE h.school_id = $1 AND h.teacher_id = $2
       ORDER BY h.due_date DESC`,
      [params.actor.schoolId, params.actor.teacherId ?? '00000000-0000-0000-0000-000000000000']
    );
    return res.rows;
  }

  if (params.actor.activeRole === 'student' || params.actor.activeRole === 'guardian') {
    const targetStudentId =
      params.actor.activeRole === 'student' ? params.actor.studentId : params.studentId;
    if (!targetStudentId) {
      throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: 'Student context required.', httpStatus: 400 });
    }
    await assertStudentAcademicAccess(params.actor, targetStudentId);

    const res = await withRlsTransaction(
      { userId: params.actor.userId, role: 'authenticated' },
      (client) =>
        client.query(
          `SELECT h.id, h.title, h.instructions, h.due_date::text, h.attachment_asset_id, h.created_at,
                  sub.name AS subject_name, (t.first_name || ' ' || t.last_name) AS teacher_name,
                  hs.status AS submission_status, hs.submission_text, hs.teacher_feedback, hs.submitted_at
           FROM public.student_enrollments se
           JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
           JOIN public.homework h ON h.school_id = se.school_id AND h.academic_session_id = se.academic_session_id AND h.section_id = se.section_id
           JOIN public.subjects sub ON sub.id = h.subject_id
           JOIN public.teachers t ON t.id = h.teacher_id
           LEFT JOIN public.homework_submissions hs ON hs.homework_id = h.id AND hs.enrollment_id = se.id
           WHERE se.school_id = $1 AND se.student_id = $2 AND h.status = 'published'
             ${params.academicSessionId ? 'AND se.academic_session_id = $3' : 'AND sess.is_default = true'}
           ORDER BY h.due_date DESC`,
          params.academicSessionId ? [params.actor.schoolId, targetStudentId, params.academicSessionId] : [params.actor.schoolId, targetStudentId]
        )
    );
    return res.rows;
  }

  requirePermission(params.actor, 'academics.manage');
  const res = await dbQuery(
    `SELECT h.*, sub.name AS subject_name, sec.name AS section_name, c.name AS class_name
     FROM public.homework h
     JOIN public.subjects sub ON sub.id = h.subject_id
     JOIN public.sections sec ON sec.id = h.section_id
     JOIN public.class_offerings co ON co.id = sec.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     WHERE h.school_id = $1
     ORDER BY h.due_date DESC LIMIT 100`,
    [params.actor.schoolId]
  );
  return res.rows;
}

export async function createHomework(params: {
  actor: AuthenticatedActor;
  academicSessionId: string;
  sectionId: string;
  subjectId: string;
  title: string;
  instructions: string;
  dueDate: string;
  attachmentAssetId?: string | null;
  status?: 'draft' | 'published';
  requestId: string;
}) {
  await assertTeacherSectionScope(params.actor, params.academicSessionId, params.sectionId);
  if (!params.actor.teacherId && !hasPermission(params.actor, 'academics.manage')) {
    throw new DomainError({ code: ERROR_CODES.ACCESS_DENIED, message: 'Teacher profile required.', httpStatus: 403 });
  }

  let teacherId = params.actor.teacherId;
  if (!teacherId) {
    const alloc = await dbQuery<{ teacher_id: string }>(
      `SELECT teacher_id FROM public.teacher_allocations
       WHERE school_id = $1 AND academic_session_id = $2 AND section_id = $3 AND status = 'active' LIMIT 1`,
      [params.actor.schoolId, params.academicSessionId, params.sectionId]
    );
    teacherId = alloc.rows[0]?.teacher_id ?? null;
  }

  if (!teacherId) {
    throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: 'No assigned teacher found for this section.', httpStatus: 400 });
  }

  const res = await dbQuery(
    `INSERT INTO public.homework (
       school_id, academic_session_id, section_id, subject_id, teacher_id, title, instructions, due_date, attachment_asset_id, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9, $10)
     RETURNING *`,
    [
      params.actor.schoolId,
      params.academicSessionId,
      params.sectionId,
      params.subjectId,
      teacherId,
      params.title,
      params.instructions,
      params.dueDate,
      params.attachmentAssetId ?? null,
      params.status ?? 'published',
    ]
  );
  return res.rows[0];
}

// -----------------------------------------------------------------------------
// Certificates Ledger
// -----------------------------------------------------------------------------
export async function issueCertificate(params: {
  actor: AuthenticatedActor;
  studentId: string;
  enrollmentId: string;
  certificateType: 'transfer' | 'bonafide' | 'character' | 'fee_clearance' | 'study';
  remarks?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  return withTransaction(async (client) => {
    const infoRes = await client.query<{
      admission_number: string;
      first_name: string;
      last_name: string;
      class_name: string;
      section_name: string;
      session_name: string;
    }>(
      `SELECT st.admission_number, st.first_name, st.last_name, c.name AS class_name, sec.name AS section_name, sess.name AS session_name
       FROM public.student_enrollments se
       JOIN public.students st ON st.id = se.student_id
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       JOIN public.sections sec ON sec.id = se.section_id
       WHERE se.id = $1 AND se.student_id = $2 AND se.school_id = $3
       LIMIT 1`,
      [params.enrollmentId, params.studentId, params.actor.schoolId]
    );
    const info = infoRes.rows[0];
    if (!info) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Enrollment not found for student.', httpStatus: 404 });
    }

    const certYear = extractSessionStartYear(info.session_name);
    const numRes = await client.query<{ cert_no: string }>(
      `SELECT public.app_next_sequence_number($1, 'certificate', $2) AS cert_no`,
      [params.actor.schoolId, `CERT-${params.certificateType.slice(0, 3).toUpperCase()}-${certYear}-`]
    );

    const snapshot = {
      ...info,
      certificateType: params.certificateType,
      remarks: params.remarks ?? null,
      issuedAt: new Date().toISOString(),
    };

    const res = await client.query(
      `INSERT INTO public.certificates (
         school_id, student_id, enrollment_id, certificate_type, certificate_number, status, snapshot_json, issued_by, issued_at
       ) VALUES ($1, $2, $3, $4, $5, 'issued', $6::jsonb, $7, now())
       RETURNING *`,
      [params.actor.schoolId, params.studentId, params.enrollmentId, params.certificateType, numRes.rows[0]!.cert_no, JSON.stringify(snapshot), params.actor.userId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'certificate.issue',
      resourceType: 'certificate',
      resourceId: res.rows[0].id,
      requestId: params.requestId,
      changes: { certificateNumber: numRes.rows[0]!.cert_no, certificateType: params.certificateType },
    });

    return res.rows[0];
  });
}

// -----------------------------------------------------------------------------
// Admin Real Dashboard Summary & Audit Logs & Outbox Processing
// -----------------------------------------------------------------------------
export async function getAdminDashboardMetrics(actor: AuthenticatedActor, academicSessionId?: string) {
  requireAdminPortal(actor);

  const sessRes = await dbQuery<{ id: string; name: string }>(
    academicSessionId
      ? `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`
      : `SELECT id, name FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
    academicSessionId ? [actor.schoolId, academicSessionId] : [actor.schoolId]
  );
  const sess = sessRes.rows[0];
  if (!sess) {
    return {
      academicSession: null,
      studentsCount: 0,
      teachersCount: 0,
      pendingAdmissionsCount: 0,
      todayPresentCount: 0,
      feeDuePaise: 0,
      feeCollectedPaise: 0,
      reconciliationOpenCount: 0,
    };
  }

  const canReadStudents = hasAnyPermission(actor, ['students.read', 'students.manage']);
  const canReadTeachers = hasPermission(actor, 'teachers.manage');
  const canReadAdmissions = hasPermission(actor, 'admissions.manage');
  const canReadFinance = hasAnyPermission(actor, ['finance.read', 'finance.manage']);

  const [stuCount, teachCount, admPending, feeSummary, reconOpen] = await Promise.all([
    canReadStudents
      ? dbQuery<{ c: string }>(
          `SELECT count(*)::text AS c FROM public.student_enrollments WHERE school_id = $1 AND academic_session_id = $2 AND status IN ('active', 'prepared')`,
          [actor.schoolId, sess.id]
        )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadTeachers
      ? dbQuery<{ c: string }>(
          `SELECT count(*)::text AS c FROM public.teachers WHERE school_id = $1 AND status = 'active'`,
          [actor.schoolId]
        )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadAdmissions
      ? dbQuery<{ c: string }>(
          `SELECT count(*)::text AS c FROM public.admissions WHERE school_id = $1 AND academic_session_id = $2 AND status IN ('received', 'under_review', 'correction_requested')`,
          [actor.schoolId, sess.id]
        )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadFinance
      ? dbQuery<{ due_paise: string; paid_paise: string }>(
          `SELECT COALESCE(SUM(amount_paise - discount_paise), 0)::text AS due_paise, COALESCE(SUM(paid_paise), 0)::text AS paid_paise
           FROM public.student_fees WHERE school_id = $1 AND academic_session_id = $2`,
          [actor.schoolId, sess.id]
        )
      : Promise.resolve({ rows: [{ due_paise: '0', paid_paise: '0' }] }),
    canReadFinance
      ? dbQuery<{ c: string }>(
          `SELECT count(*)::text AS c FROM public.payment_reconciliations WHERE school_id = $1 AND state = 'open'`,
          [actor.schoolId]
        )
      : Promise.resolve({ rows: [{ c: '0' }] }),
  ]);

  return {
    academicSession: sess,
    studentsCount: Number(stuCount.rows[0]?.c ?? 0),
    teachersCount: Number(teachCount.rows[0]?.c ?? 0),
    pendingAdmissionsCount: Number(admPending.rows[0]?.c ?? 0),
    feeDuePaise: Number(feeSummary.rows[0]?.due_paise ?? 0),
    feeCollectedPaise: Number(feeSummary.rows[0]?.paid_paise ?? 0),
    reconciliationOpenCount: Number(reconOpen.rows[0]?.c ?? 0),
  };
}

export async function processDueOutboxBatch(limit = 25) {
  return withTransaction(async (client) => {
    const dueRes = await client.query<{
      id: string;
      school_id: string | null;
      event_type: string;
      payload_json: Record<string, unknown>;
      attempt_count: number;
    }>(
      `SELECT id, school_id, event_type, payload_json, attempt_count
       FROM public.outbox_events
       WHERE status IN ('pending', 'processing')
         AND next_attempt_at <= now()
         AND (locked_until IS NULL OR locked_until < now())
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit]
    );

    let processed = 0;
    for (const evt of dueRes.rows) {
      await client.query(`UPDATE public.outbox_events SET status = 'processing', locked_until = now() + interval '2 minutes' WHERE id = $1`, [
        evt.id,
      ]);

      try {
        if (evt.event_type === 'exam.published' && evt.school_id) {
          // Notify active students & verified guardians in the school
          await client.query(
            `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
             SELECT DISTINCT m.school_id, m.user_id, 'Exam Results Published', $2, 'info', '/student/results'
             FROM public.school_memberships m
             WHERE m.school_id = $1 AND m.role IN ('student', 'guardian') AND m.status = 'active'`,
            [evt.school_id, `Results for ${String(evt.payload_json.examName || 'Examination')} are now available.`]
          );
        }

        await client.query(`UPDATE public.outbox_events SET status = 'processed', processed_at = now(), locked_until = NULL WHERE id = $1`, [
          evt.id,
        ]);
        processed++;
      } catch (err) {
        const nextAttempts = evt.attempt_count + 1;
        const dead = nextAttempts >= 5;
        await client.query(
          `UPDATE public.outbox_events
           SET status = $2, attempt_count = $3, next_attempt_at = now() + ($4 || ' seconds')::interval,
               last_error = $5, locked_until = NULL
           WHERE id = $1`,
          [evt.id, dead ? 'dead_letter' : 'pending', nextAttempts, String(Math.pow(2, nextAttempts) * 15), String(err)]
        );
      }
    }

    await client.query(
      `INSERT INTO public.job_runs (job_name, status, details_json, finished_at)
       VALUES ('outbox.worker', 'succeeded', $1::jsonb, now())`,
      [JSON.stringify({ processed })]
    );

    return { processed };
  });
}

// -----------------------------------------------------------------------------
// Student Homework Submissions & Teacher Feedback
// -----------------------------------------------------------------------------
export async function submitStudentHomework(params: {
  actor: AuthenticatedActor;
  homeworkId: string;
  submissionText: string;
  attachmentAssetId?: string | null;
  requestId: string;
}) {
  if (params.actor.activeRole !== 'student' || !params.actor.studentId) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Only the enrolled student can submit homework.',
      httpStatus: 403,
    });
  }

  return withTransaction(async (client) => {
    const hwRes = await client.query<{
      id: string;
      academic_session_id: string;
      section_id: string;
      status: string;
    }>(
      `SELECT id, academic_session_id, section_id, status
       FROM public.homework
       WHERE id = $1 AND school_id = $2
       LIMIT 1`,
      [params.homeworkId, params.actor.schoolId]
    );
    const hw = hwRes.rows[0];
    if (!hw || hw.status !== 'published') {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'Published homework assignment not found.',
        httpStatus: 404,
      });
    }

    const enrRes = await client.query<{ id: string }>(
      `SELECT id
       FROM public.student_enrollments
       WHERE school_id = $1
         AND student_id = $2
         AND academic_session_id = $3
         AND section_id = $4
         AND status IN ('active', 'prepared')
       LIMIT 1`,
      [params.actor.schoolId, params.actor.studentId, hw.academic_session_id, hw.section_id]
    );
    const enrollmentId = enrRes.rows[0]?.id;
    if (!enrollmentId) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'You are not enrolled in this homework section.',
        httpStatus: 403,
      });
    }

    const upsert = await client.query(
      `INSERT INTO public.homework_submissions (
         school_id, homework_id, enrollment_id, submission_text, attachment_asset_id, status, submitted_at
       ) VALUES ($1, $2, $3, $4, $5, 'submitted', now())
       ON CONFLICT (school_id, homework_id, enrollment_id)
       DO UPDATE SET
         submission_text = EXCLUDED.submission_text,
         attachment_asset_id = EXCLUDED.attachment_asset_id,
         status = 'submitted',
         submitted_at = now(),
         updated_at = now()
       RETURNING *`,
      [
        params.actor.schoolId,
        hw.id,
        enrollmentId,
        params.submissionText.trim(),
        params.attachmentAssetId ?? null,
      ]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'homework.submit',
      resourceType: 'homework_submission',
      resourceId: upsert.rows[0].id,
      requestId: params.requestId,
      changes: { homeworkId: hw.id, enrollmentId },
    });

    return upsert.rows[0];
  });
}

export async function listHomeworkSubmissionsForTeacher(params: {
  actor: AuthenticatedActor;
  homeworkId: string;
}) {
  const hwRes = await dbQuery<{ id: string; academic_session_id: string; section_id: string }>(
    `SELECT id, academic_session_id, section_id
     FROM public.homework
     WHERE id = $1 AND school_id = $2
     LIMIT 1`,
    [params.homeworkId, params.actor.schoolId]
  );
  const hw = hwRes.rows[0];
  if (!hw) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Homework not found.',
      httpStatus: 404,
    });
  }
  await assertTeacherSectionScope(params.actor, hw.academic_session_id, hw.section_id);

  const res = await dbQuery(
    `SELECT hs.id, hs.homework_id, hs.enrollment_id, hs.submission_text,
            hs.attachment_asset_id, hs.status, hs.teacher_feedback, hs.submitted_at,
            st.admission_number, st.first_name, st.last_name, se.roll_number
     FROM public.homework_submissions hs
     JOIN public.student_enrollments se ON se.id = hs.enrollment_id
     JOIN public.students st ON st.id = se.student_id
     WHERE hs.school_id = $1 AND hs.homework_id = $2
     ORDER BY hs.submitted_at DESC`,
    [params.actor.schoolId, hw.id]
  );
  return res.rows;
}

export async function reviewHomeworkSubmission(params: {
  actor: AuthenticatedActor;
  homeworkId: string;
  submissionId: string;
  teacherFeedback: string;
  requestId: string;
}) {
  return withTransaction(async (client) => {
    const hwRes = await client.query<{ id: string; academic_session_id: string; section_id: string }>(
      `SELECT id, academic_session_id, section_id
       FROM public.homework
       WHERE id = $1 AND school_id = $2
       LIMIT 1`,
      [params.homeworkId, params.actor.schoolId]
    );
    const hw = hwRes.rows[0];
    if (!hw) {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'Homework not found.',
        httpStatus: 404,
      });
    }
    await assertTeacherSectionScope(params.actor, hw.academic_session_id, hw.section_id);

    const upd = await client.query(
      `UPDATE public.homework_submissions
       SET status = 'reviewed', teacher_feedback = $3, updated_at = now()
       WHERE id = $1 AND homework_id = $2 AND school_id = $4
       RETURNING *`,
      [params.submissionId, hw.id, params.teacherFeedback.trim(), params.actor.schoolId]
    );
    if (upd.rowCount === 0) {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'Homework submission not found.',
        httpStatus: 404,
      });
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'homework.review',
      resourceType: 'homework_submission',
      resourceId: params.submissionId,
      requestId: params.requestId,
      changes: { homeworkId: hw.id },
    });

    return upd.rows[0];
  });
}
