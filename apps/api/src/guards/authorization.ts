import type { FastifyRequest, FastifyReply } from 'fastify';
import type { UserRole } from '@sdicusasa/shared';
import { ForbiddenError, UnauthorizedError } from '../lib/http-errors';

export function authorize(allowedRoles: UserRole[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    const user = request.user;
    if (!user) {
      throw new UnauthorizedError('User authentication context is missing');
    }

    if (!allowedRoles.includes(user.role as UserRole)) {
      throw new ForbiddenError(
        `Access denied. Role '${user.role}' is not authorized for this resource.`
      );
    }
  };
}
