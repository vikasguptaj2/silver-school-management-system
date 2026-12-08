import { NextRequest } from 'next/server';
import { homeworkCreateSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { createHomework, listHomework } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const items = await listHomework({
      actor,
      academicSessionId: sp.get('academicSessionId') || undefined,
      studentId: sp.get('studentId') || undefined,
    });
    return jsonOk(camelizeRows(items as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'homework.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = homeworkCreateSchema.parse(await req.json().catch(() => null));
    const hw = await createHomework({
      actor,
      ...body,
      status: body.status === 'draft' ? 'draft' : 'published',
      requestId,
    });
    return jsonOk(camelizeRow(hw as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'homework.create' });
  }
}
