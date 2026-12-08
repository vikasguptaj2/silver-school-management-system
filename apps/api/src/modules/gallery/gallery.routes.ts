import type { FastifyPluginAsync } from 'fastify';
import { GalleryController } from './gallery.controller';
import { authenticate } from '../../guards/authentication';
import { authorize } from '../../guards/authorization';
import { USER_ROLES } from '@sdicusasa/shared';

export const galleryRoutes: FastifyPluginAsync = async (fastify) => {
  // Public albums and photos
  fastify.get('/albums', GalleryController.getAlbums);
  fastify.get('/albums/:id', GalleryController.getAlbumById);

  // Admin upload signature generator
  fastify.get(
    '/signed-upload',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    GalleryController.getSignedUploadParams
  );

  // Admin gallery management
  fastify.post(
    '/albums',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    GalleryController.createAlbum
  );

  fastify.delete(
    '/albums/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    GalleryController.deleteAlbum
  );

  fastify.post(
    '/images',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    GalleryController.addImage
  );

  fastify.delete(
    '/images/:id',
    { preHandler: [authenticate, authorize([USER_ROLES.ADMIN])] },
    GalleryController.deleteImage
  );
};
