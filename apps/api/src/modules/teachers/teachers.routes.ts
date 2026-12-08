import type { FastifyPluginAsync } from 'fastify';
import { TeachersController } from './teachers.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const teachersRoutes: FastifyPluginAsync = async (fastify) => {
  // Public / Authenticated faculty directory
  fastify.get('/', TeachersController.getTeachers);
  fastify.get('/:id', TeachersController.getTeacherById);

  // Admin only management
  fastify.post(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    TeachersController.createTeacher
  );

  fastify.patch(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    TeachersController.updateTeacher
  );

  fastify.delete(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    TeachersController.deleteTeacher
  );

  fastify.post(
    '/:id/password',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    TeachersController.setPassword
  );
};
