import fp from 'fastify-plugin';
import { getDatabase, closeDatabasePool, checkDatabaseConnection, type fullSchema } from '@sdicusasa/database';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { env } from '../config/env';

import type { FastifyInstance } from 'fastify';

declare module 'fastify' {
  interface FastifyInstance {
    db: NodePgDatabase<typeof fullSchema>;
  }
}

export const databasePlugin = fp(async (fastify: FastifyInstance) => {
  const db = getDatabase(env.DATABASE_URL);
  fastify.decorate('db', db);

  // Clean shutdown hook
  fastify.addHook('onClose', async () => {
    fastify.log.info('Closing PostgreSQL database pool...');
    await closeDatabasePool();
  });
});
