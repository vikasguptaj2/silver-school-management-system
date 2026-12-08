import type { FastifyPluginAsync } from 'fastify';
import { NotificationsController } from './notifications.controller';
import { authenticate } from '../../guards/authentication';

export const notificationsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/', { preHandler: [authenticate] }, NotificationsController.getNotifications);
  fastify.patch('/:id/read', { preHandler: [authenticate] }, NotificationsController.markAsRead);
};
