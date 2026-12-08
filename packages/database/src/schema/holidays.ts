import { pgTable, uuid, varchar, text, boolean, date, timestamp, index } from 'drizzle-orm/pg-core';
import { academicSessions } from './classes';

export const holidays = pgTable(
  'holidays',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    academicSessionId: uuid('academic_session_id')
      .references(() => academicSessions.id, { onDelete: 'cascade' })
      .notNull(),
    name: varchar('name', { length: 150 }).notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    description: text('description'),
    isRestricted: boolean('is_restricted').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('holidays_session_start_idx').on(table.academicSessionId, table.startDate),
  ]
);

export type Holiday = typeof holidays.$inferSelect;
export type NewHoliday = typeof holidays.$inferInsert;
