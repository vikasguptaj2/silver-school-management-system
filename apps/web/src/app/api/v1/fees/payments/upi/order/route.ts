import { NextRequest } from 'next/server';
import { ERROR_CODES, upiOrderCreateSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { isOnlinePaymentActivated } from '@/server/config/env';
import { createUpiPaymentOrder } from '@/server/modules/finance/finance.service';
import { DomainError, getIdempotencyKey, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    if (!isOnlinePaymentActivated()) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Online UPI payment activation is temporarily deferred. Please pay fees via Cash at the school counter.',
        httpStatus: 503,
      });
    }
    const body = upiOrderCreateSchema.parse(await req.json().catch(() => null));
    const idempotencyKey = getIdempotencyKey(req);
    if (!idempotencyKey) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Idempotency-Key header is required to create a UPI payment order.',
        httpStatus: 400,
      });
    }
    const order = await createUpiPaymentOrder({
      actor,
      ...body,
      idempotencyKey,
      requestId,
    });
    return jsonOk(order, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.payments.upi.order' });
  }
}
