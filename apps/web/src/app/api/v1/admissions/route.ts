import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { camelizeRows } from '@/server/db/pool';
import { listAdmissions, submitPublicAdmission } from '@/server/modules/admissions/admissions.service';
import { enforceSameOriginCsrf, getClientIp, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

import { admissionDocAttachmentInputSchema } from '@sdicusasa/shared';

const submitSchema = z.object({
  schoolCode: z.string().trim().max(32).optional(),
  draftId: z.string().uuid().optional(),
  draftToken: z.string().trim().min(10).max(500).optional(),
  academicSession: z.string().trim().max(32).optional(),
  applyingForClass: z.string().trim().min(1).max(64),
  stream: z.string().trim().max(64).optional(),
  studentFirstName: z.string().trim().min(1).max(100),
  studentMiddleName: z.string().trim().max(100).optional(),
  studentLastName: z.string().trim().min(1).max(100),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: z.enum(['male', 'female', 'other']),
  nationality: z.string().trim().max(50).optional(),
  bloodGroup: z.string().trim().max(10).optional(),
  parentName: z.string().trim().min(2).max(150),
  parentRelationship: z.string().trim().min(2).max(50),
  email: z.string().trim().email().max(255),
  phone: z.string().trim().min(8).max(24),
  alternatePhone: z.string().trim().max(24).optional(),
  occupation: z.string().trim().max(100).optional(),
  emergencyContact: z.string().trim().max(24).optional(),
  addressLine1: z.string().trim().min(3).max(255),
  addressLine2: z.string().trim().max(255).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  pincode: z.string().trim().min(4).max(20),
  previousSchool: z.string().trim().max(255).optional(),
  previousClass: z.string().trim().max(64).optional(),
  previousClassMarks: z.string().trim().max(64).optional(),
  previousBoard: z.string().trim().max(100).optional(),
  transferCertificateNumber: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(2000).optional(),
  documents: z.array(admissionDocAttachmentInputSchema).max(15).optional(),
  documentAssetIds: z.array(z.string().uuid()).max(10).optional(),
  documentUploadTokens: z.record(z.string().uuid(), z.string().min(16).max(512)).optional(),
});

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    const sp = req.nextUrl.searchParams;
    const data = await listAdmissions(actor, {
      status: sp.get('status') || undefined,
      classId: sp.get('classId') || undefined,
      applyingForClass: sp.get('applyingForClass') || undefined,
      academicSessionId: sp.get('academicSessionId') || undefined,
      search: sp.get('search') || undefined,
      page: Number(sp.get('page') || 1),
      limit: Number(sp.get('limit') || 20),
    });
    return jsonOk(camelizeRows(data.items as Record<string, unknown>[]), requestId, {
      extra: { pagination: data.meta, meta: data.meta },
    });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.list' });
  }
}

export async function POST(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    enforceSameOriginCsrf(req);
    const body = submitSchema.parse(await req.json().catch(() => null));
    const created = await submitPublicAdmission({
      ...body,
      clientIp: getClientIp(req),
      requestId,
    });
    return jsonOk(created, requestId, { status: 201 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.submit' });
  }
}
