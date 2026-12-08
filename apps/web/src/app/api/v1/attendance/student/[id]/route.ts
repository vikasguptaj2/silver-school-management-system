import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getStudentAttendanceSummary } from '@/server/modules/attendance/attendance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const academicSessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const summary = await getStudentAttendanceSummary({ actor, studentId: id, academicSessionId });
    return jsonOk(summary, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'attendance.student_summary' });
  }
}
