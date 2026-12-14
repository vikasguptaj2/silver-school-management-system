import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRow } from '@/server/db/pool';
import { getStudentWithEnrollmentHistory, updateStudentRecord } from '@/server/modules/students/students.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const patchSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  middleName: z.string().trim().max(100).nullable().optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  contactPhone: z.string().trim().min(8).max(24).optional(),
  emergencyContact: z.string().trim().max(24).nullable().optional(),
  addressLine1: z.string().trim().min(2).max(255).optional(),
  addressLine2: z.string().trim().max(255).nullable().optional(),
  city: z.string().trim().min(2).max(100).optional(),
  state: z.string().trim().min(2).max(100).optional(),
  pincode: z.string().trim().min(4).max(20).optional(),
  bloodGroup: z.string().trim().max(10).nullable().optional(),
  status: z.enum(['active', 'graduated', 'transferred', 'withdrawn', 'inactive']).optional(),
  identityStatus: z.enum(['active', 'graduated', 'transferred', 'withdrawn', 'inactive']).optional(),
  accountStatus: z.enum(['active', 'inactive', 'suspended']).optional(),
  academicSessionId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  rollNumber: z.string().trim().max(32).nullable().optional(),
});

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const { id } = await context.params;
    const data = await getStudentWithEnrollmentHistory(actor, id);
    return jsonOk(camelizeRow(data as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.history' });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json().catch(() => null));
    const updated = await updateStudentRecord({
      actor,
      studentId: id,
      firstName: body.firstName,
      middleName: body.middleName,
      lastName: body.lastName,
      contactPhone: body.contactPhone,
      emergencyContact: body.emergencyContact,
      addressLine1: body.addressLine1,
      addressLine2: body.addressLine2,
      city: body.city,
      state: body.state,
      pincode: body.pincode,
      bloodGroup: body.bloodGroup,
      identityStatus: body.identityStatus ?? body.status,
      accountStatus: body.accountStatus,
      academicSessionId: body.academicSessionId,
      sectionId: body.sectionId,
      rollNumber: body.rollNumber,
      requestId,
    });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.update' });
  }
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const { id } = await context.params;
    // Soft-deactivate per data retention policy; never physically delete academic/financial records
    const updated = await updateStudentRecord({
      actor,
      studentId: id,
      identityStatus: 'inactive',
      requestId,
    });
    return jsonOk(camelizeRow(updated as Record<string, unknown>), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'students.deactivate' });
  }
}
