import { NextRequest } from 'next/server';
import { cashPaymentCreateSchema, ERROR_CODES } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { collectCashPayment } from '@/server/modules/finance/finance.service';
import { DomainError, getIdempotencyKey, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = cashPaymentCreateSchema.parse(await req.json().catch(() => null));
    const idempotencyKey = getIdempotencyKey(req);
    if (!idempotencyKey) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Idempotency-Key header is required for cash collection.',
        httpStatus: 400,
      });
    }
    const result = await collectCashPayment({
      actor,
      ...body,
      idempotencyKey,
      requestId,
    });
    return jsonOk(result, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.payments.cash' });
  }
}
