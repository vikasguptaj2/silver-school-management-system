import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getMonthlyFeesMatrix } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const matrix = await getMonthlyFeesMatrix({
      actor,
      academicSessionId: sp.get('academicSessionId') || undefined,
      classId: sp.get('classId') || undefined,
      classOfferingId: sp.get('classOfferingId') || undefined,
      search: sp.get('search') || undefined,
      page: Number(sp.get('page') || 1),
      limit: Number(sp.get('limit') || 50),
    });
    return jsonOk(matrix.items, requestId, {
      extra: { meta: matrix.meta, pagination: matrix.meta },
    });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.matrix' });
  }
}
