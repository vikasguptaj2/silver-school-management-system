import type { FastifyPluginAsync } from 'fastify';
import { ClassesController } from './classes.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const classesRoutes: FastifyPluginAsync = async (fastify) => {
  // Read operations
  fastify.get('/sessions', ClassesController.getAcademicSessions);
  fastify.get('/', ClassesController.getClasses);
  fastify.get('/:id', ClassesController.getClassById);
  fastify.get('/:id/students', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN, USER_ROLES.TEACHER])] }, ClassesController.getClassStudents);
  fastify.get('/:id/teachers', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, ClassesController.getClassTeachers);
  fastify.get('/subjects', ClassesController.getSubjects);
  fastify.get('/allocations', { preHandler: [authenticate] }, ClassesController.getTeacherAllocations);

  // Admin only write operations
  fastify.post('/sessions', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, ClassesController.createAcademicSession);
  fastify.post('/', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, ClassesController.createClass);
  fastify.patch('/:id', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, ClassesController.updateClass);
  fastify.post('/subjects', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, ClassesController.createSubject);
  fastify.post('/allocations', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, ClassesController.assignTeacher);
  fastify.delete('/allocations/:id', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, ClassesController.deleteTeacherAllocation);
};
