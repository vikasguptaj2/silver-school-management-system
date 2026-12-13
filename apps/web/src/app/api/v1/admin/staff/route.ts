import { NextRequest } from 'next/server';
import { requireActor, requirePermission } from '@/server/auth/guards';
import { camelizeRows, dbQuery } from '@/server/db/pool';
import { getRequestId, jsonOk, toErrorResponse } from '@/server/observability/http';

export async function GET(req: NextRequest) {
  const requestId = getRequestId(req);
  try {
    const actor = await requireActor(req, { verifyCsrf: false });
    requirePermission(actor, 'teachers.manage');

    const res = await dbQuery(
      `SELECT p.id AS user_id,
              p.full_name,
              p.email,
              p.phone,
              p.status AS account_status,
              p.last_login_at,
              t.id AS teacher_id,
              t.employee_code,
              array_agg(DISTINCT sm.role) AS roles,
              COALESCE(
                (SELECT jsonb_agg(DISTINCT perm_val)
                 FROM public.school_memberships sm2,
                      LATERAL jsonb_array_elements_text(sm2.permissions) AS perm_val
                 WHERE sm2.school_id = $1 AND sm2.user_id = p.id AND sm2.status = 'active'),
                '[]'::jsonb
              ) AS custom_permissions
       FROM public.school_memberships sm
       JOIN public.profiles p ON p.id = sm.user_id
       LEFT JOIN public.teachers t ON t.school_id = sm.school_id AND t.profile_id = p.id
       WHERE sm.school_id = $1
         AND sm.status = 'active'
         AND sm.role IN ('owner', 'admin', 'accountant', 'admission_officer', 'exam_officer', 'teacher')
       GROUP BY p.id, p.full_name, p.email, p.phone, p.status, p.last_login_at, t.id, t.employee_code
       ORDER BY p.full_name ASC`,
      [actor.schoolId]
    );

    return jsonOk(camelizeRows(res.rows as Record<string, unknown>[]), requestId);
  } catch (err) {
    return toErrorResponse(err, requestId, { operation: 'admin.staff.list' });
  }
}
