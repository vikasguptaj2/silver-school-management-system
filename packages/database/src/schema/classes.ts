import { pgTable, uuid, varchar, integer, boolean, date, timestamp, index, unique } from 'drizzle-orm/pg-core';
import { teachers } from './teachers';

// Academic Sessions (e.g., 2025-26, 2026-27)
export const academicSessions = pgTable(
  'academic_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 50 }).notNull().unique(), // e.g. 2026-27
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    isCurrent: boolean('is_current').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('academic_sessions_current_idx').on(table.isCurrent),
  ]
);

export type AcademicSession = typeof academicSessions.$inferSelect;
export type NewAcademicSession = typeof academicSessions.$inferInsert;

// Classes (Class 1 to Class 12)
export const classes = pgTable(
  'classes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 50 }).notNull(), // Class 1, Class 10, Class 11, Class 12
    numericGrade: integer('numeric_grade').notNull(), // 1 to 12
    stream: varchar('stream', { length: 50 }).default('General').notNull(), // General
    displayOrder: integer('display_order').default(1).notNull(),
    status: varchar('status', { length: 20 }).default('active').notNull(), // active, inactive
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('classes_numeric_grade_idx').on(table.numericGrade),
    unique('classes_name_stream_unique').on(table.name, table.stream),
  ]
);

export type Class = typeof classes.$inferSelect;
export type NewClass = typeof classes.$inferInsert;

// Subjects per Class
export const subjects = pgTable(
  'subjects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 100 }).notNull(), // Mathematics, Physics, English
    code: varchar('code', { length: 50 }).notNull(), // MATH101, PHY201
    classId: uuid('class_id')
      .references(() => classes.id, { onDelete: 'cascade' })
      .notNull(),
    isOptional: boolean('is_optional').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('subjects_class_id_idx').on(table.classId),
    unique('subjects_code_class_unique').on(table.code, table.classId),
  ]
);

export type Subject = typeof subjects.$inferSelect;
export type NewSubject = typeof subjects.$inferInsert;

// Teacher Class & Subject Allocation
export const teacherAllocations = pgTable(
  'teacher_allocations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    teacherId: uuid('teacher_id')
      .references(() => teachers.id, { onDelete: 'restrict' })
      .notNull(),
    classId: uuid('class_id')
      .references(() => classes.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: uuid('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' }),
    academicSessionId: uuid('academic_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('teacher_alloc_teacher_idx').on(table.teacherId),
    index('teacher_alloc_class_idx').on(table.classId),
    index('teacher_alloc_session_idx').on(table.academicSessionId),
    unique('teacher_alloc_unique').on(
      table.academicSessionId,
      table.classId,
      table.subjectId,
      table.teacherId
    ),
  ]
);

export type TeacherAllocation = typeof teacherAllocations.$inferSelect;
export type NewTeacherAllocation = typeof teacherAllocations.$inferInsert;
