import { NextRequest } from 'next/server';
import { certificateRequestSchema } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRow, camelizeRows, withRlsTransaction } from '@/server/db/pool';
import { issueCertificate } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    if (actor.activeRole === 'student' || actor.activeRole === 'guardian') {
      const requestedStudentId = req.nextUrl.searchParams.get('studentId');
      let ids: string[];
      if (actor.activeRole === 'student') {
        ids = [actor.studentId ?? '00000000-0000-0000-0000-000000000000'];
      } else if (requestedStudentId) {
        if (!actor.linkedStudentIds.has(requestedStudentId)) {
          return jsonOk([], requestId);
        }
        ids = [requestedStudentId];
      } else {
        ids = Array.from(actor.linkedStudentIds);
      }
      const res = await withRlsTransaction({ userId: actor.userId, role: 'authenticated' }, (client) =>
        client.query(
          `SELECT * FROM public.certificates WHERE school_id = $1 AND student_id = ANY($2::uuid[]) ORDER BY created_at DESC`,
          [actor.schoolId, ids]
        )
      );
      return jsonOk(camelizeRows(res.rows), requestId);
    }

    requirePermission(actor, 'students.read');
    const res = await withRlsTransaction({ userId: actor.userId, role: 'authenticated' }, (client) =>
      client.query(
        `SELECT * FROM public.certificates WHERE school_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [actor.schoolId]
      )
    );
    return jsonOk(camelizeRows(res.rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'certificates.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = certificateRequestSchema.parse(await req.json().catch(() => null));
    const issued = await issueCertificate({ actor, ...body, requestId });
    return jsonOk(camelizeRow(issued as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'certificates.issue' });
  }
}
