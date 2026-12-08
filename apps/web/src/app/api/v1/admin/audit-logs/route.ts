import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows, withRlsTransaction } from '@/server/db/pool';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    if (actor.activeRole !== 'owner' && actor.activeRole !== 'admin' && !actor.permissions.has('*')) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Audit log access is restricted to school administrators.',
        httpStatus: 403,
      });
    }
    const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit') || 50)));
    const rows = await withRlsTransaction(
      { userId: actor.userId, role: 'authenticated' },
      async (client) => {
        const res = await client.query(
          `SELECT id, actor_id, actor_role, operation, resource_type, resource_id, result, request_id, reason, changes_json, created_at
           FROM public.audit_logs
           WHERE school_id = $1
           ORDER BY created_at DESC
           LIMIT $2`,
          [actor.schoolId, limit]
        );
        return res.rows;
      }
    );
    return jsonOk(camelizeRows(rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.audit_logs' });
  }
}
