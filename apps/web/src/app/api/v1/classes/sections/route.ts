import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { createSectionForOffering } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  classOfferingId: z.string().uuid(),
  name: z.string().trim().min(1).max(32),
  capacity: z.number().int().positive().max(200).optional(),
  roomNumber: z.string().trim().max(32).optional(),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = schema.parse(await req.json().catch(() => null));
    const sec = await createSectionForOffering({ actor, ...body, requestId });
    return jsonOk(sec, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.sections.create' });
  }
}
