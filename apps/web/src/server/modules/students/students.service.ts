import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, adminSetPasswordForUser } from '../../auth/auth.service';
import { assertStudentProfileAccess, requirePermission } from '../../auth/guards';
import { dbQuery, enqueueOutboxEvent, withRlsTransaction, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';
import { resolveSessionYearCode } from '../academics/session-year';
import { provisionAuthProfileIfNeeded, provisionEnrolledStudentAccount } from '../admissions/admissions.service';
import { generateInitialEnrollmentFeesTx } from '../finance/finance.service';
import { assertSectionCapacityAvailable } from '../promotion/promotion.service';

export async function listScopedStudents(
  actor: AuthenticatedActor,
  filters: {
    academicSessionId?: string;
    classOfferingId?: string;
    classId?: string;
    sectionId?: string;
    search?: string;
    page?: number;
    limit?: number;
  }
) {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.min(100, Math.max(1, filters.limit ?? 25));
  const offset = (page - 1) * limit;

  const conditions = ['s.school_id = $1'];
  const values: unknown[] = [actor.schoolId];
  let idx = 2;

  if (actor.activeRole === 'teacher') {
    if (!actor.teacherId) return { items: [], meta: { page, limit, total: 0, totalPages: 1 } };
    conditions.push(`EXISTS (
      SELECT 1 FROM public.teacher_allocations ta
      WHERE ta.school_id = s.school_id
        AND ta.teacher_id = $${idx++}
        AND ta.section_id = se.section_id
        AND ta.academic_session_id = se.academic_session_id
        AND ta.status = 'active'
    )`);
    values.push(actor.teacherId);
  } else if (actor.activeRole === 'student') {
    conditions.push(`s.id = $${idx++}`);
    values.push(actor.studentId ?? '00000000-0000-0000-0000-000000000000');
  } else if (actor.activeRole === 'guardian') {
    const ids = Array.from(actor.linkedStudentIds);
    if (ids.length === 0) return { items: [], meta: { page, limit, total: 0, totalPages: 1 } };
    conditions.push(`s.id = ANY($${idx++}::uuid[])`);
    values.push(ids);
  } else {
    requirePermission(actor, 'students.read');
  }

  if (filters.academicSessionId) {
    conditions.push(`se.academic_session_id = $${idx++}`);
    values.push(filters.academicSessionId);
  } else {
    conditions.push(`sess.is_default = true`);
  }

  if (filters.classOfferingId) {
    conditions.push(`se.class_offering_id = $${idx++}`);
    values.push(filters.classOfferingId);
  }
  if (filters.classId) {
    conditions.push(`co.class_id = $${idx++}`);
    values.push(filters.classId);
  }
  if (filters.sectionId) {
    conditions.push(`se.section_id = $${idx++}`);
    values.push(filters.sectionId);
  }
  if (filters.search) {
    conditions.push(
      `(s.admission_number ILIKE $${idx} OR s.first_name ILIKE $${idx} OR s.last_name ILIKE $${idx} OR COALESCE(se.roll_number,'') ILIKE $${idx})`
    );
    values.push(`%${filters.search.trim()}%`);
    idx++;
  }

  const whereSql = conditions.join(' AND ');
  const { total, items } = await withRlsTransaction(
    { userId: actor.userId, role: 'authenticated' },
    async (client) => {
      const countRes = await client.query<{ total: string }>(
        `SELECT count(*)::text AS total
         FROM public.students s
         JOIN public.student_enrollments se ON se.student_id = s.id AND se.school_id = s.school_id
         JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
         WHERE ${whereSql}`,
        values
      );

      const itemsRes = await client.query(
        `SELECT s.id, s.admission_number, s.first_name, s.middle_name, s.last_name, s.gender, s.date_of_birth,
                s.identity_status, s.provisioning_status, s.provisioning_error,
                se.id AS enrollment_id, se.academic_session_id, sess.name AS session_name,
                se.class_offering_id, c.name AS class_name, sec.id AS section_id, sec.name AS section_name,
                se.roll_number, se.status AS enrollment_status
         FROM public.students s
         JOIN public.student_enrollments se ON se.student_id = s.id AND se.school_id = s.school_id
         JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
         JOIN public.class_offerings co ON co.id = se.class_offering_id
         JOIN public.classes c ON c.id = co.class_id
         JOIN public.sections sec ON sec.id = se.section_id
         WHERE ${whereSql}
         ORDER BY c.display_order ASC, sec.name ASC, se.roll_number ASC NULLS LAST, s.first_name ASC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...values, limit, offset]
      );

      return { total: Number(countRes.rows[0]?.total ?? 0), items: itemsRes.rows };
    }
  );

  return {
    items,
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getStudentWithEnrollmentHistory(actor: AuthenticatedActor, studentId: string) {
  await assertStudentProfileAccess(actor, studentId);

  return withRlsTransaction({ userId: actor.userId, role: 'authenticated' }, async (client) => {
    const stuRes = await client.query(
      `SELECT s.id, s.school_id, s.admission_number, s.first_name, s.middle_name, s.last_name,
              s.date_of_birth, s.gender, s.blood_group, s.category, s.initial_admitted_at,
              s.contact_phone, s.address_line1, s.address_line2, s.city, s.state, s.pincode,
              s.emergency_contact, s.identity_status, s.profile_photo_asset_id
       FROM public.students s
       WHERE s.id = $1 AND s.school_id = $2
       LIMIT 1`,
      [studentId, actor.schoolId]
    );

    const student = stuRes.rows[0];
    if (!student) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Student not found.', httpStatus: 404 });
    }

    const enrollmentsRes = await client.query(
      `SELECT se.id, se.academic_session_id, sess.name AS session_name, sess.status AS session_status,
              co.id AS class_offering_id, c.name AS class_name, st.name AS stream_name,
              sec.id AS section_id, sec.name AS section_name, se.roll_number, se.status,
              se.entry_type, se.enrolled_at, se.completed_at
       FROM public.student_enrollments se
       JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
       JOIN public.class_offerings co ON co.id = se.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.streams st ON st.id = co.stream_id
       JOIN public.sections sec ON sec.id = se.section_id
       WHERE se.student_id = $1 AND se.school_id = $2
       ORDER BY sess.start_date DESC`,
      [studentId, actor.schoolId]
    );

    const guardiansRes = await client.query(
      `SELECT sg.id AS link_id, g.id AS guardian_id, g.full_name, g.email, g.phone,
              sg.relationship, sg.verification_status, sg.access_scope, sg.is_primary, sg.revoked_at
       FROM public.student_guardians sg
       JOIN public.guardians g ON g.id = sg.guardian_id
       WHERE sg.student_id = $1 AND sg.school_id = $2`,
      [studentId, actor.schoolId]
    );

    return {
      student,
      enrollments: enrollmentsRes.rows,
      guardians: guardiansRes.rows,
    };
  });
}

export async function inviteAndLinkGuardian(params: {
  actor: AuthenticatedActor;
  studentId: string;
  fullName: string;
  email?: string;
  phone: string;
  relationship: 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other';
  accessScope: 'full' | 'academics_only' | 'fees_only';
  isPrimary: boolean;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  const stuCheck = await dbQuery<{ id: string }>(
    `SELECT id FROM public.students WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.studentId, params.actor.schoolId]
  );
  if (stuCheck.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Student not found.', httpStatus: 404 });
  }

  const normalizedPhone = params.phone.replace(/\s+/g, '');
  const loginEmail = (params.email || `${normalizedPhone}@guardian.${params.actor.schoolCode.toLowerCase()}.local`).toLowerCase();

  const authInfo = await provisionAuthProfileIfNeeded({
    schoolId: params.actor.schoolId,
    email: loginEmail,
    fullName: params.fullName,
    phone: normalizedPhone,
    role: 'guardian',
    loginIdentifiers: [
      { value: loginEmail, type: 'email' },
      { value: normalizedPhone, type: 'phone' },
    ],
  });

  return withTransaction(async (client) => {
    const gRes = await client.query<{ id: string }>(
      `INSERT INTO public.guardians (school_id, profile_id, full_name, email, phone)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (school_id, profile_id) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, updated_at = now()
       RETURNING id`,
      [params.actor.schoolId, authInfo.userId, params.fullName, loginEmail, normalizedPhone]
    );

    const linkRes = await client.query(
      `INSERT INTO public.student_guardians (
         school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at
       ) VALUES ($1, $2, $3, $4, 'verified', $5, $6, $7, now())
       ON CONFLICT (school_id, student_id, guardian_id) DO UPDATE SET
         verification_status = 'verified',
         access_scope = EXCLUDED.access_scope,
         revoked_at = NULL,
         revoke_reason = NULL,
         updated_at = now()
       RETURNING *`,
      [params.actor.schoolId, params.studentId, gRes.rows[0]!.id, params.relationship, params.accessScope, params.isPrimary, params.actor.userId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'guardian.link_verified',
      resourceType: 'student_guardian',
      resourceId: linkRes.rows[0].id,
      requestId: params.requestId,
      changes: { studentId: params.studentId, accessScope: params.accessScope },
    });

    return linkRes.rows[0];
  });
}

export async function revokeGuardianLink(params: {
  actor: AuthenticatedActor;
  linkId: string;
  reason: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  return withTransaction(async (client) => {
    const res = await client.query(
      `UPDATE public.student_guardians
       SET verification_status = 'revoked', revoked_at = now(), revoke_reason = $3, updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [params.linkId, params.actor.schoolId, params.reason]
    );
    if (res.rowCount === 0) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Guardian link not found.', httpStatus: 404 });
    }
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'guardian.revoke',
      resourceType: 'student_guardian',
      resourceId: params.linkId,
      requestId: params.requestId,
      reason: params.reason,
    });
    return res.rows[0];
  });
}

export interface BulkStudentRowInput {
  rowNumber: number;
  admissionNumber?: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: 'male' | 'female' | 'other';
  sectionId: string;
  rollNumber?: string;
  contactPhone: string;
  addressLine1: string;
  city: string;
  state: string;
  pincode: string;
}

export async function bulkImportStudents(params: {
  actor: AuthenticatedActor;
  academicSessionId: string;
  dryRun: boolean;
  rows: BulkStudentRowInput[];
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  const sessCheck = await dbQuery<{ status: string }>(
    `SELECT status FROM public.academic_sessions WHERE id = $1 AND school_id = $2`,
    [params.academicSessionId, params.actor.schoolId]
  );
  if (!sessCheck.rows[0] || sessCheck.rows[0].status === 'archived') {
    throw new DomainError({
      code: ERROR_CODES.SESSION_LOCKED,
      message: 'Cannot bulk import into a missing or archived academic session.',
      httpStatus: 409,
    });
  }

  const seenAdm = new Set<string>();
  const rowErrors: { rowNumber: number; message: string }[] = [];
  const validRows: BulkStudentRowInput[] = [];

  for (const r of params.rows) {
    if (!r.firstName || !r.lastName || !r.sectionId) {
      rowErrors.push({ rowNumber: r.rowNumber, message: 'Missing required name or section.' });
      continue;
    }
    if (r.admissionNumber) {
      const norm = r.admissionNumber.trim().toLowerCase();
      if (seenAdm.has(norm)) {
        rowErrors.push({ rowNumber: r.rowNumber, message: `Duplicate admission number ${r.admissionNumber} in CSV.` });
        continue;
      }
      seenAdm.add(norm);
    }
    validRows.push(r);
  }

  if (params.dryRun) {
    const jobRes = await dbQuery(
      `INSERT INTO public.import_jobs (school_id, academic_session_id, import_type, status, total_rows, valid_rows, failed_rows, error_report_json, created_by)
       VALUES ($1, $2, 'students', 'previewed', $3, $4, $5, $6::jsonb, $7)
       RETURNING id, status, total_rows, valid_rows, failed_rows, error_report_json`,
      [
        params.actor.schoolId,
        params.academicSessionId,
        params.rows.length,
        validRows.length,
        rowErrors.length,
        JSON.stringify(rowErrors),
        params.actor.userId,
      ]
    );
    return jobRes.rows[0];
  }

  if (rowErrors.length > 0) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: `Bulk import contains ${rowErrors.length} invalid rows. Resolve validation errors before commit.`,
      httpStatus: 422,
    });
  }

  return withTransaction(async (client) => {
    const admYearCode = await resolveSessionYearCode(params.actor.schoolId, {
      academicSessionId: params.academicSessionId,
      client,
    });
    let createdCount = 0;
    for (const r of validRows) {
      const validatedSection = await assertSectionCapacityAvailable(client, {
        schoolId: params.actor.schoolId,
        sectionId: r.sectionId,
        rollNumber: r.rollNumber ?? null,
      });
      if (validatedSection.academic_session_id !== params.academicSessionId) {
        throw new DomainError({
          code: ERROR_CODES.VALIDATION_FAILED,
          message: `Row ${r.rowNumber}: section does not belong to target academic session.`,
          httpStatus: 400,
        });
      }
      let admNo = r.admissionNumber?.trim();
      if (!admNo) {
        const seq = await client.query<{ val: string }>(
          `SELECT public.app_next_sequence_number($1, 'student_adm_no', $2) AS val`,
          [params.actor.schoolId, `ADM-${admYearCode}-`]
        );
        admNo = seq.rows[0]!.val;
      }
      const stu = await client.query<{ id: string }>(
        `INSERT INTO public.students (
           school_id, admission_number, first_name, last_name, date_of_birth, gender,
           initial_admitted_at, contact_phone, address_line1, city, state, pincode, provisioning_status
         ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_DATE, $7, $8, $9, $10, $11, 'not_started')
         RETURNING id`,
        [params.actor.schoolId, admNo, r.firstName, r.lastName, r.dateOfBirth, r.gender, r.contactPhone, r.addressLine1, r.city, r.state, r.pincode]
      );
      const enr = await client.query<{ id: string }>(
        `INSERT INTO public.student_enrollments (
           school_id, student_id, academic_session_id, class_offering_id, section_id, roll_number, status, entry_type, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, 'active', 'bulk_import', $7)
         RETURNING id`,
        [params.actor.schoolId, stu.rows[0]!.id, params.academicSessionId, validatedSection.class_offering_id, r.sectionId, r.rollNumber ?? null, params.actor.userId]
      );
      await client.query(
        `INSERT INTO public.enrollment_events (school_id, enrollment_id, event_type, to_offering_id, to_section_id, to_status, reason, actor_id)
         VALUES ($1, $2, 'admitted', $3, $4, 'active', 'Committed via bulk CSV import', $5)`,
        [params.actor.schoolId, enr.rows[0]!.id, validatedSection.class_offering_id, r.sectionId, params.actor.userId]
      );

      await generateInitialEnrollmentFeesTx(client, {
        schoolId: params.actor.schoolId,
        academicSessionId: params.academicSessionId,
        classOfferingId: validatedSection.class_offering_id,
        enrollmentId: enr.rows[0]!.id,
        studentId: stu.rows[0]!.id,
      });
      createdCount++;
    }

    const jobRes = await client.query(
      `INSERT INTO public.import_jobs (school_id, academic_session_id, import_type, status, total_rows, valid_rows, failed_rows, summary_json, created_by)
       VALUES ($1, $2, 'students', 'completed', $3, $4, 0, $5::jsonb, $6)
       RETURNING *`,
      [params.actor.schoolId, params.academicSessionId, params.rows.length, createdCount, JSON.stringify({ createdCount }), params.actor.userId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'students.bulk_import_commit',
      resourceType: 'import_job',
      resourceId: jobRes.rows[0].id,
      requestId: params.requestId,
      changes: { createdCount },
    });

    await enqueueOutboxEvent(client, {
      schoolId: params.actor.schoolId,
      eventType: 'students.bulk_imported',
      eventKey: `students.bulk_imported:${jobRes.rows[0].id}`,
      payload: { jobId: jobRes.rows[0].id, createdCount },
    });

    return jobRes.rows[0];
  });
}

export async function updateStudentRecord(params: {
  actor: AuthenticatedActor;
  studentId: string;
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
  contactPhone?: string;
  emergencyContact?: string | null;
  addressLine1?: string;
  addressLine2?: string | null;
  city?: string;
  state?: string;
  pincode?: string;
  bloodGroup?: string | null;
  identityStatus?: 'active' | 'graduated' | 'transferred' | 'withdrawn' | 'inactive';
  sectionId?: string;
  rollNumber?: string | null;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  return withTransaction(async (client) => {
    const existingRes = await client.query<{ id: string; profile_id: string | null; identity_status: string }>(
      `SELECT id, profile_id, identity_status FROM public.students WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.studentId, params.actor.schoolId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Student not found.', httpStatus: 404 });
    }

    const sets: string[] = [];
    const values: unknown[] = [params.studentId, params.actor.schoolId];
    let idx = 3;
    const fields: Array<[string, unknown]> = [
      ['first_name', params.firstName],
      ['middle_name', params.middleName],
      ['last_name', params.lastName],
      ['contact_phone', params.contactPhone],
      ['emergency_contact', params.emergencyContact],
      ['address_line1', params.addressLine1],
      ['address_line2', params.addressLine2],
      ['city', params.city],
      ['state', params.state],
      ['pincode', params.pincode],
      ['blood_group', params.bloodGroup],
      ['identity_status', params.identityStatus],
    ];
    for (const [col, val] of fields) {
      if (val !== undefined) {
        sets.push(`${col} = $${idx++}`);
        values.push(val);
      }
    }

    if (sets.length > 0) {
      await client.query(
        `UPDATE public.students SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND school_id = $2`,
        values
      );
    }

    if (params.sectionId !== undefined || params.rollNumber !== undefined) {
      const enrRes = await client.query<{
        id: string;
        section_id: string;
        class_offering_id: string;
        status: string;
      }>(
        `SELECT se.id, se.section_id, se.class_offering_id, se.status
         FROM public.student_enrollments se
         JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
         WHERE se.school_id = $1 AND se.student_id = $2 AND sess.is_default = true
         FOR UPDATE`,
        [params.actor.schoolId, params.studentId]
      );
      const enr = enrRes.rows[0];
      if (enr) {
        let nextOfferingId = enr.class_offering_id;
        if (params.sectionId && params.sectionId !== enr.section_id) {
          const validatedSec = await assertSectionCapacityAvailable(client, {
            schoolId: params.actor.schoolId,
            sectionId: params.sectionId,
            excludeEnrollmentId: enr.id,
            rollNumber: params.rollNumber ?? null,
          });
          nextOfferingId = validatedSec.class_offering_id;
        } else if (params.rollNumber !== undefined) {
          await assertSectionCapacityAvailable(client, {
            schoolId: params.actor.schoolId,
            sectionId: enr.section_id,
            excludeEnrollmentId: enr.id,
            rollNumber: params.rollNumber,
          });
        }
        await client.query(
          `UPDATE public.student_enrollments
           SET section_id = COALESCE($3, section_id),
               class_offering_id = $4,
               roll_number = COALESCE($5, roll_number),
               version = version + 1,
               updated_at = now()
           WHERE id = $1 AND school_id = $2`,
          [enr.id, params.actor.schoolId, params.sectionId ?? null, nextOfferingId, params.rollNumber ?? null]
        );
        if (params.sectionId && params.sectionId !== enr.section_id) {
          await client.query(
            `INSERT INTO public.enrollment_events (school_id, enrollment_id, event_type, from_offering_id, to_offering_id, from_section_id, to_section_id, from_status, to_status, reason, actor_id)
             VALUES ($1, $2, 'section_transfer', $3, $4, $5, $6, $7, $7, 'Section updated by administrator', $8)`,
            [params.actor.schoolId, enr.id, enr.class_offering_id, nextOfferingId, enr.section_id, params.sectionId, enr.status, params.actor.userId]
          );
        }
      }
    }

    if (params.identityStatus && existing.profile_id) {
      const memberStatus = params.identityStatus === 'active' ? 'active' : 'suspended';
      await client.query(
        `UPDATE public.school_memberships SET status = $3, updated_at = now()
         WHERE school_id = $1 AND user_id = $2 AND role = 'student'`,
        [params.actor.schoolId, existing.profile_id, memberStatus]
      );
      if (params.identityStatus !== 'active') {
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
      operation: 'student.update',
      resourceType: 'student',
      resourceId: params.studentId,
      requestId: params.requestId,
      changes: { identityStatus: params.identityStatus, sectionId: params.sectionId },
    });

    const out = await client.query(`SELECT * FROM public.students WHERE id = $1`, [params.studentId]);
    return out.rows[0];
  });
}

export async function resetStudentPassword(params: {
  actor: AuthenticatedActor;
  studentId: string;
  newPassword: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');
  const res = await dbQuery<{ profile_id: string | null }>(
    `SELECT profile_id FROM public.students WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.studentId, params.actor.schoolId]
  );
  const profileId = res.rows[0]?.profile_id;
  if (!profileId) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Student login account has not been provisioned yet.',
      httpStatus: 404,
    });
  }
  await adminSetPasswordForUser({
    actor: params.actor,
    targetUserId: profileId,
    newPassword: params.newPassword,
    resourceType: 'student',
    resourceId: params.studentId,
    requestId: params.requestId,
  });
}

export async function retryStudentProvisioning(params: {
  actor: AuthenticatedActor;
  studentId: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');
  const res = await provisionEnrolledStudentAccount({
    schoolId: params.actor.schoolId,
    schoolCode: params.actor.schoolCode,
    studentId: params.studentId,
  });

  await dbQuery(
    `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, changes_json)
     VALUES ($1, $2, $3, 'student.retry_provisioning', 'student', $4, $5, $6::jsonb)`,
    [
      params.actor.schoolId,
      params.actor.userId,
      params.actor.activeRole,
      params.studentId,
      params.requestId,
      JSON.stringify({ provisioningStatus: res.provisioningStatus, error: res.error ?? null }),
    ]
  );

  return res;
}
