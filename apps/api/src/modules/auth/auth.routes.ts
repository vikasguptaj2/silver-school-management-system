import type { FastifyPluginAsync } from 'fastify';
import { AuthController } from './auth.controller';
import { authenticate } from '../../guards/authentication';

export const authRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post('/login', AuthController.login);

  // Authenticated routes
  fastify.get('/me', { preHandler: [authenticate] }, AuthController.getMe);
  fastify.post('/change-password', { preHandler: [authenticate] }, AuthController.changePassword);
};
