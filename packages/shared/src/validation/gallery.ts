import { z } from 'zod';
import { uuidSchema } from './common';

export const createGalleryAlbumSchema = z.object({
  title: z.string().min(2, 'Album title is required (e.g. Annual Day 2026, Science Exhibition)').trim(),
  description: z.string().optional().nullable(),
  category: z.string().min(2, 'Category is required (e.g. Sports, Cultural, Campus, Academic)').default('Campus'),
  coverImagePublicId: z.string().optional().nullable(),
  coverImageUrl: z
    .string()
    .url('Must be a valid URL')
    .max(500, 'URL cannot exceed 500 characters')
    .regex(/^https?:\/\//, 'Must be a valid HTTP/HTTPS URL')
    .optional()
    .nullable(),
  isPublished: z.boolean().default(true),
});

export type CreateGalleryAlbumInput = z.infer<typeof createGalleryAlbumSchema>;

export const createGalleryImageSchema = z.object({
  albumId: uuidSchema.optional().nullable(),
  title: z.string().optional().nullable(),
  caption: z.string().optional().nullable(),
  publicId: z.string().min(1, 'Cloudinary public_id is required'),
  secureUrl: z
    .string()
    .url('Must be a valid URL')
    .max(500, 'URL cannot exceed 500 characters')
    .regex(/^https?:\/\//, 'Must be a valid HTTP/HTTPS URL'),
  resourceType: z.string().default('image'),
  format: z.string().optional().nullable(),
  width: z.coerce.number().int().optional().nullable(),
  height: z.coerce.number().int().optional().nullable(),
  bytes: z.coerce.number().int().optional().nullable(),
  isFeatured: z.boolean().optional().default(false),
});

export type CreateGalleryImageInput = z.infer<typeof createGalleryImageSchema>;
