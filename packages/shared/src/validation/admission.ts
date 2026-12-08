import { z } from 'zod';
import { SCHOOL_CLASSES, ACADEMIC_STREAMS } from '../constants/classes';
import { GENDERS, ADMISSION_STATUSES } from '../constants/statuses';

// Helper to normalize phone numbers (10 digits)
const phoneSchema = z.preprocess((val) => {
  if (typeof val !== 'string') return val;
  const digits = val.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}, z.string().regex(/^\d{10}$/, 'Please enter a valid 10-digit mobile number'));

// Helper to normalize dates
const dateStringSchema = z.preprocess((val) => {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const ddmmyyyy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(trimmed);
  if (ddmmyyyy) {
    const [, d, m, y] = ddmmyyyy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return trimmed;
}, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'));

const emptyToNull = (schema: z.ZodTypeAny) =>
  z.preprocess((val) => (val === '' || val === undefined ? null : val), schema.optional().nullable());

// Uploaded Document Schema
export const admissionDocumentSchema = z.object({
  documentType: z.string().min(1, 'Document type is required'),
  fileName: z.string().min(1, 'File name is required'),
  publicId: z.string().min(1, 'Cloudinary public ID is required'),
  secureUrl: z.string().url('Secure URL must be a valid URL'),
  resourceType: z.string().default('image'),
  format: z.string().optional().nullable(),
  size: z.number().optional().nullable(),
  uploadedAt: z.string().default(() => new Date().toISOString()),
});

export type AdmissionDocument = z.infer<typeof admissionDocumentSchema>;

export const publicAdmissionInquirySchema = z.object({
  // STEP 1: Student Details
  studentFirstName: z.string().min(2, 'Student first name is required (min 2 chars)').trim(),
  studentMiddleName: emptyToNull(z.string()),
  studentLastName: z.string().min(1, 'Student last name is required').trim(),
  dateOfBirth: dateStringSchema,
  gender: z.enum([GENDERS.MALE, GENDERS.FEMALE, GENDERS.OTHER]),
  applyingForClass: z.enum(SCHOOL_CLASSES),
  stream: emptyToNull(z.enum(ACADEMIC_STREAMS)),
  nationality: z.string().default('Indian'),
  bloodGroup: emptyToNull(z.string()),
  aadhaarNumber: emptyToNull(z.string().regex(/^\d{12}$/, 'Aadhaar number must be 12 digits')),
  academicSession: z.string().default('2026-27'),

  // STEP 2: Parent / Guardian Details
  parentName: z.string().min(2, 'Parent/Guardian full name is required').trim(),
  parentRelationship: z.string().min(2, 'Relationship to applicant is required').trim(),
  email: z.string().email('Valid email address is required').toLowerCase().trim(),
  phone: phoneSchema,
  alternatePhone: emptyToNull(phoneSchema),
  fatherName: emptyToNull(z.string()),
  motherName: emptyToNull(z.string()),
  guardianOccupation: emptyToNull(z.string()),
  emergencyContact: emptyToNull(phoneSchema),

  // STEP 3: Residential Address
  addressLine1: z.string().min(5, 'Address line 1 is required (min 5 chars)').trim(),
  addressLine2: emptyToNull(z.string()),
  city: z.string().min(2, 'City is required').trim(),
  state: z.string().min(2, 'State is required').trim(),
  pincode: z.string().regex(/^\d{6}$/, 'PIN code must be exactly 6 digits'),

  // STEP 4: Academic / Previous School Details
  previousSchool: emptyToNull(z.string()),
  previousClass: emptyToNull(z.string()),
  previousClassMarks: emptyToNull(z.string()),
  previousBoard: emptyToNull(z.string()),
  transferCertificateNumber: emptyToNull(z.string()),
  notes: emptyToNull(z.string().max(1000)),

  // STEP 5: Documents
  documents: z.array(admissionDocumentSchema).default([]),
});

export type PublicAdmissionInquiryInput = z.infer<typeof publicAdmissionInquirySchema>;

export const updateAdmissionStatusSchema = z.object({
  status: z.enum([
    ADMISSION_STATUSES.PENDING,
    ADMISSION_STATUSES.UNDER_REVIEW,
    ADMISSION_STATUSES.APPROVED,
    ADMISSION_STATUSES.REJECTED,
    ADMISSION_STATUSES.WAITLISTED,
  ]),
  adminRemarks: emptyToNull(z.string().max(1000)),
}).refine(
  (data) => {
    if (data.status === ADMISSION_STATUSES.REJECTED && (!data.adminRemarks || data.adminRemarks.trim().length < 3)) {
      return false;
    }
    return true;
  },
  {
    message: 'Rejection reason is mandatory when rejecting an application (min 3 characters)',
    path: ['adminRemarks'],
  }
);

export type UpdateAdmissionStatusInput = z.infer<typeof updateAdmissionStatusSchema>;
