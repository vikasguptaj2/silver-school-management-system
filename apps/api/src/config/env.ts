import { z } from 'zod';
import * as dotenv from 'dotenv';
import path from 'path';

// Load .env from workspace root or current directory
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters long for production security'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  CLOUDINARY_CLOUD_NAME: z.string().optional().default(''),
  CLOUDINARY_API_KEY: z.string().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().optional().default(''),
}).refine(
  (data) => {
    if (data.NODE_ENV === 'production' && data.CORS_ORIGIN.includes('*')) {
      return false;
    }
    return true;
  },
  {
    message: 'CORS_ORIGIN cannot be wildcard (*) in production environment',
    path: ['CORS_ORIGIN'],
  }
);

const parseEnv = () => {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error('❌ Environment configuration error:');
    console.error(result.error.flatten().fieldErrors);
    throw new Error('Invalid environment variables. Check your .env file.');
  }
  return result.data;
};

export const env = parseEnv();
