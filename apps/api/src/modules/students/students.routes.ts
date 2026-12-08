import type { FastifyPluginAsync } from 'fastify';
import { StudentsController } from './students.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const studentsRoutes: FastifyPluginAsync = async (fastify) => {
  // Admin & Teacher can list and view students
  fastify.get(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN, USER_ROLES.TEACHER])] },
    StudentsController.getStudents
  );

  fastify.get(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN, USER_ROLES.TEACHER, USER_ROLES.STUDENT])] },
    StudentsController.getStudentById
  );

  // Admin only management
  fastify.post(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    StudentsController.createStudent
  );

  fastify.patch(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    StudentsController.updateStudent
  );

  fastify.delete(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    StudentsController.deleteStudent
  );

  fastify.post(
    '/:id/password',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    StudentsController.setPassword
  );
};
