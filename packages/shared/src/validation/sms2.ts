import { z } from 'zod';
import { uuidSchema } from './common';

export const positivePaiseSchema = z
  .number()
  .int('Amount must be integer paise')
  .positive('Amount must be positive')
  .max(100_000_000_00);

export const nonNegativePaiseSchema = z
  .number()
  .int('Amount must be integer paise')
  .min(0)
  .max(100_000_000_00);

export const loginContextSchema = z.enum(['admin', 'teacher', 'student', 'parent']);
export type LoginContext = z.infer<typeof loginContextSchema>;

export const loginAliasSchema = z.object({
  identifier: z.string().trim().min(2).max(150).optional(),
  email: z.string().trim().min(2).max(150).optional(),
  password: z.string().min(6).max(200),
  schoolCode: z.string().trim().min(2).max(32).optional(),
  loginContext: loginContextSchema.optional(),
}).refine((val) => Boolean(val.identifier || val.email), {
  message: 'Login identifier or email is required',
  path: ['identifier'],
});

export const schoolSettingsUpdateSchema = z.object({
  settings: z.record(z.unknown()).optional(),
  curriculum: z.array(z.record(z.unknown())).optional(),
  websiteContent: z.record(z.unknown()).optional(),
  academicPolicy: z.record(z.unknown()).optional(),
  admissionOpen: z.boolean().optional(),
});

export const contactInquiryCreateSchema = z.object({
  name: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(255),
  phone: z.string().trim().min(7).max(24).optional().or(z.literal('')),
  subject: z.string().trim().min(3).max(255),
  message: z.string().trim().min(10).max(4000),
  schoolCode: z.string().trim().max(32).optional(),
});

export const mediaPurposeEnum = z.enum([
  'public_website',
  'gallery_image',
  'teacher_photo',
  'student_photo',
  'admission_document',
  'student_document',
  'homework_attachment',
  'homework_submission',
  'report_card',
  'certificate',
  'notice_attachment',
  'event_cover',
]);

export const mediaSignUploadSchema = z.object({
  purpose: mediaPurposeEnum,
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(3).max(120),
  bytes: z.number().int().positive().max(10 * 1024 * 1024),
  ownerType: z.string().trim().max(64).optional(),
  ownerId: uuidSchema.optional(),
  documentType: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Document type must be lowercase alphanumeric/underscore')
    .optional(),
  draftId: uuidSchema.optional(),
  draftToken: z.string().trim().min(10).max(500).optional(),
  applicationNumber: z.string().trim().min(4).max(64).optional(),
  trackingToken: z.string().trim().min(8).max(256).optional(),
  academicSessionId: uuidSchema.optional(),
});

export const mediaFinalizeSchema = z.object({
  assetId: uuidSchema,
  publicId: z.string().trim().min(1).max(300),
  resourceType: z.enum(['image', 'raw', 'video']),
  format: z.string().trim().max(32).optional().default(''),
  bytes: z.number().int().positive(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  secureUrl: z.string().url().max(700),
  cloudinaryAssetId: z.string().trim().max(128).optional(),
  providerVersion: z.union([z.string(), z.number()]).optional(),
  uploadToken: z.string().trim().min(16).max(512).optional(),
});

export const guardianInviteSchema = z.object({
  studentId: uuidSchema,
  guardianId: uuidSchema.optional(),
  fullName: z.string().trim().min(2).max(150).optional(),
  email: z.string().trim().email().max(255).optional(),
  phone: z.string().trim().min(8).max(24).optional(),
  relationship: z.enum(['father', 'mother', 'legal_guardian', 'sibling', 'grandparent', 'other']),
  accessScope: z.enum(['full', 'academics_only', 'fees_only']).default('full'),
  isPrimary: z.boolean().default(false),
  initialPassword: z.string().trim().min(8).max(200).optional(),
}).refine((val) => Boolean(val.guardianId || (val.fullName && val.phone)), {
  message: 'Either select an existing guardian or provide parent full name and mobile number.',
  path: ['fullName'],
});

export const promotionDecisionEnum = z.enum([
  'promote',
  'retain',
  'change_section',
  'change_stream',
  'graduate',
  'transfer',
  'withdraw',
  'review_later',
  'readmission',
]);

export const promotionItemInputSchema = z.object({
  sourceEnrollmentId: uuidSchema,
  decision: promotionDecisionEnum,
  targetOfferingId: uuidSchema.optional().nullable(),
  targetSectionId: uuidSchema.optional().nullable(),
  reason: z.string().trim().max(500).optional(),
});

export const promotionPreviewSchema = z.object({
  sourceSessionId: uuidSchema,
  targetSessionId: uuidSchema,
  items: z.array(promotionItemInputSchema).min(1).max(2000),
});

export const promotionExecuteSchema = z.object({
  batchId: uuidSchema.optional(),
  sourceSessionId: uuidSchema,
  targetSessionId: uuidSchema,
  expectedPreviewHash: z.string().min(16).max(128).optional(),
  items: z.array(promotionItemInputSchema).min(1).max(2000),
});

export const enrollmentLifecycleActionSchema = z.object({
  action: z.enum(['section_transfer', 'stream_change', 'graduate', 'withdraw', 'transfer', 'readmission']),
  studentId: uuidSchema,
  enrollmentId: uuidSchema.optional(),
  academicSessionId: uuidSchema.optional(),
  targetOfferingId: uuidSchema.optional(),
  targetSectionId: uuidSchema.optional(),
  rollNumber: z.string().trim().max(32).optional().nullable(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().min(3).max(500),
});

export const feeAllocationInputSchema = z.object({
  studentFeeId: uuidSchema,
  amountPaise: positivePaiseSchema,
});

export const cashPaymentCreateSchema = z.object({
  studentId: uuidSchema,
  allocations: z.array(feeAllocationInputSchema).min(1).max(50),
  collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  remarks: z.string().trim().max(500).optional(),
});

export const upiOrderCreateSchema = z.object({
  studentId: uuidSchema,
  allocations: z.array(feeAllocationInputSchema).min(1).max(50),
});

export const upiPaymentVerifySchema = z.object({
  intentId: uuidSchema,
  razorpayOrderId: z.string().trim().min(5).max(128),
  razorpayPaymentId: z.string().trim().min(5).max(128),
  razorpaySignature: z.string().trim().min(16).max(256),
});

export const upiStatusRefreshSchema = z
  .object({
    intentId: uuidSchema.optional(),
    paymentId: uuidSchema.optional(),
    refundId: uuidSchema.optional(),
    razorpayOrderId: z.string().trim().min(5).max(128).optional(),
    razorpayPaymentId: z.string().trim().min(5).max(128).optional(),
  })
  .refine(
    (val) =>
      Boolean(
        val.intentId ||
          val.paymentId ||
          val.refundId ||
          val.razorpayOrderId ||
          val.razorpayPaymentId
      ),
    {
      message: 'At least one payment, intent, refund, or Razorpay reference is required.',
    }
  );

export const refundCreateSchema = z.object({
  paymentId: uuidSchema,
  amountPaise: positivePaiseSchema,
  reason: z.string().trim().min(5).max(500),
});

export const timetableSlotInputSchema = z.object({
  academicSessionId: uuidSchema,
  sectionId: uuidSchema,
  periodId: uuidSchema,
  dayOfWeek: z.number().int().min(1).max(7),
  subjectId: uuidSchema.optional().nullable(),
  teacherId: uuidSchema.optional().nullable(),
  roomLabel: z.string().trim().max(64).optional(),
});

export const homeworkCreateSchema = z.object({
  academicSessionId: uuidSchema,
  sectionId: uuidSchema,
  subjectId: uuidSchema,
  title: z.string().trim().min(3).max(255),
  instructions: z.string().trim().min(5).max(5000),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  attachmentAssetId: uuidSchema.optional().nullable(),
  status: z.enum(['draft', 'published', 'archived']).default('published'),
});

export const certificateRequestSchema = z.object({
  studentId: uuidSchema,
  enrollmentId: uuidSchema,
  certificateType: z.enum(['transfer', 'bonafide', 'character', 'fee_clearance', 'study']),
  remarks: z.string().trim().max(500).optional(),
});
