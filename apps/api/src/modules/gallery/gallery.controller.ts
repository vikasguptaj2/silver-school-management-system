import type { FastifyRequest, FastifyReply } from 'fastify';
import { GalleryService } from './gallery.service';
import { createGalleryAlbumSchema, createGalleryImageSchema } from '@sdicusasa/shared';
import { sendSuccess } from '../../lib/response';
import { ValidationError } from '../../lib/http-errors';
import type { CloudinaryFolder } from '../../integrations/cloudinary/cloudinary.service';

export class GalleryController {
  static async getAlbums(request: FastifyRequest, reply: FastifyReply) {
    const { publicOnly } = (request.query || {}) as { publicOnly?: string };
    const isPublic = publicOnly === 'true';
    const result = await GalleryService.getAlbums(isPublic);
    return sendSuccess(reply, result);
  }

  static async getAlbumById(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await GalleryService.getAlbumById(id);
    return sendSuccess(reply, result);
  }

  static async createAlbum(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createGalleryAlbumSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid album data', parseResult.error.flatten().fieldErrors);
    }
    const result = await GalleryService.createAlbum(parseResult.data);
    return sendSuccess(reply, result, 'Album created', 201);
  }

  static async addImage(request: FastifyRequest, reply: FastifyReply) {
    const parseResult = createGalleryImageSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError('Invalid image metadata', parseResult.error.flatten().fieldErrors);
    }
    const result = await GalleryService.addImage(parseResult.data);
    return sendSuccess(reply, result, 'Image added to album', 201);
  }

  static async deleteImage(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await GalleryService.deleteImage(id);
    return sendSuccess(reply, result, result.message);
  }

  static async deleteAlbum(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const result = await GalleryService.deleteAlbum(id);
    return sendSuccess(reply, result, result.message);
  }

  static async getSignedUploadParams(request: FastifyRequest, reply: FastifyReply) {
    const { folder } = (request.query || {}) as { folder?: CloudinaryFolder };
    const targetFolder = folder || 'school/gallery';
    const params = GalleryService.getSignedUploadParams(targetFolder);
    return sendSuccess(reply, params, 'Signed upload parameters generated');
  }
}
