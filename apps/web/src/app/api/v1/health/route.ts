import { NextRequest } from 'next/server';
import { dbQuery } from '@/server/db/pool';
import {
  getServerEnv,
  isCloudinaryConfigured,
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
    return jsonOk(
      {
        status: 'healthy',
        database: 'connected',
        appEnv: env.APP_ENV,
        integrations: {
          supabaseAuth: isSupabaseAuthConfigured(),
          cloudinary: isCloudinaryConfigured(),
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
