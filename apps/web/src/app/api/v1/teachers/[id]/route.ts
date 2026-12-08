import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { getTeacherDetail, updateTeacherOnboarding } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const patchSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  middleName: z.string().trim().max(100).nullable().optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  phone: z.string().trim().min(8).max(24).optional(),
  qualification: z.string().trim().min(2).max(150).optional(),
  specialization: z.string().trim().min(2).max(150).optional(),
  experienceYears: z.number().int().min(0).max(60).optional(),
  addressLine1: z.string().trim().min(2).max(255).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  state: z.string().trim().min(2).max(100).optional(),
  pincode: z.string().trim().min(4).max(20).optional(),
  status: z.enum(['active', 'inactive', 'suspended', 'resigned']).optional(),
});

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const row = await getTeacherDetail(actor, id);
    return jsonOk(camelizeRow(row as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teachers.detail' });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json().catch(() => null));
    const updated = await updateTeacherOnboarding({ actor, teacherId: id, ...body, requestId });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teachers.update' });
  }
}
