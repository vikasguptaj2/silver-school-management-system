import { pgTable, uuid, varchar, text, boolean, date, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';

export const events = pgTable(
  'events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    startTime: varchar('start_time', { length: 20 }),
    endTime: varchar('end_time', { length: 20 }),
    venue: varchar('venue', { length: 255 }).notNull(),
    targetAudience: varchar('target_audience', { length: 50 }).default('all').notNull(),
    imageUrl: varchar('image_url', { length: 500 }),
    imagePublicId: varchar('image_public_id', { length: 255 }),
    isPublished: boolean('is_published').default(true).notNull(),
    createdBy: uuid('created_by')
      .references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('events_start_date_idx').on(table.startDate),
    index('events_published_idx').on(table.isPublished),
  ]
);

export type Event = typeof events.$inferSelect;
export type NewEvent = typeof events.$inferInsert;
