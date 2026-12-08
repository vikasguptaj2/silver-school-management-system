import type { FastifyReply } from 'fastify';
import type { ApiResponse, PaginatedResponse } from '@sdicusasa/shared';

export function sendSuccess<T>(reply: FastifyReply, data: T, message?: string, statusCode = 200) {
  const payload: ApiResponse<T> = {
    success: true,
    ...(message ? { message } : {}),
    data,
  };
  return reply.status(statusCode).send(payload);
}

export function sendPaginated<T>(
  reply: FastifyReply,
  data: T[],
  pagination: { page: number; limit: number; total: number },
  statusCode = 200
) {
  const totalPages = Math.ceil(pagination.total / pagination.limit) || 1;
  const payload: PaginatedResponse<T> = {
    success: true,
    data,
    pagination: {
      ...pagination,
      totalPages,
    },
  };
  return reply.status(statusCode).send(payload);
}

export function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown
) {
  const payload: ApiResponse = {
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return reply.status(statusCode).send(payload);
}
