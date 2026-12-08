import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { getClassDetail, updateClassMetadata } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const patchSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  displayOrder: z.number().int().min(1).max(100).optional(),
  isTerminal: z.boolean().optional(),
  nextClassId: z.string().uuid().nullable().optional(),
  offeringId: z.string().uuid().optional(),
  capacity: z.number().int().positive().max(2000).nullable().optional(),
});

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const detail = await getClassDetail(actor, id);
    return jsonOk(camelizeRow(detail as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.detail' });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json().catch(() => null));
    const updated = await updateClassMetadata({ actor, classId: id, ...body, requestId });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.update' });
  }
}
