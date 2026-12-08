import type { FastifyRequest, FastifyReply } from 'fastify';
import { db, users } from '@sdicusasa/database';
import { eq } from 'drizzle-orm';
import { UnauthorizedError } from '../lib/http-errors';

export async function authenticate(request: FastifyRequest, _reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch (err) {
    throw new UnauthorizedError('Invalid or expired authentication token');
  }

  const userId = request.user?.userId;
  if (!userId) {
    throw new UnauthorizedError('Malformed token payload');
  }

  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: {
      id: true,
      status: true,
      role: true,
    },
  });

  if (!user || user.status !== 'active') {
    throw new UnauthorizedError('Account is inactive or suspended. Access revoked.');
  }
}

