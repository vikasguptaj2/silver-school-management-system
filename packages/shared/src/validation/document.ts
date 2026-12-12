import { z } from 'zod';
import { uuidSchema } from './common';

export const STANDARD_DOCUMENT_TYPES = [
  'birth_certificate',
  'student_photo',
  'previous_marksheet',
  'transfer_certificate',
  'aadhaar_card',
  'report_card',
  'certificate',
  'student_document',
  'supporting_document',
  'other',
] as const;

export const documentTypeKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Document type key must be lowercase alphanumeric/underscore');

export const documentVerificationStatusSchema = z.enum([
  'pending',
  'verified',
  'rejected',
  'correction_requested',
]);

export const admissionDraftCreateSchema = z.object({
  schoolCode: z.string().trim().min(2).max(32).optional(),
  academicSessionId: uuidSchema.optional(),
  academicSession: z.string().trim().min(4).max(32).optional(),
  applyingForClass: z.string().trim().max(64).optional(),
});

export const admissionDraftPatchSchema = z.object({
  currentStep: z.number().int().min(1).max(6).optional(),
  academicSessionId: uuidSchema.optional(),
  academicSession: z.string().trim().min(4).max(32).optional(),
  formSnapshot: z.record(z.unknown()).optional(),
});

export const admissionDocAttachmentInputSchema = z.object({
  mediaAssetId: uuidSchema,
  documentType: documentTypeKeySchema,
  uploadToken: z.string().trim().min(10).max(500),
});

export const admissionDocReviewSchema = z.object({
  status: z.enum(['pending', 'verified', 'rejected', 'correction_requested']),
  remarks: z.string().trim().max(1000).optional(),
});

export const documentRequirementUpdateItemSchema = z.object({
  documentType: documentTypeKeySchema,
  displayLabel: z.string().trim().min(2).max(150),
  description: z.string().trim().max(500).nullable().optional(),
  isRequired: z.boolean(),
  isActive: z.boolean(),
  maxBytes: z.number().int().min(102400).max(10485760).optional(),
  displayOrder: z.number().int().min(0).max(1000).optional(),
});

export const documentRequirementsBulkUpdateSchema = z.object({
  scope: z.enum(['admission', 'student_vault']).default('admission'),
  requirements: z.array(documentRequirementUpdateItemSchema).min(1).max(30),
});

export const admissionCorrectionUploadSchema = z.object({
  applicationNumber: z.string().trim().min(4).max(64),
  trackingToken: z.string().trim().min(8).max(256),
  documents: z.array(admissionDocAttachmentInputSchema).min(1).max(15),
  applicantRemarks: z.string().trim().max(500).optional(),
});

export const studentVaultAttachSchema = z.object({
  mediaAssetId: uuidSchema,
  documentType: documentTypeKeySchema,
  title: z.string().trim().min(2).max(160),
  academicSessionId: uuidSchema.optional().nullable(),
  isVisibleToStudent: z.boolean().default(true),
  isVisibleToGuardian: z.boolean().default(true),
});
