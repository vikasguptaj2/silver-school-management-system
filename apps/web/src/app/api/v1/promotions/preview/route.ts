import { NextRequest } from 'next/server';
import { promotionPreviewSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { previewPromotionBatch } from '@/server/modules/promotion/promotion.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = promotionPreviewSchema.parse(await req.json().catch(() => null));
    const preview = await previewPromotionBatch({ actor, ...body });
    return jsonOk(preview, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'promotions.preview' });
  }
}
