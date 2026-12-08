import { NextRequest } from 'next/server';
import { promotionExecuteSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { executePromotionBatch } from '@/server/modules/promotion/promotion.service';
import { getIdempotencyKey, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = promotionExecuteSchema.parse(await req.json().catch(() => null));
    const idempotencyKey = getIdempotencyKey(req) || `promo-${body.sourceSessionId}-${body.targetSessionId}-${Date.now()}`;
    const result = await executePromotionBatch({
      actor,
      ...body,
      idempotencyKey,
      requestId,
    });
    return jsonOk(result, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'promotions.execute' });
  }
}
