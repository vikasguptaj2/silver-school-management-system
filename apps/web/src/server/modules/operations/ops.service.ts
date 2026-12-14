import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, adminSetPasswordForUser } from '../../auth/auth.service';
import {
  assertStudentAcademicAccess,
  assertTeacherSectionScope,
  hasAnyPermission,
  hasPermission,
  hasTeacherTaskScope,
  requireAdminPortal,
  requireFullAdmin,
  requirePermission,
} from '../../auth/guards';
import { dbQuery, withRlsTransaction, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';
import { getSchoolLocalDateIso } from '../../utils/school-date';
import { extractSessionStartYear, resolveSessionYearCode } from '../academics/session-year';
import {
  provisionAuthProfileIfNeeded,
  provisionEnrolledStudentAccount,
} from '../admissions/admissions.service';
import { assertAttachableMediaAsset, cleanupExpiredDraftsAndOrphanMedia } from '../media/media.service';

class PermanentOutboxError extends Error { }
type TxClient = Parameters<Parameters<typeof withTransaction>[0]>[0];

export { getSchoolLocalDateIso };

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
export async function listTeachers(
  actor: AuthenticatedActor,
  filters?: { search?: string; status?: string }
) {
  if (actor.activeRole === 'teacher') {
    const res = await dbQuery(
      `SELECT id, employee_code, first_name, middle_name, last_name, qualification, specialization, status
       FROM public.teachers WHERE school_id = $1 AND profile_id = $2`,
      [actor.schoolId, actor.userId]
    );
    return res.rows;
  }
  requirePermission(actor, 'teachers.manage');

  const conditions = ['t.school_id = $1'];
  const values: unknown[] = [actor.schoolId];
  let idx = 2;

  if (filters?.status && filters.status !== 'all') {
    conditions.push(`t.status = $${idx++}`);
    values.push(filters.status);
  }
  if (filters?.search && filters.search.trim()) {
    conditions.push(
      `(t.employee_code ILIKE $${idx} OR t.first_name ILIKE $${idx} OR t.last_name ILIKE $${idx} OR COALESCE(p.email, '') ILIKE $${idx} OR t.phone ILIKE $${idx})`
    );
    values.push(`%${filters.search.trim()}%`);
    idx++;
  }

  const res = await dbQuery(
    `SELECT t.id, t.profile_id, t.employee_code, t.first_name, t.middle_name, t.last_name,
            t.date_of_birth::text, t.gender, t.phone, t.qualification, t.specialization,
            t.experience_years, t.joining_date::text, t.address_line1, t.city, t.state, t.pincode,
            t.status, p.email, p.status AS account_status, p.must_change_password, p.last_login_at,
            CASE WHEN t.profile_id IS NOT NULL THEN 'ready' ELSE 'not_started' END AS provisioning_status,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'id', ta.id,
                    'assignmentType', ta.assignment_type,
                    'academicSession', json_build_object('id', sess.id, 'name', sess.name),
                    'class', json_build_object('id', c.id, 'name', CASE WHEN st.name IS NOT NULL THEN c.name || ' (' || st.name || ') - Sec ' || sec.name ELSE c.name || ' - Sec ' || sec.name END),
                    'section', json_build_object('id', sec.id, 'name', sec.name),
                    'subject', CASE WHEN sub.id IS NOT NULL THEN json_build_object('id', sub.id, 'name', sub.name, 'code', sub.code) ELSE NULL END
                  )
                  ORDER BY sess.start_date DESC, c.display_order ASC, sec.name ASC
                )
                FROM public.teacher_allocations ta
                JOIN public.academic_sessions sess ON sess.id = ta.academic_session_id
                JOIN public.class_offerings co ON co.id = ta.class_offering_id
                JOIN public.classes c ON c.id = co.class_id
                LEFT JOIN public.streams st ON st.id = co.stream_id
                JOIN public.sections sec ON sec.id = ta.section_id
                LEFT JOIN public.subjects sub ON sub.id = ta.subject_id
                WHERE ta.school_id = t.school_id
                  AND ta.teacher_id = t.id
                  AND ta.status = 'active'
              ),
              '[]'::json
            ) AS allocations,
            COALESCE(
              (
                SELECT json_agg(DISTINCT sm.role)
                FROM public.school_memberships sm
                WHERE sm.school_id = t.school_id
                  AND sm.user_id = t.profile_id
                  AND sm.status = 'active'
                  AND sm.revoked_at IS NULL
              ),
              '[]'::json
            ) AS assigned_roles,
            COALESCE(
              (
                SELECT json_agg(DISTINCT perm_val)
                FROM public.school_memberships sm2,
                     LATERAL jsonb_array_elements_text(sm2.permissions) AS perm_val
                WHERE sm2.school_id = t.school_id
                  AND sm2.user_id = t.profile_id
                  AND sm2.status = 'active'
                  AND sm2.revoked_at IS NULL
              ),
              '[]'::json
            ) AS permissions
     FROM public.teachers t
     LEFT JOIN public.profiles p ON p.id = t.profile_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY t.first_name ASC, t.last_name ASC`,
    values
  );
  return res.rows;
}

export async function createTeacherOnboarding(params: {
  actor: AuthenticatedActor;
  employeeCode?: string;
  initialPassword?: string;
  email: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other';
  phone: string;
  qualification?: string;
  specialization?: string;
  experienceYears?: number;
  joiningDate?: string;
  addressLine1?: string;
  city?: string;
  state?: string;
  pincode?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'teachers.manage');

  const requestedCode = (params.employeeCode || '').trim().toUpperCase();
  if (requestedCode) {
    const dupCheck = await dbQuery<{ id: string }>(
      `SELECT id FROM public.teachers WHERE school_id = $1 AND upper(employee_code) = $2 LIMIT 1`,
      [params.actor.schoolId, requestedCode]
    );
    if ((dupCheck.rowCount ?? 0) > 0) {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: `Employee ID '${requestedCode}' is already assigned to another faculty member.`,
        httpStatus: 409,
      });
    }
  }

  let employeeCode = requestedCode;
  if (!employeeCode) {
    const empYear = await resolveSessionYearCode(params.actor.schoolId, {
      preferStartDate: params.joiningDate,
    });
    const empRes = await dbQuery<{ code: string }>(
      `SELECT public.app_next_sequence_number($1, 'teacher_emp_code', $2) AS code`,
      [params.actor.schoolId, `EMP-${empYear}-`]
    );
    employeeCode = empRes.rows[0]!.code;
  }

  const authInfo = await provisionAuthProfileIfNeeded({
    schoolId: params.actor.schoolId,
    email: params.email,
    fullName: `${params.firstName} ${params.lastName}`,
    phone: params.phone,
    role: 'teacher',
    initialPassword: params.initialPassword,
    loginIdentifiers: [
      { value: params.email, type: 'email' },
      { value: employeeCode, type: 'employee_code' },
    ],
  });

  const teacherRow = await withTransaction(async (client) => {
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
        params.dateOfBirth?.trim() || '1900-01-01',
        params.gender || 'other',
        params.phone,
        params.qualification?.trim() || '',
        params.specialization?.trim() || 'General Faculty',
        params.experienceYears ?? 0,
        params.joiningDate?.trim() || new Date().toISOString().slice(0, 10),
        params.addressLine1?.trim() || '',
        params.city?.trim() || '',
        params.state?.trim() || '',
        params.pincode?.trim() || '',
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
      changes: { employeeCode, createdNewAccount: authInfo.createdNewAccount },
    });
    return res.rows[0];
  });

  return {
    ...teacherRow,
    email: params.email.trim().toLowerCase(),
    provisioning_status: 'ready',
    provisioning_mode: authInfo.provisioningMode,
    activation_link: authInfo.activationLink,
    temporary_password: authInfo.temporaryPassword,
  };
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
    `SELECT t.*, p.email, p.status AS account_status, p.must_change_password, p.last_login_at,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'id', ta.id,
                    'assignmentType', ta.assignment_type,
                    'academicSession', json_build_object('id', sess.id, 'name', sess.name),
                    'class', json_build_object('id', c.id, 'name', CASE WHEN st.name IS NOT NULL THEN c.name || ' (' || st.name || ') - Sec ' || sec.name ELSE c.name || ' - Sec ' || sec.name END),
                    'section', json_build_object('id', sec.id, 'name', sec.name),
                    'subject', CASE WHEN sub.id IS NOT NULL THEN json_build_object('id', sub.id, 'name', sub.name, 'code', sub.code) ELSE NULL END
                  )
                  ORDER BY sess.start_date DESC, c.display_order ASC, sec.name ASC
                )
                FROM public.teacher_allocations ta
                JOIN public.academic_sessions sess ON sess.id = ta.academic_session_id
                JOIN public.class_offerings co ON co.id = ta.class_offering_id
                JOIN public.classes c ON c.id = co.class_id
                LEFT JOIN public.streams st ON st.id = co.stream_id
                JOIN public.sections sec ON sec.id = ta.section_id
                LEFT JOIN public.subjects sub ON sub.id = ta.subject_id
                WHERE ta.school_id = t.school_id
                  AND ta.teacher_id = t.id
                  AND ta.status = 'active'
              ),
              '[]'::json
            ) AS allocations,
            COALESCE(
              (
                SELECT json_agg(DISTINCT sm.role)
                FROM public.school_memberships sm
                WHERE sm.school_id = t.school_id
                  AND sm.user_id = t.profile_id
                  AND sm.status = 'active'
                  AND sm.revoked_at IS NULL
              ),
              '[]'::json
            ) AS assigned_roles,
            COALESCE(
              (
                SELECT json_agg(DISTINCT perm_val)
                FROM public.school_memberships sm2,
                     LATERAL jsonb_array_elements_text(sm2.permissions) AS perm_val
                WHERE sm2.school_id = t.school_id
                  AND sm2.user_id = t.profile_id
                  AND sm2.status = 'active'
                  AND sm2.revoked_at IS NULL
              ),
              '[]'::json
            ) AS permissions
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
  newPassword?: string;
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
  return adminSetPasswordForUser({
    actor: params.actor,
    targetUserId: profileId,
    newPassword: params.newPassword,
    resourceType: 'teacher',
    resourceId: params.teacherId,
    requestId: params.requestId,
  });
}

export async function retryTeacherProvisioning(params: {
  actor: AuthenticatedActor;
  teacherId: string;
  email?: string;
  initialPassword?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'teachers.manage');
  const res = await dbQuery<{
    id: string;
    profile_id: string | null;
    employee_code: string;
    first_name: string;
    last_name: string;
    phone: string;
  }>(
    `SELECT id, profile_id, employee_code, first_name, last_name, phone
     FROM public.teachers WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.teacherId, params.actor.schoolId]
  );
  const t = res.rows[0];
  if (!t) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Teacher not found.', httpStatus: 404 });
  }
  const email =
    (params.email || '').trim().toLowerCase() ||
    `${t.employee_code.toLowerCase()}@teacher.${params.actor.schoolCode.toLowerCase()}.local`;

  const authInfo = await provisionAuthProfileIfNeeded({
    schoolId: params.actor.schoolId,
    email,
    fullName: `${t.first_name} ${t.last_name}`,
    phone: t.phone,
    role: 'teacher',
    initialPassword: params.initialPassword,
    loginIdentifiers: [
      { value: email, type: 'email' },
      { value: t.employee_code, type: 'employee_code' },
    ],
  });

  await dbQuery(
    `UPDATE public.teachers SET profile_id = COALESCE(profile_id, $2), updated_at = now()
     WHERE id = $1 AND school_id = $3`,
    [t.id, authInfo.userId, params.actor.schoolId]
  );

  await dbQuery(
    `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, changes_json)
     VALUES ($1, $2, $3, 'teacher.retry_provisioning', 'teacher', $4, $5, $6::jsonb)`,
    [
      params.actor.schoolId,
      params.actor.userId,
      params.actor.activeRole,
      t.id,
      params.requestId,
      JSON.stringify({ userId: authInfo.userId, provisioningMode: authInfo.provisioningMode }),
    ]
  );

  return {
    provisioningStatus: 'ready' as const,
    provisioningMode: authInfo.provisioningMode,
    activationLink: authInfo.activationLink,
    temporaryPassword: authInfo.temporaryPassword,
  };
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
    if (!params.actor.guardianId || params.actor.linkedStudentIds.size === 0) {
      return { periods: periodsRes.rows, slots: [] };
    }
    conditions.push(`EXISTS (
      SELECT 1
      FROM public.student_enrollments se
      JOIN public.student_guardians sg
        ON sg.student_id = se.student_id
       AND sg.school_id = se.school_id
      WHERE se.school_id = ts.school_id
        AND se.academic_session_id = ts.academic_session_id
        AND se.section_id = ts.section_id
        AND se.student_id = ANY($${idx++}::uuid[])
        AND sg.guardian_id = $${idx++}
        AND sg.verification_status = 'verified'
        AND sg.revoked_at IS NULL
        AND (sg.valid_to IS NULL OR sg.valid_to > now())
        AND sg.access_scope IN ('full', 'academics_only')
    )`);
    values.push(Array.from(params.actor.linkedStudentIds), params.actor.guardianId);
    if (params.sectionId) {
      conditions.push(`ts.section_id = $${idx++}`);
      values.push(params.sectionId);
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
    const secRes = await client.query<{
      session_status: string;
      school_id: string;
    }>(
      `SELECT sess.status AS session_status, sec.school_id
       FROM public.sections sec
       JOIN public.class_offerings co ON co.id = sec.class_offering_id AND co.school_id = sec.school_id
       JOIN public.academic_sessions sess ON sess.id = co.academic_session_id AND sess.school_id = co.school_id
       WHERE sec.id = $1 AND co.academic_session_id = $2 AND sec.school_id = $3
       LIMIT 1`,
      [params.sectionId, params.academicSessionId, params.actor.schoolId]
    );
    const secRow = secRes.rows[0];
    if (!secRow) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Section does not belong to the selected academic session.',
        httpStatus: 400,
      });
    }
    if (secRow.session_status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Timetable cannot be modified in an archived academic session.',
        httpStatus: 409,
      });
    }

    const periodCheck = await client.query<{ id: string }>(
      `SELECT id FROM public.school_periods WHERE id = $1 AND school_id = $2 LIMIT 1`,
      [params.periodId, params.actor.schoolId]
    );
    if ((periodCheck.rowCount ?? 0) === 0) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'School period not found.', httpStatus: 404 });
    }

    if (params.subjectId) {
      const subCheck = await client.query<{ id: string }>(
        `SELECT id FROM public.subjects WHERE id = $1 AND school_id = $2 AND status = 'active' LIMIT 1`,
        [params.subjectId, params.actor.schoolId]
      );
      if ((subCheck.rowCount ?? 0) === 0) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Subject not found.', httpStatus: 404 });
      }
    }

    if (params.teacherId) {
      const tCheck = await client.query<{ id: string }>(
        `SELECT id FROM public.teachers WHERE id = $1 AND school_id = $2 AND status = 'active' LIMIT 1`,
        [params.teacherId, params.actor.schoolId]
      );
      if ((tCheck.rowCount ?? 0) === 0) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Teacher not found or inactive.', httpStatus: 404 });
      }
    }

    const secConflict = await client.query<{ id: string }>(
      `SELECT id FROM public.timetable_slots
       WHERE school_id = $1
         AND academic_session_id = $2
         AND section_id = $3
         AND day_of_week = $4
         AND period_id = $5
         AND status = 'active'
       LIMIT 1`,
      [params.actor.schoolId, params.academicSessionId, params.sectionId, params.dayOfWeek, params.periodId]
    );
    if ((secConflict.rowCount ?? 0) > 0) {
      throw new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Section already has a class scheduled for this day and period.',
        httpStatus: 409,
      });
    }

    if (params.teacherId) {
      const teachConflict = await client.query<{ class_name: string; section_name: string }>(
        `SELECT c.name AS class_name, sec.name AS section_name
         FROM public.timetable_slots ts
         JOIN public.sections sec ON sec.id = ts.section_id
         JOIN public.class_offerings co ON co.id = sec.class_offering_id
         JOIN public.classes c ON c.id = co.class_id
         WHERE ts.school_id = $1
           AND ts.academic_session_id = $2
           AND ts.teacher_id = $3
           AND ts.day_of_week = $4
           AND ts.period_id = $5
           AND ts.status = 'active'
         LIMIT 1`,
        [params.actor.schoolId, params.academicSessionId, params.teacherId, params.dayOfWeek, params.periodId]
      );
      if ((teachConflict.rowCount ?? 0) > 0) {
        const cRow = teachConflict.rows[0]!;
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: `Teacher is already scheduled in ${cRow.class_name} (${cRow.section_name}) during this period.`,
          httpStatus: 409,
        });
      }
    }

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
    if (!hasTeacherTaskScope(params.actor, 'homework')) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Teacher homework capability is required.',
        httpStatus: 403,
      });
    }
    const values: unknown[] = [
      params.actor.schoolId,
      params.actor.teacherId ?? '00000000-0000-0000-0000-000000000000',
    ];
    const sessionClause = params.academicSessionId ? 'AND h.academic_session_id = $3' : '';
    if (params.academicSessionId) values.push(params.academicSessionId);

    const res = await dbQuery(
      `SELECT h.*, sub.name AS subject_name, sec.name AS section_name, c.name AS class_name
       FROM public.homework h
       JOIN public.subjects sub ON sub.id = h.subject_id
       JOIN public.sections sec ON sec.id = h.section_id
       JOIN public.class_offerings co ON co.id = sec.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       WHERE h.school_id = $1 AND h.teacher_id = $2 ${sessionClause}
       ORDER BY h.due_date DESC`,
      values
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
                  hs.status AS submission_status, hs.submission_text,
                  hs.attachment_asset_id AS submission_attachment_asset_id,
                  hs.teacher_feedback, hs.submitted_at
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
  const adminValues: unknown[] = [params.actor.schoolId];
  const adminSessionClause = params.academicSessionId ? 'AND h.academic_session_id = $2' : '';
  if (params.academicSessionId) adminValues.push(params.academicSessionId);

  const res = await dbQuery(
    `SELECT h.*, sub.name AS subject_name, sec.name AS section_name, c.name AS class_name
     FROM public.homework h
     JOIN public.subjects sub ON sub.id = h.subject_id
     JOIN public.sections sec ON sec.id = h.section_id
     JOIN public.class_offerings co ON co.id = sec.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     WHERE h.school_id = $1 ${adminSessionClause}
     ORDER BY h.due_date DESC LIMIT 100`,
    adminValues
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
  await assertTeacherSectionScope(params.actor, params.academicSessionId, params.sectionId, 'homework');
  if (!params.actor.teacherId && !hasPermission(params.actor, 'academics.manage')) {
    throw new DomainError({ code: ERROR_CODES.ACCESS_DENIED, message: 'Teacher profile required.', httpStatus: 403 });
  }

  const sessCheck = await dbQuery<{ status: string }>(
    `SELECT sess.status
     FROM public.academic_sessions sess
     JOIN public.class_offerings co ON co.academic_session_id = sess.id AND co.school_id = sess.school_id
     JOIN public.sections sec ON sec.class_offering_id = co.id AND sec.school_id = co.school_id
     WHERE sess.school_id = $1 AND sess.id = $2 AND sec.id = $3
     LIMIT 1`,
    [params.actor.schoolId, params.academicSessionId, params.sectionId]
  );
  const sessStatus = sessCheck.rows[0]?.status;
  if (!sessStatus) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Selected section does not belong to the selected academic session.',
      httpStatus: 400,
    });
  }
  if (sessStatus === 'archived' || sessStatus === 'draft') {
    throw new DomainError({
      code: ERROR_CODES.SESSION_LOCKED,
      message: 'Homework cannot be created in a draft or archived academic session.',
      httpStatus: 409,
    });
  }

  const subCheck = await dbQuery<{ id: string }>(
    `SELECT id FROM public.subjects WHERE id = $1 AND school_id = $2 AND status = 'active' LIMIT 1`,
    [params.subjectId, params.actor.schoolId]
  );
  if (subCheck.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Subject not found.', httpStatus: 404 });
  }

  if (params.actor.activeRole === 'teacher' && params.actor.teacherId) {
    const subjectAllocCheck = await dbQuery<{ id: string }>(
      `SELECT id
       FROM public.teacher_allocations
       WHERE school_id = $1
         AND teacher_id = $2
         AND academic_session_id = $3
         AND section_id = $4
         AND status = 'active'
         AND (assignment_type = 'class_teacher' OR subject_id = $5)
       LIMIT 1`,
      [params.actor.schoolId, params.actor.teacherId, params.academicSessionId, params.sectionId, params.subjectId]
    );
    if (subjectAllocCheck.rowCount === 0) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'You are not assigned to teach this subject in the selected class section.',
        httpStatus: 403,
      });
    }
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

  const res = await withTransaction(async (client) => {
    if (params.attachmentAssetId) {
      await assertAttachableMediaAsset(client, {
        schoolId: params.actor.schoolId,
        assetId: params.attachmentAssetId,
        allowedPurposes: ['homework_attachment'],
      });
    }

    return client.query(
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
  });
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

  const sessRes = await dbQuery<{ id: string; name: string; status: string }>(
    academicSessionId
      ? `SELECT id, name, status FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`
      : `SELECT id, name, status FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
    academicSessionId ? [actor.schoolId, academicSessionId] : [actor.schoolId]
  );
  const sess = sessRes.rows[0];
  if (!sess) {
    return {
      academicSession: null,
      studentsCount: 0,
      teachersCount: 0,
      assignedTeachersCount: 0,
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
  const canReadAttendance = hasAnyPermission(actor, ['attendance.read', 'attendance.manage']);
  const canReadExams = hasPermission(actor, 'exams.manage');
  const canReadAcademics = hasAnyPermission(actor, ['academics.manage', 'attendance.read', 'attendance.manage', 'exams.manage']);
  const canReadSetup = hasAnyPermission(actor, ['settings.manage', 'academics.manage']);

  const isHistoricalSession = sess.status === 'archived' || sess.status === 'closing';
  const cohortStatuses = isHistoricalSession
    ? ['active', 'completed', 'retained', 'graduated']
    : ['active', 'prepared'];

  const [
    stuCount,
    teachCount,
    allocatedTeachCount,
    admPending,
    feeSummary,
    reconOpen,
    todayPresent,
    classesCountRes,
    sectionsCountRes,
    markedSectionsRes,
    pendingExamsRes,
    setupSummaryRes,
  ] = await Promise.all([
    canReadStudents
      ? dbQuery<{ c: string }>(
        `SELECT count(*)::text AS c
           FROM public.student_enrollments
           WHERE school_id = $1
             AND academic_session_id = $2
             AND status::text = ANY($3::text[])`,
        [actor.schoolId, sess.id, cohortStatuses]
      )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadTeachers
      ? isHistoricalSession
        ? dbQuery<{ c: string }>(
          `SELECT count(DISTINCT ta.teacher_id)::text AS c
             FROM public.teacher_allocations ta
             WHERE ta.school_id = $1 AND ta.academic_session_id = $2`,
          [actor.schoolId, sess.id]
        )
        : dbQuery<{ c: string }>(
          `SELECT count(*)::text AS c FROM public.teachers WHERE school_id = $1 AND status = 'active'`,
          [actor.schoolId]
        )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadTeachers
      ? dbQuery<{ c: string }>(
        `SELECT count(DISTINCT ta.teacher_id)::text AS c
           FROM public.teacher_allocations ta
           WHERE ta.school_id = $1 AND ta.academic_session_id = $2`,
        [actor.schoolId, sess.id]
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
    canReadAttendance && sess.status === 'active'
      ? dbQuery<{ c: string }>(
        `SELECT count(*)::text AS c
           FROM public.attendance a
           WHERE a.school_id = $1
             AND a.academic_session_id = $2
             AND a.attendance_date = CURRENT_DATE
             AND a.status::text IN ('present', 'late', 'half_day')`,
        [actor.schoolId, sess.id]
      )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadAcademics
      ? dbQuery<{ c: string }>(
        `SELECT count(*)::text AS c
         FROM public.class_offerings
         WHERE school_id = $1 AND academic_session_id = $2 AND status = 'active'`,
        [actor.schoolId, sess.id]
      )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadAcademics || canReadAttendance
      ? dbQuery<{ c: string }>(
        `SELECT count(*)::text AS c
         FROM public.sections sec
         JOIN public.class_offerings co ON co.id = sec.class_offering_id
         WHERE co.school_id = $1 AND co.academic_session_id = $2 AND sec.status = 'active'`,
        [actor.schoolId, sess.id]
      )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadAttendance && sess.status === 'active'
      ? dbQuery<{ c: string }>(
        `SELECT count(DISTINCT se.section_id)::text AS c
         FROM public.attendance a
         JOIN public.student_enrollments se ON se.id = a.enrollment_id
         WHERE a.school_id = $1
           AND a.academic_session_id = $2
           AND a.attendance_date = CURRENT_DATE`,
        [actor.schoolId, sess.id]
      )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadExams
      ? dbQuery<{ c: string }>(
        `SELECT count(*)::text AS c
         FROM public.exams
         WHERE school_id = $1
           AND academic_session_id = $2
           AND is_published = false
           AND status IN ('draft', 'submitted', 'reviewed', 'correction_requested')`,
        [actor.schoolId, sess.id]
      )
      : Promise.resolve({ rows: [{ c: '0' }] }),
    canReadSetup
      ? dbQuery<{
        sessions_count: string;
        classes_count: string;
        subjects_count: string;
        teachers_count: string;
        fee_structures_count: string;
        has_school_settings: boolean;
      }>(
        `SELECT
           (SELECT count(*)::text FROM public.academic_sessions WHERE school_id = $1) AS sessions_count,
           (SELECT count(*)::text FROM public.class_offerings WHERE school_id = $1 AND academic_session_id = $2 AND status = 'active') AS classes_count,
           (SELECT count(*)::text FROM public.subjects WHERE school_id = $1 AND status = 'active') AS subjects_count,
           (SELECT count(*)::text FROM public.teachers WHERE school_id = $1 AND status = 'active') AS teachers_count,
           (SELECT count(*)::text FROM public.fee_structures WHERE school_id = $1 AND academic_session_id = $2 AND is_active = true) AS fee_structures_count,
           EXISTS(SELECT 1 FROM public.school_settings WHERE school_id = $1) AS has_school_settings`,
        [actor.schoolId, sess.id]
      )
      : Promise.resolve({ rows: [] }),
  ]);

  const recentActivities: Array<{
    id: string;
    category: string;
    title: string;
    detail: string;
    timestamp: Date;
    href: string;
  }> = [];

  if (canReadAdmissions) {
    const admActs = await dbQuery<{ id: string; application_number: string; student_first_name: string; student_last_name: string; status: string; updated_at: Date }>(
      `SELECT id, application_number, student_first_name, student_last_name, status, updated_at
       FROM public.admissions
       WHERE school_id = $1 AND academic_session_id = $2
       ORDER BY updated_at DESC LIMIT 3`,
      [actor.schoolId, sess.id]
    );
    for (const row of admActs.rows) {
      recentActivities.push({
        id: `adm-${row.id}`,
        category: 'Admissions',
        title: `${row.student_first_name} ${row.student_last_name}`,
        detail: `${row.application_number} • ${row.status.replace('_', ' ')}`,
        timestamp: row.updated_at,
        href: '/admin/admissions',
      });
    }
  }

  if (canReadFinance) {
    const payActs = await dbQuery<{
      id: string;
      receipt_number: string | null;
      allocated_paise: string;
      method: string;
      posted_at: Date;
    }>(
      `SELECT fp.id,
              MAX(r.receipt_number) AS receipt_number,
              COALESCE(SUM(pa.amount_paise), 0)::text AS allocated_paise,
              fp.method,
              fp.posted_at
       FROM public.fee_payments fp
       JOIN public.payment_allocations pa
         ON pa.payment_id = fp.id
        AND pa.school_id = fp.school_id
       JOIN public.student_fees sf
         ON sf.id = pa.student_fee_id
        AND sf.school_id = pa.school_id
       LEFT JOIN public.receipts r
         ON r.payment_id = fp.id
        AND r.school_id = fp.school_id
       WHERE fp.school_id = $1
         AND fp.status = 'posted'
         AND sf.academic_session_id = $2
       GROUP BY fp.id, fp.method, fp.posted_at
       ORDER BY fp.posted_at DESC, fp.id DESC
       LIMIT 3`,
      [actor.schoolId, sess.id]
    );
    for (const row of payActs.rows) {
      const receiptTitle = row.receipt_number
        ? `Receipt ${row.receipt_number}`
        : `Payment ${row.id.slice(0, 8)}`;
      recentActivities.push({
        id: `pay-${row.id}`,
        category: 'Fees',
        title: receiptTitle,
        detail: `₹${(Number(row.allocated_paise) / 100).toLocaleString('en-IN')} (${row.method.toUpperCase()} · ${sess.name})`,
        timestamp: row.posted_at,
        href: '/admin/fees',
      });
    }
  }

  recentActivities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const setupRow = setupSummaryRes.rows[0];
  const setupSteps = setupRow
    ? {
        schoolInfoConfigured: Boolean(setupRow.has_school_settings),
        academicSessionConfigured: Number(setupRow.sessions_count) > 0,
        classesConfigured: Number(setupRow.classes_count) > 0,
        subjectsConfigured: Number(setupRow.subjects_count) > 0,
        teachersConfigured: Number(setupRow.teachers_count) > 0,
        feeStructureConfigured: Number(setupRow.fee_structures_count) > 0,
      }
    : null;
  const setupCompletedSteps = setupSteps
    ? Object.values(setupSteps).filter(Boolean).length
    : 6;

  return {
    academicSession: sess,
    studentsCount: canReadStudents ? Number(stuCount.rows[0]?.c ?? 0) : null,
    teachersCount: canReadTeachers ? Number(teachCount.rows[0]?.c ?? 0) : null,
    assignedTeachersCount: canReadTeachers ? Number(allocatedTeachCount.rows[0]?.c ?? 0) : null,
    classesCount: canReadAcademics ? Number(classesCountRes.rows[0]?.c ?? 0) : null,
    sectionsCount: canReadAcademics || canReadAttendance ? Number(sectionsCountRes.rows[0]?.c ?? 0) : null,
    pendingAdmissionsCount: canReadAdmissions ? Number(admPending.rows[0]?.c ?? 0) : null,
    todayPresentCount: canReadAttendance ? Number(todayPresent.rows[0]?.c ?? 0) : null,
    attendanceMarkedSectionsCount: canReadAttendance ? Number(markedSectionsRes.rows[0]?.c ?? 0) : null,
    pendingExamReviewsCount: canReadExams ? Number(pendingExamsRes.rows[0]?.c ?? 0) : null,
    feeDuePaise: canReadFinance ? Number(feeSummary.rows[0]?.due_paise ?? 0) : null,
    feeCollectedPaise: canReadFinance ? Number(feeSummary.rows[0]?.paid_paise ?? 0) : null,
    reconciliationOpenCount: canReadFinance ? Number(reconOpen.rows[0]?.c ?? 0) : null,
    recentActivities: recentActivities.slice(0, 6),
    setupStatus: setupSteps
      ? {
          isComplete: setupCompletedSteps >= 6,
          completedSteps: setupCompletedSteps,
          totalSteps: 6,
          steps: setupSteps,
        }
      : null,
    capabilities: {
      students: canReadStudents,
      teachers: canReadTeachers,
      admissions: canReadAdmissions,
      finance: canReadFinance,
      attendance: canReadAttendance,
      exams: canReadExams,
      academics: canReadAcademics,
      setup: canReadSetup,
    },
  };
}

async function dispatchOutboxEvent(
  client: TxClient,
  evt: {
    id: string;
    school_id: string | null;
    event_type: string;
    event_key: string;
    payload_json: Record<string, unknown>;
  }
) {
  const schoolId = evt.school_id;
  if (!schoolId) {
    throw new PermanentOutboxError(`Outbox event ${evt.event_type} (${evt.id}) is missing school_id.`);
  }
  const payload = evt.payload_json || {};

  switch (evt.event_type) {
    case 'exam.published': {
      const examName = String(payload.examName || 'Examination');
      const examId = typeof payload.examId === 'string' ? payload.examId : null;
      if (examId) {
        await client.query(
          `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
           SELECT DISTINCT $1, recipients.target_user_id, 'Exam Results Published', $2, 'info', '/student/results'
           FROM (
             SELECT st.profile_id AS target_user_id
             FROM public.exams ex
             JOIN public.exam_subjects es ON es.exam_id = ex.id AND es.school_id = ex.school_id
             JOIN public.student_enrollments se
               ON se.school_id = ex.school_id
              AND se.academic_session_id = ex.academic_session_id
              AND se.class_offering_id = es.class_offering_id
             JOIN public.students st ON st.id = se.student_id AND st.school_id = se.school_id
             WHERE ex.school_id = $1 AND ex.id = $3 AND st.profile_id IS NOT NULL
             UNION
             SELECT g.profile_id AS target_user_id
             FROM public.exams ex
             JOIN public.exam_subjects es ON es.exam_id = ex.id AND es.school_id = ex.school_id
             JOIN public.student_enrollments se
               ON se.school_id = ex.school_id
              AND se.academic_session_id = ex.academic_session_id
              AND se.class_offering_id = es.class_offering_id
             JOIN public.student_guardians sg ON sg.student_id = se.student_id AND sg.school_id = se.school_id
             JOIN public.guardians g ON g.id = sg.guardian_id AND g.school_id = sg.school_id
             WHERE ex.school_id = $1 AND ex.id = $3
               AND sg.verification_status = 'verified'
               AND sg.revoked_at IS NULL
               AND (sg.valid_to IS NULL OR sg.valid_to > now())
               AND sg.access_scope IN ('full', 'academics_only')
               AND g.profile_id IS NOT NULL
           ) recipients
           JOIN public.school_memberships m
             ON m.school_id = $1 AND m.user_id = recipients.target_user_id AND m.status = 'active'`,
          [schoolId, `Results for ${examName} are now available.`, examId]
        );
      } else {
        await client.query(
          `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
           SELECT DISTINCT m.school_id, m.user_id, 'Exam Results Published', $2, 'info', '/student/results'
           FROM public.school_memberships m
           WHERE m.school_id = $1 AND m.role IN ('student', 'guardian') AND m.status = 'active'`,
          [schoolId, `Results for ${examName} are now available.`]
        );
      }
      return;
    }

    case 'payment.posted': {
      const studentId = typeof payload.studentId === 'string' ? payload.studentId : null;
      if (!studentId) {
        throw new PermanentOutboxError('payment.posted payload missing studentId.');
      }
      const receiptNo = typeof payload.receiptNumber === 'string' && payload.receiptNumber ? payload.receiptNumber : 'Receipt';
      const amountPaise = Number(payload.amountPaise ?? 0);
      const amountLabel = amountPaise > 0 ? ` (₹${(amountPaise / 100).toFixed(2)})` : '';
      await client.query(
        `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
         SELECT DISTINCT $1, recipients.target_user_id, 'Fee Payment Posted', $2, 'info', '/student/fees'
         FROM (
           SELECT st.profile_id AS target_user_id
           FROM public.students st
           WHERE st.school_id = $1 AND st.id = $3 AND st.profile_id IS NOT NULL
           UNION
           SELECT g.profile_id AS target_user_id
           FROM public.student_guardians sg
           JOIN public.guardians g ON g.id = sg.guardian_id AND g.school_id = sg.school_id
           WHERE sg.school_id = $1 AND sg.student_id = $3
             AND sg.verification_status = 'verified'
             AND sg.revoked_at IS NULL
             AND (sg.valid_to IS NULL OR sg.valid_to > now())
             AND sg.access_scope IN ('full', 'fees_only')
             AND g.profile_id IS NOT NULL
         ) recipients
         JOIN public.school_memberships m
           ON m.school_id = $1 AND m.user_id = recipients.target_user_id AND m.status = 'active'`,
        [schoolId, `Fee payment ${receiptNo}${amountLabel} has been recorded.`, studentId]
      );
      return;
    }

    case 'student.enrolled': {
      const studentId = typeof payload.studentId === 'string' ? payload.studentId : null;
      if (!studentId) {
        throw new PermanentOutboxError('student.enrolled payload missing studentId.');
      }
      const admNo = typeof payload.admissionNumber === 'string' ? ` (${payload.admissionNumber})` : '';
      await client.query(
        `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
         SELECT DISTINCT $1, recipients.target_user_id, 'Enrollment Confirmed', $2, 'info', '/parent'
         FROM (
           SELECT st.profile_id AS target_user_id
           FROM public.students st
           WHERE st.school_id = $1 AND st.id = $3 AND st.profile_id IS NOT NULL
           UNION
           SELECT g.profile_id AS target_user_id
           FROM public.student_guardians sg
           JOIN public.guardians g ON g.id = sg.guardian_id AND g.school_id = sg.school_id
           WHERE sg.school_id = $1 AND sg.student_id = $3
             AND sg.verification_status = 'verified'
             AND sg.revoked_at IS NULL
             AND (sg.valid_to IS NULL OR sg.valid_to > now())
             AND g.profile_id IS NOT NULL
         ) recipients
         JOIN public.school_memberships m
           ON m.school_id = $1 AND m.user_id = recipients.target_user_id AND m.status = 'active'`,
        [schoolId, `Student enrollment${admNo} has been confirmed cleanly.`, studentId]
      );
      return;
    }

    case 'admission.received':
    case 'admission.submitted': {
      const appNo = typeof payload.applicationNumber === 'string' ? payload.applicationNumber : 'New Inquiry';
      await client.query(
        `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
         SELECT DISTINCT m.school_id, m.user_id, 'New Admission Application', $2, 'info', '/admin/admissions'
         FROM public.school_memberships m
         WHERE m.school_id = $1 AND m.role IN ('owner', 'admin') AND m.status = 'active'`,
        [schoolId, `Application ${appNo} has been submitted and awaits review.`]
      );
      return;
    }

    case 'promotions.completed': {
      const count = Number(payload.processedCount ?? payload.itemCount ?? 0);
      const summaryText = count > 0 ? `Batch promotion completed for ${count} students.` : 'Academic promotion batch completed.';
      await client.query(
        `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
         SELECT DISTINCT m.school_id, m.user_id, 'Promotions Executed', $2, 'info', '/admin/promotions'
         FROM public.school_memberships m
         WHERE m.school_id = $1 AND m.role IN ('owner', 'admin') AND m.status = 'active'`,
        [schoolId, summaryText]
      );
      return;
    }

    case 'students.bulk_imported': {
      const imported = Number(payload.importedCount ?? payload.count ?? 0);
      const msg = imported > 0 ? `${imported} student records imported cleanly.` : 'Student bulk import finished.';
      await client.query(
        `INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
         SELECT DISTINCT m.school_id, m.user_id, 'Student Bulk Import Finished', $2, 'info', '/admin/students'
         FROM public.school_memberships m
         WHERE m.school_id = $1 AND m.role IN ('owner', 'admin') AND m.status = 'active'`,
        [schoolId, msg]
      );
      return;
    }

    case 'student.provision_retry': {
      const studentId = typeof payload.studentId === 'string' ? payload.studentId : null;
      if (!studentId) {
        throw new PermanentOutboxError('student.provision_retry payload missing studentId.');
      }
      let schoolCode = typeof payload.schoolCode === 'string' ? payload.schoolCode : '';
      if (!schoolCode) {
        const scRes = await client.query<{ code: string }>(`SELECT code FROM public.schools WHERE id = $1 LIMIT 1`, [schoolId]);
        schoolCode = scRes.rows[0]?.code || 'SDIC';
      }
      const admissionId = typeof payload.admissionId === 'string' ? payload.admissionId : null;
      const result = await provisionEnrolledStudentAccount({
        schoolId,
        schoolCode,
        studentId,
        admissionId,
        skipOutboxEnqueue: true,
      });
      if (result.provisioningStatus === 'failed') {
        throw new Error(result.error || 'Student account provisioning failed.');
      }
      return;
    }

    case 'media.orphan_cleanup': {
      await cleanupExpiredDraftsAndOrphanMedia({
        schoolId: evt.school_id ?? undefined,
        dryRun: evt.payload_json.dryRun === true,
      });
      return;
    }

    default:
      throw new PermanentOutboxError(`Unsupported outbox event_type: ${evt.event_type}`);
  }
}

export interface OutboxBatchOptions {
  batchSize?: number;
  maxTotalRecords?: number;
  maxDurationMs?: number;
  schoolId?: string;
}

export async function processDueOutboxBatch(
  limitOrOptions: number | OutboxBatchOptions = 25,
  schoolIdArg?: string
) {
  const opts: OutboxBatchOptions =
    typeof limitOrOptions === 'number'
      ? {
          batchSize: limitOrOptions,
          maxTotalRecords: Math.max(limitOrOptions, 100),
          maxDurationMs: 8500,
          schoolId: schoolIdArg,
        }
      : limitOrOptions;

  const batchSize = Math.min(50, Math.max(1, opts.batchSize ?? 25));
  const maxTotalRecords = Math.min(500, Math.max(batchSize, opts.maxTotalRecords ?? 200));
  const maxDurationMs = Math.min(45000, Math.max(1000, opts.maxDurationMs ?? 8500));
  const schoolId = opts.schoolId ?? schoolIdArg;
  const startedAt = Date.now();

  let claimedTotal = 0;
  let processed = 0;
  let retried = 0;
  let deadLettered = 0;
  let stoppedEarly = false;
  let stopReason: 'drained' | 'time_budget' | 'record_limit' = 'drained';

  while (claimedTotal < maxTotalRecords) {
    if (Date.now() - startedAt >= maxDurationMs) {
      stoppedEarly = true;
      stopReason = 'time_budget';
      break;
    }

    const sliceLimit = Math.min(batchSize, maxTotalRecords - claimedTotal);
    const claimed = await withTransaction(async (client) => {
      const dueRes = await client.query<{
        id: string;
        school_id: string | null;
        event_type: string;
        event_key: string;
        payload_json: Record<string, unknown>;
        attempt_count: number;
      }>(
        `WITH due AS (
           SELECT id
           FROM public.outbox_events
           WHERE status IN ('pending', 'processing')
             AND next_attempt_at <= now()
             AND (locked_until IS NULL OR locked_until < now())
             AND ($2::uuid IS NULL OR school_id = $2)
           ORDER BY created_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE public.outbox_events o
         SET status = 'processing',
             locked_until = now() + interval '2 minutes'
         FROM due
         WHERE o.id = due.id
         RETURNING o.id, o.school_id, o.event_type, o.event_key, o.payload_json, o.attempt_count`,
        [sliceLimit, schoolId ?? null]
      );
      return dueRes.rows;
    });

    if (claimed.length === 0) {
      stopReason = 'drained';
      break;
    }

    claimedTotal += claimed.length;
    let leaseRenewedAt = Date.now();

    for (let idx = 0; idx < claimed.length; idx++) {
      const evt = claimed[idx]!;
      // Renew claim leases every 30s so long-running handlers never allow duplicate parallel workers to steal rows mid-batch.
      if (Date.now() - leaseRenewedAt >= 30_000) {
        const remainingIds = claimed.slice(idx).map((item) => item.id);
        if (remainingIds.length > 0) {
          await dbQuery(
            `UPDATE public.outbox_events
             SET locked_until = now() + interval '2 minutes',
                 updated_at = now()
             WHERE id = ANY($1::uuid[])
               AND status = 'processing'`,
            [remainingIds]
          ).catch(() => undefined);
        }
        leaseRenewedAt = Date.now();
      }

      try {
        await withTransaction(async (client) => {
          await dispatchOutboxEvent(client, evt);
          const doneRes = await client.query<{ id: string }>(
            `UPDATE public.outbox_events
             SET status = 'processed', processed_at = now(), last_error = NULL, locked_until = NULL
             WHERE id = $1
               AND status = 'processing'
               AND (locked_until IS NULL OR locked_until > now())
             RETURNING id`,
            [evt.id]
          );
          if (doneRes.rowCount === 0) {
            throw new Error(`Outbox lease lost before completion for event ${evt.id}`);
          }
        });
        processed++;
      } catch (err) {
        const msg = (err instanceof Error ? err.message : String(err)).slice(0, 1000);
        const nextAttempts = evt.attempt_count + 1;
        const dead = err instanceof PermanentOutboxError || nextAttempts >= 5;
        const backoffSec = Math.min(3600, Math.pow(2, nextAttempts) * 15);
        await dbQuery(
          `UPDATE public.outbox_events
           SET status = $2,
               attempt_count = $3,
               next_attempt_at = now() + ($4 || ' seconds')::interval,
               last_error = $5,
               locked_until = NULL
           WHERE id = $1
             AND status = 'processing'`,
          [evt.id, dead ? 'dead_letter' : 'pending', nextAttempts, String(backoffSec), msg]
        );
        if (dead) deadLettered++;
        else retried++;
      }

      if (Date.now() - startedAt >= maxDurationMs) {
        stoppedEarly = true;
        stopReason = 'time_budget';
        break;
      }
    }

    if (stoppedEarly || claimed.length < sliceLimit) {
      break;
    }
  }

  const remainingRes = await dbQuery<{ remaining: string }>(
    `SELECT count(*)::text AS remaining
     FROM public.outbox_events
     WHERE status IN ('pending', 'processing')
       AND next_attempt_at <= now()
       AND (locked_until IS NULL OR locked_until < now())
       AND ($1::uuid IS NULL OR school_id = $1)`,
    [schoolId ?? null]
  );
  const remainingDueCount = Number(remainingRes.rows[0]?.remaining ?? 0);
  if (!stoppedEarly && remainingDueCount > 0 && claimedTotal >= maxTotalRecords) {
    stoppedEarly = true;
    stopReason = 'record_limit';
  }
  const durationMs = Date.now() - startedAt;

  const jobStatus =
    deadLettered > 0 && processed === 0
      ? 'failed'
      : retried > 0 || deadLettered > 0 || stoppedEarly
        ? 'partial'
        : 'succeeded';

  await dbQuery(
    `INSERT INTO public.job_runs (job_name, status, details_json, finished_at)
     VALUES ('outbox.worker', $1, $2::jsonb, now())`,
    [
      jobStatus,
      JSON.stringify({
        claimed: claimedTotal,
        processed,
        retried,
        deadLettered,
        remainingDueCount,
        durationMs,
        stoppedEarly,
        stopReason,
      }),
    ]
  );

  return {
    claimed: claimedTotal,
    processed,
    retried,
    deadLettered,
    remainingDueCount,
    durationMs,
    stoppedEarly,
    stopReason,
  };
}

export async function getOperationsHealthSummary(actor: AuthenticatedActor) {
  requireFullAdmin(actor);

  const [countsRes, failedOutboxRes, jobsRes, reconRes, provRes] = await Promise.all([
    dbQuery<{ status: string; c: string }>(
      `SELECT status, count(*)::text AS c
       FROM public.outbox_events
       WHERE school_id = $1
       GROUP BY status`,
      [actor.schoolId]
    ),
    dbQuery(
      `SELECT id, event_type, event_key, status, attempt_count, next_attempt_at, last_error, created_at
       FROM public.outbox_events
       WHERE school_id = $1
         AND (status = 'dead_letter' OR (status IN ('pending', 'processing') AND last_error IS NOT NULL))
       ORDER BY created_at DESC
       LIMIT 25`,
      [actor.schoolId]
    ),
    dbQuery(
      `SELECT id, job_name, status, details_json, started_at, finished_at
       FROM public.job_runs
       ORDER BY COALESCE(finished_at, started_at) DESC
       LIMIT 15`
    ),
    dbQuery<{ c: string }>(
      `SELECT count(*)::text AS c
       FROM public.payment_reconciliations
       WHERE school_id = $1 AND state = 'open'`,
      [actor.schoolId]
    ),
    dbQuery(
      `SELECT id, admission_number, first_name, last_name, provisioning_status, provisioning_error, updated_at
       FROM public.students
       WHERE school_id = $1 AND provisioning_status IN ('failed', 'pending_retry')
       ORDER BY updated_at DESC
       LIMIT 25`,
      [actor.schoolId]
    ),
  ]);

  const outboxCounts = { pending: 0, processing: 0, processed: 0, dead_letter: 0 };
  for (const row of countsRes.rows) {
    if (row.status in outboxCounts) {
      outboxCounts[row.status as keyof typeof outboxCounts] = Number(row.c);
    }
  }

  return {
    outboxCounts,
    deadLetterEvents: failedOutboxRes.rows,
    recentJobRuns: jobsRes.rows,
    openReconciliationsCount: Number(reconRes.rows[0]?.c ?? 0),
    failedProvisioningStudents: provRes.rows,
  };
}

export async function requeueOutboxEvents(params: {
  actor: AuthenticatedActor;
  eventId?: string;
  processNow?: boolean;
  requestId: string;
}) {
  requireFullAdmin(params.actor);

  const requeued = await withTransaction(async (client) => {
    const res = await client.query<{ id: string; event_type: string }>(
      params.eventId
        ? `UPDATE public.outbox_events
           SET status = 'pending', attempt_count = 0, next_attempt_at = now(), locked_until = NULL
           WHERE school_id = $1 AND id = $2 AND status IN ('dead_letter', 'pending')
           RETURNING id, event_type`
        : `UPDATE public.outbox_events
           SET status = 'pending', attempt_count = 0, next_attempt_at = now(), locked_until = NULL
           WHERE school_id = $1 AND status = 'dead_letter'
           RETURNING id, event_type`,
      params.eventId ? [params.actor.schoolId, params.eventId] : [params.actor.schoolId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'ops.outbox_requeue',
      resourceType: 'outbox_event',
      resourceId: params.eventId ?? null,
      requestId: params.requestId,
      changes: { requeuedCount: res.rowCount ?? 0 },
    });

    return res.rowCount ?? 0;
  });

  const batchResult =
    params.processNow !== false
      ? await processDueOutboxBatch({
          batchSize: 25,
          maxTotalRecords: 100,
          maxDurationMs: 8500,
          schoolId: params.actor.schoolId,
        })
      : null;

  return { requeuedCount: requeued, batchResult };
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
      session_status: string;
    }>(
      `SELECT hw.id, hw.academic_session_id, hw.section_id, hw.status, sess.status AS session_status
       FROM public.homework hw
       JOIN public.academic_sessions sess ON sess.id = hw.academic_session_id
       WHERE hw.id = $1 AND hw.school_id = $2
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
    if (hw.session_status === 'archived' || hw.session_status === 'draft') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Homework submissions are closed for draft or archived academic sessions.',
        httpStatus: 409,
      });
    }

    if (params.attachmentAssetId) {
      await assertAttachableMediaAsset(client, {
        schoolId: params.actor.schoolId,
        assetId: params.attachmentAssetId,
        allowedPurposes: ['homework_submission'],
      });
      const ownerRes = await client.query<{ owner_type: string | null; owner_id: string | null }>(
        `SELECT owner_type, owner_id
         FROM public.media_assets
         WHERE id = $1 AND school_id = $2
         LIMIT 1`,
        [params.attachmentAssetId, params.actor.schoolId]
      );
      const ownerRow = ownerRes.rows[0];
      if (
        !ownerRow ||
        (ownerRow.owner_type && ownerRow.owner_type !== 'student') ||
        (ownerRow.owner_type === 'student' && ownerRow.owner_id && ownerRow.owner_id !== params.actor.studentId)
      ) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Homework submission attachment belongs to another student.',
          httpStatus: 403,
        });
      }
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
  await assertTeacherSectionScope(params.actor, hw.academic_session_id, hw.section_id, 'homework');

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
    const hwRes = await client.query<{
      id: string;
      academic_session_id: string;
      section_id: string;
      session_status: string;
    }>(
      `SELECT hw.id, hw.academic_session_id, hw.section_id, sess.status AS session_status
       FROM public.homework hw
       JOIN public.academic_sessions sess ON sess.id = hw.academic_session_id
       WHERE hw.id = $1 AND hw.school_id = $2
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
    if (hw.session_status === 'archived') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Homework reviews are locked for archived academic sessions.',
        httpStatus: 409,
      });
    }
    await assertTeacherSectionScope(params.actor, hw.academic_session_id, hw.section_id, 'homework');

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
