import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows } from '@/server/db/pool';
import {
  bootstrapAcademicCatalogForSession,
  createClassOfferingForSession,
  listClassStructure,
} from '@/server/modules/academics/academics.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const createClassSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('bootstrap_catalog'),
    academicSessionId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('create_class'),
    academicSessionId: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(64),
    code: z.string().trim().max(32).optional(),
    numericGrade: z.number().int().min(0).max(15),
    streamName: z.string().trim().max(80).optional(),
    sectionName: z.string().trim().max(32).optional(),
    capacity: z.number().int().positive().max(500).optional(),
    isTerminal: z.boolean().optional(),
  }),
]);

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

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const raw = await req.json().catch(() => null);
    const normalized = raw && typeof raw === 'object' && !('action' in raw)
      ? { action: 'create_class', ...raw }
      : raw;
    const body = createClassSchema.parse(normalized);

    const result =
      body.action === 'bootstrap_catalog'
        ? await bootstrapAcademicCatalogForSession({
            actor,
            academicSessionId: body.academicSessionId,
            requestId,
          })
        : await createClassOfferingForSession({
            actor,
            academicSessionId: body.academicSessionId,
            name: body.name,
            code: body.code,
            numericGrade: body.numericGrade,
            streamName: body.streamName,
            sectionName: body.sectionName,
            capacity: body.capacity,
            isTerminal: body.isTerminal,
            requestId,
          });

    return jsonOk(result, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'classes.create' });
  }
}
