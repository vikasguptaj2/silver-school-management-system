import type { FastifyRequest, FastifyReply } from 'fastify';
import { HolidaysService } from './holidays.service';
import { createHolidaySchema, updateHolidaySchema } from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class HolidaysController {
  static async getHolidays(request: FastifyRequest, reply: FastifyReply) {
    const { sessionId } = (request.query || {}) as { sessionId?: string };
    const result = await HolidaysService.getHolidays(sessionId);
    return sendSuccess(reply, result);
  }

  static async createHoliday(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createHolidaySchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid holiday data', parseResult.error.flatten().fieldErrors);
    }
    const result = await HolidaysService.createHoliday(parseResult.data);
    return sendSuccess(reply, result, 'Holiday added', 201);
  }

  static async updateHoliday(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateHolidaySchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid holiday update data', parseResult.error.flatten().fieldErrors);
    }
    const result = await HolidaysService.updateHoliday(id, parseResult.data);
    return sendSuccess(reply, result, 'Holiday updated');
  }

  static async deleteHoliday(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await HolidaysService.deleteHoliday(id);
    return sendSuccess(reply, result, result.message);
  }
}
