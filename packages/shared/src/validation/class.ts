import { z } from 'zod';
import { SCHOOL_CLASSES, CLASS_SECTIONS, ACADEMIC_STREAMS } from '../constants/classes';
import { uuidSchema } from './common';

// Academic Session
export const createAcademicSessionSchema = z.object({
  name: z.string().min(4, 'Session name is required (e.g. 2026-27)').trim(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be YYYY-MM-DD'),
  isCurrent: z.boolean().default(false),
});

export type CreateAcademicSessionInput = z.infer<typeof createAcademicSessionSchema>;

// Class
export const createClassSchema = z.object({
  name: z.enum(SCHOOL_CLASSES),
  numericGrade: z.coerce.number().int().min(1).max(12),
  stream: z.enum(ACADEMIC_STREAMS).default('General'),
  displayOrder: z.coerce.number().int().default(1),
  status: z.enum(['active', 'inactive']).default('active'),
});

export type CreateClassInput = z.infer<typeof createClassSchema>;

export const updateClassSchema = z.object({
  name: z.enum(SCHOOL_CLASSES).optional(),
  stream: z.enum(ACADEMIC_STREAMS).optional(),
  displayOrder: z.coerce.number().int().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export type UpdateClassInput = z.infer<typeof updateClassSchema>;

// Subject
export const createSubjectSchema = z.object({
  name: z.string().min(2, 'Subject name is required').trim(),
  code: z.string().min(2, 'Subject code is required (e.g. MATH101)').trim().toUpperCase(),
  classId: uuidSchema,
  isOptional: z.boolean().default(false),
});

export type CreateSubjectInput = z.infer<typeof createSubjectSchema>;

// Class-Teacher Allocation
export const assignTeacherSchema = z.object({
  teacherId: uuidSchema,
  classId: uuidSchema,
  subjectId: uuidSchema.optional().nullable(),
  academicSessionId: uuidSchema,
});

export type AssignTeacherInput = z.infer<typeof assignTeacherSchema>;
