import { NextRequest } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows } from '@/server/db/pool';
import { listClassStructure } from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const structure = await listClassStructure(actor, sessionId);
    return jsonOk(
      {
        academicSessionId: structure.academicSessionId,
        classes: camelizeRows(structure.classes as Record<string, unknown>[]),
        offerings: camelizeRows(structure.offerings as Record<string, unknown>[]),
        subjects: camelizeRows(structure.subjects as Record<string, unknown>[]),
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.structure' });
  }
}
