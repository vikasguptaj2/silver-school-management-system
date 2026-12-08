import { relations } from 'drizzle-orm';
import {
  users,
  academicSessions,
  classes,
  subjects,
  teachers,
  teacherAllocations,
  students,
  admissions,
  attendance,
  feeCategories,
  feeStructures,
  studentFees,
  feePayments,
  exams,
  examSubjects,
  studentMarks,
  notices,
  events,
  holidays,
  notifications,
  galleryAlbums,
  galleryImages,
} from './schema/index';

// User Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  teacher: one(teachers, {
    fields: [users.id],
    references: [teachers.userId],
  }),
  student: one(students, {
    fields: [users.id],
    references: [students.userId],
  }),
  notifications: many(notifications),
}));

// Academic Sessions Relations
export const academicSessionsRelations = relations(academicSessions, ({ many }) => ({
  students: many(students),
  teacherAllocations: many(teacherAllocations),
  feeStructures: many(feeStructures),
  exams: many(exams),
  holidays: many(holidays),
}));

// Classes Relations
export const classesRelations = relations(classes, ({ many }) => ({
  subjects: many(subjects),
  students: many(students),
  teacherAllocations: many(teacherAllocations),
  feeStructures: many(feeStructures),
  examSubjects: many(examSubjects),
}));

// Subjects Relations
export const subjectsRelations = relations(subjects, ({ one, many }) => ({
  class: one(classes, {
    fields: [subjects.classId],
    references: [classes.id],
  }),
  teacherAllocations: many(teacherAllocations),
  examSubjects: many(examSubjects),
}));

// Teachers Relations
export const teachersRelations = relations(teachers, ({ one, many }) => ({
  user: one(users, {
    fields: [teachers.userId],
    references: [users.id],
  }),
  allocations: many(teacherAllocations),
}));

// Teacher Allocations Relations
export const teacherAllocationsRelations = relations(teacherAllocations, ({ one }) => ({
  teacher: one(teachers, {
    fields: [teacherAllocations.teacherId],
    references: [teachers.id],
  }),
  class: one(classes, {
    fields: [teacherAllocations.classId],
    references: [classes.id],
  }),
  subject: one(subjects, {
    fields: [teacherAllocations.subjectId],
    references: [subjects.id],
  }),
  academicSession: one(academicSessions, {
    fields: [teacherAllocations.academicSessionId],
    references: [academicSessions.id],
  }),
}));

// Students Relations
export const studentsRelations = relations(students, ({ one, many }) => ({
  user: one(users, {
    fields: [students.userId],
    references: [users.id],
  }),
  academicSession: one(academicSessions, {
    fields: [students.academicSessionId],
    references: [academicSessions.id],
  }),
  class: one(classes, {
    fields: [students.classId],
    references: [classes.id],
  }),
  attendanceRecords: many(attendance),
  studentFees: many(studentFees),
  marks: many(studentMarks),
}));

// Admissions Relations
export const admissionsRelations = relations(admissions, ({ one }) => ({
  reviewer: one(users, {
    fields: [admissions.reviewedBy],
    references: [users.id],
  }),
}));

// Attendance Relations
export const attendanceRelations = relations(attendance, ({ one }) => ({
  student: one(students, {
    fields: [attendance.studentId],
    references: [students.id],
  }),
  academicSession: one(academicSessions, {
    fields: [attendance.academicSessionId],
    references: [academicSessions.id],
  }),
  recorder: one(users, {
    fields: [attendance.recordedBy],
    references: [users.id],
  }),
}));

// Fee Categories Relations
export const feeCategoriesRelations = relations(feeCategories, ({ many }) => ({
  structures: many(feeStructures),
}));

// Fee Structures Relations
export const feeStructuresRelations = relations(feeStructures, ({ one, many }) => ({
  academicSession: one(academicSessions, {
    fields: [feeStructures.academicSessionId],
    references: [academicSessions.id],
  }),
  class: one(classes, {
    fields: [feeStructures.classId],
    references: [classes.id],
  }),
  category: one(feeCategories, {
    fields: [feeStructures.feeCategoryId],
    references: [feeCategories.id],
  }),
  studentFees: many(studentFees),
}));

// Student Fees Relations
export const studentFeesRelations = relations(studentFees, ({ one, many }) => ({
  student: one(students, {
    fields: [studentFees.studentId],
    references: [students.id],
  }),
  class: one(classes, {
    fields: [studentFees.classId],
    references: [classes.id],
  }),
  academicSession: one(academicSessions, {
    fields: [studentFees.academicSessionId],
    references: [academicSessions.id],
  }),
  structure: one(feeStructures, {
    fields: [studentFees.feeStructureId],
    references: [feeStructures.id],
  }),
  payments: many(feePayments),
}));

// Fee Payments Relations
export const feePaymentsRelations = relations(feePayments, ({ one }) => ({
  studentFee: one(studentFees, {
    fields: [feePayments.studentFeeId],
    references: [studentFees.id],
  }),
  receiver: one(users, {
    fields: [feePayments.receivedBy],
    references: [users.id],
  }),
}));

// Exams Relations
export const examsRelations = relations(exams, ({ one, many }) => ({
  academicSession: one(academicSessions, {
    fields: [exams.academicSessionId],
    references: [academicSessions.id],
  }),
  subjects: many(examSubjects),
}));

// Exam Subjects Relations
export const examSubjectsRelations = relations(examSubjects, ({ one, many }) => ({
  exam: one(exams, {
    fields: [examSubjects.examId],
    references: [exams.id],
  }),
  class: one(classes, {
    fields: [examSubjects.classId],
    references: [classes.id],
  }),
  subject: one(subjects, {
    fields: [examSubjects.subjectId],
    references: [subjects.id],
  }),
  marks: many(studentMarks),
}));

// Student Marks Relations
export const studentMarksRelations = relations(studentMarks, ({ one }) => ({
  examSubject: one(examSubjects, {
    fields: [studentMarks.examSubjectId],
    references: [examSubjects.id],
  }),
  student: one(students, {
    fields: [studentMarks.studentId],
    references: [students.id],
  }),
  enteredByTeacher: one(users, {
    fields: [studentMarks.enteredBy],
    references: [users.id],
  }),
}));

// Notices Relations
export const noticesRelations = relations(notices, ({ one }) => ({
  author: one(users, {
    fields: [notices.authorId],
    references: [users.id],
  }),
}));

// Events Relations
export const eventsRelations = relations(events, ({ one }) => ({
  creator: one(users, {
    fields: [events.createdBy],
    references: [users.id],
  }),
}));

// Holidays Relations
export const holidaysRelations = relations(holidays, ({ one }) => ({
  academicSession: one(academicSessions, {
    fields: [holidays.academicSessionId],
    references: [academicSessions.id],
  }),
}));

// Notifications Relations
export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}));

// Gallery Albums Relations
export const galleryAlbumsRelations = relations(galleryAlbums, ({ many }) => ({
  images: many(galleryImages),
}));

// Gallery Images Relations
export const galleryImagesRelations = relations(galleryImages, ({ one }) => ({
  album: one(galleryAlbums, {
    fields: [galleryImages.albumId],
    references: [galleryAlbums.id],
  }),
}));
