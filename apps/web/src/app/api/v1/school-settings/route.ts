import { NextRequest } from 'next/server';
import { schoolSettingsUpdateSchema } from '@sdicusasa/shared';
import { requireActor } from '@/server/auth/guards';
import { getPublicSchoolSettings, updateSchoolSettings } from '@/server/modules/schools/settings.service';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const schoolCode = req.nextUrl.searchParams.get('schoolCode') || undefined;
    const settings = await getPublicSchoolSettings(schoolCode);
    return jsonOk(settings, requestId, { publicCacheSeconds: 60 });
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'school_settings.get' });
  }
}

export async function PATCH(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    const body = schoolSettingsUpdateSchema.parse(await req.json().catch(() => null));
    const updated = await updateSchoolSettings({ actor, input: body, requestId });
    return jsonOk(updated, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'school_settings.update' });
  }
}
