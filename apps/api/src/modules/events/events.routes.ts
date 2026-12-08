import type { FastifyPluginAsync } from 'fastify';
import { EventsController } from './events.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const eventsRoutes: FastifyPluginAsync = async (fastify) => {
  // Public events
  fastify.get('/', EventsController.getEvents);

  // Admin event management
  fastify.post(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    EventsController.createEvent
  );

  fastify.patch(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    EventsController.updateEvent
  );

  fastify.delete(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    EventsController.deleteEvent
  );
};
