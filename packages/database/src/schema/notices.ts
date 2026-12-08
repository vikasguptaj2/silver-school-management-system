import { pgTable, uuid, varchar, text, boolean, date, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';

export const notices = pgTable(
  'notices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    content: text('content').notNull(),
    category: varchar('category', { length: 100 }).default('General').notNull(),
    targetAudience: varchar('target_audience', { length: 50 }).default('all').notNull(), // all, public, teachers, students, parents
    isImportant: boolean('is_important').default(false).notNull(),
    publishDate: date('publish_date').notNull(),
    expiryDate: date('expiry_date'),
    attachmentUrl: varchar('attachment_url', { length: 500 }),
    attachmentPublicId: varchar('attachment_public_id', { length: 255 }),
    status: varchar('status', { length: 50 }).default('published').notNull(), // draft, published, archived
    authorId: uuid('author_id')
      .references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('notices_status_pubdate_idx').on(table.status, table.publishDate),
    index('notices_target_audience_idx').on(table.targetAudience),
    index('notices_category_idx').on(table.category),
  ]
);

export type Notice = typeof notices.$inferSelect;
export type NewNotice = typeof notices.$inferInsert;
