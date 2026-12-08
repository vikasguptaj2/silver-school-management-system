import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows } from '@/server/db/pool';
import { getPromotionCohort } from '@/server/modules/promotion/promotion.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const sourceSessionId = sp.get('sourceSessionId') || '';
    if (!sourceSessionId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'sourceSessionId query parameter is required.',
        httpStatus: 400,
      });
    }

    const result = await getPromotionCohort(actor, {
      sourceSessionId,
      targetSessionId: sp.get('targetSessionId') || undefined,
      classOfferingId: sp.get('classOfferingId') || undefined,
      sectionId: sp.get('sectionId') || undefined,
      search: sp.get('search') || undefined,
      statusFilter: sp.get('status') || undefined,
      page: Number(sp.get('page') || 1),
      limit: Number(sp.get('limit') || 50),
    });

    return jsonOk(camelizeRows(result.items as Record<string, unknown>[]), requestId, {
      extra: {
        meta: result.meta,
        pagination: result.meta,
        readiness: result.readiness,
      },
    });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'promotions.cohort' });
  }
}
