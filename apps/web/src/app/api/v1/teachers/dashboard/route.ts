import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getTeacherDashboardSummary } from '@/server/modules/operations/teacher-dashboard.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const academicSessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const summary = await getTeacherDashboardSummary(actor, academicSessionId);
    return jsonOk(summary, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teacher.dashboard' });
  }
}
