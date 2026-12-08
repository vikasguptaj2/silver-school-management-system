import type { FastifyRequest, FastifyReply } from 'fastify';
import { AttendanceService } from './attendance.service';
import {
  markSingleAttendanceSchema,
  bulkMarkAttendanceSchema,
  attendanceQuerySchema,
} from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';

export class AttendanceController {
  static async markSingle(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = markSingleAttendanceSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid attendance data', parseResult.error.flatten().fieldErrors);
    }

    const result = await AttendanceService.markSingle(parseResult.data, request.user as any);
    return sendSuccess(reply, result, 'Attendance recorded');
  }

  static async bulkMark(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = bulkMarkAttendanceSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid bulk attendance data', parseResult.error.flatten().fieldErrors);
    }

    const result = await AttendanceService.bulkMark(parseResult.data, request.user as any);
    return sendSuccess(reply, result, 'Class attendance recorded successfully');
  }

  static async getAttendance(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = attendanceQuerySchema.safeParse(request.query);
    if (!parseResult.success) {
      throw new ValidationError('Invalid query parameters', parseResult.error.flatten().fieldErrors);
    }

    const result = await AttendanceService.getAttendance(parseResult.data, request.user as any);
    return sendSuccess(reply, result);
  }

  static async getStudentSummary(request: FastifyRequest, reply: FastifyReply) {
    const { studentId } = request.params as { studentId: string };
    const { academicSessionId } = request.query as { academicSessionId?: string };
    const result = await AttendanceService.getStudentSummary(
      studentId,
      academicSessionId,
      request.user as any
    );
    return sendSuccess(reply, result);
  }
}
