import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows } from '@/server/db/pool';
import { createAcademicSession, listAcademicSessions } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';
import { z } from 'zod';

const createSchema = z.object({
  name: z.string().trim().min(4).max(50),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  setAsDefault: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const rows = await listAcademicSessions(actor);
    const camel = camelizeRows(rows as Record<string, unknown>[]).map((s) => ({
      ...s,
      isCurrent: Boolean(s.isDefault),
    }));
    return jsonOk(camel, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'sessions.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = createSchema.parse(await req.json().catch(() => null));
    const session = await createAcademicSession({ actor, ...body, requestId });
    return jsonOk(camelizeRows([session as Record<string, unknown>])[0], requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'sessions.create' });
  }
}
