import type { FastifyRequest, FastifyReply } from 'fastify';
import { NotificationsService } from './notifications.service';
import { sendSuccess } from '../../lib/response';

export class NotificationsController {
  static async getNotifications(request: FastifyRequest, reply: FastifyReply) {
    const userId = request.user.userId;
    const result = await NotificationsService.getUserNotifications(userId);
    return sendSuccess(reply, result);
  }

  static async markAsRead(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const userId = request.user.userId;
    const result = await NotificationsService.markAsRead(id, userId);
    return sendSuccess(reply, result, 'Notification marked as read');
  }
}
