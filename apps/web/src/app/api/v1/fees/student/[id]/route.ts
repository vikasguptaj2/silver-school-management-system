import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getStudentFeeStatement } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const academicSessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const statement = await getStudentFeeStatement({ actor, studentId: id, academicSessionId });
    return jsonOk(statement, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.student_statement' });
  }
}
