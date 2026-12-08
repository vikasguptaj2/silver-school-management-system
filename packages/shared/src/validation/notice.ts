import { z } from 'zod';
import { NOTICE_STATUSES, NOTICE_AUDIENCES } from '../constants/statuses';

export const createNoticeSchema = z.object({
  title: z.string().min(3, 'Notice title is required').trim(),
  content: z.string().min(5, 'Notice content is required').trim(),
  category: z.string().min(2, 'Category is required (e.g. Academic, Sports, Administrative)').default('General'),
  targetAudience: z.enum([
    NOTICE_AUDIENCES.ALL,
    NOTICE_AUDIENCES.PUBLIC,
    NOTICE_AUDIENCES.TEACHERS,
    NOTICE_AUDIENCES.STUDENTS,
    NOTICE_AUDIENCES.PARENTS,
  ]).default(NOTICE_AUDIENCES.ALL),
  isImportant: z.boolean().default(false),
  publishDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Publish date must be YYYY-MM-DD'),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expiry date must be YYYY-MM-DD').optional().nullable(),
  attachmentUrl: z.string().url().optional().nullable(),
  attachmentPublicId: z.string().optional().nullable(),
  status: z.enum([
    NOTICE_STATUSES.DRAFT,
    NOTICE_STATUSES.PUBLISHED,
    NOTICE_STATUSES.ARCHIVED,
  ]).default(NOTICE_STATUSES.PUBLISHED),
});

export type CreateNoticeInput = z.infer<typeof createNoticeSchema>;

export const updateNoticeSchema = createNoticeSchema.partial();
export type UpdateNoticeInput = z.infer<typeof updateNoticeSchema>;

export const noticeQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  search: z.string().optional(),
  category: z.string().optional(),
  targetAudience: z.enum([
    NOTICE_AUDIENCES.ALL,
    NOTICE_AUDIENCES.PUBLIC,
    NOTICE_AUDIENCES.TEACHERS,
    NOTICE_AUDIENCES.STUDENTS,
    NOTICE_AUDIENCES.PARENTS,
  ]).optional(),
  status: z.enum([
    NOTICE_STATUSES.DRAFT,
    NOTICE_STATUSES.PUBLISHED,
    NOTICE_STATUSES.ARCHIVED,
  ]).optional(),
});

export type NoticeQueryInput = z.infer<typeof noticeQuerySchema>;
