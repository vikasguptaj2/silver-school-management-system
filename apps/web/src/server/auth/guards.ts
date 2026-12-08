import { NextRequest } from 'next/server';
import { ERROR_CODES, isAdminPortalRole } from '@sdicusasa/shared';
import { dbQuery } from '../db/pool';
import { DomainError, enforceSameOriginCsrf } from '../observability/http';
import { type AuthenticatedActor, getSessionActor } from './auth.service';

export async function requireActor(
  req: NextRequest,
  options?: { verifyCsrf?: boolean }
): Promise<AuthenticatedActor> {
  if (options?.verifyCsrf ?? true) {
    enforceSameOriginCsrf(req);
  }
  const actor = await getSessionActor();
  if (!actor) {
    throw new DomainError({
      code: ERROR_CODES.AUTH_REQUIRED,
      message: 'Authentication required.',
      httpStatus: 401,
    });
  }
  return actor;
}

export function hasPermission(actor: AuthenticatedActor, permissionKey: string): boolean {
  if (actor.activeRole === 'owner' || actor.activeRole === 'admin' || actor.permissions.has('*')) {
    return true;
  }
  return actor.permissions.has(permissionKey);
}

export function requirePermission(actor: AuthenticatedActor, permissionKey: string): void {
  if (!hasPermission(actor, permissionKey)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'You do not have permission to perform this action.',
      httpStatus: 403,
    });
  }
}

export function requireAdminPortal(actor: AuthenticatedActor): void {
  if (!isAdminPortalRole(actor.activeRole)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Administrative workspace access required.',
      httpStatus: 403,
    });
  }
}

export function assertStudentScopeAccess(
  actor: AuthenticatedActor,
  studentId: string,
  requiredGuardianScope: 'academics_only' | 'fees_only' | null = null
): void {
  if (hasPermission(actor, 'students.read') || hasPermission(actor, 'finance.read') || isAdminPortalRole(actor.activeRole)) {
    return;
  }
  if (actor.activeRole === 'student' && actor.studentId === studentId) {
    return;
  }
  if (actor.activeRole === 'guardian' && actor.linkedStudentIds.has(studentId)) {
    const scope = actor.linkedStudentScopes.get(studentId);
    if (!requiredGuardianScope || scope === 'full' || scope === requiredGuardianScope) {
      return;
    }
  }
  throw new DomainError({
    code: ERROR_CODES.ACCESS_DENIED,
    message: 'Access denied for this student record.',
    httpStatus: 403,
  });
}

export async function assertTeacherSectionScope(
  actor: AuthenticatedActor,
  academicSessionId: string,
  sectionId: string
): Promise<void> {
  if (hasPermission(actor, 'academics.manage')) return;
  if (actor.activeRole !== 'teacher' || !actor.teacherId) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Teacher assignment required for this section.',
      httpStatus: 403,
    });
  }

  const res = await dbQuery<{ id: string }>(
    `SELECT id FROM public.teacher_allocations
     WHERE school_id = $1
       AND teacher_id = $2
       AND academic_session_id = $3
       AND section_id = $4
       AND status = 'active'
     LIMIT 1`,
    [actor.schoolId, actor.teacherId, academicSessionId, sectionId]
  );

  if (res.rowCount === 0) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'You are not assigned to this class section for the selected academic session.',
      httpStatus: 403,
    });
  }
}

export async function assertTeacherExamSubjectScope(
  actor: AuthenticatedActor,
  examSubjectId: string
): Promise<void> {
  if (hasPermission(actor, 'exams.manage')) return;
  if (actor.activeRole !== 'teacher' || !actor.teacherId) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Exam marks access denied.',
      httpStatus: 403,
    });
  }

  const res = await dbQuery<{ id: string }>(
    `SELECT ta.id
     FROM public.exam_subjects es
     JOIN public.exams ex ON ex.id = es.exam_id AND ex.school_id = es.school_id
     JOIN public.teacher_allocations ta
       ON ta.school_id = es.school_id
      AND ta.academic_session_id = ex.academic_session_id
      AND ta.class_offering_id = es.class_offering_id
      AND (ta.subject_id = es.subject_id OR ta.assignment_type = 'class_teacher')
     WHERE es.school_id = $1 AND es.id = $2 AND ta.teacher_id = $3 AND ta.status = 'active'
     LIMIT 1`,
    [actor.schoolId, examSubjectId, actor.teacherId]
  );

  if (res.rowCount === 0) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'You are not assigned to enter marks for this exam subject.',
      httpStatus: 403,
    });
  }
}
