import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getServerEnv } from '@/server/config/env';
import { processDueOutboxBatch } from '@/server/modules/operations/ops.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const env = getServerEnv();
    const authHeader = req.headers.get('authorization');
    if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Unauthorized scheduler call.',
        httpStatus: 401,
      });
    }
    const result = await processDueOutboxBatch(25);
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'cron.outbox' });
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
