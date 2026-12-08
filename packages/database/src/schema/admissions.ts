import { pgTable, uuid, varchar, text, date, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';

export const admissions = pgTable(
  'admissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    applicationNumber: varchar('application_number', { length: 50 }).notNull().unique(),
    academicSession: varchar('academic_session', { length: 50 }).default('2026-27').notNull(),
    studentFirstName: varchar('student_first_name', { length: 100 }).notNull(),
    studentMiddleName: varchar('student_middle_name', { length: 100 }),
    studentLastName: varchar('student_last_name', { length: 100 }).notNull(),
    dateOfBirth: date('date_of_birth').notNull(),
    gender: varchar('gender', { length: 20 }).notNull(),
    applyingForClass: varchar('applying_for_class', { length: 50 }).notNull(),
    stream: varchar('stream', { length: 50 }),
    nationality: varchar('nationality', { length: 50 }).default('Indian'),
    bloodGroup: varchar('blood_group', { length: 10 }),
    aadhaarNumber: varchar('aadhaar_number', { length: 20 }),

    // Guardian Details
    parentName: varchar('parent_name', { length: 100 }).notNull(),
    parentRelationship: varchar('parent_relationship', { length: 50 }).notNull(),
    email: varchar('email', { length: 255 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    alternatePhone: varchar('alternate_phone', { length: 20 }),
    fatherName: varchar('father_name', { length: 100 }),
    motherName: varchar('mother_name', { length: 100 }),
    guardianOccupation: varchar('guardian_occupation', { length: 100 }),
    emergencyContact: varchar('emergency_contact', { length: 20 }),

    // Residential Address
    addressLine1: varchar('address_line1', { length: 255 }).notNull(),
    addressLine2: varchar('address_line2', { length: 255 }),
    city: varchar('city', { length: 100 }).notNull(),
    state: varchar('state', { length: 100 }).notNull(),
    pincode: varchar('pincode', { length: 20 }).notNull(),

    // Academic History
    previousSchool: varchar('previous_school', { length: 255 }),
    previousClass: varchar('previous_class', { length: 50 }),
    previousClassMarks: varchar('previous_class_marks', { length: 50 }),
    previousBoard: varchar('previous_board', { length: 100 }),
    transferCertificateNumber: varchar('transfer_certificate_number', { length: 100 }),
    notes: text('notes'),

    // Documents (JSON array of uploaded documents metadata from Cloudinary)
    documents: text('documents').default('[]'),

    // Review & Lifecycle
    status: varchar('status', { length: 50 }).default('pending').notNull(),
    adminRemarks: text('admin_remarks'),
    reviewedBy: uuid('reviewed_by')
      .references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('admissions_app_no_idx').on(table.applicationNumber),
    index('admissions_status_idx').on(table.status),
    index('admissions_class_idx').on(table.applyingForClass),
    index('admissions_session_idx').on(table.academicSession),
    index('admissions_created_at_idx').on(table.createdAt),
    index('admissions_email_idx').on(table.email),
  ]
);

export type Admission = typeof admissions.$inferSelect;
export type NewAdmission = typeof admissions.$inferInsert;
