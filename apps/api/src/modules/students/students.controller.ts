import type { FastifyRequest, FastifyReply } from 'fastify';
import { StudentsService } from './students.service';
import {
  createStudentSchema,
  updateStudentSchema,
  studentQuerySchema,
} from '@sdicusasa/shared';
import { sendSuccess, sendPaginated } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class StudentsController {
  static async getStudents(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = studentQuerySchema.safeParse(request.query);
    if (!parseResult.success) {
      throw new ValidationError('Invalid query parameters', parseResult.error.flatten().fieldErrors);
    }

    const { data, total, page, limit } = await StudentsService.getStudents(parseResult.data, request.user as any);
    return sendPaginated(reply, data, { page, limit, total });
  }

  static async getStudentById(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await StudentsService.getStudentById(id, request.user as any);
    return sendSuccess(reply, result);
  }

  static async createStudent(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createStudentSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid student data', parseResult.error.flatten().fieldErrors);
    }

    const result = await StudentsService.createStudent(parseResult.data);
    return sendSuccess(reply, result, 'Student registered successfully', 201);
  }

  static async updateStudent(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateStudentSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid student update data', parseResult.error.flatten().fieldErrors);
    }

    const result = await StudentsService.updateStudent(id, parseResult.data);
    return sendSuccess(reply, result, 'Student updated successfully');
  }

  static async deleteStudent(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await StudentsService.deleteStudent(id);
    return sendSuccess(reply, result, result.message);
  }

  static async setPassword(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const { password } = (request.body || {}) as { password: string };
    if (!password || password.length < 6) {
      throw new ValidationError('Password must be at least 6 characters');
    }
    const result = await StudentsService.setPassword(id, password);
    return sendSuccess(reply, result, result.message);
  }
}
