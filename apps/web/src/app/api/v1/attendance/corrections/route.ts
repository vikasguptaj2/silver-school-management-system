import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import {
  applyAdminAttendanceCorrection,
  listAttendanceCorrections,
  toggleAttendanceDateLock,
} from '@/server/modules/attendance/attendance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('correct'),
    attendanceId: z.string().uuid(),
    newStatus: z.enum(['present', 'absent', 'late', 'leave', 'half_day']),
    remarks: z.string().trim().max(255).optional(),
    reason: z.string().trim().min(5).max(500),
  }),
  z.object({
    action: z.literal('toggle_lock'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    isLocked: z.boolean(),
    classId: z.string().uuid().optional(),
    sectionId: z.string().uuid().optional(),
    reason: z.string().trim().max(500).optional(),
  }),
]);

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const date = sp.get('date') || undefined;
    const limitParam = Number(sp.get('limit') || 50);
    const rows = await listAttendanceCorrections({
      actor,
      date,
      limit: Number.isFinite(limitParam) ? limitParam : 50,
    });
    return jsonOk(camelizeRows(rows), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'attendance.corrections.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = actionSchema.parse(await req.json().catch(() => null));

    if (body.action === 'toggle_lock') {
      const result = await toggleAttendanceDateLock({
        actor,
        date: body.date,
        isLocked: body.isLocked,
        classId: body.classId,
        sectionId: body.sectionId,
        reason: body.reason,
        requestId,
      });
      return jsonOk(result, requestId);
    }

    const res = await applyAdminAttendanceCorrection({
      actor,
      attendanceId: body.attendanceId,
      newStatus: body.newStatus,
      remarks: body.remarks,
      reason: body.reason,
      requestId,
    });
    return jsonOk(
      {
        record: camelizeRow(res.record),
        correction: camelizeRow(res.correction),
      },
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'attendance.corrections.mutate' });
  }
}
