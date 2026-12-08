import { z } from 'zod';
import { GENDERS, STUDENT_STATUSES } from '../constants/statuses';

// Helper to normalize phone numbers (10 digits)
const phoneSchema = z.preprocess((val) => {
  if (typeof val !== 'string' || !val.trim()) return null;
  const digits = val.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.length === 10 ? digits : digits;
}, z.string().optional().nullable());

// Helper to normalize dates (supports YYYY-MM-DD or DD/MM/YYYY)
const dateStringSchema = z.preprocess((val) => {
  if (typeof val !== 'string' || !val.trim()) return new Date().toISOString().split('T')[0];
  const trimmed = val.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const ddmmyyyy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(trimmed);
  if (ddmmyyyy) {
    const [, d, m, y] = ddmmyyyy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return trimmed;
}, z.string());

const emptyToNull = (schema: z.ZodTypeAny) =>
  z.preprocess((val) => (val === '' || val === undefined ? null : val), schema.optional().nullable());

export const createStudentSchema = z.object({
  // Account info (optional user account linking)
  email: emptyToNull(z.string().email('Invalid email address').toLowerCase().trim()),
  password: emptyToNull(z.string().min(6, 'Password must be at least 6 characters')),

  // Personal Info
  admissionNumber: z.string().min(1, 'Admission number is required').trim().toUpperCase(),
  rollNumber: emptyToNull(z.string()),
  firstName: z.string().min(2, 'First name is required').trim(),
  middleName: emptyToNull(z.string()),
  lastName: z.string().min(1, 'Last name is required').trim(),
  dateOfBirth: dateStringSchema.optional().default('2012-05-15'),
  gender: z.enum([GENDERS.MALE, GENDERS.FEMALE, GENDERS.OTHER]).optional().default(GENDERS.MALE),
  bloodGroup: emptyToNull(z.string()),
  category: emptyToNull(z.string()), // Gen, OBC, SC, ST

  // Academic Assignment
  academicSessionId: emptyToNull(z.string()),
  classId: z.string().min(1, 'Class selection is required'),
  stream: emptyToNull(z.string()),
  admissionDate: dateStringSchema.optional().default(() => new Date().toISOString().split('T')[0]),

  // Contact & Address
  contactPhone: phoneSchema,
  addressLine1: z.string().min(2, 'Address is required').default('Village Usasa, Rasra Road'),
  addressLine2: emptyToNull(z.string()),
  city: z.string().min(2, 'City is required').default('Ballia'),
  state: z.string().min(2, 'State is required').default('Uttar Pradesh'),
  pincode: z.string().default('277124'),

  // Guardian Information
  fatherName: z.string().min(2, 'Father name is required').default('Father Name'),
  fatherOccupation: emptyToNull(z.string()),
  fatherPhone: phoneSchema,
  motherName: z.string().min(2, 'Mother name is required').default('Mother Name'),
  motherOccupation: emptyToNull(z.string()),
  motherPhone: phoneSchema,
  guardianName: emptyToNull(z.string()),
  guardianRelationship: emptyToNull(z.string()),
  guardianPhone: phoneSchema,
  emergencyContact: phoneSchema,

  // Media
  profilePhotoPublicId: emptyToNull(z.string()),
  profilePhotoUrl: emptyToNull(z.string()),

  // Status
  status: z.enum([
    STUDENT_STATUSES.ACTIVE,
    STUDENT_STATUSES.INACTIVE,
    STUDENT_STATUSES.GRADUATED,
    STUDENT_STATUSES.TRANSFERRED,
    STUDENT_STATUSES.SUSPENDED,
  ]).default(STUDENT_STATUSES.ACTIVE),
});

export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const updateStudentSchema = createStudentSchema.partial().omit({
  admissionNumber: true,
});

export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;

export const studentQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(200).optional().default(20),
  search: z.string().optional(),
  classId: emptyToNull(z.string()),
  academicSessionId: emptyToNull(z.string()),
  status: z.enum([
    STUDENT_STATUSES.ACTIVE,
    STUDENT_STATUSES.INACTIVE,
    STUDENT_STATUSES.GRADUATED,
    STUDENT_STATUSES.TRANSFERRED,
    STUDENT_STATUSES.SUSPENDED,
  ]).optional(),
});

export type StudentQueryInput = z.infer<typeof studentQuerySchema>;
