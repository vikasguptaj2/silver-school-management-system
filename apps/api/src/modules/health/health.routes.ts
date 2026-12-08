import type { FastifyPluginAsync } from 'fastify';
import { HealthController } from './health.controller';

export const healthRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/', HealthController.check);
  fastify.get('/health', HealthController.check);
};
