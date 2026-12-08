import { z } from 'zod';

export class AuthConfigurationError extends Error {
  readonly code = 'PROVIDER_UNAVAILABLE';
  readonly httpStatus = 503;
  readonly retryable = true;

  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigurationError';
  }
}

const envSchema = z.object({
  APP_ENV: z.enum(['local', 'staging', 'demo', 'production']).default('local'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DEMO_MODE: z.string().optional(),
  NEXT_PUBLIC_DEMO_MODE: z.string().optional(),
  NEXT_PUBLIC_APP_URL: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().optional(),
  AUTH_COOKIE_SECRET: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),
  NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  CLOUDINARY_UPLOAD_FOLDER: z.string().default('sms-dev'),
  NEXT_PUBLIC_RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_PREVIOUS_WEBHOOK_SECRET: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  ALLOW_LOCAL_PG_AUTH_FALLBACK: z.string().optional(),
});

export type ServerEnv = z.infer<typeof envSchema>;

let cachedEnv: ServerEnv | null = null;

function isPlaceholder(val?: string): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return (
    trimmed.includes('replace_with_') ||
    trimmed.includes('your_cloud_name') ||
    trimmed.includes('your_api_key') ||
    trimmed.includes('your_api_secret')
  );
}

export function getServerEnv(): ServerEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.parse(process.env);

  if (parsed.APP_ENV === 'production' && parsed.DEMO_MODE === 'true') {
    throw new Error('SECURITY VIOLATION: DEMO_MODE must not be enabled when APP_ENV=production');
  }

  const rzpKey = parsed.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  if (parsed.APP_ENV !== 'production' && rzpKey && rzpKey.startsWith('rzp_live_')) {
    throw new Error('SECURITY VIOLATION: Live Razorpay keys (rzp_live_*) are forbidden outside production');
  }

  cachedEnv = parsed;
  return cachedEnv;
}

export function isSupabaseAuthConfigured(): boolean {
  const e = getServerEnv();
  return (
    !isPlaceholder(e.NEXT_PUBLIC_SUPABASE_URL) &&
    !isPlaceholder(e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) &&
    !isPlaceholder(e.SUPABASE_SECRET_KEY)
  );
}

export function isLocalPgAuthFallbackAllowed(): boolean {
  const e = getServerEnv();
  if (e.APP_ENV !== 'local' || e.ALLOW_LOCAL_PG_AUTH_FALLBACK === 'false') {
    return false;
  }
  return !isSupabaseAuthConfigured();
}

export function assertAuthRuntimeConfigured(): 'supabase' | 'local_pg_fallback' {
  if (isSupabaseAuthConfigured()) {
    return 'supabase';
  }
  if (isLocalPgAuthFallbackAllowed()) {
    return 'local_pg_fallback';
  }
  throw new AuthConfigurationError(
    'Supabase authentication is required in hosted environments and is not configured.'
  );
}

export function isCloudinaryConfigured(): boolean {
  const e = getServerEnv();
  return (
    !isPlaceholder(e.CLOUDINARY_CLOUD_NAME) &&
    !isPlaceholder(e.CLOUDINARY_API_KEY) &&
    !isPlaceholder(e.CLOUDINARY_API_SECRET)
  );
}

export function isRazorpayConfigured(): boolean {
  const e = getServerEnv();
  return (
    !isPlaceholder(e.NEXT_PUBLIC_RAZORPAY_KEY_ID) &&
    !isPlaceholder(e.RAZORPAY_KEY_SECRET)
  );
}

export function isDemoModeEnabled(): boolean {
  const e = getServerEnv();
  return e.APP_ENV !== 'production' && e.DEMO_MODE === 'true';
}

export function resetServerEnvCacheForTests(): void {
  cachedEnv = null;
}

export function getCookieSecret(): string {
  const e = getServerEnv();
  if (!isPlaceholder(e.AUTH_COOKIE_SECRET) && (e.AUTH_COOKIE_SECRET?.length ?? 0) >= 32) {
    return e.AUTH_COOKIE_SECRET!;
  }
  if (e.APP_ENV === 'production' || e.APP_ENV === 'staging') {
    throw new Error('AUTH_COOKIE_SECRET (min 32 chars) is required in staging and production');
  }
  return 'dev-only-local-cookie-secret-do-not-use-in-production-32ch';
}
