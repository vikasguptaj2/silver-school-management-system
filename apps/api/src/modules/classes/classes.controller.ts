import type { FastifyRequest, FastifyReply } from 'fastify';
import { ClassesService } from './classes.service';
import {
  createAcademicSessionSchema,
  createClassSchema,
  updateClassSchema,
  createSubjectSchema,
  assignTeacherSchema,
} from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class ClassesController {
  static async getAcademicSessions(_request: FastifyRequest, reply: FastifyReply) {
    const result = await ClassesService.getAcademicSessions();
    return sendSuccess(reply, result);
  }

  static async createAcademicSession(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createAcademicSessionSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid session data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ClassesService.createAcademicSession(parseResult.data);
    return sendSuccess(reply, result, 'Academic session created', 201);
  }

  static async getClasses(_request: FastifyRequest, reply: FastifyReply) {
    const result = await ClassesService.getClasses();
    return sendSuccess(reply, result);
  }

  static async getClassById(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await ClassesService.getClassById(id);
    return sendSuccess(reply, result);
  }

  static async createClass(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createClassSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid class data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ClassesService.createClass(parseResult.data);
    return sendSuccess(reply, result, 'Class created', 201);
  }

  static async updateClass(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateClassSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid class update data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ClassesService.updateClass(id, parseResult.data);
    return sendSuccess(reply, result, 'Class updated successfully');
  }

  static async getClassStudents(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await ClassesService.getClassStudents(id, request.user as any);
    return sendSuccess(reply, result);
  }

  static async getClassTeachers(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await ClassesService.getClassTeachers(id);
    return sendSuccess(reply, result);
  }


  static async getSubjects(request: FastifyRequest, reply: FastifyReply) {
    const { classId } = (request.query || {}) as { classId?: string };
    const result = await ClassesService.getSubjects(classId);
    return sendSuccess(reply, result);
  }

  static async createSubject(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createSubjectSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid subject data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ClassesService.createSubject(parseResult.data);
    return sendSuccess(reply, result, 'Subject created', 201);
  }

  static async assignTeacher(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = assignTeacherSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid teacher assignment data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ClassesService.assignTeacher(parseResult.data);
    return sendSuccess(reply, result, 'Teacher assigned to class', 201);
  }

  static async getTeacherAllocations(request: FastifyRequest, reply: FastifyReply) {
    const { teacherId, classId } = (request.query || {}) as { teacherId?: string; classId?: string };
    const result = await ClassesService.getTeacherAllocations(teacherId, classId);
    return sendSuccess(reply, result);
  }

  static async deleteTeacherAllocation(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await ClassesService.deleteTeacherAllocation(id);
    return sendSuccess(reply, result, result.message);
  }
}
