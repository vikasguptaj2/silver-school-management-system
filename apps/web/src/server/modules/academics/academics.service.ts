import { ERROR_CODES } from '@sdicusasa/shared';
import { type AuthenticatedActor } from '../../auth/auth.service';
import { requirePermission } from '../../auth/guards';
import { dbQuery, withTransaction, writeAuditLog } from '../../db/pool';
import { DomainError } from '../../observability/http';

export async function listAcademicSessions(actor: AuthenticatedActor) {
  const res = await dbQuery(
    `SELECT id, name, start_date, end_date, status, is_default, version, created_at
     FROM public.academic_sessions
     WHERE school_id = $1
     ORDER BY start_date DESC`,
    [actor.schoolId]
  );
  return res.rows;
}

export async function createAcademicSession(params: {
  actor: AuthenticatedActor;
  name: string;
  startDate: string;
  endDate: string;
  setAsDefault?: boolean;
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  if (params.endDate <= params.startDate) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Academic session end date must be after start date.',
      httpStatus: 422,
    });
  }

  return withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO public.academic_sessions (school_id, name, start_date, end_date, status, is_default)
       VALUES ($1, $2, $3, $4, $5, false)
       RETURNING id`,
      [params.actor.schoolId, params.name.trim(), params.startDate, params.endDate, params.setAsDefault ? 'active' : 'draft']
    );
    const id = inserted.rows[0]!.id;

    if (params.setAsDefault) {
      const activated = await client.query(
        `SELECT * FROM public.app_activate_academic_session($1, $2, $3)`,
        [params.actor.schoolId, id, params.actor.userId]
      );
      return activated.rows[0];
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'academic_session.create',
      resourceType: 'academic_session',
      resourceId: id,
      requestId: params.requestId,
    });

    const out = await client.query(`SELECT * FROM public.academic_sessions WHERE id = $1`, [id]);
    return out.rows[0];
  });
}

export async function activateAcademicSession(params: {
  actor: AuthenticatedActor;
  sessionId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  return withTransaction(async (client) => {
    try {
      const res = await client.query(
        `SELECT * FROM public.app_activate_academic_session($1, $2, $3)`,
        [params.actor.schoolId, params.sessionId, params.actor.userId]
      );
      return res.rows[0];
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('SESSION_NOT_FOUND')) {
        throw new DomainError({
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: 'Academic session not found.',
          httpStatus: 404,
        });
      }
      if (msg.includes('ARCHIVED_SESSION_CANNOT_BE_ACTIVATED')) {
        throw new DomainError({
          code: ERROR_CODES.SESSION_LOCKED,
          message: 'Archived academic sessions are read-only and cannot be reactivated.',
          httpStatus: 409,
        });
      }
      throw err;
    }
  });
}

export async function listClassStructure(actor: AuthenticatedActor, academicSessionId?: string) {
  let targetSessionId = academicSessionId;
  let targetSessionName: string | null = null;
  let targetSessionStatus: string | null = null;

  if (targetSessionId) {
    const sess = await dbQuery<{ id: string; name: string; status: string }>(
      `SELECT id, name, status FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`,
      [actor.schoolId, targetSessionId]
    );
    if (!sess.rows[0]) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Academic session not found.', httpStatus: 404 });
    }
    targetSessionName = sess.rows[0].name;
    targetSessionStatus = sess.rows[0].status;
  } else {
    const cur = await dbQuery<{ id: string; name: string; status: string }>(
      `SELECT id, name, status FROM public.academic_sessions WHERE school_id = $1 AND is_default = true LIMIT 1`,
      [actor.schoolId]
    );
    targetSessionId = cur.rows[0]?.id;
    targetSessionName = cur.rows[0]?.name ?? null;
    targetSessionStatus = cur.rows[0]?.status ?? null;
  }

  const classesRes = await dbQuery(
    `SELECT id, code, name, numeric_grade, display_order, is_terminal, next_class_id, status
     FROM public.classes
     WHERE school_id = $1
     ORDER BY display_order ASC`,
    [actor.schoolId]
  );

  const offeringsRes = targetSessionId
    ? await dbQuery(
        `SELECT co.id, co.class_id, c.name AS class_name, c.numeric_grade, c.display_order,
                co.stream_id, COALESCE(st.name, 'General') AS stream_name, st.code AS stream_code,
                co.capacity, co.status,
           (SELECT COUNT(*)::int FROM public.student_enrollments se
            WHERE se.school_id = co.school_id
              AND se.class_offering_id = co.id
              AND (
                CASE WHEN sess.status IN ('closing', 'archived')
                  THEN se.status IN ('active', 'completed', 'retained', 'graduated')
                  ELSE se.status IN ('active', 'prepared')
                END
              )) AS student_count,
           (SELECT COUNT(DISTINCT ta.teacher_id)::int FROM public.teacher_allocations ta
            WHERE ta.school_id = co.school_id
              AND ta.class_offering_id = co.id
              AND ta.status = 'active') AS teacher_count,
           (SELECT json_agg(json_build_object('id', sec.id, 'name', sec.name, 'capacity', sec.capacity, 'roomNumber', sec.room_number, 'status', sec.status) ORDER BY sec.name)
            FROM public.sections sec WHERE sec.class_offering_id = co.id) AS sections
         FROM public.class_offerings co
         JOIN public.academic_sessions sess ON sess.id = co.academic_session_id
         JOIN public.classes c ON c.id = co.class_id
         LEFT JOIN public.streams st ON st.id = co.stream_id
         WHERE co.school_id = $1 AND co.academic_session_id = $2
         ORDER BY c.display_order ASC, COALESCE(st.name, 'General') ASC`,
        [actor.schoolId, targetSessionId]
      )
    : { rows: [] };

  const [subjectsRes, streamsRes] = await Promise.all([
    dbQuery(
      `SELECT id, code, name, is_optional, status FROM public.subjects WHERE school_id = $1 ORDER BY name ASC`,
      [actor.schoolId]
    ),
    dbQuery(
      `SELECT id, code, name, status FROM public.streams WHERE school_id = $1 ORDER BY name ASC`,
      [actor.schoolId]
    ),
  ]);

  return {
    academicSessionId: targetSessionId ?? null,
    academicSessionName: targetSessionName,
    academicSessionStatus: targetSessionStatus,
    classes: classesRes.rows,
    offerings: offeringsRes.rows,
    subjects: subjectsRes.rows,
    streams: streamsRes.rows,
  };
}

export async function createSectionForOffering(params: {
  actor: AuthenticatedActor;
  classOfferingId: string;
  name: string;
  capacity?: number;
  roomNumber?: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  const offCheck = await dbQuery<{ id: string }>(
    `SELECT id FROM public.class_offerings WHERE id = $1 AND school_id = $2`,
    [params.classOfferingId, params.actor.schoolId]
  );
  if (offCheck.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Class offering not found.', httpStatus: 404 });
  }

  return withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO public.sections (school_id, class_offering_id, name, capacity, room_number)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [params.actor.schoolId, params.classOfferingId, params.name.trim(), params.capacity ?? null, params.roomNumber ?? null]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'section.create',
      resourceType: 'section',
      resourceId: res.rows[0].id,
      requestId: params.requestId,
    });
    return res.rows[0];
  });
}

export async function listScopedTeacherAllocations(actor: AuthenticatedActor, academicSessionId?: string) {
  if (actor.activeRole === 'student' || actor.activeRole === 'guardian') {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Teacher allocations directory is restricted to faculty and administrators.',
      httpStatus: 403,
    });
  }

  const values: unknown[] = [actor.schoolId];
  const conditions = ['ta.school_id = $1', "ta.status = 'active'"];
  let idx = 2;

  if (actor.activeRole === 'teacher') {
    if (!actor.teacherId) return [];
    conditions.push(`ta.teacher_id = $${idx++}`);
    values.push(actor.teacherId);
  } else {
    requirePermission(actor, 'academics.manage');
  }

  if (academicSessionId) {
    conditions.push(`ta.academic_session_id = $${idx++}`);
    values.push(academicSessionId);
  } else {
    conditions.push(`sess.is_default = true`);
  }

  const res = await dbQuery(
    `SELECT ta.id, ta.teacher_id, t.employee_code, (t.first_name || ' ' || t.last_name) AS teacher_name,
            ta.academic_session_id, sess.name AS session_name,
            ta.class_offering_id, c.name AS class_name,
            ta.section_id, sec.name AS section_name,
            ta.subject_id, sub.name AS subject_name, sub.code AS subject_code,
            ta.assignment_type
     FROM public.teacher_allocations ta
     JOIN public.teachers t ON t.id = ta.teacher_id
     JOIN public.academic_sessions sess ON sess.id = ta.academic_session_id
     JOIN public.class_offerings co ON co.id = ta.class_offering_id
     JOIN public.classes c ON c.id = co.class_id
     JOIN public.sections sec ON sec.id = ta.section_id
     LEFT JOIN public.subjects sub ON sub.id = ta.subject_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY c.display_order ASC, sec.name ASC`,
    values
  );

  return res.rows;
}

export async function assignTeacherAllocation(params: {
  actor: AuthenticatedActor;
  teacherId: string;
  academicSessionId: string;
  classOfferingId: string;
  sectionId: string;
  subjectId?: string | null;
  assignmentType: 'class_teacher' | 'subject_teacher';
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  return withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO public.teacher_allocations
         (school_id, teacher_id, academic_session_id, class_offering_id, section_id, subject_id, assignment_type, assigned_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        params.actor.schoolId,
        params.teacherId,
        params.academicSessionId,
        params.classOfferingId,
        params.sectionId,
        params.subjectId ?? null,
        params.assignmentType,
        params.actor.userId,
      ]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'teacher_allocation.assign',
      resourceType: 'teacher_allocation',
      resourceId: res.rows[0].id,
      requestId: params.requestId,
    });
    return res.rows[0];
  });
}

export async function revokeTeacherAllocation(params: {
  actor: AuthenticatedActor;
  allocationId: string;
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  return withTransaction(async (client) => {
    const res = await client.query(
      `UPDATE public.teacher_allocations
       SET status = 'revoked', revoked_at = now(), updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [params.allocationId, params.actor.schoolId]
    );
    if (res.rowCount === 0) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Allocation not found.', httpStatus: 404 });
    }
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'teacher_allocation.revoke',
      resourceType: 'teacher_allocation',
      resourceId: params.allocationId,
      requestId: params.requestId,
    });
    return res.rows[0];
  });
}

export async function getClassDetail(actor: AuthenticatedActor, classId: string) {
  const cls = await dbQuery(
    `SELECT id, code, name, numeric_grade, display_order, is_terminal, next_class_id, status
     FROM public.classes WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [classId, actor.schoolId]
  );
  if (cls.rowCount === 0) {
    throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Class not found.', httpStatus: 404 });
  }
  const offerings = await dbQuery(
    `SELECT co.id, co.academic_session_id, sess.name AS session_name, co.capacity, co.status,
            (SELECT json_agg(json_build_object('id', sec.id, 'name', sec.name, 'capacity', sec.capacity, 'roomNumber', sec.room_number, 'status', sec.status) ORDER BY sec.name)
             FROM public.sections sec WHERE sec.class_offering_id = co.id) AS sections
     FROM public.class_offerings co
     JOIN public.academic_sessions sess ON sess.id = co.academic_session_id
     WHERE co.school_id = $1 AND co.class_id = $2
     ORDER BY sess.start_date DESC`,
    [actor.schoolId, classId]
  );
  return { ...cls.rows[0], offerings: offerings.rows };
}

export async function updateClassMetadata(params: {
  actor: AuthenticatedActor;
  classId: string;
  name?: string;
  status?: 'active' | 'inactive';
  displayOrder?: number;
  isTerminal?: boolean;
  nextClassId?: string | null;
  offeringId?: string;
  capacity?: number | null;
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  return withTransaction(async (client) => {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM public.classes WHERE id = $1 AND school_id = $2 FOR UPDATE`,
      [params.classId, params.actor.schoolId]
    );
    if (existing.rowCount === 0) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Class not found.', httpStatus: 404 });
    }

    const sets: string[] = [];
    const values: unknown[] = [params.classId, params.actor.schoolId];
    let idx = 3;
    if (params.name !== undefined) {
      sets.push(`name = $${idx++}`);
      values.push(params.name.trim());
    }
    if (params.status !== undefined) {
      sets.push(`status = $${idx++}`);
      values.push(params.status);
    }
    if (params.displayOrder !== undefined) {
      sets.push(`display_order = $${idx++}`);
      values.push(params.displayOrder);
    }
    if (params.isTerminal !== undefined) {
      sets.push(`is_terminal = $${idx++}`);
      values.push(params.isTerminal);
    }
    if (params.nextClassId !== undefined) {
      sets.push(`next_class_id = $${idx++}`);
      values.push(params.nextClassId);
    }

    if (sets.length > 0) {
      await client.query(
        `UPDATE public.classes SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND school_id = $2`,
        values
      );
    }

    if (params.offeringId && params.capacity !== undefined) {
      await client.query(
        `UPDATE public.class_offerings SET capacity = $3, updated_at = now()
         WHERE id = $1 AND school_id = $2 AND class_id = $4`,
        [params.offeringId, params.actor.schoolId, params.capacity, params.classId]
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'class.update',
      resourceType: 'class',
      resourceId: params.classId,
      requestId: params.requestId,
      changes: { status: params.status, displayOrder: params.displayOrder, capacity: params.capacity },
    });

    const updated = await client.query(`SELECT * FROM public.classes WHERE id = $1`, [params.classId]);
    return updated.rows[0];
  });
}

export async function listClassSubjects(actor: AuthenticatedActor, classOfferingId?: string) {
  const res = await dbQuery(
    `SELECT cs.id AS mapping_id, cs.class_offering_id, cs.max_marks, cs.pass_marks, cs.is_mandatory,
            sub.id, sub.code, sub.name, sub.is_optional, sub.status
     FROM public.subjects sub
     LEFT JOIN public.class_subjects cs ON cs.subject_id = sub.id AND cs.school_id = sub.school_id
       ${classOfferingId ? 'AND cs.class_offering_id = $2' : ''}
     WHERE sub.school_id = $1
     ORDER BY sub.name ASC`,
    classOfferingId ? [actor.schoolId, classOfferingId] : [actor.schoolId]
  );
  return res.rows;
}

export async function createOrMapSubject(params: {
  actor: AuthenticatedActor;
  code: string;
  name: string;
  isOptional?: boolean;
  classOfferingId?: string;
  maxMarks?: number;
  passMarks?: number;
  isMandatory?: boolean;
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  return withTransaction(async (client) => {
    const subRes = await client.query<{ id: string }>(
      `INSERT INTO public.subjects (school_id, code, name, is_optional)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (school_id, code) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
       RETURNING id`,
      [params.actor.schoolId, params.code.trim().toUpperCase(), params.name.trim(), params.isOptional ?? false]
    );
    const subjectId = subRes.rows[0]!.id;

    if (params.classOfferingId) {
      await client.query(
        `INSERT INTO public.class_subjects (school_id, class_offering_id, subject_id, max_marks, pass_marks, is_mandatory)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (school_id, class_offering_id, subject_id)
         DO UPDATE SET max_marks = EXCLUDED.max_marks, pass_marks = EXCLUDED.pass_marks, is_mandatory = EXCLUDED.is_mandatory`,
        [
          params.actor.schoolId,
          params.classOfferingId,
          subjectId,
          params.maxMarks ?? 100,
          params.passMarks ?? 33,
          params.isMandatory ?? true,
        ]
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'subject.upsert',
      resourceType: 'subject',
      resourceId: subjectId,
      requestId: params.requestId,
      changes: { code: params.code, classOfferingId: params.classOfferingId ?? null },
    });

    const out = await client.query(`SELECT * FROM public.subjects WHERE id = $1`, [subjectId]);
    return out.rows[0];
  });
}

export async function updateAcademicSessionStatus(params: {
  actor: AuthenticatedActor;
  sessionId: string;
  targetStatus: 'closing' | 'archived' | 'active';
  requestId: string;
}) {
  requirePermission(params.actor, 'academics.manage');

  if (params.targetStatus === 'active') {
    return activateAcademicSession({ actor: params.actor, sessionId: params.sessionId });
  }

  return withTransaction(async (client) => {
    const sessRes = await client.query<{ id: string; name: string; status: string; is_default: boolean }>(
      `SELECT id, name, status, is_default
       FROM public.academic_sessions
       WHERE id = $1 AND school_id = $2
       FOR UPDATE`,
      [params.sessionId, params.actor.schoolId]
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      throw new DomainError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: 'Academic session not found.',
        httpStatus: 404,
      });
    }

    if (sess.status === 'archived' && params.targetStatus === 'closing') {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Archived sessions cannot be reverted to closing state.',
        httpStatus: 409,
      });
    }

    if (params.targetStatus === 'archived' && sess.is_default) {
      throw new DomainError({
        code: ERROR_CODES.SESSION_LOCKED,
        message: 'Activate another academic session as school default before archiving this session.',
        httpStatus: 409,
      });
    }

    const upd = await client.query(
      `UPDATE public.academic_sessions
       SET status = $3, version = version + 1, updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING *`,
      [sess.id, params.actor.schoolId, params.targetStatus]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `academic_session.${params.targetStatus}`,
      resourceType: 'academic_session',
      resourceId: sess.id,
      requestId: params.requestId,
      changes: { fromStatus: sess.status, toStatus: params.targetStatus, name: sess.name },
    });

    return upd.rows[0];
  });
}
