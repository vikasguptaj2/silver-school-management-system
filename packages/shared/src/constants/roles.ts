export const USER_ROLES = {
  ADMIN: 'admin',
  TEACHER: 'teacher',
  STUDENT: 'student',
  PARENT: 'parent',
} as const;

export type UserRole = (typeof USER_ROLES)[keyof typeof USER_ROLES];

export const VALID_ROLES: [UserRole, ...UserRole[]] = [
  USER_ROLES.ADMIN,
  USER_ROLES.TEACHER,
  USER_ROLES.STUDENT,
  USER_ROLES.PARENT,
];
