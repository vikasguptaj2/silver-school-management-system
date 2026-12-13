import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow, camelizeRows } from '@/server/db/pool';
import { createTeacherOnboarding, listTeachers } from '@/server/modules/operations/ops.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const createSchema = z.object({
  employeeCode: z.string().trim().max(50).optional(),
  initialPassword: z.string().trim().min(8).max(200).optional(),
  email: z.string().trim().email().max(255),
  firstName: z.string().trim().min(1).max(100),
  middleName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().min(1).max(100),
  dateOfBirth: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal('')]).optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  phone: z.string().trim().min(8).max(24),
  qualification: z.string().trim().max(150).optional(),
  specialization: z.string().trim().max(150).optional(),
  experienceYears: z.number().int().min(0).max(60).optional(),
  joiningDate: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal('')]).optional(),
  addressLine1: z.string().trim().max(255).optional(),
  city: z.string().trim().max(100).optional(),
  state: z.string().trim().max(100).optional(),
  pincode: z.string().trim().max(20).optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const rows = await listTeachers(actor, {
      search: sp.get('search') || undefined,
      status: sp.get('status') || undefined,
    });
    return jsonOk(camelizeRows(rows as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teachers.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = createSchema.parse(await req.json().catch(() => null));
    const created = await createTeacherOnboarding({
      actor,
      ...body,
      employeeCode: body.employeeCode || undefined,
      initialPassword: body.initialPassword || undefined,
      requestId,
    });
    return jsonOk(camelizeRow(created as Record<string, unknown>), requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teachers.create' });
  }
}
