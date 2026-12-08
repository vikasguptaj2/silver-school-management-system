import type { FastifyRequest, FastifyReply } from 'fastify';
import { FeesService } from './fees.service';
import {
  createFeeCategorySchema,
  createFeeStructureSchema,
  updateFeeStructureSchema,
  markFeePaidSchema,
  feeQuerySchema,
} from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class FeesController {
  static async getStats(request: FastifyRequest, reply: FastifyReply) {
    const { month, classId } = (request.query || {}) as { month?: string; classId?: string };
    const result = await FeesService.getStats(month, classId);
    return sendSuccess(reply, result);
  }

  static async getMonthlyFees(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = feeQuerySchema.safeParse(request.query);
    if (!parseResult.success) {
      throw new ValidationError('Invalid query parameters', parseResult.error.flatten().fieldErrors);
    }
    const result = await FeesService.getMonthlyFees(parseResult.data);
    return sendSuccess(reply, result);
  }

  static async getMonthlyMatrix(request: FastifyRequest, reply: FastifyReply) {
    const { classId, search } = (request.query || {}) as { classId?: string; search?: string };
    const result = await FeesService.getMonthlyMatrix({ classId, search });
    return sendSuccess(reply, result);
  }

  static async getClassSummary(request: FastifyRequest, reply: FastifyReply) {
    const { month } = (request.query || {}) as { month?: string };
    const result = await FeesService.getClassSummary(month);
    return sendSuccess(reply, result);
  }

  static async markPaid(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = markFeePaidSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid payment data', parseResult.error.flatten().fieldErrors);
    }
    const adminUserId = (request.user as any)?.userId || (request.user as any)?.id;
    const result = await FeesService.markPaid(parseResult.data, adminUserId);
    return sendSuccess(reply, result, result.message, 200);
  }

  static async revertPayment(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const { reason } = (request.body || {}) as { reason?: string };
    const adminUserId = request.user?.userId;
    const result = await FeesService.revertPayment(id, reason, adminUserId);
    return sendSuccess(reply, result, result.message);
  }

  static async getStudentLedger(request: FastifyRequest, reply: FastifyReply) {
    const { studentId } = request.params as { studentId: string };
    const result = await FeesService.getStudentLedger(studentId, request.user as any);
    return sendSuccess(reply, result);
  }

  static async getCategories(_request: FastifyRequest, reply: FastifyReply) {
    const result = await FeesService.getCategories();
    return sendSuccess(reply, result);
  }

  static async createCategory(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createFeeCategorySchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid fee category data', parseResult.error.flatten().fieldErrors);
    }
    const result = await FeesService.createCategory(parseResult.data);
    return sendSuccess(reply, result, 'Fee category created', 201);
  }

  static async getStructures(request: FastifyRequest, reply: FastifyReply) {
    const { sessionId, classId } = (request.query || {}) as { sessionId?: string; classId?: string };
    const result = await FeesService.getStructures(sessionId, classId);
    return sendSuccess(reply, result);
  }

  static async createStructure(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createFeeStructureSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid fee structure data', parseResult.error.flatten().fieldErrors);
    }
    const result = await FeesService.createStructure(parseResult.data);
    return sendSuccess(reply, result, 'Fee structure created', 201);
  }

  static async updateStructure(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateFeeStructureSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid structure update data', parseResult.error.flatten().fieldErrors);
    }
    const result = await FeesService.updateStructure(id, parseResult.data);
    return sendSuccess(reply, result, 'Fee structure updated successfully');
  }
}
