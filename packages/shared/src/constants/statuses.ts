// User account statuses
export const USER_STATUSES = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  SUSPENDED: 'suspended',
} as const;
export type UserStatus = (typeof USER_STATUSES)[keyof typeof USER_STATUSES];

// Student statuses
export const STUDENT_STATUSES = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  GRADUATED: 'graduated',
  TRANSFERRED: 'transferred',
  SUSPENDED: 'suspended',
} as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[keyof typeof STUDENT_STATUSES];

// Teacher employment statuses
export const TEACHER_STATUSES = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  ON_LEAVE: 'on_leave',
  RESIGNED: 'resigned',
  RETIRED: 'retired',
} as const;
export type TeacherStatus = (typeof TEACHER_STATUSES)[keyof typeof TEACHER_STATUSES];

// Admission application statuses
export const ADMISSION_STATUSES = {
  RECEIVED: 'received',
  PENDING: 'pending',
  UNDER_REVIEW: 'under_review',
  CORRECTION_REQUESTED: 'correction_requested',
  APPROVED: 'approved',
  ENROLLED: 'enrolled',
  REJECTED: 'rejected',
  WAITLISTED: 'waitlisted',
  CANCELLED: 'cancelled',
} as const;
export type AdmissionStatus = (typeof ADMISSION_STATUSES)[keyof typeof ADMISSION_STATUSES];

// Daily Attendance statuses
export const ATTENDANCE_STATUSES = {
  PRESENT: 'present',
  ABSENT: 'absent',
  LATE: 'late',
  HALF_DAY: 'half_day',
  EXCUSED: 'excused',
} as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[keyof typeof ATTENDANCE_STATUSES];

// Fee payment statuses
export const FEE_STATUSES = {
  PENDING: 'pending',
  PARTIAL: 'partial',
  PAID: 'paid',
  OVERDUE: 'overdue',
} as const;
export type FeeStatus = (typeof FEE_STATUSES)[keyof typeof FEE_STATUSES];

// Fee payment modes (extensible for future gateway integration)
export const PAYMENT_MODES = {
  CASH: 'cash',
  CHEQUE: 'cheque',
  BANK_TRANSFER: 'bank_transfer',
  UPI: 'upi',
  ONLINE: 'online',
} as const;
export type PaymentMode = (typeof PAYMENT_MODES)[keyof typeof PAYMENT_MODES];

// Notice publication statuses & targets
export const NOTICE_STATUSES = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  ARCHIVED: 'archived',
} as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[keyof typeof NOTICE_STATUSES];

export const NOTICE_AUDIENCES = {
  ALL: 'all',
  PUBLIC: 'public',
  TEACHERS: 'teachers',
  STUDENTS: 'students',
  PARENTS: 'parents',
} as const;
export type NoticeAudience = (typeof NOTICE_AUDIENCES)[keyof typeof NOTICE_AUDIENCES];

// Gender
export const GENDERS = {
  MALE: 'male',
  FEMALE: 'female',
  OTHER: 'other',
} as const;
export type Gender = (typeof GENDERS)[keyof typeof GENDERS];
