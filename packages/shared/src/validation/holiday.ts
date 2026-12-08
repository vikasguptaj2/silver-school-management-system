import { z } from 'zod';
import { uuidSchema } from './common';

export const createHolidaySchema = z.object({
  academicSessionId: uuidSchema,
  name: z.string().min(2, 'Holiday name is required (e.g. Diwali, Independence Day)').trim(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be YYYY-MM-DD').optional().nullable(),
  description: z.string().optional().nullable(),
  isRestricted: z.boolean().default(false),
});

export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;
export const updateHolidaySchema = createHolidaySchema.partial();
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;
