import { pgTable, uuid, varchar, integer, date, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';

export const teachers = pgTable(
  'teachers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'set null' })
      .unique(),
    employeeCode: varchar('employee_code', { length: 50 }).notNull().unique(),
    firstName: varchar('first_name', { length: 100 }).notNull(),
    middleName: varchar('middle_name', { length: 100 }),
    lastName: varchar('last_name', { length: 100 }).notNull(),
    dateOfBirth: date('date_of_birth').notNull(),
    gender: varchar('gender', { length: 20 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    alternatePhone: varchar('alternate_phone', { length: 20 }),
    qualification: varchar('qualification', { length: 150 }).notNull(),
    specialization: varchar('specialization', { length: 150 }).notNull(),
    experienceYears: integer('experience_years').default(0).notNull(),
    joiningDate: date('joining_date').notNull(),
    addressLine1: varchar('address_line1', { length: 255 }).notNull(),
    addressLine2: varchar('address_line2', { length: 255 }),
    city: varchar('city', { length: 100 }).notNull(),
    state: varchar('state', { length: 100 }).notNull(),
    pincode: varchar('pincode', { length: 20 }).notNull(),
    profilePhotoPublicId: varchar('profile_photo_public_id', { length: 255 }),
    profilePhotoUrl: varchar('profile_photo_url', { length: 500 }),
    status: varchar('status', { length: 50 }).default('active').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('teachers_emp_code_idx').on(table.employeeCode),
    index('teachers_user_id_idx').on(table.userId),
    index('teachers_status_idx').on(table.status),
    index('teachers_phone_idx').on(table.phone),
  ]
);

export type Teacher = typeof teachers.$inferSelect;
export type NewTeacher = typeof teachers.$inferInsert;
