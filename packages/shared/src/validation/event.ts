import { z } from 'zod';
import { NOTICE_AUDIENCES } from '../constants/statuses';
import { uuidSchema } from './common';

export const createEventSchema = z.object({
  title: z.string().min(3, 'Event title is required').trim(),
  description: z.string().min(5, 'Description is required').trim(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be YYYY-MM-DD').optional().nullable(),
  startTime: z.string().optional().nullable(),
  endTime: z.string().optional().nullable(),
  venue: z.string().min(2, 'Venue is required').trim(),
  targetAudience: z.enum([
    NOTICE_AUDIENCES.ALL,
    NOTICE_AUDIENCES.PUBLIC,
    NOTICE_AUDIENCES.TEACHERS,
    NOTICE_AUDIENCES.STUDENTS,
    NOTICE_AUDIENCES.PARENTS,
  ]).default(NOTICE_AUDIENCES.ALL),
  imageUrl: z.string().url().optional().nullable(),
  imagePublicId: z.string().optional().nullable(),
  isPublished: z.boolean().default(true),
});

export type CreateEventInput = z.infer<typeof createEventSchema>;
export const updateEventSchema = createEventSchema.partial();
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
