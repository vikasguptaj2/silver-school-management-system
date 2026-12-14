import { NextRequest } from 'next/server';
import { verifyCronSecretRequest } from '@/server/auth/cron';
import { reconcileStaleUpiPaymentsJob } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    verifyCronSecretRequest(req);
    const result = await reconcileStaleUpiPaymentsJob();
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'cron.reconcile_payments' });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
