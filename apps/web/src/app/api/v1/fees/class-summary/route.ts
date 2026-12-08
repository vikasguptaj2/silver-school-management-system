import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getClassCollectionSummary } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const summary = await getClassCollectionSummary({
      actor,
      academicSessionId: sp.get('academicSessionId') || undefined,
      month: sp.get('month') || undefined,
    });
    return jsonOk(summary, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.class_summary' });
  }
}
