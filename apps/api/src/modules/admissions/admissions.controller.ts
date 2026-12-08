import type { FastifyRequest, FastifyReply } from 'fastify';
import { AdmissionsService } from './admissions.service';
import {
  publicAdmissionInquirySchema,
  updateAdmissionStatusSchema,
} from '@sdicusasa/shared';
import { sendSuccess, sendPaginated } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';
import { CloudinaryService } from '../../integrations/cloudinary/cloudinary.service';

export class AdmissionsController {
  static async submitInquiry(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = publicAdmissionInquirySchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid admission inquiry data', parseResult.error.flatten().fieldErrors);
    }

    const result = await AdmissionsService.submitInquiry(parseResult.data);
    return sendSuccess(
      reply,
      result,
      'Admission application submitted successfully. Our team will contact you soon.',
      201
    );
  }

  static async getUploadParams(_request: FastifyRequest, reply: FastifyReply) {
    const params = CloudinaryService.generateSignedUploadParams('school/students');
    return sendSuccess(reply, params, 'Upload parameters generated successfully');
  }

  static async getAdmissions(request: FastifyRequest, reply: FastifyReply) {
    const query = request.query as {
      page?: number;
      limit?: number;
      status?: string;
      classId?: string;
      session?: string;
      search?: string;
    };
    const { data, total, page, limit } = await AdmissionsService.getAdmissions(query);
    return sendPaginated(reply, data, { page, limit, total });
  }

  static async getAdmissionById(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await AdmissionsService.getAdmissionById(id);
    return sendSuccess(reply, result);
  }

  static async updateStatus(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const parseResult = updateAdmissionStatusSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid status update data', parseResult.error.flatten().fieldErrors);
    }

    const reviewerId = request.user?.userId;
    const result = await AdmissionsService.updateStatus(id, parseResult.data, reviewerId);
    return sendSuccess(reply, result, 'Admission application status updated');
  }
}
