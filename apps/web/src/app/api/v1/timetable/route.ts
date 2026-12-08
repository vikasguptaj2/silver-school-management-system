import { NextRequest } from 'next/server';
import { timetableSlotInputSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { createTimetableSlot, getTimetable } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const data = await getTimetable({
      actor,
      academicSessionId: sp.get('academicSessionId') || undefined,
      sectionId: sp.get('sectionId') || undefined,
      teacherId: sp.get('teacherId') || undefined,
    });
    return jsonOk(
      {
        periods: camelizeRows(data.periods as Record<string, unknown>[]),
        slots: camelizeRows(data.slots as Record<string, unknown>[]),
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'timetable.get' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = timetableSlotInputSchema.parse(await req.json().catch(() => null));
    const slot = await createTimetableSlot({ actor, ...body, requestId });
    return jsonOk(camelizeRow(slot as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'timetable.create_slot' });
  }
}
