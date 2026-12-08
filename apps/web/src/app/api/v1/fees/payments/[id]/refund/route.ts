import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ERROR_CODES, positivePaiseSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { refundOrReversePayment } from '@/server/modules/finance/finance.service';
import { DomainError, getIdempotencyKey, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const refundBodySchema = z.object({
  amountPaise: positivePaiseSchema,
  reason: z.string().trim().min(5).max(500),
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = refundBodySchema.parse(await req.json().catch(() => null));
    const idempotencyKey = getIdempotencyKey(req);
    if (!idempotencyKey) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Idempotency-Key header is required for refunds or payment reversals.',
        httpStatus: 400,
      });
    }
    const result = await refundOrReversePayment({
      actor,
      paymentId: id,
      ...body,
      idempotencyKey,
      requestId,
    });
    return jsonOk(result, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.payments.refund' });
  }
}
