import { pgTable, uuid, varchar, numeric, text, date, timestamp, index, unique } from 'drizzle-orm/pg-core';
import { students } from './students';
import { classes, academicSessions } from './classes';
import { users } from './users';

// Fee Categories (e.g. Monthly Tuition Fee, Examination Fee, Development Fee)
export const feeCategories = pgTable(
  'fee_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 100 }).notNull().unique(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('fee_categories_name_idx').on(table.name),
  ]
);

export type FeeCategory = typeof feeCategories.$inferSelect;
export type NewFeeCategory = typeof feeCategories.$inferInsert;

// Fee Structure by Class and Academic Session (Class Tariffs)
export const feeStructures = pgTable(
  'fee_structures',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    academicSessionId: uuid('academic_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    classId: uuid('class_id')
      .references(() => classes.id, { onDelete: 'restrict' })
      .notNull(),
    feeCategoryId: uuid('fee_category_id')
      .references(() => feeCategories.id, { onDelete: 'restrict' })
      .notNull(),
    amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
    dueDate: date('due_date').notNull(),
    frequency: varchar('frequency', { length: 50 }).default('monthly').notNull(), // monthly, quarterly, annually, one_time
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('fee_struct_session_class_idx').on(table.academicSessionId, table.classId),
    unique('fee_struct_unique').on(table.academicSessionId, table.classId, table.feeCategoryId),
  ]
);

export type FeeStructure = typeof feeStructures.$inferSelect;
export type NewFeeStructure = typeof feeStructures.$inferInsert;

// Monthly Student Fee Records & Invoices
// Statuses: 'due' | 'paid'
export const studentFees = pgTable(
  'student_fees',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    studentId: uuid('student_id')
      .references(() => students.id, { onDelete: 'restrict' })
      .notNull(),
    classId: uuid('class_id')
      .references(() => classes.id, { onDelete: 'restrict' })
      .notNull(),
    academicSessionId: uuid('academic_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    feeStructureId: uuid('fee_structure_id')
      .references(() => feeStructures.id, { onDelete: 'restrict' })
      .notNull(),
    month: varchar('month', { length: 20 }).notNull(), // April, May, June, ..., March
    amountDue: numeric('amount_due', { precision: 10, scale: 2 }).notNull(), // Required monthly fee
    amountPaid: numeric('amount_paid', { precision: 10, scale: 2 }).default('0.00').notNull(), // Must equal amountDue when paid
    status: varchar('status', { length: 50 }).default('due').notNull(), // due, paid
    dueDate: date('due_date').notNull(),
    paymentDate: date('payment_date'),
    paymentMode: varchar('payment_mode', { length: 50 }), // cash, upi, bank_transfer, cheque
    paymentReference: varchar('payment_reference', { length: 100 }),
    receiptNumber: varchar('receipt_number', { length: 50 }),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('student_fees_month_unique').on(table.studentId, table.academicSessionId, table.month),
    index('student_fees_student_id_idx').on(table.studentId),
    index('student_fees_class_idx').on(table.classId),
    index('student_fees_session_idx').on(table.academicSessionId),
    index('student_fees_month_idx').on(table.month),
    index('student_fees_status_idx').on(table.status),
    index('student_fees_due_date_idx').on(table.dueDate),
  ]
);

export type StudentFee = typeof studentFees.$inferSelect;
export type NewStudentFee = typeof studentFees.$inferInsert;

// Fee Payment Transactions & Historical Receipts (for audit trail)
export const feePayments = pgTable(
  'fee_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    studentFeeId: uuid('student_fee_id')
      .references(() => studentFees.id, { onDelete: 'restrict' })
      .notNull()
      .unique(),
    receiptNumber: varchar('receipt_number', { length: 50 }).notNull().unique(),
    amountPaid: numeric('amount_paid', { precision: 10, scale: 2 }).notNull(),
    paymentDate: date('payment_date').notNull(),
    paymentMode: varchar('payment_mode', { length: 50 }).notNull(), // cash, upi, bank_transfer, cheque
    transactionReference: varchar('transaction_reference', { length: 100 }),
    remarks: text('remarks'),
    receivedBy: uuid('received_by')
      .references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('fee_payments_receipt_idx').on(table.receiptNumber),
    index('fee_payments_student_fee_idx').on(table.studentFeeId),
    index('fee_payments_date_idx').on(table.paymentDate),
  ]
);

export type FeePayment = typeof feePayments.$inferSelect;
export type NewFeePayment = typeof feePayments.$inferInsert;
