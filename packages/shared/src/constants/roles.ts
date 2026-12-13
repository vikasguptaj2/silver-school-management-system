export const USER_ROLES = {
  OWNER: 'owner',
  ADMIN: 'admin',
  ACCOUNTANT: 'accountant',
  ADMISSION_OFFICER: 'admission_officer',
  EXAM_OFFICER: 'exam_officer',
  TEACHER: 'teacher',
  STUDENT: 'student',
  PARENT: 'parent',
  GUARDIAN: 'guardian',
} as const;

export type UserRole = (typeof USER_ROLES)[keyof typeof USER_ROLES];

export const VALID_ROLES: [UserRole, ...UserRole[]] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.ACCOUNTANT,
  USER_ROLES.ADMISSION_OFFICER,
  USER_ROLES.EXAM_OFFICER,
  USER_ROLES.TEACHER,
  USER_ROLES.STUDENT,
  USER_ROLES.PARENT,
  USER_ROLES.GUARDIAN,
];

export const ADMIN_PORTAL_ROLES: ReadonlySet<string> = new Set([
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.ACCOUNTANT,
  USER_ROLES.ADMISSION_OFFICER,
  USER_ROLES.EXAM_OFFICER,
]);

export const PRIVILEGED_ADMIN_ROLES: ReadonlySet<string> = new Set([
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
]);

export const DELEGATED_ADMIN_ROLES = [
  USER_ROLES.ACCOUNTANT,
  USER_ROLES.ADMISSION_OFFICER,
  USER_ROLES.EXAM_OFFICER,
] as const;

export function isAdminPortalRole(role: string): boolean {
  return ADMIN_PORTAL_ROLES.has(role);
}

export function resolvePortalRole(role: string): 'admin' | 'teacher' | 'student' | 'parent' {
  if (isAdminPortalRole(role)) return 'admin';
  if (role === USER_ROLES.TEACHER) return 'teacher';
  if (role === USER_ROLES.GUARDIAN || role === USER_ROLES.PARENT) return 'parent';
  return 'student';
}

export function resolvePortalPath(role: string): string {
  const portalRole = resolvePortalRole(role);
  if (portalRole === 'admin') return '/admin';
  if (portalRole === 'teacher') return '/teacher';
  if (portalRole === 'parent') return '/parent';
  return '/student';
}
