import type { FastifyPluginAsync } from 'fastify';
import { ResultsController } from './results.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const resultsRoutes: FastifyPluginAsync = async (fastify) => {
  // Read exams & subjects
  fastify.get('/exams', { preHandler: [authenticate] }, ResultsController.getExams);
  fastify.get('/subjects', { preHandler: [authenticate] }, ResultsController.getExamSubjects);
  fastify.get('/report-card', { preHandler: [authenticate] }, ResultsController.getReportCard);

  // Marks Entry (Admin & Teacher)
  fastify.post(
    '/marks',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN, USER_ROLES.TEACHER])] },
    ResultsController.submitMarks
  );

  // Admin exam setup
  fastify.post(
    '/exams',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    ResultsController.createExam
  );

  fastify.patch(
    '/exams/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    ResultsController.updateExam
  );

  fastify.delete(
    '/exams/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    ResultsController.deleteExam
  );

  fastify.post(
    '/subjects',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    ResultsController.createExamSubject
  );
};
