import { NextRequest } from 'next/server';
import { dbQuery, hasConfiguredSslCa } from '@/server/db/pool';
import {
  getRazorpayKeyEnvironment,
  getServerEnv,
  isCloudinaryConfigured,
  isLocalIsolatedDatabaseUrl,
  isOnlinePaymentActivated,
  isRazorpayConfigured,
  isRazorpayWebhookConfigured,
  isSupabaseAuthConfigured,
} from '@/server/config/env';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

function resolveSafeDatabaseIdentity(databaseUrl?: string): string {
  if (!databaseUrl) {
    return 'unknown';
  }
  if (isLocalIsolatedDatabaseUrl(databaseUrl)) {
    return 'local';
  }
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    const directMatch = host.match(/^db\.([a-z0-9-]+)\.supabase\.co$/i);
    if (directMatch?.[1]) {
      return `supabase:${directMatch[1].toLowerCase()}`;
    }
    const user = decodeURIComponent(parsed.username || '');
    const poolerMatch = user.match(/^postgres\.([a-z0-9-]+)$/i);
    if (host.includes('pooler.supabase.com') && poolerMatch?.[1]) {
      return `supabase:${poolerMatch[1].toLowerCase()}`;
    }
    return 'remote-custom';
  } catch {
    return 'unknown';
  }
}

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const [, schoolRes] = await Promise.all([
      dbQuery('SELECT 1 AS ok'),
      dbQuery<{ code: string }>(
        `SELECT code FROM public.schools WHERE status = 'active' ORDER BY created_at ASC LIMIT 1`
      ).catch(() => ({ rows: [] as { code: string }[] })),
    ]);
    const env = getServerEnv();
    const isLocalDb = isLocalIsolatedDatabaseUrl(env.DATABASE_URL);
    return jsonOk(
      {
        status: 'healthy',
        database: 'connected',
        databaseIdentity: resolveSafeDatabaseIdentity(env.DATABASE_URL),
        schoolCode: schoolRes.rows[0]?.code ?? null,
        databaseTls: {
          mode: isLocalDb ? 'local' : env.DATABASE_SSL_MODE || 'verify-ca',
          caConfigured: hasConfiguredSslCa(env.DATABASE_SSL_CA),
          verified: isLocalDb || env.DATABASE_SSL_MODE !== 'disable',
        },
        appEnv: env.APP_ENV,
        integrations: {
          supabaseAuth: isSupabaseAuthConfigured(),
          cloudinary: isCloudinaryConfigured(),
          cloudinaryFolderMode: env.CLOUDINARY_FOLDER_MODE,
          razorpayConfigured: isRazorpayConfigured(),
          razorpayMode: getRazorpayKeyEnvironment(),
          razorpayWebhookConfigured: isRazorpayWebhookConfigured(),
          onlinePaymentActivated: isOnlinePaymentActivated(),
        },
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'health.check' });
  }
}
