import { db, events } from '@sdicusasa/database';
import { eq, and, desc, asc } from 'drizzle-orm';
import type { CreateEventInput, UpdateEventInput } from '@sdicusasa/shared';
import { NotFoundError } from '../../lib/http-errors';

export class EventsService {
  static async getEvents(isPublic = false) {
    const conditions = [];
    if (isPublic) {
      conditions.push(eq(events.isPublished, true));
    }

    return db.query.events.findMany({
      where: conditions.length > 0 ? and(...conditions) : undefined,
      orderBy: [asc(events.startDate)],
    });
  }

  static async createEvent(input: CreateEventInput, createdBy?: string) {
    const [created] = await db
      .insert(events)
      .values({
        ...input,
        createdBy,
      })
      .returning();
    return created;
  }

  static async updateEvent(id: string, input: UpdateEventInput) {
    const existing = await db.query.events.findFirst({
      where: eq(events.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Event not found');
    }

    const [updated] = await db
      .update(events)
      .set({
        ...input,
        updatedAt: new Date(),
      })
      .where(eq(events.id, id))
      .returning();

    return updated;
  }

  static async deleteEvent(id: string) {
    const existing = await db.query.events.findFirst({
      where: eq(events.id, id),
    });

    if (!existing) {
      throw new NotFoundError('Event not found');
    }

    await db.delete(events).where(eq(events.id, id));
    return { success: true, message: 'Event deleted successfully' };
  }
}
