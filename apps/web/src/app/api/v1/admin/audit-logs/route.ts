import { NextRequest } from 'next/server';
import { requireActor, requireAdminPortal } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requireAdminPortal(actor);
    const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit') || 50)));
    const res = await dbQuery(
      `SELECT id, actor_id, actor_role, operation, resource_type, resource_id, result, request_id, reason, changes_json, created_at
       FROM public.audit_logs
       WHERE school_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [actor.schoolId, limit]
    );
    return jsonOk(camelizeRows(res.rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.audit_logs' });
  }
}
