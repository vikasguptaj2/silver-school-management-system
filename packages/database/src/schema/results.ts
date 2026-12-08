import { pgTable, uuid, varchar, integer, numeric, boolean, date, timestamp, index, unique } from 'drizzle-orm/pg-core';
import { students } from './students';
import { classes, subjects, academicSessions } from './classes';
import { users } from './users';

// School Examinations (e.g. Unit Test 1, Mid Term, Final Exam)
export const exams = pgTable(
  'exams',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    academicSessionId: uuid('academic_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    name: varchar('name', { length: 150 }).notNull(),
    examType: varchar('exam_type', { length: 50 }).notNull(), // Unit Test 1, Mid Term, Annual Exam
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    isPublished: boolean('is_published').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('exams_session_idx').on(table.academicSessionId),
    index('exams_published_idx').on(table.isPublished),
  ]
);

export type Exam = typeof exams.$inferSelect;
export type NewExam = typeof exams.$inferInsert;

// Exam Subjects Configuration
export const examSubjects = pgTable(
  'exam_subjects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    examId: uuid('exam_id')
      .references(() => exams.id, { onDelete: 'cascade' })
      .notNull(),
    classId: uuid('class_id')
      .references(() => classes.id, { onDelete: 'restrict' })
      .notNull(),
    subjectId: uuid('subject_id')
      .references(() => subjects.id, { onDelete: 'restrict' })
      .notNull(),
    maxMarks: integer('max_marks').default(100).notNull(),
    passMarks: integer('pass_marks').default(33).notNull(),
    examDate: date('exam_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('exam_subjects_exam_class_idx').on(table.examId, table.classId),
    unique('exam_subjects_unique').on(table.examId, table.classId, table.subjectId),
  ]
);

export type ExamSubject = typeof examSubjects.$inferSelect;
export type NewExamSubject = typeof examSubjects.$inferInsert;

// Student Subject Marks Entry
export const studentMarks = pgTable(
  'student_marks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    examSubjectId: uuid('exam_subject_id')
      .references(() => examSubjects.id, { onDelete: 'cascade' })
      .notNull(),
    studentId: uuid('student_id')
      .references(() => students.id, { onDelete: 'restrict' })
      .notNull(),
    marksObtained: numeric('marks_obtained', { precision: 5, scale: 2 }).notNull(),
    grade: varchar('grade', { length: 50 }), // A1, A2, B1, B2, C1, C2, D, E
    remarks: varchar('remarks', { length: 255 }),
    enteredBy: uuid('entered_by')
      .references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('student_marks_unique').on(table.examSubjectId, table.studentId),
    index('student_marks_student_idx').on(table.studentId),
    index('student_marks_exam_subject_idx').on(table.examSubjectId),
  ]
);

export type StudentMark = typeof studentMarks.$inferSelect;
export type NewStudentMark = typeof studentMarks.$inferInsert;
