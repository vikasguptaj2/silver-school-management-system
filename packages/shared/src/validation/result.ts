import { z } from 'zod';
import { EXAM_TYPES } from '../constants/classes';
import { uuidSchema } from './common';

// Exam definition
export const createExamSchema = z.object({
  academicSessionId: uuidSchema,
  name: z.string().min(2, 'Exam name is required (e.g. Mid-Term Exam 2026)').trim(),
  examType: z.enum(EXAM_TYPES),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be YYYY-MM-DD'),
  isPublished: z.boolean().default(false),
});

export type CreateExamInput = z.infer<typeof createExamSchema>;
export const updateExamSchema = createExamSchema.partial();
export type UpdateExamInput = z.infer<typeof updateExamSchema>;

// Exam Subject setup
export const createExamSubjectSchema = z.object({
  examId: uuidSchema,
  classId: uuidSchema,
  subjectId: uuidSchema,
  maxMarks: z.coerce.number().positive().default(100),
  passMarks: z.coerce.number().positive().default(33),
  examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

export type CreateExamSubjectInput = z.infer<typeof createExamSubjectSchema>;

// Student Marks Entry
export const studentMarksItemSchema = z.object({
  studentId: uuidSchema,
  marksObtained: z.coerce.number().min(0),
  grade: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
});

export const submitSubjectMarksSchema = z.object({
  examSubjectId: uuidSchema,
  records: z.array(studentMarksItemSchema).min(1, 'At least one student marks record is required'),
});

export type SubmitSubjectMarksInput = z.infer<typeof submitSubjectMarksSchema>;

export const reportCardQuerySchema = z.object({
  studentId: uuidSchema,
  examId: uuidSchema.optional(),
  academicSessionId: uuidSchema.optional(),
});

export type ReportCardQueryInput = z.infer<typeof reportCardQuerySchema>;
