import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getFeeStatsSummary } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const stats = await getFeeStatsSummary({
      actor,
      academicSessionId: sp.get('academicSessionId') || undefined,
      month: sp.get('month') || undefined,
      classId: sp.get('classId') || undefined,
      classOfferingId: sp.get('classOfferingId') || undefined,
      sectionId: sp.get('sectionId') || undefined,
    });
    return jsonOk(stats, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.stats' });
  }
}
