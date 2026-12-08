import type { FastifyPluginAsync } from 'fastify';
import { AttendanceController } from './attendance.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const attendanceRoutes: FastifyPluginAsync = async (fastify) => {
  // Read attendance
  fastify.get(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN, USER_ROLES.TEACHER])] },
    AttendanceController.getAttendance
  );

  fastify.get(
    '/summary/:studentId',
    { preHandler: [authenticate] },
    AttendanceController.getStudentSummary
  );

  // Mark attendance (Admin & Teacher)
  fastify.post(
    '/single',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN, USER_ROLES.TEACHER])] },
    AttendanceController.markSingle
  );

  fastify.post(
    '/bulk',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN, USER_ROLES.TEACHER])] },
    AttendanceController.bulkMark
  );
};
