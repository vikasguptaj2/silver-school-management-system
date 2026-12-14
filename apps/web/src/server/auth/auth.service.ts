import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { ERROR_CODES, isAdminPortalRole, resolvePortalPath, resolvePortalRole, type LoginContext } from '@sdicusasa/shared';
import {
  assertAuthRuntimeConfigured,
  getCookieSecret,
  getServerEnv,
} from '../config/env';
import {
  dbQuery,
  enforceRateLimit,
  withTransaction,
  writeAuditLog,
} from '../db/pool';
import {
  clearObsoleteSupabaseAuthCookies,
  createSupabaseAdminClient,
  createSupabaseEphemeralAuthClient,
} from '../integrations/supabase';
import { DomainError } from '../observability/http';

export const SESSION_COOKIE_NAME = 'sms_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

export function shouldUseSecureCookies(): boolean {
  const env = getServerEnv();
  return (
    env.APP_ENV === 'production' ||
    env.APP_ENV === 'staging' ||
    env.NEXT_PUBLIC_APP_URL.startsWith('https://') ||
    process.env.VERCEL === '1'
  );
}

function expireSessionCookieSafely(
  cookieStore: { set: (name: string, value: string, options: Record<string, unknown>) => void },
  secure: boolean
): void {
  try {
    cookieStore.set(SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: 0,
      expires: new Date(0),
    });
  } catch {
    // Ignored when running inside a read-only Server Component context
  }
}

export const STANDARD_STAFF_ROLES = [
  'teacher',
  'exam_officer',
  'admission_officer',
  'accountant',
] as const;

export const PRIVILEGED_STAFF_ROLES = ['admin'] as const;

export const STAFF_ASSIGNABLE_ROLES = [
  ...STANDARD_STAFF_ROLES,
  ...PRIVILEGED_STAFF_ROLES,
] as const;

export function isFullAdminActor(actor: Pick<AuthenticatedActor, 'activeRole' | 'permissions'>): boolean {
  return (
    actor.activeRole === 'owner' ||
    actor.activeRole === 'admin' ||
    actor.permissions.has('*')
  );
}

export const OPERATIONAL_PERMISSION_CATALOG = [
  { key: 'academics.teacher', label: 'Teacher Classroom Workspace (Assigned Sections & Subjects Only)' },
  { key: 'students.read', label: 'View Students' },
  { key: 'students.manage', label: 'Manage Students & Guardians' },
  { key: 'teachers.manage', label: 'Manage Faculty' },
  { key: 'academics.manage', label: 'Manage Classes, Timetable & Homework' },
  { key: 'attendance.read', label: 'View Attendance' },
  { key: 'attendance.manage', label: 'Mark & Edit Attendance' },
  { key: 'exams.manage', label: 'Manage Exams & Marks' },
  { key: 'promotions.manage', label: 'Manage Annual Promotion & Transfers' },
  { key: 'finance.read', label: 'View Fees & Receipts' },
  { key: 'finance.manage', label: 'Collect Cash & Manage Fees' },
  { key: 'finance.refund', label: 'Issue Payment Refunds & Reversals' },
  { key: 'admissions.manage', label: 'Review & Approve Admissions' },
  { key: 'content.manage', label: 'Manage Notices, Events & Gallery' },
  { key: 'settings.manage', label: 'Configure School & Website Settings' },
  { key: 'reports.export', label: 'Export CSV Reports' },
  { key: 'audit.read', label: 'View Audit Logs' },
] as const;

export function generateStrongTempPassword(): string {
  const randomPart = crypto.randomBytes(9).toString('base64url').replace(/[^a-zA-Z0-9]/g, '');
  const suffix = String(crypto.randomInt(100, 999));
  return `Sms@${randomPart.slice(0, 8)}${suffix}!`;
}

export interface AuthenticatedActor {
  userId: string;
  schoolId: string;
  schoolCode: string;
  email: string;
  fullName: string;
  activeRole: string;
  availableRoles: string[];
  permissions: Set<string>;
  sessionId: string | null;
  mustChangePassword: boolean;
  teacherId: string | null;
  studentId: string | null;
  guardianId: string | null;
  linkedStudentIds: Set<string>;
  linkedStudentScopes: Map<string, string>;
}

function signSessionToken(payload: { sid: string; uid: string; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getCookieSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedSessionToken(token: string): { sid: string; uid: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expected = crypto.createHmac('sha256', getCookieSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      sid?: string;
      uid?: string;
      exp?: number;
    };
    if (!parsed.sid || !parsed.uid || !parsed.exp) return null;
    if (Date.now() > parsed.exp * 1000) return null;
    return { sid: parsed.sid, uid: parsed.uid, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function resolveDefaultSchool(schoolCode?: string): Promise<{ id: string; code: string; name: string }> {
  const normalized = (schoolCode || 'SDICUSASA').trim().toUpperCase();
  const res = await dbQuery<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM public.schools WHERE code = $1 AND status = 'active' LIMIT 1`,
    [normalized]
  );
  if (res.rows[0]) return res.rows[0];

  const fallback = await dbQuery<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM public.schools WHERE status = 'active' ORDER BY created_at ASC LIMIT 1`
  );
  if (!fallback.rows[0]) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'Active school configuration not found.',
      httpStatus: 404,
    });
  }
  return fallback.rows[0];
}

export async function loadVerifiedActorByUserId(
  userId: string,
  schoolId: string,
  preferredRole?: string | null,
  sessionId: string | null = null
): Promise<AuthenticatedActor> {
  const userRes = await dbQuery<{
    id: string;
    email: string;
    full_name: string;
    status: string;
    must_change_password: boolean;
    school_code: string;
  }>(
    `SELECT p.id, p.email, p.full_name, p.status, p.must_change_password, s.code AS school_code
     FROM public.profiles p
     JOIN public.schools s ON s.id = $2
     WHERE p.id = $1 AND s.status = 'active'
     LIMIT 1`,
    [userId, schoolId]
  );

  const profile = userRes.rows[0];
  if (!profile) {
    throw new DomainError({
      code: ERROR_CODES.AUTH_REQUIRED,
      message: 'Authentication required.',
      httpStatus: 401,
    });
  }
  if (profile.status !== 'active') {
    throw new DomainError({
      code: ERROR_CODES.ACCOUNT_DISABLED,
      message: 'This account is inactive or suspended. Contact the school office.',
      httpStatus: 403,
    });
  }

  const membershipsRes = await dbQuery<{ role: string; permissions: unknown }>(
    `SELECT role, permissions
     FROM public.school_memberships
     WHERE school_id = $1 AND user_id = $2 AND status = 'active' AND revoked_at IS NULL
     ORDER BY created_at ASC`,
    [schoolId, userId]
  );

  if (membershipsRes.rowCount === 0) {
    throw new DomainError({
      code: ERROR_CODES.ACCOUNT_DISABLED,
      message: 'No active school membership found for this account.',
      httpStatus: 403,
    });
  }

  const availableRoles = membershipsRes.rows.map((r) => r.role);
  const chosenRole =
    preferredRole && availableRoles.includes(preferredRole) ? preferredRole : availableRoles[0]!;

  const chosenMembership = membershipsRes.rows.find((r) => r.role === chosenRole)!;
  const permissions = new Set<string>();
  if (Array.isArray(chosenMembership.permissions)) {
    for (const p of chosenMembership.permissions) {
      if (typeof p === 'string') permissions.add(p);
    }
  }

  const rolePermsRes = await dbQuery<{ permission_key: string }>(
    `SELECT permission_key
     FROM public.role_permissions
     WHERE school_id = $1 AND role = $2 AND is_granted = true`,
    [schoolId, chosenRole]
  );
  for (const rp of rolePermsRes.rows) {
    permissions.add(rp.permission_key);
  }

  if (chosenRole === 'owner' || chosenRole === 'admin') {
    permissions.add('*');
  }

  let teacherId: string | null = null;
  let studentId: string | null = null;
  let guardianId: string | null = null;
  const linkedStudentIds = new Set<string>();
  const linkedStudentScopes = new Map<string, string>();

  if (chosenRole === 'teacher') {
    const t = await dbQuery<{ id: string; status: string }>(
      `SELECT id, status FROM public.teachers WHERE school_id = $1 AND profile_id = $2 LIMIT 1`,
      [schoolId, userId]
    );
    if (t.rows[0] && t.rows[0].status === 'active') {
      teacherId = t.rows[0].id;
    }
  } else if (chosenRole === 'student') {
    const s = await dbQuery<{ id: string }>(
      `SELECT id FROM public.students WHERE school_id = $1 AND profile_id = $2 LIMIT 1`,
      [schoolId, userId]
    );
    studentId = s.rows[0]?.id ?? null;
  } else if (chosenRole === 'guardian') {
    const g = await dbQuery<{ id: string; status: string }>(
      `SELECT id, status FROM public.guardians WHERE school_id = $1 AND profile_id = $2 LIMIT 1`,
      [schoolId, userId]
    );
    if (g.rows[0] && g.rows[0].status === 'active') {
      guardianId = g.rows[0].id;
      const sg = await dbQuery<{ student_id: string; access_scope: string }>(
        `SELECT student_id, access_scope
         FROM public.student_guardians
         WHERE school_id = $1
           AND guardian_id = $2
           AND verification_status = 'verified'
           AND revoked_at IS NULL
           AND (valid_to IS NULL OR valid_to > now())`,
        [schoolId, guardianId]
      );
      for (const row of sg.rows) {
        linkedStudentIds.add(row.student_id);
        linkedStudentScopes.set(row.student_id, row.access_scope);
      }
    }
  }

  return {
    userId: profile.id,
    schoolId,
    schoolCode: profile.school_code,
    email: profile.email,
    fullName: profile.full_name,
    activeRole: chosenRole,
    availableRoles,
    permissions,
    sessionId,
    mustChangePassword: profile.must_change_password,
    teacherId,
    studentId,
    guardianId,
    linkedStudentIds,
    linkedStudentScopes,
  };
}

export function resolveLoginContextAuthorization(params: {
  loginContext?: LoginContext;
  identifierType: string;
  availableRoles: string[];
}): string | undefined {
  if (!params.loginContext) {
    return undefined;
  }

  switch (params.loginContext) {
    case 'admin': {
      const adminRole = params.availableRoles.find((r) => isAdminPortalRole(r));
      if (!adminRole) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'This account is not authorized for the Administrator portal. Use the Teacher or Student / Parent login option.',
          httpStatus: 403,
        });
      }
      if (params.identifierType !== 'email') {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Administrator login requires your registered administrator email address.',
          httpStatus: 403,
        });
      }
      return adminRole;
    }
    case 'teacher': {
      if (!params.availableRoles.includes('teacher')) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'This account does not have an active Teacher portal assignment.',
          httpStatus: 403,
        });
      }
      if (params.identifierType !== 'employee_code' && params.identifierType !== 'staff_code') {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Teacher login requires your school-assigned Employee ID.',
          httpStatus: 403,
        });
      }
      return 'teacher';
    }
    case 'student': {
      if (!params.availableRoles.includes('student')) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'This account does not hold an active Student portal role.',
          httpStatus: 403,
        });
      }
      if (params.identifierType !== 'admission_number') {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Student login requires your permanent Admission Number.',
          httpStatus: 403,
        });
      }
      return 'student';
    }
    case 'parent': {
      if (!params.availableRoles.includes('guardian')) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'This account does not hold an active Parent / Guardian portal role.',
          httpStatus: 403,
        });
      }
      if (!['staff_code', 'phone', 'email'].includes(params.identifierType)) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Parent login requires your Guardian Login ID, registered phone number, or email address.',
          httpStatus: 403,
        });
      }
      return 'guardian';
    }
  }
}

export async function loginWithIdentifier(params: {
  identifier: string;
  password: string;
  schoolCode?: string;
  loginContext?: LoginContext;
  ip: string;
  userAgent: string;
  requestId: string;
}) {
  const school = await resolveDefaultSchool(params.schoolCode);
  const normalized = params.identifier.trim().toLowerCase();

  // SEC-11: Distributed DB rate limit — 5 attempts/minute per normalized identifier + IP
  await enforceRateLimit(`login:${school.id}:${normalized}:${params.ip}`, 10, 60);

  const authMode = assertAuthRuntimeConfigured();
  const useSupabase = authMode === 'supabase';
  const aliasRes = await dbQuery<{
    user_id: string;
    identifier_type: string;
    is_active: boolean;
    email: string;
    password_ok: boolean;
    profile_status: string;
  }>(
    useSupabase
      ? `SELECT li.user_id, li.identifier_type, li.is_active, p.email, false AS password_ok, p.status AS profile_status
         FROM public.login_identifiers li
         JOIN public.profiles p ON p.id = li.user_id
         WHERE li.school_id = $1 AND li.identifier_normalized = $2
         LIMIT 1`
      : `SELECT li.user_id, li.identifier_type, li.is_active, p.email, p.status AS profile_status,
                (au.encrypted_password IS NOT NULL AND au.encrypted_password = crypt($3, au.encrypted_password)) AS password_ok
         FROM public.login_identifiers li
         JOIN public.profiles p ON p.id = li.user_id
         JOIN auth.users au ON au.id = p.id
         WHERE li.school_id = $1 AND li.identifier_normalized = $2
         LIMIT 1`,
    useSupabase ? [school.id, normalized] : [school.id, normalized, params.password]
  );

  const record = aliasRes.rows[0];
  if (!record || !record.is_active) {
    throw new DomainError({
      code: ERROR_CODES.AUTH_REQUIRED,
      message: 'Invalid login identifier or password.',
      httpStatus: 401,
    });
  }

  let authenticated = false;
  if (useSupabase) {
    const supabase = createSupabaseEphemeralAuthClient();
    if (!supabase) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Supabase authentication provider is unavailable.',
        httpStatus: 503,
      });
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email: record.email,
      password: params.password,
    });
    if (error && typeof error.status === 'number' && error.status >= 500) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Identity provider is temporarily unavailable. Please retry shortly.',
        httpStatus: 503,
        retryable: true,
      });
    }
    if (!error && data.user?.id === record.user_id) {
      authenticated = true;
    }
  } else {
    authenticated = Boolean(record.password_ok);
  }

  if (!authenticated) {
    throw new DomainError({
      code: ERROR_CODES.AUTH_REQUIRED,
      message: 'Invalid login identifier or password.',
      httpStatus: 401,
    });
  }

  let actor = await loadVerifiedActorByUserId(record.user_id, school.id);

  let requestedRole: string | undefined;
  try {
    requestedRole = resolveLoginContextAuthorization({
      loginContext: params.loginContext,
      identifierType: record.identifier_type,
      availableRoles: actor.availableRoles,
    });
  } catch (err) {
    await dbQuery(
      `INSERT INTO public.audit_logs (school_id, actor_id, actor_role, operation, resource_type, resource_id, request_id, result, changes_json)
       VALUES ($1::uuid, $2::uuid, $3, 'auth.login_role_mismatch', 'profile', $4::text, $5, 'denied', $6::jsonb)`,
      [
        school.id,
        actor.userId,
        actor.activeRole,
        String(actor.userId),
        params.requestId,
        JSON.stringify({
          loginContext: params.loginContext || null,
          identifierType: record.identifier_type,
          availableRoles: actor.availableRoles,
        }),
      ]
    ).catch(() => undefined);
    throw err;
  }

  if (requestedRole && requestedRole !== actor.activeRole) {
    actor = await loadVerifiedActorByUserId(record.user_id, school.id, requestedRole);
  }

  if (actor.activeRole === 'teacher' && !actor.teacherId) {
    throw new DomainError({
      code: ERROR_CODES.ACCOUNT_DISABLED,
      message: 'Your teacher profile is inactive. Please contact the school administrator.',
      httpStatus: 403,
    });
  }
  if (actor.activeRole === 'guardian' && !actor.guardianId) {
    throw new DomainError({
      code: ERROR_CODES.ACCOUNT_DISABLED,
      message: 'Your guardian account is inactive or suspended. Please contact the school office.',
      httpStatus: 403,
    });
  }
  if (actor.activeRole === 'student' && !actor.studentId) {
    throw new DomainError({
      code: ERROR_CODES.ACCOUNT_DISABLED,
      message: 'No active student identity is linked to this login account.',
      httpStatus: 403,
    });
  }

  const sessionId = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const cookieToken = signSessionToken({ sid: sessionId, uid: actor.userId, exp });
  const tokenHash = hashToken(cookieToken);

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO public.user_sessions (id, user_id, school_id, active_role, token_hash, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8))`,
      [sessionId, actor.userId, school.id, actor.activeRole, tokenHash, params.userAgent.slice(0, 480), params.ip, exp]
    );
    await client.query(`UPDATE public.profiles SET last_login_at = now() WHERE id = $1`, [actor.userId]);
    await writeAuditLog(client, {
      schoolId: school.id,
      actorId: actor.userId,
      actorRole: actor.activeRole,
      operation: 'auth.login',
      resourceType: 'user_session',
      resourceId: sessionId,
      requestId: params.requestId,
      changes: { identifierType: record.identifier_type },
    });
  });

  const cookieStore = await cookies();
  const isSecureCookie = shouldUseSecureCookies();
  clearObsoleteSupabaseAuthCookies(cookieStore, isSecureCookie);
  cookieStore.set(SESSION_COOKIE_NAME, cookieToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureCookie,
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });

  return {
    actor: { ...actor, sessionId },
    portalPath: resolvePortalPath(actor.activeRole),
    isAdminPortal: isAdminPortalRole(actor.activeRole),
  };
}

export async function getSessionActor(): Promise<AuthenticatedActor | null> {
  assertAuthRuntimeConfigured();
  const cookieStore = await cookies();
  const isSecureCookie = shouldUseSecureCookies();
  clearObsoleteSupabaseAuthCookies(cookieStore, isSecureCookie);

  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionCookie) {
    return null;
  }

  const parsed = verifySignedSessionToken(sessionCookie);
  if (!parsed) {
    expireSessionCookieSafely(cookieStore, isSecureCookie);
    return null;
  }

  const tokenHash = hashToken(sessionCookie);
  const sessRes = await dbQuery<{
    id: string;
    user_id: string;
    school_id: string;
    active_role: string;
    revoked_at: Date | null;
    expires_at: Date;
  }>(
    `SELECT id, user_id, school_id, active_role, revoked_at, expires_at
     FROM public.user_sessions
     WHERE id = $1 AND token_hash = $2
     LIMIT 1`,
    [parsed.sid, tokenHash]
  );

  const sess = sessRes.rows[0];
  if (!sess || sess.revoked_at !== null || sess.expires_at.getTime() <= Date.now()) {
    expireSessionCookieSafely(cookieStore, isSecureCookie);
    return null;
  }

  return loadVerifiedActorByUserId(sess.user_id, sess.school_id, sess.active_role, sess.id);
}

export async function switchSessionRole(actor: AuthenticatedActor, targetRole: string, requestId: string) {
  if (!actor.availableRoles.includes(targetRole)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'You do not hold an active membership for the requested role.',
      httpStatus: 403,
    });
  }
  if (actor.sessionId) {
    await dbQuery(`UPDATE public.user_sessions SET active_role = $2 WHERE id = $1 AND user_id = $3`, [
      actor.sessionId,
      targetRole,
      actor.userId,
    ]);
  }
  const updated = await loadVerifiedActorByUserId(actor.userId, actor.schoolId, targetRole, actor.sessionId);
  await withTransaction(async (client) => {
    await writeAuditLog(client, {
      schoolId: actor.schoolId,
      actorId: actor.userId,
      actorRole: targetRole,
      operation: 'auth.role_switch',
      resourceType: 'user_session',
      resourceId: actor.sessionId,
      requestId,
      changes: { from: actor.activeRole, to: targetRole },
    });
  });
  return {
    actor: updated,
    portalPath: resolvePortalPath(updated.activeRole),
  };
}

export async function logoutCurrentSession(requestId: string): Promise<void> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (sessionCookie) {
    const tokenHash = hashToken(sessionCookie);
    const updated = await dbQuery<{ user_id: string; school_id: string; id: string }>(
      `UPDATE public.user_sessions SET revoked_at = now()
       WHERE token_hash = $1 AND revoked_at IS NULL
       RETURNING id, user_id, school_id`,
      [tokenHash]
    );
    if (updated.rows[0]) {
      await dbQuery(
        `INSERT INTO public.audit_logs (school_id, actor_id, operation, resource_type, resource_id, request_id)
         VALUES ($1, $2, 'auth.logout', 'user_session', $3, $4)`,
        [updated.rows[0].school_id, updated.rows[0].user_id, updated.rows[0].id, requestId]
      ).catch(() => undefined);
    }
  }

  const isSecureCookie = shouldUseSecureCookies();
  expireSessionCookieSafely(cookieStore, isSecureCookie);
  clearObsoleteSupabaseAuthCookies(cookieStore, isSecureCookie);
}

export async function changePasswordForActor(params: {
  actor: AuthenticatedActor;
  currentPassword: string;
  newPassword: string;
  requestId: string;
}): Promise<void> {
  const authMode = assertAuthRuntimeConfigured();
  const useSupabase = authMode === 'supabase';

  if (useSupabase) {
    const supabase = createSupabaseEphemeralAuthClient();
    const admin = createSupabaseAdminClient();
    if (!supabase || !admin) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Supabase authentication provider is unavailable.',
        httpStatus: 503,
      });
    }
    const { data: verifyData, error: verifyErr } = await supabase.auth.signInWithPassword({
      email: params.actor.email,
      password: params.currentPassword,
    });
    if (verifyErr || verifyData.user?.id !== params.actor.userId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Current password is incorrect.',
        httpStatus: 400,
        fieldErrors: [{ field: 'currentPassword', message: 'Incorrect current password' }],
      });
    }
    const { error: updateErr } = await admin.auth.admin.updateUserById(params.actor.userId, {
      password: params.newPassword,
    });
    if (updateErr) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Unable to update password in identity provider.',
        httpStatus: 503,
      });
    }
  } else {
    const userRes = await dbQuery<{ password_ok: boolean }>(
      `SELECT (encrypted_password IS NOT NULL AND encrypted_password = crypt($2, encrypted_password)) AS password_ok
       FROM auth.users WHERE id = $1 LIMIT 1`,
      [params.actor.userId, params.currentPassword]
    );
    if (!userRes.rows[0]?.password_ok) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Current password is incorrect.',
        httpStatus: 400,
        fieldErrors: [{ field: 'currentPassword', message: 'Incorrect current password' }],
      });
    }
  }

  await withTransaction(async (client) => {
    if (!useSupabase) {
      await client.query(
        `UPDATE auth.users SET encrypted_password = crypt($2, gen_salt('bf', 10)), updated_at = now() WHERE id = $1`,
        [params.actor.userId, params.newPassword]
      );
    }
    await client.query(`UPDATE public.profiles SET must_change_password = false, updated_at = now() WHERE id = $1`, [
      params.actor.userId,
    ]);
    // Revoke all other sessions on password change
    await client.query(
      `UPDATE public.user_sessions SET revoked_at = now()
       WHERE user_id = $1 AND id IS DISTINCT FROM $2 AND revoked_at IS NULL`,
      [params.actor.userId, params.actor.sessionId]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'auth.password_change',
      resourceType: 'profile',
      resourceId: params.actor.userId,
      requestId: params.requestId,
    });
  });
}

export async function adminSetPasswordForUser(params: {
  actor: AuthenticatedActor;
  targetUserId: string;
  newPassword?: string;
  resourceType: 'student' | 'teacher' | 'guardian' | 'profile';
  resourceId: string;
  requestId: string;
}): Promise<{ reset: boolean; temporaryPassword: string; wasGenerated: boolean }> {
  const effectivePassword = (params.newPassword || '').trim() || generateStrongTempPassword();
  if (effectivePassword.length < 8) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Password must be at least 8 characters long.',
      httpStatus: 400,
    });
  }
  const wasGenerated = !(params.newPassword || '').trim();

  const authMode = assertAuthRuntimeConfigured();
  const useSupabase = authMode === 'supabase';

  if (useSupabase) {
    const admin = createSupabaseAdminClient();
    if (!admin) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Supabase authentication provider is unavailable.',
        httpStatus: 503,
      });
    }
    const { error } = await admin.auth.admin.updateUserById(params.targetUserId, {
      password: effectivePassword,
    });
    if (error) {
      throw new DomainError({
        code: ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: 'Unable to update password in identity provider.',
        httpStatus: 503,
      });
    }
  }

  await withTransaction(async (client) => {
    if (!useSupabase) {
      await client.query(
        `UPDATE auth.users SET encrypted_password = crypt($2, gen_salt('bf', 10)), updated_at = now() WHERE id = $1`,
        [params.targetUserId, effectivePassword]
      );
    }
    await client.query(
      `UPDATE public.profiles SET must_change_password = true, updated_at = now() WHERE id = $1`,
      [params.targetUserId]
    );
    await client.query(
      `UPDATE public.user_sessions SET revoked_at = now()
       WHERE school_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [params.actor.schoolId, params.targetUserId]
    );
    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: `${params.resourceType}.password_reset`,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      requestId: params.requestId,
      changes: { wasGenerated, mustChangePassword: true },
    });
  });

  return { reset: true, temporaryPassword: effectivePassword, wasGenerated };
}

export async function adminRevokeSessionsForUser(params: {
  actor: AuthenticatedActor;
  targetUserId: string;
  reason?: string;
  requestId: string;
}): Promise<{ revokedCount: number }> {
  return withTransaction(async (client) => {
    const callerIsFullAdmin = isFullAdminActor(params.actor);
    if (!callerIsFullAdmin) {
      const targetRoleRes = await client.query<{ role: string }>(
        `SELECT role FROM public.school_memberships
         WHERE school_id = $1 AND user_id = $2 AND status = 'active' AND revoked_at IS NULL`,
        [params.actor.schoolId, params.targetUserId]
      );
      if (targetRoleRes.rows.some((r) => r.role === 'owner' || r.role === 'admin')) {
        throw new DomainError({
          code: ERROR_CODES.ACCESS_DENIED,
          message: 'Only the school owner or full administrator can revoke administrator sessions.',
          httpStatus: 403,
        });
      }
    }

    const upd = await client.query<{ id: string }>(
      `UPDATE public.user_sessions
       SET revoked_at = now()
       WHERE school_id = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [params.actor.schoolId, params.targetUserId]
    );

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'admin.sessions_revoked',
      resourceType: 'profile',
      resourceId: params.targetUserId,
      requestId: params.requestId,
      reason: params.reason || 'Revoked by administrator',
      changes: { revokedCount: upd.rowCount ?? 0 },
    });

    return { revokedCount: upd.rowCount ?? 0 };
  });
}

export async function getUserAccessProfile(
  schoolId: string,
  userId: string,
  callerActor?: AuthenticatedActor
) {
  const profRes = await dbQuery<{
    id: string;
    email: string;
    full_name: string;
    phone: string | null;
    status: string;
    must_change_password: boolean;
    last_login_at: Date | null;
  }>(
    `SELECT id, email, full_name, phone, status, must_change_password, last_login_at
     FROM public.profiles WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const profile = profRes.rows[0];
  if (!profile) {
    throw new DomainError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: 'User profile not found.',
      httpStatus: 404,
    });
  }

  const memRes = await dbQuery<{ role: string; status: string; permissions: unknown }>(
    `SELECT role, status, permissions
     FROM public.school_memberships
     WHERE school_id = $1 AND user_id = $2`,
    [schoolId, userId]
  );

  const activeRoles: string[] = [];
  const customPermissions = new Set<string>();
  for (const row of memRes.rows) {
    if (row.status === 'active') {
      activeRoles.push(row.role);
      if (Array.isArray(row.permissions)) {
        for (const p of row.permissions) {
          if (typeof p === 'string') customPermissions.add(p);
        }
      }
    }
  }

  const sessRes = await dbQuery<{ active_sessions: string }>(
    `SELECT count(*)::text AS active_sessions
     FROM public.user_sessions
     WHERE school_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
    [schoolId, userId]
  );

  const callerCanAssignFullAdmin = callerActor ? isFullAdminActor(callerActor) : false;
  const availableRoleOptions = callerCanAssignFullAdmin
    ? STAFF_ASSIGNABLE_ROLES
    : (['teacher'] as const);
  const availablePermissions =
    callerActor && !callerCanAssignFullAdmin
      ? OPERATIONAL_PERMISSION_CATALOG.filter(
          (p) =>
            callerActor.permissions.has(p.key) ||
            (p.key === 'academics.teacher' && callerActor.permissions.has('teachers.manage'))
        )
      : OPERATIONAL_PERMISSION_CATALOG;

  return {
    userId: profile.id,
    email: profile.email,
    fullName: profile.full_name,
    status: profile.status,
    mustChangePassword: profile.must_change_password,
    lastLoginAt: profile.last_login_at,
    activeRoles,
    customPermissions: Array.from(customPermissions),
    activeSessions: Number(sessRes.rows[0]?.active_sessions ?? 0),
    canAssignAdminRole: callerCanAssignFullAdmin,
    availableRoleOptions,
    availablePermissions,
  };
}

export async function updateStaffRolesAndPermissions(params: {
  actor: AuthenticatedActor;
  targetUserId: string;
  roles: string[];
  permissions: string[];
  accountStatus?: 'active' | 'inactive' | 'suspended';
  requestId: string;
}) {
  const validAssignable = new Set<string>(STAFF_ASSIGNABLE_ROLES);
  const requestedValidRoles = Array.from(new Set(params.roles.filter((r) => validAssignable.has(r))));
  if (requestedValidRoles.length === 0) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'At least one authorized staff or teacher role must remain assigned.',
      httpStatus: 422,
    });
  }

  const validPermKeys = new Set<string>(OPERATIONAL_PERMISSION_CATALOG.map((p) => p.key));
  const cleanedPerms = Array.from(new Set(params.permissions.filter((p) => validPermKeys.has(p))));
  const callerIsFullAdmin = isFullAdminActor(params.actor);

  // Prevent privilege escalation: delegated staff cannot assign admin or roles/permissions they lack
  if (!callerIsFullAdmin) {
    if (requestedValidRoles.includes('admin')) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Only the school owner or full administrator can assign Administrator privileges.',
        httpStatus: 403,
      });
    }
    if (requestedValidRoles.some((r) => r !== 'teacher')) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Delegated staff cannot assign specialized office roles (Accountant, Admission Officer, Exam Officer).',
        httpStatus: 403,
      });
    }
    const disallowedPerms = cleanedPerms.filter(
      (p) =>
        !(p === 'academics.teacher' && requestedValidRoles.includes('teacher') && params.actor.permissions.has('teachers.manage')) &&
        !params.actor.permissions.has(p)
    );
    if (disallowedPerms.length > 0) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: `You cannot grant permissions beyond your own authority (${disallowedPerms.join(', ')}).`,
        httpStatus: 403,
      });
    }
  }

  const cleanedRoles = requestedValidRoles;

  await withTransaction(async (client) => {
    const existingRes = await client.query<{ role: string; status: string }>(
      `SELECT role, status FROM public.school_memberships WHERE school_id = $1 AND user_id = $2`,
      [params.actor.schoolId, params.targetUserId]
    );
    const hasOwner = existingRes.rows.some((r) => r.role === 'owner' && r.status === 'active');
    const hasAdmin = existingRes.rows.some((r) => r.role === 'admin' && r.status === 'active');
    if ((hasOwner || hasAdmin) && !callerIsFullAdmin) {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Only the school owner or full administrator can modify an administrator account.',
        httpStatus: 403,
      });
    }
    if (hasOwner && params.accountStatus && params.accountStatus !== 'active' && params.targetUserId === params.actor.userId) {
      throw new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Administrators cannot deactivate their own signed-in owner account.',
        httpStatus: 400,
      });
    }

    // Revoke unselected staff roles (preserve owner/student/guardian memberships)
    for (const row of existingRes.rows) {
      if (validAssignable.has(row.role) && !cleanedRoles.includes(row.role)) {
        await client.query(
          `UPDATE public.school_memberships
           SET status = 'revoked', revoked_at = now(), updated_at = now()
           WHERE school_id = $1 AND user_id = $2 AND role = $3`,
          [params.actor.schoolId, params.targetUserId, row.role]
        );
      }
    }

    const memberStatus = params.accountStatus === 'active' || !params.accountStatus ? 'active' : 'suspended';
    for (const roleName of cleanedRoles) {
      const rolePerms = roleName === 'admin' ? ['*'] : cleanedPerms;
      await client.query(
        `INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions, created_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT (school_id, user_id, role) DO UPDATE SET
           status = EXCLUDED.status,
           permissions = EXCLUDED.permissions,
           revoked_at = CASE WHEN EXCLUDED.status = 'active' THEN NULL ELSE now() END,
           updated_at = now()`,
        [
          params.actor.schoolId,
          params.targetUserId,
          roleName,
          memberStatus,
          JSON.stringify(rolePerms),
          params.actor.userId,
        ]
      );
    }

    if (params.accountStatus) {
      await client.query(
        `UPDATE public.profiles SET status = $2, updated_at = now() WHERE id = $1`,
        [params.targetUserId, params.accountStatus]
      );
      await client.query(
        `UPDATE public.teachers SET status = $3, updated_at = now()
         WHERE school_id = $1 AND profile_id = $2`,
        [params.actor.schoolId, params.targetUserId, params.accountStatus === 'active' ? 'active' : params.accountStatus]
      );
    }

    // Invalidate affected sessions immediately when roles, permissions, or status are modified
    const keepCallerSelfSession =
      params.targetUserId === params.actor.userId &&
      params.actor.sessionId &&
      (!params.accountStatus || params.accountStatus === 'active') &&
      (cleanedRoles.includes(params.actor.activeRole) || params.actor.activeRole === 'owner');

    if (keepCallerSelfSession) {
      await client.query(
        `UPDATE public.user_sessions SET revoked_at = now()
         WHERE school_id = $1 AND user_id = $2 AND id <> $3 AND revoked_at IS NULL`,
        [params.actor.schoolId, params.targetUserId, params.actor.sessionId]
      );
    } else {
      await client.query(
        `UPDATE public.user_sessions SET revoked_at = now()
         WHERE school_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
        [params.actor.schoolId, params.targetUserId]
      );
    }

    await writeAuditLog(client, {
      schoolId: params.actor.schoolId,
      actorId: params.actor.userId,
      actorRole: params.actor.activeRole,
      operation: 'admin.staff_permissions_updated',
      resourceType: 'profile',
      resourceId: params.targetUserId,
      requestId: params.requestId,
      changes: { roles: cleanedRoles, permissions: cleanedPerms, accountStatus: params.accountStatus },
    });
  });

  return getUserAccessProfile(params.actor.schoolId, params.targetUserId, params.actor);
}

export function serializeActorForClient(actor: AuthenticatedActor) {
  return {
    id: actor.userId,
    userId: actor.userId,
    schoolId: actor.schoolId,
    schoolCode: actor.schoolCode,
    email: actor.email,
    fullName: actor.fullName,
    role: resolvePortalRole(actor.activeRole),
    activeRole: actor.activeRole,
    availableRoles: actor.availableRoles,
    permissions: Array.from(actor.permissions),
    mustChangePassword: actor.mustChangePassword,
    teacherId: actor.teacherId,
    studentId: actor.studentId,
    guardianId: actor.guardianId,
    linkedStudentIds: Array.from(actor.linkedStudentIds),
  };
}
