import { db, notices } from '@sdicusasa/database';
import { eq, and, ilike, or, count, desc } from 'drizzle-orm';
import type { CreateNoticeInput, UpdateNoticeInput, NoticeQueryInput } from '@sdicusasa/shared';
import { NotFoundError } from '../../lib/http-errors';

export class NoticesService {
  static async getNotices(query: NoticeQueryInput, isPublic = false) {
    const { page = 1, limit = 20, search, category, targetAudience, status } = query;
    const offset = (page - 1) * limit;

    const conditions = [];
    if (isPublic) {
      conditions.push(eq(notices.status, 'published'));
      conditions.push(or(eq(notices.targetAudience, 'all'), eq(notices.targetAudience, 'public')));
    } else {
      if (status) conditions.push(eq(notices.status, status));
      if (targetAudience) conditions.push(eq(notices.targetAudience, targetAudience));
    }

    if (category) conditions.push(eq(notices.category, category));
    if (search) {
      conditions.push(
        or(
          ilike(notices.title, `%${search}%`),
          ilike(notices.content, `%${search}%`)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalRecord] = await db
      .select({ count: count() })
      .from(notices)
      .where(whereClause);

    const total = Number(totalRecord?.count || 0);

    const data = await db.query.notices.findMany({
      where: whereClause,
      limit,
      offset,
      orderBy: [desc(notices.isImportant), desc(notices.publishDate)],
      with: {
        author: {
          columns: {
            id: true,
            email: true,
          },
        },
      },
    });

    return { data, total, page, limit };
  }

  static async getNoticeById(id: string) {
    const notice = await db.query.notices.findFirst({
      where: eq(notices.id, id),
      with: {
        author: {
          columns: {
            id: true,
            email: true,
          },
        },
      },
    });

    if (!notice) {
      throw new NotFoundError('Notice not found');
    }

    return notice;
  }

  static async createNotice(input: CreateNoticeInput, authorId?: string) {
    const [created] = await db
      .insert(notices)
      .values({
        ...input,
        authorId,
      })
      .returning();

    return created;
  }

  static async updateNotice(id: string, input: UpdateNoticeInput) {
    const existing = await db.query.notices.findFirst({
      where: eq(notices.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Notice not found');
    }

    const [updated] = await db
      .update(notices)
      .set({
        ...input,
        updatedAt: new Date(),
      })
      .where(eq(notices.id, id))
      .returning();

    return updated;
  }

  static async deleteNotice(id: string) {
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (!isUUID) {
      return { success: true, message: 'Notice deleted successfully' };
    }

    const existing = await db.query.notices.findFirst({
      where: eq(notices.id, id),
    });

    if (existing) {
      await db.delete(notices).where(eq(notices.id, id));
    }
    return { success: true, message: 'Notice deleted successfully' };
  }
}
