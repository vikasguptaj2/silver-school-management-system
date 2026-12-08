import { checkDatabaseConnection } from '@sdicusasa/database';

export class HealthService {
  static async getHealthStatus() {
    const dbStatus = await checkDatabaseConnection();

    return {
      status: dbStatus.ok ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: {
        connected: dbStatus.ok,
        latencyMs: dbStatus.latencyMs,
        error: dbStatus.error,
      },
      system: {
        nodeVersion: process.version,
        memoryUsageMB: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      },
    };
  }
}
