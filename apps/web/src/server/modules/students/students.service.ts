import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor, adminSetPasswordForUser } from '../../auth/auth.service';
import { assertStudentProfileAccess, hasPermission, hasTeacherTaskScope, requirePermission } from '../../auth/guards';
import { dbQuery, enqueueOutboxEvent, withRlsTransaction, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';
import { resolveSessionYearCode } from '../academics/session-year';
import { provisionAuthProfileIfNeeded, provisionEnrolledStudentAccount } from '../admissions/admissions.service';
import { generateInitialEnrollmentFeesTx } from '../finance/finance.service';
import { assertAttachableMediaAsset } from '../media/media.service';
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
    if (!hasTeacherTaskScope(actor, 'roster')) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Teacher classroom capability is required to view student rosters.',
        httpStatus: 403,
      });
    }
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
        `SELECT s.id, s.admission_number, s.first_name, s.middle_name, s.last_name, s.gender,
                s.date_of_birth::text, s.identity_status, s.provisioning_status, s.provisioning_error,
                se.id AS enrollment_id, se.academic_session_id, sess.name AS session_name,
                se.class_offering_id, c.name AS class_name, sec.id AS section_id, sec.name AS section_name,
                se.roll_number, se.status AS enrollment_status,
                (
                  SELECT g.full_name
                  FROM public.student_guardians sg
                  JOIN public.guardians g ON g.id = sg.guardian_id
                  WHERE sg.school_id = s.school_id
                    AND sg.student_id = s.id
                    AND sg.verification_status = 'verified'
                    AND sg.revoked_at IS NULL
                  ORDER BY sg.is_primary DESC, sg.created_at ASC
                  LIMIT 1
                ) AS father_name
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

  let enrichedItems = items;
  if (items.length > 0 && hasPermission(actor, 'students.read')) {
    const stuIds = items.map((row) => String((row as { id: string }).id));
    const acctRes = await dbQuery<{
      student_id: string;
      profile_id: string | null;
      email: string | null;
      account_status: string | null;
      must_change_password: boolean | null;
      last_login_at: Date | null;
      membership_status: string | null;
    }>(
      `SELECT st.id AS student_id,
              st.profile_id,
              p.email,
              p.status AS account_status,
              p.must_change_password,
              p.last_login_at,
              (
                SELECT sm.status
                FROM public.school_memberships sm
                WHERE sm.school_id = st.school_id
                  AND sm.user_id = st.profile_id
                  AND sm.role = 'student'
                LIMIT 1
              ) AS membership_status
       FROM public.students st
       LEFT JOIN public.profiles p ON p.id = st.profile_id
       WHERE st.school_id = $1 AND st.id = ANY($2::uuid[])`,
      [actor.schoolId, stuIds]
    );
    const byStudentId = new Map(acctRes.rows.map((r) => [r.student_id, r]));
    enrichedItems = items.map((row) => {
      const id = String((row as { id: string }).id);
      const acct = byStudentId.get(id);
      return acct
        ? {
            ...row,
            profile_id: acct.profile_id,
            email: acct.email,
            account_status: acct.account_status,
            must_change_password: acct.must_change_password,
            last_login_at: acct.last_login_at,
            membership_status: acct.membership_status,
          }
        : row;
    });
  }

  return {
    items: enrichedItems,
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getStudentWithEnrollmentHistory(actor: AuthenticatedActor, studentId: string) {
  await assertStudentProfileAccess(actor, studentId);

  const history = await withRlsTransaction({ userId: actor.userId, role: 'authenticated' }, async (client) => {
    const stuRes = await client.query(
      `SELECT s.id, s.school_id, s.admission_number, s.first_name, s.middle_name, s.last_name,
              s.date_of_birth, s.gender, s.blood_group, s.category, s.initial_admitted_at,
              s.contact_phone, s.address_line1, s.address_line2, s.city, s.state, s.pincode,
              s.emergency_contact, s.identity_status, s.provisioning_status, s.provisioning_error,
              s.profile_photo_asset_id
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
      `SELECT sg.id AS link_id, g.id AS guardian_id, g.full_name, g.email, g.phone, g.status AS guardian_status,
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

  if (hasPermission(actor, 'students.read')) {
    const [stuAcct, guardAcct] = await Promise.all([
      dbQuery<{
        profile_id: string | null;
        provisioning_status: string | null;
        provisioning_error: string | null;
        email: string | null;
        account_status: string | null;
        must_change_password: boolean | null;
        last_login_at: Date | null;
        membership_status: string | null;
        active_sessions_count: string;
      }>(
        `SELECT s.profile_id, s.provisioning_status, s.provisioning_error,
                p.email, p.status AS account_status, p.must_change_password, p.last_login_at,
                (SELECT sm.status FROM public.school_memberships sm WHERE sm.school_id = s.school_id AND sm.user_id = s.profile_id AND sm.role = 'student' LIMIT 1) AS membership_status,
                (SELECT count(*)::text FROM public.user_sessions us WHERE us.school_id = s.school_id AND us.user_id = s.profile_id AND us.revoked_at IS NULL AND us.expires_at > now()) AS active_sessions_count
         FROM public.students s
         LEFT JOIN public.profiles p ON p.id = s.profile_id
         WHERE s.id = $1 AND s.school_id = $2
         LIMIT 1`,
        [studentId, actor.schoolId]
      ),
      dbQuery<{
        guardian_id: string;
        profile_id: string | null;
        account_status: string | null;
        must_change_password: boolean | null;
        guardian_code: string | null;
      }>(
        `SELECT g.id AS guardian_id, g.profile_id, p.status AS account_status, p.must_change_password,
                (
                  SELECT upper(li.identifier_normalized)
                  FROM public.login_identifiers li
                  WHERE li.school_id = g.school_id
                    AND li.user_id = g.profile_id
                    AND li.identifier_type = 'staff_code'
                    AND li.is_active = true
                  ORDER BY li.created_at ASC LIMIT 1
                ) AS guardian_code
         FROM public.student_guardians sg
         JOIN public.guardians g ON g.id = sg.guardian_id
         LEFT JOIN public.profiles p ON p.id = g.profile_id
         WHERE sg.student_id = $1 AND sg.school_id = $2`,
        [studentId, actor.schoolId]
      ),
    ]);

    const sa = stuAcct.rows[0];
    if (sa) {
      Object.assign(history.student, {
        profile_id: sa.profile_id,
        provisioning_status: sa.provisioning_status,
        provisioning_error: sa.provisioning_error,
        email: sa.email,
        account_status: sa.account_status,
        must_change_password: sa.must_change_password,
        last_login_at: sa.last_login_at,
        membership_status: sa.membership_status,
        active_sessions_count: Number(sa.active_sessions_count || 0),
      });
    }
    const guardById = new Map(guardAcct.rows.map((r) => [r.guardian_id, r]));
    history.guardians = history.guardians.map((g) => {
      const gm = guardById.get(String((g as { guardian_id: string }).guardian_id));
      return gm
        ? {
            ...g,
            profile_id: gm.profile_id,
            account_status: gm.account_status,
            must_change_password: gm.must_change_password,
            guardian_code: gm.guardian_code,
          }
        : g;
    });
  }

  return history;
}

export async function listGuardiansForAdmin(
  actor: AuthenticatedActor,
  filters?: { search?: string; status?: string; academicSessionId?: string }
) {
  requirePermission(actor, 'students.read');

  const conditions = ['g.school_id = $1'];
  const values: unknown[] = [actor.schoolId];
  let idx = 2;

  if (filters?.academicSessionId) {
    conditions.push(
      `EXISTS (
        SELECT 1 FROM public.student_guardians sg3
        JOIN public.student_enrollments se3
          ON se3.school_id = sg3.school_id
         AND se3.student_id = sg3.student_id
        WHERE sg3.school_id = g.school_id
          AND sg3.guardian_id = g.id
          AND se3.academic_session_id = $${idx++}
      )`
    );
    values.push(filters.academicSessionId);
  }
  if (filters?.status && filters.status !== 'all') {
    conditions.push(`g.status = $${idx++}`);
    values.push(filters.status);
  }
  if (filters?.search && filters.search.trim()) {
    conditions.push(
      `(g.full_name ILIKE $${idx} OR g.phone ILIKE $${idx} OR COALESCE(g.email, '') ILIKE $${idx} OR EXISTS (
        SELECT 1 FROM public.login_identifiers li
        WHERE li.school_id = g.school_id AND li.user_id = g.profile_id AND li.identifier_normalized ILIKE $${idx}
      ) OR EXISTS (
        SELECT 1 FROM public.student_guardians sg2
        JOIN public.students st2 ON st2.id = sg2.student_id
        WHERE sg2.guardian_id = g.id AND (st2.admission_number ILIKE $${idx} OR st2.first_name ILIKE $${idx} OR st2.last_name ILIKE $${idx})
      ))`
    );
    values.push(`%${filters.search.trim()}%`);
    idx++;
  }

  const res = await dbQuery(
    `SELECT g.id, g.profile_id, g.full_name, g.email, g.phone, g.occupation, g.status,
            p.status AS account_status, p.must_change_password, p.last_login_at,
            (
              SELECT sm.status FROM public.school_memberships sm
              WHERE sm.school_id = g.school_id AND sm.user_id = g.profile_id AND sm.role = 'guardian'
              LIMIT 1
            ) AS membership_status,
            (
              SELECT count(*)::int FROM public.user_sessions us
              WHERE us.school_id = g.school_id AND us.user_id = g.profile_id
                AND us.revoked_at IS NULL AND us.expires_at > now()
            ) AS active_sessions_count,
            CASE WHEN g.profile_id IS NOT NULL THEN 'ready' ELSE 'pending' END AS provisioning_status,
            (
              SELECT upper(li.identifier_normalized)
              FROM public.login_identifiers li
              WHERE li.school_id = g.school_id
                AND li.user_id = g.profile_id
                AND li.identifier_type = 'staff_code'
                AND li.is_active = true
              ORDER BY li.created_at ASC
              LIMIT 1
            ) AS guardian_code,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'linkId', sg.id,
                    'studentId', st.id,
                    'admissionNumber', st.admission_number,
                    'studentName', st.first_name || ' ' || st.last_name,
                    'relationship', sg.relationship,
                    'verificationStatus', sg.verification_status,
                    'accessScope', sg.access_scope,
                    'isPrimary', sg.is_primary,
                    'revokedAt', sg.revoked_at
                  )
                  ORDER BY sg.is_primary DESC, sg.created_at ASC
                )
                FROM public.student_guardians sg
                JOIN public.students st ON st.id = sg.student_id
                WHERE sg.school_id = g.school_id AND sg.guardian_id = g.id
              ),
              '[]'::json
            ) AS linked_students
     FROM public.guardians g
     LEFT JOIN public.profiles p ON p.id = g.profile_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY g.created_at DESC`,
    values
  );

  return res.rows;
}

async function resolveOrAssignGuardianCode(params: {
  schoolId: string;
  loginEmail: string;
  normalizedPhone: string;
  profileId?: string | null;
}): Promise<string> {
  const existingGuardianCode = await dbQuery<{ identifier_normalized: string }>(
    `SELECT li.identifier_normalized
     FROM public.login_identifiers li
     JOIN public.profiles p ON p.id = li.user_id
     WHERE li.school_id = $1
       AND li.identifier_type = 'staff_code'
       AND li.is_active = true
       AND (
         lower(p.email) = $2
         OR ($4::uuid IS NOT NULL AND li.user_id = $4)
         OR li.user_id IN (
           SELECT profile_id FROM public.guardians WHERE school_id = $1 AND phone = $3 AND profile_id IS NOT NULL
         )
       )
     LIMIT 1`,
    [params.schoolId, params.loginEmail, params.normalizedPhone, params.profileId ?? null]
  );
  const existing = existingGuardianCode.rows[0]?.identifier_normalized?.toUpperCase();
  if (existing) {
    return existing;
  }
  const seqRes = await dbQuery<{ code: string }>(
    `SELECT public.app_next_sequence_number($1, 'guardian_code', 'GRD-') AS code`,
    [params.schoolId]
  );
  return seqRes.rows[0]!.code;
}

export async function inviteAndLinkGuardian(params: {
  actor: AuthenticatedActor;
  studentId: string;
  guardianId?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  relationship: 'father' | 'mother' | 'legal_guardian' | 'sibling' | 'grandparent' | 'other';
  accessScope: 'full' | 'academics_only' | 'fees_only';
  isPrimary: boolean;
  initialPassword?: string;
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

  let matchedGuardian: {
    id: string;
    profile_id: string | null;
    full_name: string;
    email: string | null;
    phone: string;
  } | null = null;

  if (params.guardianId) {
    const gRes = await dbQuery<{
      id: string;
      profile_id: string | null;
      full_name: string;
      email: string | null;
      phone: string;
    }>(
      `SELECT id, profile_id, full_name, email, phone
       FROM public.guardians
       WHERE id = $1 AND school_id = $2
       LIMIT 1`,
      [params.guardianId, params.actor.schoolId]
    );
    if (!gRes.rows[0]) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Selected guardian record was not found.', httpStatus: 404 });
    }
    matchedGuardian = gRes.rows[0];
  } else {
    const candidatePhone = (params.phone || '').replace(/\s+/g, '');
    const candidateEmail = params.email ? params.email.trim().toLowerCase() : null;
    const matchRes = await dbQuery<{
      id: string;
      profile_id: string | null;
      full_name: string;
      email: string | null;
      phone: string;
    }>(
      `SELECT id, profile_id, full_name, email, phone
       FROM public.guardians
       WHERE school_id = $1
         AND (
           ($2::text <> '' AND phone = $2)
           OR ($3::text IS NOT NULL AND lower(COALESCE(email, '')) = $3)
         )
       ORDER BY (profile_id IS NOT NULL) DESC, created_at ASC`,
      [params.actor.schoolId, candidatePhone, candidateEmail]
    );
    if (matchRes.rows.length > 1) {
      const uniqueProfileIds = Array.from(new Set(matchRes.rows.map((r) => r.id)));
      if (uniqueProfileIds.length > 1) {
        throw new DomainError({
          code: ERROR_CODES.VERSION_CONFLICT,
          message: 'Entered phone and email match multiple existing guardian records. Please select the existing parent from the directory search.',
          httpStatus: 409,
        });
      }
    }
    matchedGuardian = matchRes.rows[0] ?? null;
  }

  const effectiveFullName = (params.fullName || matchedGuardian?.full_name || '').trim();
  const normalizedPhone = (params.phone || matchedGuardian?.phone || '').replace(/\s+/g, '');
  if (!effectiveFullName || !normalizedPhone) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Parent full name and mobile phone number are required.',
      httpStatus: 422,
    });
  }

  const normalizedEmailInput = params.email?.trim().toLowerCase() || matchedGuardian?.email?.trim().toLowerCase() || null;
  const loginEmail = (
    normalizedEmailInput || `${normalizedPhone}@guardian.${params.actor.schoolCode.toLowerCase()}.local`
  ).toLowerCase();

  let existingProfileEmail: string | null = null;
  if (matchedGuardian?.profile_id) {
    const profEmailRes = await dbQuery<{ email: string }>(
      `SELECT email FROM public.profiles WHERE id = $1 LIMIT 1`,
      [matchedGuardian.profile_id]
    );
    existingProfileEmail = profEmailRes.rows[0]?.email?.toLowerCase() ?? null;
  }

  const guardianCode = await resolveOrAssignGuardianCode({
    schoolId: params.actor.schoolId,
    loginEmail: existingProfileEmail || loginEmail,
    normalizedPhone,
    profileId: matchedGuardian?.profile_id ?? null,
  });

  const authInfo = await provisionAuthProfileIfNeeded({
    schoolId: params.actor.schoolId,
    email: existingProfileEmail || loginEmail,
    fullName: effectiveFullName,
    phone: normalizedPhone,
    role: 'guardian',
    existingUserId: matchedGuardian?.profile_id ?? null,
    initialPassword: params.initialPassword,
    loginIdentifiers: [
      { value: existingProfileEmail || loginEmail, type: 'email' },
      { value: normalizedPhone, type: 'phone' },
      { value: guardianCode, type: 'staff_code' },
    ],
  });

  const linkRow = await withTransaction(async (client) => {
    let guardianRowId = matchedGuardian?.id ?? null;
    if (guardianRowId) {
      await client.query(
        `UPDATE public.guardians
         SET profile_id = COALESCE(profile_id, $2),
             full_name = COALESCE(NULLIF($3, ''), full_name),
             phone = COALESCE(NULLIF($4, ''), phone),
             email = COALESCE(email, $5),
             status = 'active',
             updated_at = now()
         WHERE id = $1 AND school_id = $6`,
        [guardianRowId, authInfo.userId, effectiveFullName, normalizedPhone, normalizedEmailInput, params.actor.schoolId]
      );
    } else {
      const gRes = await client.query<{ id: string }>(
        `INSERT INTO public.guardians (school_id, profile_id, full_name, email, phone, status)
         VALUES ($1, $2, $3, $4, $5, 'active')
         ON CONFLICT (school_id, profile_id) DO UPDATE SET
           full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.guardians.full_name),
           phone = COALESCE(NULLIF(EXCLUDED.phone, ''), public.guardians.phone),
           email = COALESCE(public.guardians.email, EXCLUDED.email),
           status = 'active',
           updated_at = now()
         RETURNING id`,
        [params.actor.schoolId, authInfo.userId, effectiveFullName, loginEmail, normalizedPhone]
      );
      guardianRowId = gRes.rows[0]!.id;
    }

    const linkRes = await client.query(
      `INSERT INTO public.student_guardians (
         school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at
       ) VALUES ($1, $2, $3, $4, 'verified', $5, $6, $7, now())
       ON CONFLICT (school_id, student_id, guardian_id) DO UPDATE SET
         relationship = EXCLUDED.relationship,
         verification_status = 'verified',
         access_scope = EXCLUDED.access_scope,
         is_primary = EXCLUDED.is_primary,
         revoked_at = NULL,
         revoke_reason = NULL,
         verified_by = EXCLUDED.verified_by,
         verified_at = now(),
         updated_at = now()
       RETURNING *`,
      [params.actor.schoolId, params.studentId, guardianRowId, params.relationship, params.accessScope, params.isPrimary, params.actor.userId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'guardian.link_verified',
      resourceType: 'student_guardian',
      resourceId: linkRes.rows[0].id,
      requestId: params.requestId,
      changes: {
        studentId: params.studentId,
        guardianId: guardianRowId,
        accessScope: params.accessScope,
        guardianCode,
        reusedExistingGuardian: Boolean(matchedGuardian),
      },
    });

    return linkRes.rows[0];
  });

  return {
    ...linkRow,
    guardianCode,
    loginEmail: existingProfileEmail || loginEmail,
    provisioningMode: authInfo.provisioningMode,
    createdNewAccount: authInfo.createdNewAccount,
    activationLink: authInfo.activationLink,
    temporaryPassword: authInfo.temporaryPassword,
  };
}

export async function provisionAndVerifyGuardianById(params: {
  actor: AuthenticatedActor;
  guardianId: string;
  initialPassword?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  const gRes = await dbQuery<{
    id: string;
    profile_id: string | null;
    full_name: string;
    email: string | null;
    phone: string;
  }>(
    `SELECT id, profile_id, full_name, email, phone
     FROM public.guardians WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.guardianId, params.actor.schoolId]
  );
  const g = gRes.rows[0];
  if (!g) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Guardian not found.', httpStatus: 404 });
  }

  const normalizedPhone = g.phone.replace(/\s+/g, '');
  const loginEmail = (g.email || `${normalizedPhone}@guardian.${params.actor.schoolCode.toLowerCase()}.local`).toLowerCase();
  const guardianCode = await resolveOrAssignGuardianCode({
    schoolId: params.actor.schoolId,
    loginEmail,
    normalizedPhone,
    profileId: g.profile_id,
  });

  const authInfo = await provisionAuthProfileIfNeeded({
    schoolId: params.actor.schoolId,
    email: loginEmail,
    fullName: g.full_name,
    phone: normalizedPhone,
    role: 'guardian',
    existingUserId: g.profile_id,
    initialPassword: params.initialPassword,
    loginIdentifiers: [
      { value: loginEmail, type: 'email' },
      { value: normalizedPhone, type: 'phone' },
      { value: guardianCode, type: 'staff_code' },
    ],
  });

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE public.guardians
       SET profile_id = COALESCE(profile_id, $2), status = 'active', updated_at = now()
       WHERE id = $1 AND school_id = $3`,
      [g.id, authInfo.userId, params.actor.schoolId]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'guardian.provision_account',
      resourceType: 'guardian',
      resourceId: g.id,
      requestId: params.requestId,
      changes: { guardianCode, createdNewAccount: authInfo.createdNewAccount },
    });
  });

  return {
    guardianId: g.id,
    guardianCode,
    loginId: guardianCode,
    loginEmail,
    provisioningMode: authInfo.provisioningMode,
    createdNewAccount: authInfo.createdNewAccount,
    activationLink: authInfo.activationLink,
    temporaryPassword: authInfo.temporaryPassword,
  };
}

export async function updateGuardianOrLink(params: {
  actor: AuthenticatedActor;
  guardianId: string;
  action: 'set_status' | 'update_link' | 'provision_account';
  status?: 'active' | 'inactive' | 'suspended';
  linkId?: string;
  accessScope?: 'full' | 'academics_only' | 'fees_only';
  verificationStatus?: 'verified' | 'revoked';
  isPrimary?: boolean;
  initialPassword?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  if (params.action === 'provision_account') {
    return provisionAndVerifyGuardianById({
      actor: params.actor,
      guardianId: params.guardianId,
      initialPassword: params.initialPassword,
      requestId: params.requestId,
    });
  }

  return withTransaction(async (client) => {
    const gRes = await client.query<{ id: string; profile_id: string | null }>(
      `SELECT id, profile_id FROM public.guardians WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.guardianId, params.actor.schoolId]
    );
    const guardian = gRes.rows[0];
    if (!guardian) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Guardian not found.', httpStatus: 404 });
    }

    if (params.action === 'set_status' && params.status) {
      await client.query(
        `UPDATE public.guardians SET status = $3, updated_at = now() WHERE id = $1 AND school_id = $2`,
        [guardian.id, params.actor.schoolId, params.status]
      );
      if (guardian.profile_id) {
        const memStatus = params.status === 'active' ? 'active' : 'suspended';
        await client.query(
          `UPDATE public.school_memberships
           SET status = $3,
               revoked_at = CASE WHEN $3 = 'active' THEN NULL ELSE revoked_at END,
               updated_at = now()
           WHERE school_id = $1 AND user_id = $2 AND role = 'guardian'`,
          [params.actor.schoolId, guardian.profile_id, memStatus]
        );
        if (params.status === 'active') {
          await client.query(
            `UPDATE public.profiles SET status = 'active', updated_at = now() WHERE id = $1`,
            [guardian.profile_id]
          );
        } else {
          await client.query(
            `UPDATE public.profiles p
             SET status = $2, updated_at = now()
             WHERE p.id = $1
               AND NOT EXISTS (
                 SELECT 1 FROM public.school_memberships m
                 WHERE m.user_id = p.id AND m.status = 'active' AND m.revoked_at IS NULL
               )`,
            [guardian.profile_id, params.status]
          );
          await client.query(
            `UPDATE public.user_sessions SET revoked_at = now()
             WHERE school_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
            [params.actor.schoolId, guardian.profile_id]
          );
        }
      }
      await writeAuditLog(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        actorRole: params.actor.activeRole,
        operation: 'guardian.status_updated',
        resourceType: 'guardian',
        resourceId: guardian.id,
        requestId: params.requestId,
        changes: { status: params.status },
      });
      return { guardianId: guardian.id, status: params.status };
    }

    if (params.action === 'update_link' && params.linkId) {
      const upd = await client.query(
        `UPDATE public.student_guardians
         SET access_scope = COALESCE($4, access_scope),
             verification_status = COALESCE($5, verification_status),
             is_primary = COALESCE($6, is_primary),
             verified_by = CASE WHEN $5 = 'verified' THEN $7 ELSE verified_by END,
             verified_at = CASE WHEN $5 = 'verified' THEN now() ELSE verified_at END,
             revoked_at = CASE WHEN $5 = 'revoked' THEN now() WHEN $5 = 'verified' THEN NULL ELSE revoked_at END,
             updated_at = now()
         WHERE id = $1 AND guardian_id = $2 AND school_id = $3
         RETURNING *`,
        [
          params.linkId,
          guardian.id,
          params.actor.schoolId,
          params.accessScope ?? null,
          params.verificationStatus ?? null,
          params.isPrimary ?? null,
          params.actor.userId,
        ]
      );
      if (upd.rowCount === 0) {
        throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Guardian student link not found.', httpStatus: 404 });
      }
      await writeAuditLog(client, {
        schoolId: params.actor.schoolId,
        actorId: params.actor.userId,
        actorRole: params.actor.activeRole,
        operation: 'guardian.link_updated',
        resourceType: 'student_guardian',
        resourceId: params.linkId,
        requestId: params.requestId,
        changes: { accessScope: params.accessScope, verificationStatus: params.verificationStatus },
      });
      return upd.rows[0];
    }

    throw new DomainError({ code: ERROR_CODES.VALIDATION_FAILED, message: 'Invalid guardian update payload.', httpStatus: 400 });
  });
}

export async function resetGuardianPassword(params: {
  actor: AuthenticatedActor;
  guardianId: string;
  newPassword?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');
  const res = await dbQuery<{ profile_id: string | null }>(
    `SELECT profile_id FROM public.guardians WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [params.guardianId, params.actor.schoolId]
  );
  const profileId = res.rows[0]?.profile_id;
  if (!profileId) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Guardian portal account has not been provisioned yet. Provision the account first.',
      httpStatus: 404,
    });
  }
  return adminSetPasswordForUser({
    actor: params.actor,
    targetUserId: profileId,
    newPassword: params.newPassword,
    resourceType: 'guardian',
    resourceId: params.guardianId,
    requestId: params.requestId,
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
  provisionAccounts?: boolean;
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

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  const distinctSectionIds = Array.from(
    new Set(params.rows.map((r) => (r.sectionId || '').trim()).filter((id) => UUID_RE.test(id)))
  );
  const distinctAdmNorms = Array.from(
    new Set(params.rows.map((r) => (r.admissionNumber || '').trim().toLowerCase()).filter(Boolean))
  );
  const distinctDobs = Array.from(
    new Set(params.rows.map((r) => (r.dateOfBirth || '').trim()).filter((d) => DATE_RE.test(d)))
  );

  const [secMetaRes, occupiedRollsRes, existingAdmRes, existingIdentityRes] = await Promise.all([
    distinctSectionIds.length > 0
      ? dbQuery<{
          section_id: string;
          section_name: string;
          section_status: string;
          capacity: number | null;
          academic_session_id: string;
          class_name: string;
          occupied_count: number;
        }>(
          `SELECT sec.id AS section_id,
                  sec.name AS section_name,
                  sec.status AS section_status,
                  sec.capacity,
                  co.academic_session_id,
                  c.display_name AS class_name,
                  (SELECT count(*)::int
                   FROM public.student_enrollments se2
                   WHERE se2.school_id = sec.school_id
                     AND se2.section_id = sec.id
                     AND se2.status IN ('prepared', 'active')) AS occupied_count
           FROM public.sections sec
           JOIN public.class_offerings co ON co.id = sec.class_offering_id
           JOIN public.classes c ON c.id = co.class_id
           WHERE sec.school_id = $1 AND sec.id = ANY($2::uuid[])`,
          [params.actor.schoolId, distinctSectionIds]
        ).then((r) => r.rows)
      : Promise.resolve(
          [] as Array<{
            section_id: string;
            section_name: string;
            section_status: string;
            capacity: number | null;
            academic_session_id: string;
            class_name: string;
            occupied_count: number;
          }>
        ),
    distinctSectionIds.length > 0
      ? dbQuery<{ section_id: string; roll_norm: string }>(
          `SELECT section_id, lower(trim(roll_number)) AS roll_norm
           FROM public.student_enrollments
           WHERE school_id = $1
             AND section_id = ANY($2::uuid[])
             AND status IN ('prepared', 'active')
             AND roll_number IS NOT NULL
             AND trim(roll_number) <> ''`,
          [params.actor.schoolId, distinctSectionIds]
        ).then((r) => r.rows)
      : Promise.resolve([] as Array<{ section_id: string; roll_norm: string }>),
    distinctAdmNorms.length > 0
      ? dbQuery<{ adm_norm: string; admission_number: string }>(
          `SELECT lower(trim(admission_number)) AS adm_norm, admission_number
           FROM public.students
           WHERE school_id = $1 AND lower(trim(admission_number)) = ANY($2::text[])`,
          [params.actor.schoolId, distinctAdmNorms]
        ).then((r) => r.rows)
      : Promise.resolve([] as Array<{ adm_norm: string; admission_number: string }>),
    distinctDobs.length > 0
      ? dbQuery<{ admission_number: string; fn_norm: string; ln_norm: string; dob_str: string }>(
          `SELECT admission_number,
                  lower(trim(first_name)) AS fn_norm,
                  lower(trim(last_name)) AS ln_norm,
                  to_char(date_of_birth, 'YYYY-MM-DD') AS dob_str
           FROM public.students
           WHERE school_id = $1 AND date_of_birth = ANY($2::date[])`,
          [params.actor.schoolId, distinctDobs]
        ).then((r) => r.rows)
      : Promise.resolve([] as Array<{ admission_number: string; fn_norm: string; ln_norm: string; dob_str: string }>),
  ]);

  const secMetaById = new Map(secMetaRes.map((s) => [s.section_id, s]));
  const remainingSeatsBySection = new Map<string, number>();
  for (const s of secMetaRes) {
    if (s.capacity !== null && s.capacity !== undefined) {
      remainingSeatsBySection.set(s.section_id, Math.max(0, Number(s.capacity) - Number(s.occupied_count)));
    }
  }
  const occupiedRollsBySection = new Map<string, Set<string>>();
  for (const r of occupiedRollsRes) {
    const set = occupiedRollsBySection.get(r.section_id) ?? new Set<string>();
    set.add(r.roll_norm);
    occupiedRollsBySection.set(r.section_id, set);
  }
  const existingAdmMap = new Map(existingAdmRes.map((a) => [a.adm_norm, a.admission_number]));
  const existingIdentityMap = new Map<string, string>();
  for (const st of existingIdentityRes) {
    existingIdentityMap.set(`${st.fn_norm}|${st.ln_norm}|${st.dob_str}`, st.admission_number);
  }

  const seenAdm = new Set<string>();
  const seenIdentity = new Set<string>();
  const rowErrors: { rowNumber: number; message: string }[] = [];
  const validRows: BulkStudentRowInput[] = [];

  for (const r of params.rows) {
    if (!r.firstName?.trim() || !r.lastName?.trim() || !r.sectionId?.trim()) {
      rowErrors.push({ rowNumber: r.rowNumber, message: 'Missing required name or section.' });
      continue;
    }
    if (!DATE_RE.test((r.dateOfBirth || '').trim())) {
      rowErrors.push({ rowNumber: r.rowNumber, message: 'Invalid dateOfBirth (expected YYYY-MM-DD).' });
      continue;
    }

    if (r.admissionNumber) {
      const norm = r.admissionNumber.trim().toLowerCase();
      if (seenAdm.has(norm)) {
        rowErrors.push({ rowNumber: r.rowNumber, message: `Duplicate admission number ${r.admissionNumber} in CSV.` });
        continue;
      }
      const existingAdm = existingAdmMap.get(norm);
      if (existingAdm) {
        rowErrors.push({
          rowNumber: r.rowNumber,
          message: `Admission number '${existingAdm}' already exists in school directory (existing record preserved).`,
        });
        continue;
      }
      seenAdm.add(norm);
    }

    const identityKey = `${r.firstName.trim().toLowerCase()}|${r.lastName.trim().toLowerCase()}|${r.dateOfBirth.trim()}`;
    if (seenIdentity.has(identityKey)) {
      rowErrors.push({
        rowNumber: r.rowNumber,
        message: `Duplicate student '${r.firstName} ${r.lastName}' (${r.dateOfBirth}) within CSV.`,
      });
      continue;
    }
    const existingStudentAdm = existingIdentityMap.get(identityKey);
    if (existingStudentAdm) {
      rowErrors.push({
        rowNumber: r.rowNumber,
        message: `Student '${r.firstName} ${r.lastName}' (${r.dateOfBirth}) already exists (${existingStudentAdm}); skipping duplicate creation.`,
      });
      continue;
    }

    const secMeta = secMetaById.get(r.sectionId.trim());
    if (!secMeta) {
      rowErrors.push({ rowNumber: r.rowNumber, message: 'Selected section not found in this school.' });
      continue;
    }
    if (secMeta.academic_session_id !== params.academicSessionId) {
      rowErrors.push({
        rowNumber: r.rowNumber,
        message: `Section '${secMeta.class_name} - ${secMeta.section_name}' does not belong to target academic session.`,
      });
      continue;
    }
    if (secMeta.section_status !== 'active') {
      rowErrors.push({
        rowNumber: r.rowNumber,
        message: `Section '${secMeta.class_name} - ${secMeta.section_name}' is inactive.`,
      });
      continue;
    }

    const remainingSeats = remainingSeatsBySection.get(secMeta.section_id);
    if (remainingSeats !== undefined && remainingSeats <= 0) {
      rowErrors.push({
        rowNumber: r.rowNumber,
        message: `Section '${secMeta.class_name} - ${secMeta.section_name}' is full (capacity ${secMeta.capacity}).`,
      });
      continue;
    }

    if (r.rollNumber?.trim()) {
      const rollNorm = r.rollNumber.trim().toLowerCase();
      const secRolls = occupiedRollsBySection.get(secMeta.section_id) ?? new Set<string>();
      if (secRolls.has(rollNorm)) {
        rowErrors.push({
          rowNumber: r.rowNumber,
          message: `Roll number '${r.rollNumber.trim()}' is already assigned or duplicated in section '${secMeta.class_name} - ${secMeta.section_name}'.`,
        });
        continue;
      }
      secRolls.add(rollNorm);
      occupiedRollsBySection.set(secMeta.section_id, secRolls);
    }

    seenIdentity.add(identityKey);
    if (remainingSeats !== undefined) {
      remainingSeatsBySection.set(secMeta.section_id, remainingSeats - 1);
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

  const committed = await withTransaction(async (client) => {
    const admYearCode = await resolveSessionYearCode(params.actor.schoolId, {
      academicSessionId: params.academicSessionId,
      client,
    });
    const createdStudentIds: { studentId: string; admissionNumber: string }[] = [];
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
      createdStudentIds.push({ studentId: stu.rows[0]!.id, admissionNumber: admNo });
    }
    const createdCount = createdStudentIds.length;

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

    return { job: jobRes.rows[0], createdStudentIds };
  });

  let provisionedCount = 0;
  let provisioningFailedCount = 0;
  if (params.provisionAccounts !== false) {
    for (const item of committed.createdStudentIds) {
      const prov = await provisionEnrolledStudentAccount({
        schoolId: params.actor.schoolId,
        schoolCode: params.actor.schoolCode,
        studentId: item.studentId,
      });
      if (prov.provisioningStatus === 'ready') {
        provisionedCount++;
      } else {
        provisioningFailedCount++;
      }
    }
  }

  return {
    ...committed.job,
    provisioned_count: provisionedCount,
    provisioning_failed_count: provisioningFailedCount,
  };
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
  accountStatus?: 'active' | 'inactive' | 'suspended';
  academicSessionId?: string;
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
        academic_session_id: string;
        session_status: string;
        status: string;
      }>(
        `SELECT se.id, se.section_id, se.class_offering_id, se.academic_session_id,
                sess.status AS session_status, se.status
         FROM public.student_enrollments se
         JOIN public.academic_sessions sess ON sess.id = se.academic_session_id
         WHERE se.school_id = $1
           AND se.student_id = $2
           AND (
             ($3::uuid IS NOT NULL AND se.academic_session_id = $3)
             OR ($3::uuid IS NULL AND sess.is_default = true)
           )
         FOR UPDATE`,
        [params.actor.schoolId, params.studentId, params.academicSessionId ?? null]
      );
      const enr = enrRes.rows[0];
      if (!enr) {
        throw new DomainError({
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: 'Student enrollment record not found for the specified academic session.',
          httpStatus: 404,
        });
      }
      if (enr.session_status === 'archived') {
        throw new DomainError({
          code: ERROR_CODES.SESSION_LOCKED,
          message: 'Cannot modify student section or roll number in an archived academic session.',
          httpStatus: 409,
        });
      }
      let nextOfferingId = enr.class_offering_id;
      if (params.sectionId && params.sectionId !== enr.section_id) {
        const validatedSec = await assertSectionCapacityAvailable(client, {
          schoolId: params.actor.schoolId,
          sectionId: params.sectionId,
          excludeEnrollmentId: enr.id,
          rollNumber: params.rollNumber ?? null,
        });
        if (validatedSec.academic_session_id !== enr.academic_session_id) {
          throw new DomainError({
            code: ERROR_CODES.VALIDATION_FAILED,
            message: 'Selected section does not belong to the enrollment academic session.',
            httpStatus: 400,
          });
        }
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

    if ((params.identityStatus || params.accountStatus) && existing.profile_id) {
      const nextProfileStatus =
        params.accountStatus ??
        (params.identityStatus === 'active'
          ? 'active'
          : params.identityStatus
            ? 'inactive'
            : undefined);
      const effectiveMemberActive =
        (nextProfileStatus ? nextProfileStatus === 'active' : true) &&
        (params.identityStatus ? params.identityStatus === 'active' : existing.identity_status === 'active');
      const memberStatus = effectiveMemberActive ? 'active' : 'suspended';

      if (nextProfileStatus) {
        await client.query(
          `UPDATE public.profiles SET status = $2, updated_at = now() WHERE id = $1`,
          [existing.profile_id, nextProfileStatus]
        );
      }

      await client.query(
        `UPDATE public.school_memberships
         SET status = $3,
             revoked_at = CASE WHEN $3 = 'active' THEN NULL ELSE revoked_at END,
             updated_at = now()
         WHERE school_id = $1 AND user_id = $2 AND role = 'student'`,
        [params.actor.schoolId, existing.profile_id, memberStatus]
      );
      if (!effectiveMemberActive) {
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
      changes: {
        identityStatus: params.identityStatus,
        accountStatus: params.accountStatus,
        sectionId: params.sectionId,
      },
    });

    const out = await client.query(`SELECT * FROM public.students WHERE id = $1`, [params.studentId]);
    return out.rows[0];
  });
}

export async function resetStudentPassword(params: {
  actor: AuthenticatedActor;
  studentId: string;
  newPassword?: string;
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
  return adminSetPasswordForUser({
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
  initialPassword?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');
  const res = await provisionEnrolledStudentAccount({
    schoolId: params.actor.schoolId,
    schoolCode: params.actor.schoolCode,
    studentId: params.studentId,
    initialPassword: params.initialPassword,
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

export async function listStudentDocuments(
  actor: AuthenticatedActor,
  studentId: string,
  options?: { academicSessionId?: string }
) {
  await assertStudentProfileAccess(actor, studentId);

  const scope = actor.activeRole === 'guardian' ? actor.linkedStudentScopes.get(studentId) : null;
  const rows = await withRlsTransaction(
    { userId: actor.userId, role: 'authenticated' },
    async (client) => {
      const res = await client.query<{
        id: string;
        student_id: string;
        academic_session_id: string | null;
        session_name: string | null;
        source_admission_id: string | null;
        source_application_number: string | null;
        media_asset_id: string;
        document_type: string;
        title: string;
        version_number: number;
        verification_status: string;
        is_visible_to_student: boolean;
        is_visible_to_guardian: boolean;
        status: string;
        created_at: Date;
        resource_type: string;
        format: string | null;
        bytes: number | null;
        file_name: string | null;
        asset_folder: string | null;
      }>(
        `SELECT sd.id, sd.student_id, sd.academic_session_id, sess.name AS session_name,
                sd.source_admission_id, adm.application_number AS source_application_number,
                sd.media_asset_id, sd.document_type, sd.title, sd.version_number,
                sd.verification_status, sd.is_visible_to_student, sd.is_visible_to_guardian,
                sd.status, sd.created_at,
                ma.resource_type, ma.format, ma.bytes, ma.asset_folder,
                COALESCE(ma.metadata->>'originalFileName', sd.document_type || '.' || COALESCE(ma.format, 'bin')) AS file_name
         FROM public.student_documents sd
         JOIN public.media_assets ma ON ma.id = sd.media_asset_id
         LEFT JOIN public.academic_sessions sess ON sess.id = sd.academic_session_id
         LEFT JOIN public.admissions adm ON adm.id = sd.source_admission_id
         WHERE sd.school_id = $1
           AND sd.student_id = $2
           AND sd.status = 'active'
           AND ($3::uuid IS NULL OR sd.academic_session_id = $3)
         ORDER BY COALESCE(sess.start_date, sd.created_at::date) DESC, sd.created_at DESC`,
        [actor.schoolId, studentId, options?.academicSessionId ?? null]
      );
      return res.rows;
    }
  );

  // Enforce strict role/guardian scope filtering so partial guardian scopes or teachers never view private ID docs
  return rows.filter((doc) => {
    if (actor.activeRole === 'student') {
      return doc.is_visible_to_student;
    }
    if (actor.activeRole === 'guardian') {
      if (!doc.is_visible_to_guardian) return false;
      if (scope === 'full') return true;
      if (scope === 'academics_only') {
        return ['report_card', 'certificate', 'student_photo', 'previous_marksheet'].includes(doc.document_type);
      }
      return false;
    }
    if (actor.activeRole === 'teacher') {
      return hasTeacherTaskScope(actor, 'roster') && ['student_photo', 'report_card'].includes(doc.document_type);
    }
    return true;
  });
}

export async function attachStudentVaultDocument(params: {
  actor: AuthenticatedActor;
  studentId: string;
  mediaAssetId: string;
  documentType: string;
  title: string;
  academicSessionId?: string | null;
  isVisibleToStudent?: boolean;
  isVisibleToGuardian?: boolean;
  requestId: string;
}) {
  requirePermission(params.actor, 'students.manage');

  return withTransaction(async (client) => {
    const stuRes = await client.query<{ id: string }>(
      `SELECT id FROM public.students WHERE id = $1 AND school_id = $2 LIMIT 1`,
      [params.studentId, params.actor.schoolId]
    );
    if (stuRes.rowCount === 0) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Student not found.', httpStatus: 404 });
    }

    const verifiedAsset = await assertAttachableMediaAsset(client, {
      schoolId: params.actor.schoolId,
      assetId: params.mediaAssetId,
      allowedPurposes: ['student_document', 'student_photo', 'certificate', 'report_card'],
    });

    const assetRes = await client.query<{
      id: string;
      owner_type: string | null;
      owner_id: string | null;
      application_draft_id: string | null;
    }>(
      `SELECT id, owner_type, owner_id, application_draft_id
       FROM public.media_assets
       WHERE id = $1 AND school_id = $2
       FOR UPDATE
       LIMIT 1`,
      [verifiedAsset.id, params.actor.schoolId]
    );
    const asset = assetRes.rows[0];
    if (
      !asset ||
      asset.application_draft_id ||
      (asset.owner_type && asset.owner_type !== 'student') ||
      (asset.owner_type === 'student' && asset.owner_id && asset.owner_id !== params.studentId)
    ) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Media asset is already bound to another entity or student record.',
        httpStatus: 403,
      });
    }

    const docType = params.documentType.trim().toLowerCase();
    const verRes = await client.query<{ next_ver: number }>(
      `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
       FROM public.student_documents
       WHERE school_id = $1 AND student_id = $2 AND document_type = $3`,
      [params.actor.schoolId, params.studentId, docType]
    );
    const versionNumber = verRes.rows[0]?.next_ver ?? 1;

    const inserted = await client.query(
      `INSERT INTO public.student_documents (
         school_id, student_id, academic_session_id, media_asset_id,
         document_type, title, version_number, verification_status,
         is_visible_to_student, is_visible_to_guardian,
         verified_by, verified_at, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'verified', $8, $9, $10, now(), $10)
       RETURNING *`,
      [
        params.actor.schoolId,
        params.studentId,
        params.academicSessionId ?? null,
        asset.id,
        docType,
        params.title.trim(),
        versionNumber,
        params.isVisibleToStudent ?? true,
        params.isVisibleToGuardian ?? true,
        params.actor.userId,
      ]
    );

    await client.query(
      `UPDATE public.media_assets
       SET owner_type = 'student', owner_id = $2, document_type = COALESCE(document_type, $3), updated_at = now()
       WHERE id = $1`,
      [asset.id, params.studentId, docType]
    );

    if (docType === 'student_photo') {
      await client.query(
        `UPDATE public.students SET profile_photo_asset_id = $2, updated_at = now() WHERE id = $1`,
        [params.studentId, asset.id]
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'student.document_attach',
      resourceType: 'student_document',
      resourceId: inserted.rows[0]!.id,
      requestId: params.requestId,
      changes: { studentId: params.studentId, documentType: docType, versionNumber },
    });

    return inserted.rows[0];
  });
}
