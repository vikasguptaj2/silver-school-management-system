import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { updateGuardianOrLink } from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const patchSchema = z.object({
  action: z.enum(['set_status', 'update_link', 'provision_account']),
  status: z.enum(['active', 'inactive', 'suspended']).optional(),
  linkId: z.string().uuid().optional(),
  accessScope: z.enum(['full', 'academics_only', 'fees_only']).optional(),
  verificationStatus: z.enum(['verified', 'revoked']).optional(),
  isPrimary: z.boolean().optional(),
  initialPassword: z.string().trim().min(8).max(200).optional(),
});

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json().catch(() => null));
    const updated = await updateGuardianOrLink({
      actor,
      guardianId: id,
      ...body,
      requestId,
    });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.guardians.update' });
  }
}
