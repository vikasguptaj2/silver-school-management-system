import { createClient } from '@supabase/supabase-js';
import { getServerEnv, isSupabaseAuthConfigured } from '../config/env';

const OBSOLETE_SUPABASE_AUTH_COOKIE_RE =
  /^(?:sb-[a-z0-9_-]+-auth-token(?:-code-verifier)?(?:\.\d+)?|supabase-auth-token(?:\.\d+)?)$/i;

export interface CookieJarLike {
  getAll(): Array<{ name: string; value?: string }>;
  set(
    name: string,
    value: string,
    options?: {
      path?: string;
      maxAge?: number;
      expires?: Date;
      sameSite?: 'lax' | 'strict' | 'none';
      secure?: boolean;
      httpOnly?: boolean;
    }
  ): void;
}

export function findObsoleteSupabaseAuthCookieNames(
  cookieNames: readonly string[]
): string[] {
  return cookieNames.filter((name) => OBSOLETE_SUPABASE_AUTH_COOKIE_RE.test(name));
}

export function clearObsoleteSupabaseAuthCookies(
  cookieStore: CookieJarLike,
  secure: boolean
): string[] {
  const names = findObsoleteSupabaseAuthCookieNames(
    cookieStore.getAll().map((c) => c.name)
  );
  for (const name of names) {
    try {
      cookieStore.set(name, '', {
        path: '/',
        maxAge: 0,
        expires: new Date(0),
        sameSite: 'lax',
        secure,
      });
    } catch {
      // Ignored when called from a read-only Server Component context
      break;
    }
  }
  return names;
}

/**
 * Ephemeral, non-persistent Supabase Auth client used strictly on the server
 * to verify credentials without emitting chunked `sb-*-auth-token*` browser cookies.
 */
export function createSupabaseEphemeralAuthClient() {
  if (!isSupabaseAuthConfigured()) return null;
  const env = getServerEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Compatibility alias returning the non-cookie-persisting auth client so no
 * caller can reintroduce Supabase SSR cookie bloat into browser headers.
 */
export async function createSupabaseServerClient() {
  return createSupabaseEphemeralAuthClient();
}

export function createSupabaseAdminClient() {
  if (!isSupabaseAuthConfigured()) return null;
  const env = getServerEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SECRET_KEY!, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
