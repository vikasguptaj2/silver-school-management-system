import { NextRequest } from 'next/server';
import { upiPaymentVerifySchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { verifyUpiCheckoutAndPost } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = upiPaymentVerifySchema.parse(await req.json().catch(() => null));
    const verified = await verifyUpiCheckoutAndPost({ actor, ...body, requestId });
    return jsonOk(verified, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.payments.upi.verify' });
  }
}
