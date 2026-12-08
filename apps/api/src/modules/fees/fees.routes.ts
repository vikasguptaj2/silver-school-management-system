import type { FastifyPluginAsync } from 'fastify';
import { FeesController } from './fees.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const feesRoutes: FastifyPluginAsync = async (fastify) => {
  // Public/read operations for authenticated users (Admin, Student viewing own ledger)
  fastify.get('/categories', { preHandler: [authenticate] }, FeesController.getCategories);
  fastify.get('/structures', { preHandler: [authenticate] }, FeesController.getStructures);
  fastify.get('/student/:studentId/ledger', { preHandler: [authenticate] }, FeesController.getStudentLedger);

  // Admin exclusive financial operations (Guarded with USER_ROLES.ADMIN)
  fastify.get('/stats', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.getStats);
  fastify.get('/monthly-fees', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.getMonthlyFees);
  fastify.get('/monthly-matrix', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.getMonthlyMatrix);
  fastify.get('/class-summary', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.getClassSummary);

  // Payment Recording and Reversal (Admin only)
  fastify.post('/mark-paid', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.markPaid);
  fastify.post('/payments/:id/revert', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.revertPayment);

  // Class Tariff Configurations (Admin only)
  fastify.post('/categories', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.createCategory);
  fastify.post('/structures', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.createStructure);
  fastify.patch('/structures/:id', { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] }, FeesController.updateStructure);
};
