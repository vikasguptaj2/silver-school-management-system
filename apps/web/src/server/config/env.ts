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
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).optional(),
  DATABASE_SSL_CA: z.string().optional(),
  DATABASE_SSL_MODE: z.enum(['disable', 'require', 'verify-ca', 'verify-full']).optional(),
  AUTH_COOKIE_SECRET: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),
  NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  CLOUDINARY_UPLOAD_FOLDER: z.string().default('sms-dev'),
  CLOUDINARY_FOLDER_MODE: z.enum(['dynamic', 'fixed', 'auto']).default('dynamic'),
  ADMISSION_DRAFT_TTL_DAYS: z.coerce.number().int().min(1).max(60).default(7),
  DOCUMENT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),
  ORPHAN_ASSET_GRACE_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  NEXT_PUBLIC_RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_PREVIOUS_WEBHOOK_SECRET: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  ENABLE_ONLINE_PAYMENT: z.string().optional(),
  ENABLE_MEDIA_ORPHAN_CLEANUP: z.string().optional(),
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

  if (parsed.APP_ENV === 'production' && (parsed.DEMO_MODE === 'true' || parsed.NEXT_PUBLIC_DEMO_MODE === 'true')) {
    throw new Error('SECURITY VIOLATION: DEMO_MODE must not be enabled when APP_ENV=production');
  }

  const rzpKey = parsed.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  if (parsed.APP_ENV !== 'production' && rzpKey && rzpKey.startsWith('rzp_live_')) {
    throw new Error('SECURITY VIOLATION: Live Razorpay keys (rzp_live_*) are forbidden outside production');
  }

  if (parsed.APP_ENV === 'production' && parsed.ENABLE_ONLINE_PAYMENT === 'true') {
    if (isPlaceholder(rzpKey) || !rzpKey!.startsWith('rzp_live_')) {
      throw new Error(
        'SECURITY VIOLATION: APP_ENV=production with ENABLE_ONLINE_PAYMENT=true requires a live NEXT_PUBLIC_RAZORPAY_KEY_ID (rzp_live_*)'
      );
    }
    if (isPlaceholder(parsed.RAZORPAY_KEY_SECRET)) {
      throw new Error('SECURITY VIOLATION: RAZORPAY_KEY_SECRET is required to enable online payment in production');
    }
    if (isPlaceholder(parsed.RAZORPAY_WEBHOOK_SECRET)) {
      throw new Error('SECURITY VIOLATION: RAZORPAY_WEBHOOK_SECRET is required to enable online payment in production');
    }
  }

  if (
    (parsed.APP_ENV === 'production' || parsed.APP_ENV === 'staging') &&
    (parsed.DATABASE_SSL_MODE === 'disable' || (parsed.DATABASE_URL && /sslmode=disable/i.test(parsed.DATABASE_URL))) &&
    !isLocalIsolatedDatabaseUrl(parsed.DATABASE_URL)
  ) {
    throw new Error('SECURITY VIOLATION: Disabling PostgreSQL TLS is forbidden for remote databases in staging/production');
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

export function isLocalIsolatedDatabaseUrl(databaseUrl?: string): boolean {
  if (!databaseUrl) return false;
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.supabase.co') || host.endsWith('.supabase.com')) {
      return false;
    }
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === 'postgres' ||
      host === 'db'
    );
  } catch {
    return false;
  }
}

export function isLocalPgAuthFallbackAllowed(): boolean {
  const e = getServerEnv();
  if (
    e.APP_ENV !== 'local' ||
    e.ALLOW_LOCAL_PG_AUTH_FALLBACK !== 'true' ||
    !isLocalIsolatedDatabaseUrl(e.DATABASE_URL)
  ) {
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
    'Supabase authentication is not configured. Hosted environments require Supabase Auth; local PostgreSQL auth fallback requires APP_ENV=local, ALLOW_LOCAL_PG_AUTH_FALLBACK=true, and an isolated local DATABASE_URL.'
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

export function getRazorpayKeyEnvironment(): 'test' | 'live' | null {
  const e = getServerEnv();
  if (isPlaceholder(e.NEXT_PUBLIC_RAZORPAY_KEY_ID)) return null;
  const key = e.NEXT_PUBLIC_RAZORPAY_KEY_ID!.trim();
  if (key.startsWith('rzp_live_')) return 'live';
  if (key.startsWith('rzp_test_')) return 'test';
  return null;
}

export function isRazorpayConfigured(): boolean {
  const e = getServerEnv();
  return (
    !isPlaceholder(e.NEXT_PUBLIC_RAZORPAY_KEY_ID) &&
    !isPlaceholder(e.RAZORPAY_KEY_SECRET) &&
    getRazorpayKeyEnvironment() !== null
  );
}

export function isRazorpayWebhookConfigured(): boolean {
  const e = getServerEnv();
  return !isPlaceholder(e.RAZORPAY_WEBHOOK_SECRET);
}

export function isOnlinePaymentActivated(): boolean {
  const e = getServerEnv();
  if (e.ENABLE_ONLINE_PAYMENT !== 'true' || !isRazorpayConfigured()) {
    return false;
  }
  const keyEnv = getRazorpayKeyEnvironment();
  if (!keyEnv) return false;
  if (e.APP_ENV === 'production') {
    if (keyEnv !== 'live' || e.DEMO_MODE === 'true' || e.NEXT_PUBLIC_DEMO_MODE === 'true' || !isRazorpayWebhookConfigured()) {
      return false;
    }
  } else if (keyEnv === 'live') {
    return false;
  }
  return true;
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
  if (e.APP_ENV !== 'local') {
    throw new Error('AUTH_COOKIE_SECRET (min 32 chars) is required in demo, staging, and production environments');
  }
  return 'dev-only-local-cookie-secret-do-not-use-in-production-32ch';
}
