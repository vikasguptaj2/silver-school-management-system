import { z } from 'zod';
import { ATTENDANCE_STATUSES } from '../constants/statuses';
import { uuidSchema } from './common';

export const markSingleAttendanceSchema = z.object({
  studentId: uuidSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  academicSessionId: uuidSchema,
  status: z.enum([
    ATTENDANCE_STATUSES.PRESENT,
    ATTENDANCE_STATUSES.ABSENT,
    ATTENDANCE_STATUSES.LATE,
    ATTENDANCE_STATUSES.HALF_DAY,
    ATTENDANCE_STATUSES.EXCUSED,
  ]),
  remarks: z.string().max(255).optional().nullable(),
});

export type MarkSingleAttendanceInput = z.infer<typeof markSingleAttendanceSchema>;

export const studentAttendanceItemSchema = z.object({
  studentId: uuidSchema,
  status: z.enum([
    ATTENDANCE_STATUSES.PRESENT,
    ATTENDANCE_STATUSES.ABSENT,
    ATTENDANCE_STATUSES.LATE,
    ATTENDANCE_STATUSES.HALF_DAY,
    ATTENDANCE_STATUSES.EXCUSED,
  ]),
  remarks: z.string().max(255).optional().nullable(),
});

export const bulkMarkAttendanceSchema = z.object({
  classId: uuidSchema,
  academicSessionId: uuidSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  records: z.array(studentAttendanceItemSchema).min(1, 'At least one student record is required'),
});

export type BulkMarkAttendanceInput = z.infer<typeof bulkMarkAttendanceSchema>;

export const attendanceQuerySchema = z.object({
  classId: uuidSchema.optional(),
  studentId: uuidSchema.optional(),
  academicSessionId: uuidSchema.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2020).max(2050).optional(),
});

export type AttendanceQueryInput = z.infer<typeof attendanceQuerySchema>;
