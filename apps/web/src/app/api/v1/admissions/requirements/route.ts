import { NextRequest } from 'next/server';
import { documentRequirementsBulkUpdateSchema } from '@sdicusasa/shared';
import { getSessionActor } from '@/server/auth/auth.service';
import { requireActor } from '@/server/auth/guards';
import {
  listDocumentRequirements,
  updateDocumentRequirements,
} from '@/server/modules/admissions/admissions.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await getSessionActor().catch(() => null);
    const schoolCode = req.nextUrl.searchParams.get('schoolCode') || undefined;
    const scopeParam = req.nextUrl.searchParams.get('scope');
    const scope = scopeParam === 'student_vault' ? 'student_vault' : 'admission';
    const includeInactive = req.nextUrl.searchParams.get('includeInactive') === '1';

    const rules = await listDocumentRequirements({
      schoolId: actor?.schoolId,
      schoolCode,
      scope,
      includeInactive: Boolean(actor && includeInactive),
    });
    return jsonOk(rules, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.requirements.list' });
  }
}

export async function PUT(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = documentRequirementsBulkUpdateSchema.parse(await req.json().catch(() => null));
    const updated = await updateDocumentRequirements({
      actor,
      scope: body.scope,
      requirements: body.requirements,
      requestId,
    });
    return jsonOk(updated, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admissions.requirements.update' });
  }
}
