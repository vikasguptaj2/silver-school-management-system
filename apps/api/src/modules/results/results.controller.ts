import type { FastifyRequest, FastifyReply } from 'fastify';
import { ResultsService } from './results.service';
import {
  createExamSchema,
  updateExamSchema,
  createExamSubjectSchema,
  submitSubjectMarksSchema,
  reportCardQuerySchema,
} from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class ResultsController {
  static async getExams(request: FastifyRequest, reply: FastifyReply) {
    const { academicSessionId } = (request.query || {}) as { academicSessionId?: string };
    const result = await ResultsService.getExams(academicSessionId);
    return sendSuccess(reply, result);
  }

  static async createExam(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createExamSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid exam data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ResultsService.createExam(parseResult.data);
    return sendSuccess(reply, result, 'Exam created', 201);
  }

  static async updateExam(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateExamSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid exam update data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ResultsService.updateExam(id, parseResult.data);
    return sendSuccess(reply, result, 'Examination schedule updated successfully');
  }

  static async getExamSubjects(request: FastifyRequest, reply: FastifyReply) {
    const { examId, classId } = (request.query || {}) as { examId?: string; classId?: string };
    const result = await ResultsService.getExamSubjects(examId, classId, request.user as any);
    return sendSuccess(reply, result);
  }

  static async createExamSubject(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createExamSubjectSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid exam subject data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ResultsService.createExamSubject(parseResult.data);
    return sendSuccess(reply, result, 'Exam subject created', 201);
  }

  static async submitMarks(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = submitSubjectMarksSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid marks submission data', parseResult.error.flatten().fieldErrors);
    }
    const result = await ResultsService.submitMarks(parseResult.data, request.user as any);
    return sendSuccess(reply, result, 'Subject marks recorded successfully');
  }

  static async getReportCard(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = reportCardQuerySchema.safeParse(request.query);
    if (!parseResult.success) {
      throw new ValidationError('Invalid report card query parameters', parseResult.error.flatten().fieldErrors);
    }
    const result = await ResultsService.getStudentReportCard(parseResult.data, request.user as any);
    return sendSuccess(reply, result);
  }

  static async deleteExam(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await ResultsService.deleteExam(id);
    return sendSuccess(reply, result, result.message);
  }
}
