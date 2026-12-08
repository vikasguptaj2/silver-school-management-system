import { db, galleryAlbums, galleryImages } from '@sdicusasa/database';
import { eq, desc } from 'drizzle-orm';
import type { CreateGalleryAlbumInput, CreateGalleryImageInput } from '@sdicusasa/shared';
import { NotFoundError } from '../../lib/http-errors';
import { CloudinaryService, type CloudinaryFolder } from '../../integrations/cloudinary/cloudinary.service';

export class GalleryService {
  static async getAlbums(isPublic = false) {
    const conditions = [];
    if (isPublic) {
      conditions.push(eq(galleryAlbums.isPublished, true));
    }

    return db.query.galleryAlbums.findMany({
      where: conditions.length > 0 ? eq(galleryAlbums.isPublished, true) : undefined,
      orderBy: [desc(galleryAlbums.createdAt)],
      with: {
        images: {
          limit: 6,
          orderBy: [desc(galleryImages.createdAt)],
        },
      },
    });
  }

  static async getAlbumById(id: string) {
    const album = await db.query.galleryAlbums.findFirst({
      where: eq(galleryAlbums.id, id),
      with: {
        images: {
          orderBy: [desc(galleryImages.isFeatured), desc(galleryImages.createdAt)],
        },
      },
    });

    if (!album) {
      throw new NotFoundError('Gallery album not found');
    }

    return album;
  }

  static async createAlbum(input: CreateGalleryAlbumInput) {
    const [album] = await db.insert(galleryAlbums).values(input).returning();
    return album;
  }

  static async addImage(input: CreateGalleryImageInput) {
    const [image] = await db.insert(galleryImages).values(input).returning();
    return image;
  }

  static async deleteImage(id: string) {
    const image = await db.query.galleryImages.findFirst({
      where: eq(galleryImages.id, id),
    });

    if (!image) {
      throw new NotFoundError('Image not found');
    }

    // 1. Delete asset from Cloudinary first (preserves ordering)
    await CloudinaryService.deleteImage(image.publicId, image.resourceType);

    // 2. If Cloudinary deletion succeeds or reports "not found", delete the database row
    await db.delete(galleryImages).where(eq(galleryImages.id, id));

    return { success: true, message: 'Image deleted successfully' };
  }

  static async deleteAlbum(id: string) {
    const album = await db.query.galleryAlbums.findFirst({
      where: eq(galleryAlbums.id, id),
    });

    if (!album) {
      throw new NotFoundError('Gallery album not found');
    }

    // 1. Fetch all gallery images belonging to this album
    const images = await db.query.galleryImages.findMany({
      where: eq(galleryImages.albumId, id),
    });

    // 2. Attempt Cloudinary deletion for every image before deleting database records.
    // If any Cloudinary deletion genuinely fails, the loop throws and stops, preventing
    // the album and database records from being deleted and leaving orphaned assets.
    for (const image of images) {
      await CloudinaryService.deleteImage(image.publicId, image.resourceType);
    }

    // If album has a distinct cover image public ID not present in images, delete it as well
    if (album.coverImagePublicId && !images.some((img) => img.publicId === album.coverImagePublicId)) {
      await CloudinaryService.deleteImage(album.coverImagePublicId, 'image');
    }

    // 3. Only after all Cloudinary assets are cleaned up, delete the album record
    await db.delete(galleryAlbums).where(eq(galleryAlbums.id, id));

    return { success: true, message: 'Album and all photos deleted successfully' };
  }

  static getSignedUploadParams(folder: CloudinaryFolder = 'school/gallery') {
    return CloudinaryService.generateSignedUploadParams(folder);
  }
}
