import { pgTable, uuid, varchar, date, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';
import { classes, academicSessions } from './classes';

export const students = pgTable(
  'students',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'set null' })
      .unique(),
    admissionNumber: varchar('admission_number', { length: 50 }).notNull().unique(),
    rollNumber: varchar('roll_number', { length: 50 }),
    firstName: varchar('first_name', { length: 100 }).notNull(),
    middleName: varchar('middle_name', { length: 100 }),
    lastName: varchar('last_name', { length: 100 }).notNull(),
    dateOfBirth: date('date_of_birth').notNull(),
    gender: varchar('gender', { length: 20 }).notNull(),
    bloodGroup: varchar('blood_group', { length: 10 }),
    category: varchar('category', { length: 50 }), // Gen, OBC, SC, ST

    // Academic Enrollment
    academicSessionId: uuid('academic_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    classId: uuid('class_id')
      .references(() => classes.id, { onDelete: 'restrict' })
      .notNull(),
    stream: varchar('stream', { length: 50 }).default('General'),
    admissionDate: date('admission_date').notNull(),

    // Contact & Address
    contactPhone: varchar('contact_phone', { length: 20 }),
    addressLine1: varchar('address_line1', { length: 255 }).notNull(),
    addressLine2: varchar('address_line2', { length: 255 }),
    city: varchar('city', { length: 100 }).notNull(),
    state: varchar('state', { length: 100 }).notNull(),
    pincode: varchar('pincode', { length: 20 }).notNull(),

    // Parents / Guardians
    fatherName: varchar('father_name', { length: 100 }).notNull(),
    fatherOccupation: varchar('father_occupation', { length: 100 }),
    fatherPhone: varchar('father_phone', { length: 20 }),
    motherName: varchar('mother_name', { length: 100 }).notNull(),
    motherOccupation: varchar('mother_occupation', { length: 100 }),
    motherPhone: varchar('mother_phone', { length: 20 }),
    guardianName: varchar('guardian_name', { length: 100 }),
    guardianRelationship: varchar('guardian_relationship', { length: 100 }),
    guardianPhone: varchar('guardian_phone', { length: 20 }),
    emergencyContact: varchar('emergency_contact', { length: 20 }),

    // Media
    profilePhotoPublicId: varchar('profile_photo_public_id', { length: 255 }),
    profilePhotoUrl: varchar('profile_photo_url', { length: 500 }),

    // Status
    status: varchar('status', { length: 50 }).default('active').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('students_adm_no_idx').on(table.admissionNumber),
    index('students_class_idx').on(table.classId),
    index('students_session_idx').on(table.academicSessionId),
    index('students_status_idx').on(table.status),
    index('students_user_id_idx').on(table.userId),
    index('students_roll_idx').on(table.rollNumber),
  ]
);

export type Student = typeof students.$inferSelect;
export type NewStudent = typeof students.$inferInsert;
