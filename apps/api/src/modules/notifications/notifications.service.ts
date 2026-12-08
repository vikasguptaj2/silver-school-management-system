import { db, notifications } from '@sdicusasa/database';
import { eq, desc } from 'drizzle-orm';

export class NotificationsService {
  static async getUserNotifications(userId: string) {
    return db.query.notifications.findMany({
      where: eq(notifications.userId, userId),
      orderBy: [desc(notifications.createdAt)],
      limit: 50,
    });
  }

  static async markAsRead(id: string, userId: string) {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.id, id));
    return { success: true };
  }
}
