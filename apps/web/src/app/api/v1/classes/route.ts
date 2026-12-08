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
    const offeringsByClass = new Map<string, Record<string, unknown>[]>();
    for (const off of camelizeRows(structure.offerings as Record<string, unknown>[])) {
      const cid = String(off.classId);
      const list = offeringsByClass.get(cid) || [];
      list.push(off);
      offeringsByClass.set(cid, list);
    }

    const classesWithSections: Record<string, unknown>[] = [];
    for (const c of camelizeRows(structure.classes as Record<string, unknown>[])) {
      const classOfferings = offeringsByClass.get(String(c.id)) || [];
      if (classOfferings.length === 0) {
        classesWithSections.push({
          ...c,
          classId: c.id,
          academicSessionId: structure.academicSessionId,
          academicSessionName: structure.academicSessionName,
          academicSessionStatus: structure.academicSessionStatus,
          offeringId: null,
          stream: 'General',
          streamId: null,
          displayName: c.name,
          studentCount: 0,
          teacherCount: 0,
          sections: [],
          offerings: [],
        });
        continue;
      }

      for (const off of classOfferings) {
        const streamName = String(off.streamName || 'General');
        const hasMultipleStreams = classOfferings.length > 1 || (streamName && streamName !== 'General');
        classesWithSections.push({
          ...c,
          id: c.id,
          classId: c.id,
          academicSessionId: structure.academicSessionId,
          academicSessionName: structure.academicSessionName,
          academicSessionStatus: structure.academicSessionStatus,
          offeringId: off.id ?? null,
          streamId: off.streamId ?? null,
          stream: streamName,
          displayName: hasMultipleStreams ? `${c.name} (${streamName})` : c.name,
          capacity: off.capacity ?? null,
          studentCount: Number(off.studentCount ?? 0),
          teacherCount: Number(off.teacherCount ?? 0),
          sections: (off.sections as unknown[]) ?? [],
          offerings: classOfferings,
        });
      }
    }

    return jsonOk(classesWithSections, requestId, {
      extra: {
        meta: {
          academicSessionId: structure.academicSessionId,
          academicSessionName: structure.academicSessionName,
          academicSessionStatus: structure.academicSessionStatus,
          streams: camelizeRows(structure.streams as Record<string, unknown>[]),
        },
      },
    });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.list' });
  }
}
