import type { FastifyPluginAsync } from 'fastify';
import { HolidaysController } from './holidays.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const holidaysRoutes: FastifyPluginAsync = async (fastify) => {
  // Public calendar
  fastify.get('/', HolidaysController.getHolidays);

  // Admin holiday management
  fastify.post(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    HolidaysController.createHoliday
  );

  fastify.patch(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    HolidaysController.updateHoliday
  );

  fastify.delete(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    HolidaysController.deleteHoliday
  );
};
