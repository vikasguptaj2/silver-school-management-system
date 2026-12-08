import { db, holidays } from '@sdicusasa/database';
import { eq, asc } from 'drizzle-orm';
import type { CreateHolidayInput, UpdateHolidayInput } from '@sdicusasa/shared';
import { NotFoundError } from '../../lib/http-errors';

export class HolidaysService {
  static async getHolidays(sessionId?: string) {
    return db.query.holidays.findMany({
      where: sessionId ? eq(holidays.academicSessionId, sessionId) : undefined,
      orderBy: [asc(holidays.startDate)],
      with: {
        academicSession: true,
      },
    });
  }

  static async createHoliday(input: CreateHolidayInput) {
    const [created] = await db.insert(holidays).values(input).returning();
    return created;
  }

  static async updateHoliday(id: string, input: UpdateHolidayInput) {
    const existing = await db.query.holidays.findFirst({
      where: eq(holidays.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Holiday not found');
    }

    const [updated] = await db
      .update(holidays)
      .set({
        ...input,
        updatedAt: new Date(),
      })
      .where(eq(holidays.id, id))
      .returning();

    return updated;
  }

  static async deleteHoliday(id: string) {
    const existing = await db.query.holidays.findFirst({
      where: eq(holidays.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Holiday not found');
    }

    await db.delete(holidays).where(eq(holidays.id, id));
    return { success: true, message: 'Holiday deleted successfully' };
  }
}
