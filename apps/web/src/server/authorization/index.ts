import { NextRequest } from 'next/server';
import { ERROR_CODES, isAdminPortalRole } from '@sdicusasa/shared';
import { dbQuery } from '../db/pool';
import { DomainError, enforceSameOriginCsrf } from '../observability/http';
import { type AuthenticatedActor, getSessionActor } from '../auth/auth.service';
import { type MediaPurpose } from '../integrations/cloudinary';

export async function requireActor(
  req: NextRequest,
  options?: { verifyCsrf?: boolean; allowMustChangePassword?: boolean }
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
  if (!options?.allowMustChangePassword && actor.mustChangePassword) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Temporary password must be changed before accessing portal resources.',
      httpStatus: 403,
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

export function hasAnyPermission(actor: AuthenticatedActor, permissionKeys: readonly string[]): boolean {
  return permissionKeys.some((key) => hasPermission(actor, key));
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

export function requireAnyPermission(actor: AuthenticatedActor, permissionKeys: readonly string[]): void {
  if (!hasAnyPermission(actor, permissionKeys)) {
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

async function isTeacherAssignedToStudent(
  actor: AuthenticatedActor,
  studentId: string
): Promise<boolean> {
  if (actor.activeRole !== 'teacher' || !actor.teacherId) {
    return false;
  }
  const res = await dbQuery<{ id: string }>(
    `SELECT ta.id
     FROM public.student_enrollments se
     JOIN public.teacher_allocations ta
       ON ta.school_id = se.school_id
      AND ta.academic_session_id = se.academic_session_id
      AND ta.section_id = se.section_id
     WHERE se.school_id = $1
       AND se.student_id = $2
       AND ta.teacher_id = $3
       AND ta.status = 'active'
     LIMIT 1`,
    [actor.schoolId, studentId, actor.teacherId]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Profile & Enrollment History Guard:
 * Requires explicit `students.read` / `students.manage`, self-student,
 * verified guardian for the child, or assigned section teacher.
 * Deliberately excludes finance-only (`finance.read`) and exam-only permissions.
 */
export async function assertStudentProfileAccess(
  actor: AuthenticatedActor,
  studentId: string
): Promise<void> {
  if (hasAnyPermission(actor, ['students.read', 'students.manage'])) {
    return;
  }
  if (actor.activeRole === 'student' && actor.studentId === studentId) {
    return;
  }
  if (actor.activeRole === 'guardian' && actor.linkedStudentIds.has(studentId)) {
    return;
  }
  if (await isTeacherAssignedToStudent(actor, studentId)) {
    return;
  }
  throw new DomainError({
    code: ERROR_CODES.ACCESS_DENIED,
    message: 'Access denied for this student profile.',
    httpStatus: 403,
  });
}

/**
 * Academic Records Guard (Attendance, Marks, Report Cards, Homework):
 * Requires academic permissions (`academics.manage`, `attendance.read`, `attendance.manage`, `exams.manage`),
 * student self, verified guardian with `full` or `academics_only` scope, or assigned teacher.
 * Deliberately excludes `finance.read`, `admissions.manage`, and generic `students.read`.
 */
export async function assertStudentAcademicAccess(
  actor: AuthenticatedActor,
  studentId: string
): Promise<void> {
  if (hasAnyPermission(actor, ['academics.manage', 'attendance.read', 'attendance.manage', 'exams.manage'])) {
    return;
  }
  if (actor.activeRole === 'student' && actor.studentId === studentId) {
    return;
  }
  if (actor.activeRole === 'guardian' && actor.linkedStudentIds.has(studentId)) {
    const scope = actor.linkedStudentScopes.get(studentId);
    if (scope === 'full' || scope === 'academics_only') {
      return;
    }
  }
  if (await isTeacherAssignedToStudent(actor, studentId)) {
    return;
  }
  throw new DomainError({
    code: ERROR_CODES.ACCESS_DENIED,
    message: 'Academic record access denied for this student.',
    httpStatus: 403,
  });
}

/**
 * Financial Ledger Guard (Fee Statement, Receipts, Counter Cash, Razorpay UPI):
 * Requires explicit `finance.read` / `finance.manage`, student self,
 * or verified guardian with `full` or `fees_only` scope.
 * Deliberately excludes `students.read`, `admissions.manage`, `exams.manage`, and `teacher` roles.
 */
export function assertStudentFinanceAccess(
  actor: AuthenticatedActor,
  studentId: string
): void {
  if (hasAnyPermission(actor, ['finance.read', 'finance.manage'])) {
    return;
  }
  if (actor.activeRole === 'student' && actor.studentId === studentId) {
    return;
  }
  if (actor.activeRole === 'guardian' && actor.linkedStudentIds.has(studentId)) {
    const scope = actor.linkedStudentScopes.get(studentId);
    if (scope === 'full' || scope === 'fees_only') {
      return;
    }
  }
  throw new DomainError({
    code: ERROR_CODES.ACCESS_DENIED,
    message: 'Financial record access denied for this student.',
    httpStatus: 403,
  });
}

/**
 * Protected Document Guard:
 * Enforces purpose-specific authorization rather than blanket student access.
 */
export async function assertStudentDocumentAccess(
  actor: AuthenticatedActor,
  studentId: string,
  purpose: MediaPurpose,
  visibility?: { studentVisible?: boolean; guardianVisible?: boolean }
): Promise<void> {
  if (purpose === 'admission_document' || purpose === 'student_document') {
    if (hasAnyPermission(actor, ['admissions.manage', 'students.read', 'students.manage'])) return;
    if (actor.activeRole === 'student' && actor.studentId === studentId && visibility?.studentVisible !== false) {
      return;
    }
    if (
      actor.activeRole === 'guardian' &&
      actor.linkedStudentIds.has(studentId) &&
      actor.linkedStudentScopes.get(studentId) === 'full' &&
      visibility?.guardianVisible !== false
    ) {
      return;
    }
  } else if (purpose === 'report_card') {
    if (hasPermission(actor, 'exams.manage')) return;
    if (actor.activeRole === 'student' && actor.studentId === studentId && visibility?.studentVisible !== false) return;
    if (actor.activeRole === 'guardian' && actor.linkedStudentIds.has(studentId) && visibility?.guardianVisible !== false) {
      const scope = actor.linkedStudentScopes.get(studentId);
      if (scope === 'full' || scope === 'academics_only') return;
    }
    if (await isTeacherAssignedToStudent(actor, studentId)) return;
  } else if (purpose === 'homework_submission') {
    if (hasPermission(actor, 'academics.manage')) return;
    if (actor.activeRole === 'student' && actor.studentId === studentId) return;
    if (actor.activeRole === 'guardian' && actor.linkedStudentIds.has(studentId)) {
      const scope = actor.linkedStudentScopes.get(studentId);
      if (scope === 'full' || scope === 'academics_only') return;
    }
    if (await isTeacherAssignedToStudent(actor, studentId)) return;
  } else {
    // student_photo / certificate / general owner-bound student asset
    if (hasAnyPermission(actor, ['students.manage', 'students.read'])) return;
    if (actor.activeRole === 'student' && actor.studentId === studentId && visibility?.studentVisible !== false) return;
    if (
      actor.activeRole === 'guardian' &&
      actor.linkedStudentIds.has(studentId) &&
      visibility?.guardianVisible !== false
    ) {
      return;
    }
    if (purpose === 'student_photo' && (await isTeacherAssignedToStudent(actor, studentId))) return;
  }

  throw new DomainError({
    code: ERROR_CODES.ACCESS_DENIED,
    message: 'You are not authorized to access this protected student document.',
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

export async function assertTeacherSubjectScope(
  actor: AuthenticatedActor,
  examSubjectId: string,
  requestedSectionIds?: string[]
): Promise<{ unrestricted: boolean; authorizedSectionIds: Set<string> | null }> {
  if (hasPermission(actor, 'exams.manage')) {
    return { unrestricted: true, authorizedSectionIds: null };
  }
  if (actor.activeRole !== 'teacher' || !actor.teacherId) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Exam marks access denied.',
      httpStatus: 403,
    });
  }

  const res = await dbQuery<{ section_id: string }>(
    `SELECT DISTINCT ta.section_id
     FROM public.exam_subjects es
     JOIN public.exams ex ON ex.id = es.exam_id AND ex.school_id = es.school_id
     JOIN public.teacher_allocations ta
       ON ta.school_id = es.school_id
      AND ta.academic_session_id = ex.academic_session_id
      AND ta.class_offering_id = es.class_offering_id
      AND (ta.subject_id = es.subject_id OR ta.assignment_type = 'class_teacher')
     WHERE es.school_id = $1 AND es.id = $2 AND ta.teacher_id = $3 AND ta.status = 'active'`,
    [actor.schoolId, examSubjectId, actor.teacherId]
  );

  if (res.rowCount === 0) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'You are not assigned to enter marks for this exam subject.',
      httpStatus: 403,
    });
  }

  const authorizedSectionIds = new Set(res.rows.map((r) => r.section_id));
  if (requestedSectionIds && requestedSectionIds.length > 0) {
    for (const secId of requestedSectionIds) {
      if (!authorizedSectionIds.has(secId)) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'You are not assigned to enter or view marks for this class section.',
          httpStatus: 403,
        });
      }
    }
  }

  return { unrestricted: false, authorizedSectionIds };
}

export const assertTeacherExamSubjectScope = assertTeacherSubjectScope;
