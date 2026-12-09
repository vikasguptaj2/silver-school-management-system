import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerEnvCacheForTests } from '../config/env';
import {
  getSessionActor,
  loginWithIdentifier,
  logoutCurrentSession,
  SESSION_COOKIE_NAME,
} from '../auth/auth.service';

interface StoredCookie {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}

const mockState = {
  cookies: new Map<string, StoredCookie>(),
  dbQueries: [] as Array<{ text: string; params: unknown[] }>,
  sessionRow: null as null | {
    id: string;
    user_id: string;
    school_id: string;
    active_role: string;
    revoked_at: Date | null;
    expires_at: Date;
  },
  aliasRow: null as null | {
    user_id: string;
    identifier_type: string;
    is_active: boolean;
    email: string;
    password_ok: boolean;
    profile_status: string;
  },
  profileRow: null as null | {
    id: string;
    email: string;
    full_name: string;
    status: string;
    must_change_password: boolean;
    school_code: string;
  },
  membershipRows: [] as Array<{ role: string; permissions: unknown }>,
};

vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () =>
      Array.from(mockState.cookies.values()).map((c) => ({ name: c.name, value: c.value })),
    get: (name: string) => {
      const found = mockState.cookies.get(name);
      return found ? { name: found.name, value: found.value } : undefined;
    },
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      mockState.cookies.set(name, { name, value, options });
    },
  }),
}));

vi.mock('../integrations/supabase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../integrations/supabase')>();
  return {
    ...actual,
    createSupabaseEphemeralAuthClient: () => ({
      auth: {
        signInWithPassword: vi.fn(async ({ email }: { email: string }) => {
          if (mockState.aliasRow && mockState.aliasRow.email === email) {
            return { data: { user: { id: mockState.aliasRow.user_id } }, error: null };
          }
          return { data: { user: null }, error: { message: 'Invalid login credentials', status: 400 } };
        }),
      },
    }),
  };
});

vi.mock('../db/pool', () => ({
  enforceRateLimit: vi.fn(async () => undefined),
  writeAuditLog: vi.fn(async () => undefined),
  withTransaction: vi.fn(async (fn: (client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }> }) => Promise<unknown>) =>
    fn({
      query: async () => ({ rows: [], rowCount: 1 }),
    })
  ),
  dbQuery: vi.fn(async (text: string, params: unknown[] = []) => {
    mockState.dbQueries.push({ text, params });
    if (text.includes('FROM public.schools WHERE code = $1')) {
      return { rows: [{ id: 'school-1', code: 'SDICUSASA', name: 'SDIC' }], rowCount: 1 };
    }
    if (text.includes('FROM public.login_identifiers')) {
      return {
        rows: mockState.aliasRow ? [mockState.aliasRow] : [],
        rowCount: mockState.aliasRow ? 1 : 0,
      };
    }
    if (text.includes('FROM public.user_sessions') && text.includes('WHERE id = $1')) {
      return {
        rows: mockState.sessionRow ? [mockState.sessionRow] : [],
        rowCount: mockState.sessionRow ? 1 : 0,
      };
    }
    if (text.includes('UPDATE public.user_sessions SET revoked_at = now()')) {
      if (mockState.sessionRow) {
        mockState.sessionRow.revoked_at = new Date();
        return {
          rows: [
            {
              id: mockState.sessionRow.id,
              user_id: mockState.sessionRow.user_id,
              school_id: mockState.sessionRow.school_id,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('FROM public.profiles p')) {
      return {
        rows: mockState.profileRow ? [mockState.profileRow] : [],
        rowCount: mockState.profileRow ? 1 : 0,
      };
    }
    if (text.includes('FROM public.school_memberships')) {
      return {
        rows: mockState.membershipRows,
        rowCount: mockState.membershipRows.length,
      };
    }
    if (text.includes('FROM public.role_permissions')) {
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('FROM public.teachers')) {
      return { rows: [{ id: 'teacher-1', status: 'active' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }),
}));

function makeSignedSessionToken(payload: { sid: string; uid: string; exp: number }, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

describe('Single Authoritative Session & Cookie Bloat Prevention (HTTP 431 Fix)', () => {
  const secret = 'test_cookie_secret_32_characters_minimum_999';

  beforeEach(() => {
    mockState.cookies.clear();
    mockState.dbQueries = [];
    mockState.sessionRow = null;
    mockState.aliasRow = null;
    mockState.profileRow = null;
    mockState.membershipRows = [];

    process.env.APP_ENV = 'local';
    process.env.DEMO_MODE = 'false';
    process.env.AUTH_COOKIE_SECRET = secret;
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://wagvcxzrdxquekkqnnog.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key';
    resetServerEnvCacheForTests();
  });

  it('never falls back to Supabase cookies when sms_session is missing and scrubs obsolete sb-* chunks', async () => {
    mockState.cookies.set('sb-wagvcxzrdxquekkqnnog-auth-token.0', {
      name: 'sb-wagvcxzrdxquekkqnnog-auth-token.0',
      value: 'huge-jwt-chunk-0',
    });
    mockState.cookies.set('sb-wagvcxzrdxquekkqnnog-auth-token.1', {
      name: 'sb-wagvcxzrdxquekkqnnog-auth-token.1',
      value: 'huge-jwt-chunk-1',
    });

    const actor = await getSessionActor();
    expect(actor).toBeNull();
    expect(mockState.cookies.get('sb-wagvcxzrdxquekkqnnog-auth-token.0')?.options?.maxAge).toBe(0);
    expect(mockState.cookies.get('sb-wagvcxzrdxquekkqnnog-auth-token.1')?.options?.maxAge).toBe(0);
  });

  it('rejects revoked sms_session cookies and expires the dead session cookie', async () => {
    const token = makeSignedSessionToken(
      { sid: 'sess-revoked', uid: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 },
      secret
    );
    mockState.cookies.set(SESSION_COOKIE_NAME, { name: SESSION_COOKIE_NAME, value: token });
    mockState.sessionRow = {
      id: 'sess-revoked',
      user_id: 'user-1',
      school_id: 'school-1',
      active_role: 'admin',
      revoked_at: new Date(),
      expires_at: new Date(Date.now() + 3600_000),
    };

    const actor = await getSessionActor();
    expect(actor).toBeNull();
    expect(mockState.cookies.get(SESSION_COOKIE_NAME)?.options?.maxAge).toBe(0);
  });

  it('never sets session or sb-* cookies on rejected role-mismatch login', async () => {
    mockState.aliasRow = {
      user_id: 'user-teacher',
      identifier_type: 'employee_code',
      is_active: true,
      email: 'teacher@example.com',
      password_ok: true,
      profile_status: 'active',
    };
    mockState.profileRow = {
      id: 'user-teacher',
      email: 'teacher@example.com',
      full_name: 'Teacher One',
      status: 'active',
      must_change_password: false,
      school_code: 'SDICUSASA',
    };
    mockState.membershipRows = [{ role: 'teacher', permissions: [] }];

    await expect(
      loginWithIdentifier({
        identifier: 'EMP-2026-001',
        password: 'ValidPassword123',
        loginContext: 'admin',
        ip: '127.0.0.1',
        userAgent: 'vitest',
        requestId: 'req-role-mismatch',
      })
    ).rejects.toMatchObject({ httpStatus: 403 });

    expect(mockState.cookies.has(SESSION_COOKIE_NAME)).toBe(false);
    expect(
      Array.from(mockState.cookies.keys()).some((k) => k.startsWith('sb-'))
    ).toBe(false);
  });

  it('issues only a compact single sms_session cookie (< 512 bytes) on login and revokes cleanly on logout', async () => {
    mockState.cookies.set('sb-wagvcxzrdxquekkqnnog-auth-token.0', {
      name: 'sb-wagvcxzrdxquekkqnnog-auth-token.0',
      value: 'legacy-oversized-token',
    });
    mockState.aliasRow = {
      user_id: '00000000-0000-4000-8000-000000000001',
      identifier_type: 'email',
      is_active: true,
      email: 'admin@gmail.com',
      password_ok: true,
      profile_status: 'active',
    };
    mockState.profileRow = {
      id: '00000000-0000-4000-8000-000000000001',
      email: 'admin@gmail.com',
      full_name: 'School Administrator',
      status: 'active',
      must_change_password: true,
      school_code: 'SDICUSASA',
    };
    mockState.membershipRows = [{ role: 'owner', permissions: ['*'] }];

    const result = await loginWithIdentifier({
      identifier: 'admin@gmail.com',
      password: 'TempPassword123',
      loginContext: 'admin',
      ip: '127.0.0.1',
      userAgent: 'vitest',
      requestId: 'req-login-ok',
    });

    expect(result.portalPath).toBe('/admin');
    const sessionCookie = mockState.cookies.get(SESSION_COOKIE_NAME);
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie!.value.length).toBeLessThan(512);
    expect(mockState.cookies.get('sb-wagvcxzrdxquekkqnnog-auth-token.0')?.options?.maxAge).toBe(0);

    mockState.sessionRow = {
      id: 'sess-active',
      user_id: '00000000-0000-4000-8000-000000000001',
      school_id: 'school-1',
      active_role: 'owner',
      revoked_at: null,
      expires_at: new Date(Date.now() + 3600_000),
    };
    await logoutCurrentSession('req-logout-ok');
    expect(mockState.cookies.get(SESSION_COOKIE_NAME)?.options?.maxAge).toBe(0);
    expect(mockState.cookies.get(SESSION_COOKIE_NAME)?.value).toBe('');
  });
});
