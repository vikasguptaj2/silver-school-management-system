import type { FastifyPluginAsync } from 'fastify';
import { NoticesController } from './notices.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const noticesRoutes: FastifyPluginAsync = async (fastify) => {
  // Public notices feed
  fastify.get('/public', NoticesController.getPublicNotices);
  fastify.get('/:id', NoticesController.getNoticeById);

  // Authenticated all notices
  fastify.get('/', { preHandler: [authenticate] }, NoticesController.getAllNotices);

  // Admin notice management
  fastify.post(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    NoticesController.createNotice
  );

  fastify.patch(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    NoticesController.updateNotice
  );

  fastify.delete(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    NoticesController.deleteNotice
  );
};
