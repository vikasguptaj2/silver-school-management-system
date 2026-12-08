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
    const offeringsByClass = new Map<string, Record<string, unknown>>();
    for (const off of camelizeRows(structure.offerings as Record<string, unknown>[])) {
      offeringsByClass.set(String(off.classId), off);
    }
    const classesWithSections = camelizeRows(structure.classes as Record<string, unknown>[]).map((c) => {
      const off = offeringsByClass.get(String(c.id));
      return {
        ...c,
        academicSessionId: structure.academicSessionId,
        offeringId: off?.id ?? null,
        sections: (off?.sections as unknown[]) ?? [],
      };
    });
    return jsonOk(classesWithSections, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.list' });
  }
}
