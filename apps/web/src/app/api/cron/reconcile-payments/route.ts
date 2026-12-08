import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getServerEnv } from '@/server/config/env';
import { reconcileStaleUpiPaymentsJob } from '@/server/modules/finance/finance.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

function verifyCronSecret(req: NextRequest): void {
  const env = getServerEnv();
  const authHeader = req.headers.get('authorization');
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Unauthorized scheduler call.',
      httpStatus: 401,
    });
  }
}

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    verifyCronSecret(req);
    const result = await reconcileStaleUpiPaymentsJob();
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'cron.reconcile_payments' });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
