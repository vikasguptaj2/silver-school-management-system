import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { bulkImportStudents } from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const schema = z.object({
  academicSessionId: z.string().uuid(),
  dryRun: z.boolean().default(true),
  provisionAccounts: z.boolean().default(true),
  rows: z.array(z.object({
    rowNumber: z.number().int().positive(),
    admissionNumber: z.string().trim().optional(),
    firstName: z.string().trim().min(1),
    lastName: z.string().trim().min(1),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    gender: z.enum(['male', 'female', 'other']),
    sectionId: z.string().uuid(),
    rollNumber: z.string().trim().optional(),
    contactPhone: z.string().trim().min(7),
    addressLine1: z.string().trim().min(2),
    city: z.string().trim().min(2),
    state: z.string().trim().min(2),
    pincode: z.string().trim().min(4),
  })).min(1).max(500),
});

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = schema.parse(await req.json().catch(() => null));
    const result = await bulkImportStudents({ actor, ...body, requestId });
    return jsonOk(camelizeRow(result as Record<string, unknown>), requestId, { status: body.dryRun ? 200 : 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.bulk_import' });
  }
}
