import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeDeepRow, camelizeRow } from '@/server/db/pool';
import { getAdmissionDetailForAdmin, updateAdmissionReviewStatus } from '@/server/modules/admissions/admissions.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const patchSchema = z.object({
  status: z.enum(['under_review', 'correction_requested', 'rejected', 'cancelled']),
  remarks: z.string().trim().max(1000).optional(),
  adminRemarks: z.string().trim().max(1000).nullable().optional(),
});

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const detail = await getAdmissionDetailForAdmin(actor, id);
    return jsonOk(camelizeDeepRow(detail as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.detail' });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json().catch(() => null));
    const updated = await updateAdmissionReviewStatus({
      actor,
      admissionId: id,
      nextStatus: body.status,
      remarks: body.remarks ?? body.adminRemarks ?? undefined,
      requestId,
    });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.review' });
  }
}
