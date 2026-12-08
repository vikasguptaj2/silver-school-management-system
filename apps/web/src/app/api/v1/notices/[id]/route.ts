import { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getSessionActor } from '@/server/auth/auth.service';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { dbQuery } from '@/server/db/pool';
import { getAuthorizedNoticeById } from '@/server/modules/communication/communication.service';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const { id } = await context.params;
    const actor = await getSessionActor();
    const notice = await getAuthorizedNoticeById(actor, id);
    return jsonOk(notice, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'notices.get_by_id' });
  }
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'content.manage');
    const { id } = await context.params;
    const res = await dbQuery(
      `UPDATE public.notices SET status = 'archived', updated_at = now()
       WHERE id = $1 AND school_id = $2 RETURNING id`,
      [id, actor.schoolId]
    );
    if (res.rowCount === 0) {
      throw new DomainError({ code: ERROR_CODES.RESOURCE_NOT_FOUND, message: 'Notice not found.', httpStatus: 404 });
    }
    return jsonOk({ archived: true, id }, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'notices.archive' });
  }
}
