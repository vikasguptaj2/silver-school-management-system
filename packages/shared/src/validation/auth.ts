import { z } from 'zod';
import { VALID_ROLES } from '../constants/roles';

export const loginSchema = z.object({
  email: z.string().min(1, 'Please enter your Login ID, Employee ID, Admission No, or Email').trim(),
  password: z.string().min(1, 'Password is required'),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const setPasswordSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters long'),
});

export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters long'),
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const createUserSchema = z.object({
  email: z.string().email('Please enter a valid email address').toLowerCase().trim(),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
  role: z.enum(VALID_ROLES),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
