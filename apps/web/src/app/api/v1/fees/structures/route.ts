import { NextRequest } from 'next/server';
import { z } from 'zod';
import { nonNegativePaiseSchema, paiseToRupees, rupeesToPaise } from '@sdicusasa/shared';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRow, camelizeRows, dbQuery } from '@/server/db/pool';
import { upsertFeeStructure } from '@/server/modules/finance/finance.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const upsertSchema = z.object({
  id: z.string().uuid().optional(),
  academicSessionId: z.string().uuid().optional(),
  classOfferingId: z.string().uuid().optional(),
  feeCategoryId: z.string().uuid().optional(),
  amountPaise: nonNegativePaiseSchema.optional(),
  amount: z.number().nonnegative().optional(),
  frequency: z.enum(['monthly', 'term', 'annual', 'one_time']).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isActive: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requirePermission(actor, 'finance.read');
    const academicSessionId = req.nextUrl.searchParams.get('academicSessionId') || undefined;
    const classOfferingId = req.nextUrl.searchParams.get('classOfferingId') || undefined;
    const conditions = ['fs.school_id = $1', 'fs.is_active = true'];
    const values: unknown[] = [actor.schoolId];
    let idx = 2;
    if (academicSessionId) {
      conditions.push(`fs.academic_session_id = $${idx++}`);
      values.push(academicSessionId);
    } else {
      conditions.push('sess.is_default = true');
    }
    if (classOfferingId) {
      conditions.push(`fs.class_offering_id = $${idx++}`);
      values.push(classOfferingId);
    }
    const res = await dbQuery(
      `SELECT fs.id, fs.academic_session_id, sess.name AS session_name, fs.class_offering_id,
              c.name AS class_name, str.name AS stream_name,
              fs.fee_category_id, fc.name AS category_name,
              fs.amount_paise::text, fs.frequency, fs.due_date::text, fs.is_active, fs.version
       FROM public.fee_structures fs
       JOIN public.academic_sessions sess ON sess.id = fs.academic_session_id
       JOIN public.class_offerings co ON co.id = fs.class_offering_id
       JOIN public.classes c ON c.id = co.class_id
       LEFT JOIN public.streams str ON str.id = co.stream_id
       JOIN public.fee_categories fc ON fc.id = fs.fee_category_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY c.display_order ASC, str.name ASC, fc.name ASC`,
      values
    );
    return jsonOk(
      camelizeRows(res.rows).map((r) => ({
        ...r,
        amountPaise: Number(r.amountPaise),
        amount: paiseToRupees(Number(r.amountPaise)),
        class: {
          name: r.streamName && r.streamName !== 'General' ? `${r.className} (${r.streamName})` : r.className,
        },
        category: { name: r.categoryName },
        academicSession: { name: r.sessionName },
      })),
      requestId
    );
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.structures.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = upsertSchema.parse(await req.json().catch(() => null));
    const amountPaise = body.amountPaise ?? rupeesToPaise(body.amount ?? 0);
    const saved = await upsertFeeStructure({
      actor,
      structureId: body.id,
      academicSessionId: body.academicSessionId,
      classOfferingId: body.classOfferingId,
      feeCategoryId: body.feeCategoryId,
      amountPaise,
      frequency: body.frequency,
      dueDate: body.dueDate,
      isActive: body.isActive,
      requestId,
    });
    return jsonOk(camelizeRow(saved as Record<string, unknown>), requestId, { status: body.id ? 200 : 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'fees.structures.upsert' });
  }
}

export async function PATCH(req: NextRequest) {
  return POST(req);
}
