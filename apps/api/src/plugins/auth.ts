import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import { env } from '../config/env';
import type { AuthUserPayload } from '@sdicusasa/shared';

import type { FastifyInstance } from 'fastify';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    user: AuthUserPayload;
  }
}

export const authPlugin = fp(async (fastify: FastifyInstance) => {
  await fastify.register(fastifyJwt, {
    secret: env.JWT_SECRET,
    sign: {
      expiresIn: env.JWT_EXPIRES_IN,
    },
  });
});
