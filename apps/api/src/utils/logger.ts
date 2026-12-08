import type { FastifyServerOptions } from 'fastify';
import { env } from '../config/env';

// Sensitive fields to redact from logs
const REDACT_KEYS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'body.password',
  'body.currentPassword',
  'body.newPassword',
  'body.token',
];

export const getLoggerConfig = (): FastifyServerOptions['logger'] => {
  if (env.NODE_ENV === 'test') {
    return false;
  }

  return {
    level: 'info',
    redact: REDACT_KEYS,
  };
};
