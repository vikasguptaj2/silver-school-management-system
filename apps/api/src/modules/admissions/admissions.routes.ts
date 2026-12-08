import type { FastifyPluginAsync } from 'fastify';
import { AdmissionsController } from './admissions.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const admissionsRoutes: FastifyPluginAsync = async (fastify) => {
  // Public admission submission & document upload signing
  fastify.post('/', AdmissionsController.submitInquiry);
  fastify.get('/upload-params', AdmissionsController.getUploadParams);

  // Admin only management
  fastify.get(
    '/',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    AdmissionsController.getAdmissions
  );

  fastify.get(
    '/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    AdmissionsController.getAdmissionById
  );

  fastify.patch(
    '/:id/status',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    AdmissionsController.updateStatus
  );
};
