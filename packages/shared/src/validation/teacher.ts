import { z } from 'zod';
import { GENDERS, TEACHER_STATUSES } from '../constants/statuses';

// Helper to normalize phone numbers (10 digits)
const phoneSchema = z.preprocess((val) => {
  if (typeof val !== 'string') return val;
  const digits = val.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}, z.string().regex(/^\d{10}$/, 'Please enter a valid 10-digit mobile number'));

// Helper to normalize dates (supports YYYY-MM-DD or DD/MM/YYYY)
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

export const createTeacherSchema = z.preprocess((val: any) => {
  if (val && typeof val === 'object') {
    const specialization = val.specialization || val.subjectSpecialization || 'General';
    return { ...val, specialization };
  }
  return val;
}, z.object({
  email: z.string().email('Please enter a valid email address').toLowerCase().trim(),
  password: emptyToNull(z.string().min(8, 'Password must be at least 8 characters')),

  employeeCode: z.string().min(2, 'Employee code is required (min 2 chars)').trim().toUpperCase(),
  firstName: z.string().min(2, 'First name is required (min 2 chars)').trim(),
  middleName: emptyToNull(z.string()),
  lastName: z.string().min(1, 'Last name is required').trim(),
  dateOfBirth: dateStringSchema.optional().default('1990-01-01'),
  gender: z.enum([GENDERS.MALE, GENDERS.FEMALE, GENDERS.OTHER]).optional().default(GENDERS.FEMALE),
  phone: phoneSchema,
  alternatePhone: emptyToNull(phoneSchema),

  qualification: z.string().min(2, 'Qualification is required (e.g. M.Sc., B.Ed.)').trim(),
  specialization: z.string().min(2, 'Subject specialization is required (e.g. Mathematics)').trim(),
  experienceYears: z.coerce.number().min(0).default(0),
  joiningDate: dateStringSchema.optional().default(() => new Date().toISOString().split('T')[0]),

  addressLine1: z.string().min(3, 'Address is required').default('School Faculty Campus'),
  addressLine2: emptyToNull(z.string()),
  city: z.string().min(2, 'City is required').default('Jaipur'),
  state: z.string().min(2, 'State is required').default('Rajasthan'),
  pincode: z.string().regex(/^\d{6}$/, 'PIN code must be 6 digits').default('302001'),

  profilePhotoPublicId: emptyToNull(z.string()),
  profilePhotoUrl: emptyToNull(z.string().url()),
}));

export type CreateTeacherInput = z.infer<typeof createTeacherSchema>;

export const updateTeacherSchema = z.preprocess((val: any) => {
  if (val && typeof val === 'object') {
    const specialization = val.specialization || val.subjectSpecialization;
    return specialization ? { ...val, specialization } : val;
  }
  return val;
}, z.object({
  email: z.string().email().toLowerCase().trim().optional(),
  password: emptyToNull(z.string().min(8)),
  firstName: z.string().min(2).trim().optional(),
  middleName: emptyToNull(z.string()),
  lastName: z.string().min(1).trim().optional(),
  dateOfBirth: dateStringSchema.optional(),
  gender: z.enum([GENDERS.MALE, GENDERS.FEMALE, GENDERS.OTHER]).optional(),
  phone: phoneSchema.optional(),
  alternatePhone: emptyToNull(phoneSchema),
  qualification: z.string().min(2).trim().optional(),
  specialization: z.string().min(2).trim().optional(),
  experienceYears: z.coerce.number().min(0).optional(),
  joiningDate: dateStringSchema.optional(),
  addressLine1: z.string().min(3).trim().optional(),
  addressLine2: emptyToNull(z.string()),
  city: z.string().min(2).trim().optional(),
  state: z.string().min(2).trim().optional(),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  status: z.enum([
    TEACHER_STATUSES.ACTIVE,
    TEACHER_STATUSES.INACTIVE,
    TEACHER_STATUSES.ON_LEAVE,
    TEACHER_STATUSES.RESIGNED,
    TEACHER_STATUSES.RETIRED,
  ]).optional(),
  profilePhotoPublicId: emptyToNull(z.string()),
  profilePhotoUrl: emptyToNull(z.string().url()),
}));

export type UpdateTeacherInput = z.infer<typeof updateTeacherSchema>;

export const teacherQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(200).optional().default(20),
  search: z.string().optional(),
  status: z.enum([
    TEACHER_STATUSES.ACTIVE,
    TEACHER_STATUSES.INACTIVE,
    TEACHER_STATUSES.ON_LEAVE,
    TEACHER_STATUSES.RESIGNED,
    TEACHER_STATUSES.RETIRED,
  ]).optional(),
});

export type TeacherQueryInput = z.infer<typeof teacherQuerySchema>;
