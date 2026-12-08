import type { FastifyRequest, FastifyReply } from 'fastify';
import { TeachersService } from './teachers.service';
import {
  createTeacherSchema,
  updateTeacherSchema,
  teacherQuerySchema,
} from '@sdicusasa/shared';
import { sendSuccess, sendPaginated } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class TeachersController {
  static async getTeachers(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = teacherQuerySchema.safeParse(request.query);
    if (!parseResult.success) {
      throw new ValidationError('Invalid query parameters', parseResult.error.flatten().fieldErrors);
    }

    const { data, total, page, limit } = await TeachersService.getTeachers(
      parseResult.data,
      (request as any).user
    );
    return sendPaginated(reply, data, { page, limit, total });
  }

  static async getTeacherById(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await TeachersService.getTeacherById(id, (request as any).user);
    return sendSuccess(reply, result);
  }

  static async createTeacher(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createTeacherSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid teacher data', parseResult.error.flatten().fieldErrors);
    }

    const result = await TeachersService.createTeacher(parseResult.data);
    return sendSuccess(reply, result, 'Teacher profile created', 201);
  }

  static async updateTeacher(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateTeacherSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid teacher update data', parseResult.error.flatten().fieldErrors);
    }

    const result = await TeachersService.updateTeacher(id, parseResult.data);
    return sendSuccess(reply, result, 'Teacher profile updated');
  }

  static async deleteTeacher(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await TeachersService.deleteTeacher(id);
    return sendSuccess(reply, result, result.message);
  }

  static async setPassword(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const { password } = (request.body || {}) as { password: string };
    if (!password || password.length < 6) {
      throw new ValidationError('Password must be at least 6 characters');
    }
    const result = await TeachersService.setPassword(id, password);
    return sendSuccess(reply, result, result.message);
  }
}
