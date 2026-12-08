import type { FastifyRequest, FastifyReply } from 'fastify';
import { AuthService } from './auth.service';
import { loginSchema, changePasswordSchema } from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class AuthController {
  static async login(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = loginSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid login credentials provided', parseResult.error.flatten().fieldErrors);
    }

    const result = await AuthService.login(parseResult.data, request.server);
    return sendSuccess(reply, result, 'Logged in successfully');
  }

  static async getMe(request: FastifyRequest, reply: FastifyReply) {
    const userId = request.user.userId;
    const result = await AuthService.getMe(userId);
    return sendSuccess(reply, result);
  }

  static async changePassword(request: FastifyRequest, reply: FastifyReply) {
    const userId = request.user.userId;
    const parseResult = changePasswordSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid password change data', parseResult.error.flatten().fieldErrors);
    }

    const result = await AuthService.changePassword(userId, parseResult.data);
    return sendSuccess(reply, result, 'Password updated successfully');
  }
}
