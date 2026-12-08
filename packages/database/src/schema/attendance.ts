import { pgTable, uuid, varchar, date, timestamp, index, unique } from 'drizzle-orm/pg-core';
import { students } from './students';
import { academicSessions } from './classes';
import { users } from './users';

export const attendance = pgTable(
  'attendance',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    studentId: uuid('student_id')
      .references(() => students.id, { onDelete: 'restrict' })
      .notNull(),
    academicSessionId: uuid('academic_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    date: date('date').notNull(),
    status: varchar('status', { length: 20 }).default('present').notNull(), // present, absent, late, half_day, excused
    remarks: varchar('remarks', { length: 255 }),
    recordedBy: uuid('recorded_by')
      .references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('attendance_student_date_unique').on(table.studentId, table.date),
    index('attendance_student_id_idx').on(table.studentId),
    index('attendance_date_idx').on(table.date),
    index('attendance_session_date_idx').on(table.academicSessionId, table.date),
    index('attendance_status_idx').on(table.status),
  ]
);

export type Attendance = typeof attendance.$inferSelect;
export type NewAttendance = typeof attendance.$inferInsert;
