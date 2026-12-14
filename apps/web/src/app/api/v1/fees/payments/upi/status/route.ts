import { NextRequest } from 'next/server';
import { upiStatusRefreshSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { refreshUpiPaymentStatus } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = upiStatusRefreshSchema.parse(await req.json().catch(() => null));
    const result = await refreshUpiPaymentStatus({
      actor,
      ...body,
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.payments.upi.status_refresh' });
  }
}
