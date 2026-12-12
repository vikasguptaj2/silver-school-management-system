import { NextRequest } from 'next/server';
import { dbQuery, hasConfiguredSslCa } from '@/server/db/pool';
import {
  getServerEnv,
  isCloudinaryConfigured,
  isLocalIsolatedDatabaseUrl,
  isOnlinePaymentActivated,
  isRazorpayConfigured,
  isSupabaseAuthConfigured,
} from '@/server/config/env';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    await dbQuery('SELECT 1 AS ok');
    const env = getServerEnv();
    const isLocalDb = isLocalIsolatedDatabaseUrl(env.DATABASE_URL);
    return jsonOk(
      {
        status: 'healthy',
        database: 'connected',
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
          onlinePaymentActivated: isOnlinePaymentActivated(),
        },
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'health.check' });
  }
}
