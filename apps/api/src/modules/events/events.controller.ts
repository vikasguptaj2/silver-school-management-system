import type { FastifyRequest, FastifyReply } from 'fastify';
import { EventsService } from './events.service';
import { createEventSchema, updateEventSchema } from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class EventsController {
  static async getEvents(request: FastifyRequest, reply: FastifyReply) {
    const { publicOnly } = (request.query || {}) as { publicOnly?: string };
    const isPublic = publicOnly === 'true';
    const result = await EventsService.getEvents(isPublic);
    return sendSuccess(reply, result);
  }

  static async createEvent(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createEventSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid event data', parseResult.error.flatten().fieldErrors);
    }
    const createdBy = request.user?.userId;
    const result = await EventsService.createEvent(parseResult.data, createdBy);
    return sendSuccess(reply, result, 'Event created', 201);
  }

  static async updateEvent(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateEventSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid event update data', parseResult.error.flatten().fieldErrors);
    }
    const result = await EventsService.updateEvent(id, parseResult.data);
    return sendSuccess(reply, result, 'Event updated');
  }

  static async deleteEvent(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await EventsService.deleteEvent(id);
    return sendSuccess(reply, result, result.message);
  }
}
