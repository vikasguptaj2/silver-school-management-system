import Fastify, { type FastifyInstance, type FastifyError } from 'fastify';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import { ZodError } from 'zod';
import { getLoggerConfig } from './utils/logger';
import { corsPlugin } from './plugins/cors';
import { databasePlugin } from './plugins/database';
import { authPlugin } from './plugins/auth';
import { AppError } from './lib/http-errors';
import { sendError } from './lib/response';
import { env } from './config/env';

// Import Route Plugins
import { healthRoutes } from './modules/health/health.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { classesRoutes } from './modules/classes/classes.routes';
import { studentsRoutes } from './modules/students/students.routes';
import { teachersRoutes } from './modules/teachers/teachers.routes';
import { admissionsRoutes } from './modules/admissions/admissions.routes';
import { attendanceRoutes } from './modules/attendance/attendance.routes';
import { feesRoutes } from './modules/fees/fees.routes';
import { resultsRoutes } from './modules/results/results.routes';
import { noticesRoutes } from './modules/notices/notices.routes';
import { eventsRoutes } from './modules/events/events.routes';
import { holidaysRoutes } from './modules/holidays/holidays.routes';
import { notificationsRoutes } from './modules/notifications/notifications.routes';
import { galleryRoutes } from './modules/gallery/gallery.routes';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: getLoggerConfig(),
    trustProxy: true,
  });

  // Security & Utility Plugins
  await app.register(helmet, {
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
  await app.register(corsPlugin);
  await app.register(databasePlugin);
  await app.register(authPlugin);
  await app.register(multipart, {
    limits: {
      fileSize: 5 * 1024 * 1024, // 5MB limit
      files: 5,
    },
  });

  // Handle empty JSON bodies safely across DELETE / POST requests
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    try {
      const json = body && typeof body === 'string' && body.trim().length > 0 ? JSON.parse(body) : {};
      done(null, json);
    } catch (err: any) {
      done(err, undefined);
    }
  });

  // Centralized Global Error Handler
  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    request.log.error(error);

    // 1. Custom AppError instances
    if (error instanceof AppError) {
      return sendError(reply, error.statusCode, error.code, error.message, error.details);
    }

    // 2. Zod Validation Errors
    if (error instanceof ZodError) {
      return sendError(
        reply,
        422,
        'VALIDATION_ERROR',
        'Request validation failed',
        error.flatten().fieldErrors
      );
    }

    // 3. PostgreSQL Unique Constraint Violation
    if ('code' in error && (error as any).code === '23505') {
      return sendError(reply, 409, 'CONFLICT', 'A duplicate record already exists');
    }

    // 4. PostgreSQL Foreign Key Constraint Violation
    if ('code' in error && (error as any).code === '23503') {
      return sendError(reply, 400, 'FOREIGN_KEY_VIOLATION', 'Referenced related record does not exist');
    }

    // 5. Fastify Framework Errors
    const statusCode = (error as FastifyError).statusCode || 500;
    const isProduction = env.NODE_ENV === 'production';
    const message = isProduction ? 'Internal Server Error' : error.message;

    return sendError(
      reply,
      statusCode,
      (error as FastifyError).code || 'INTERNAL_SERVER_ERROR',
      message
    );
  });

  // Root Liveness Health Endpoint
  app.register(healthRoutes);

  // API v1 Domain Routes
  app.register(
    async (v1) => {
      v1.register(healthRoutes, { prefix: '/health' });
      v1.register(authRoutes, { prefix: '/auth' });
      v1.register(classesRoutes, { prefix: '/classes' });
      v1.register(studentsRoutes, { prefix: '/students' });
      v1.register(teachersRoutes, { prefix: '/teachers' });
      v1.register(admissionsRoutes, { prefix: '/admissions' });
      v1.register(attendanceRoutes, { prefix: '/attendance' });
      v1.register(feesRoutes, { prefix: '/fees' });
      v1.register(resultsRoutes, { prefix: '/results' });
      v1.register(noticesRoutes, { prefix: '/notices' });
      v1.register(eventsRoutes, { prefix: '/events' });
      v1.register(holidaysRoutes, { prefix: '/holidays' });
      v1.register(notificationsRoutes, { prefix: '/notifications' });
      v1.register(galleryRoutes, { prefix: '/gallery' });
    },
    { prefix: '/api/v1' }
  );

  return app;
}
