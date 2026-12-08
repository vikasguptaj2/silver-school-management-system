import type { FastifyRequest, FastifyReply } from 'fastify';
import { HealthService } from './health.service';
import { sendSuccess } from '../../lib/response';

export class HealthController {
  static async check(_request: FastifyRequest, reply: FastifyReply) {
    const health = await HealthService.getHealthStatus();
    const statusCode = health.status === 'healthy' ? 200 : 503;
    return sendSuccess(reply, health, 'System health check completed', statusCode);
  }
}
