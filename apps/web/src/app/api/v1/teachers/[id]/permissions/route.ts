import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getUserAccessProfile, updateStaffRolesAndPermissions } from '@/server/auth/auth.service';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { dbQuery } from '@/server/db/pool';
import { DomainError, getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

const patchSchema = z.object({
  roles: z.array(z.string().trim().min(2).max(40)).min(1).max(10),
  permissions: z.array(z.string().trim().min(2).max(100)).max(50),
  accountStatus: z.enum(['active', 'inactive', 'suspended']).optional(),
});

async function resolveTeacherUserId(schoolId: string, teacherId: string): Promise<string> {
  const res = await dbQuery<{ profile_id: string | null }>(
    `SELECT profile_id FROM public.teachers WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [teacherId, schoolId]
  );
  const profileId = res.rows[0]?.profile_id;
  if (!profileId) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Teacher login profile is not provisioned yet.',
      httpStatus: 404,
    });
  }
  return profileId;
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requirePermission(actor, 'teachers.manage');
    const { id } = await context.params;
    const profileId = await resolveTeacherUserId(actor.schoolId, id);
    const accessProfile = await getUserAccessProfile(actor.schoolId, profileId, actor);
    return jsonOk(accessProfile, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teachers.permissions.get' });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req);
    requirePermission(actor, 'teachers.manage');
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json().catch(() => null));
    const profileId = await resolveTeacherUserId(actor.schoolId, id);
    const updated = await updateStaffRolesAndPermissions({
      actor,
      targetUserId: profileId,
      roles: body.roles,
      permissions: body.permissions,
      accountStatus: body.accountStatus,
      requestId,
    });
    return jsonOk(updated, requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'teachers.permissions.update' });
  }
}
