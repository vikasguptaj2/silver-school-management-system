import { z } from 'zod';
import { uuidSchema } from './common';

export const FEE_PAYMENT_STATUSES = {
  DUE: 'due',
  PAID: 'paid',
} as const;

export type FeePaymentStatus = (typeof FEE_PAYMENT_STATUSES)[keyof typeof FEE_PAYMENT_STATUSES];

// Fee Category
export const createFeeCategorySchema = z.object({
  name: z.string().min(2, 'Category name is required (e.g. Monthly Tuition Fee, Examination Fee)').trim(),
  description: z.string().optional().nullable(),
});

export type CreateFeeCategoryInput = z.infer<typeof createFeeCategorySchema>;

// Fee Structure (by Class & Session)
export const createFeeStructureSchema = z.object({
  academicSessionId: z.string().min(1),
  classId: z.string().min(1),
  feeCategoryId: z.string().min(1),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  dueDate: z.string().optional().default(() => new Date().toISOString().split('T')[0]),
  frequency: z.enum(['monthly', 'quarterly', 'annually', 'one_time']).default('monthly'),
});

export type CreateFeeStructureInput = z.infer<typeof createFeeStructureSchema>;

export const updateFeeStructureSchema = z.object({
  amount: z.coerce.number().positive('Amount must be greater than 0').optional(),
  dueDate: z.string().optional(),
});

export type UpdateFeeStructureInput = z.infer<typeof updateFeeStructureSchema>;

// Mark Monthly Fee as Paid (Direct Admin Action)
export const markFeePaidSchema = z.object({
  studentFeeId: z.string().min(1, 'Student fee ID is required'),
  paymentDate: z.string().optional().default(() => new Date().toISOString().split('T')[0]),
  paymentMode: z.string().default('cash'),
  transactionReference: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
});

export type MarkFeePaidInput = z.infer<typeof markFeePaidSchema>;

// Query Filters for Monthly Fees
export const feeQuerySchema = z.object({
  studentId: z.string().optional(),
  classId: z.string().optional(),
  academicSessionId: z.string().optional(),
  month: z.string().optional(),
  status: z.enum(['due', 'paid', 'unpaid', 'all']).optional(),
  search: z.string().optional(),
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(200).default(50),
});

export type FeeQueryInput = z.infer<typeof feeQuerySchema>;
