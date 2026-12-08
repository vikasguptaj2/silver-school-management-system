import { pgTable, uuid, varchar, text, boolean, integer, timestamp, index } from 'drizzle-orm/pg-core';

// Gallery Albums
export const galleryAlbums = pgTable(
  'gallery_albums',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description'),
    category: varchar('category', { length: 100 }).default('Campus').notNull(), // Sports, Cultural, Campus, Academic
    coverImagePublicId: varchar('cover_image_public_id', { length: 255 }),
    coverImageUrl: varchar('cover_image_url', { length: 500 }),
    isPublished: boolean('is_published').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('gallery_albums_category_idx').on(table.category),
    index('gallery_albums_published_idx').on(table.isPublished),
  ]
);

export type GalleryAlbum = typeof galleryAlbums.$inferSelect;
export type NewGalleryAlbum = typeof galleryAlbums.$inferInsert;

// Gallery Media Items (Metadata from Cloudinary)
export const galleryImages = pgTable(
  'gallery_images',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    albumId: uuid('album_id')
      .references(() => galleryAlbums.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }),
    caption: text('caption'),
    publicId: varchar('public_id', { length: 255 }).notNull(),
    secureUrl: varchar('secure_url', { length: 500 }).notNull(),
    resourceType: varchar('resource_type', { length: 50 }).default('image').notNull(),
    format: varchar('format', { length: 20 }),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes'),
    isFeatured: boolean('is_featured').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('gallery_images_album_idx').on(table.albumId),
    index('gallery_images_featured_idx').on(table.isFeatured),
    index('gallery_images_public_id_idx').on(table.publicId),
  ]
);

export type GalleryImage = typeof galleryImages.$inferSelect;
export type NewGalleryImage = typeof galleryImages.$inferInsert;
