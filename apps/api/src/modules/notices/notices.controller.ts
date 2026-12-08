import type { FastifyRequest, FastifyReply } from 'fastify';
import { NoticesService } from './notices.service';
import {
  createNoticeSchema,
  updateNoticeSchema,
  noticeQuerySchema,
} from '@sdicusasa/shared';
import { sendSuccess, sendPaginated } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class NoticesController {
  static async getPublicNotices(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = noticeQuerySchema.safeParse(request.query);
    if (!parseResult.success) {
      throw new ValidationError('Invalid query parameters', parseResult.error.flatten().fieldErrors);
    }
    const { data, total, page, limit } = await NoticesService.getNotices(parseResult.data, true);
    return sendPaginated(reply, data, { page, limit, total });
  }

  static async getAllNotices(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = noticeQuerySchema.safeParse(request.query);
    if (!parseResult.success) {
      throw new ValidationError('Invalid query parameters', parseResult.error.flatten().fieldErrors);
    }
    const { data, total, page, limit } = await NoticesService.getNotices(parseResult.data, false);
    return sendPaginated(reply, data, { page, limit, total });
  }

  static async getNoticeById(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await NoticesService.getNoticeById(id);
    return sendSuccess(reply, result);
  }

  static async createNotice(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createNoticeSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid notice data', parseResult.error.flatten().fieldErrors);
    }
    const authorId = request.user?.userId;
    const result = await NoticesService.createNotice(parseResult.data, authorId);
    return sendSuccess(reply, result, 'Notice published successfully', 201);
  }

  static async updateNotice(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateNoticeSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid notice update data', parseResult.error.flatten().fieldErrors);
    }
    const result = await NoticesService.updateNotice(id, parseResult.data);
    return sendSuccess(reply, result, 'Notice updated successfully');
  }

  static async deleteNotice(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await NoticesService.deleteNotice(id);
    return sendSuccess(reply, result, result.message);
  }
}
