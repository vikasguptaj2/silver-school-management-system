import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getAdminDashboardMetrics } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const summary = await getAdminDashboardMetrics(actor, sessionId);
    return jsonOk(summary, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.dashboard' });
  }
}
