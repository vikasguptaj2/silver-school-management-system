import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { ERROR_CODES, type ErrorCode, type FieldErrorItem } from '@sdicusasa/shared';
import { getServerEnv } from '../config/env';
import { logStructured } from './logger';

export class DomainError extends Error {
  readonly code: ErrorCode | string;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly fieldErrors: FieldErrorItem[];
  readonly headers: Record<string, string>;

  constructor(options: {
    code: ErrorCode | string;
    message: string;
    httpStatus: number;
    retryable?: boolean;
    fieldErrors?: FieldErrorItem[];
    headers?: Record<string, string>;
  }) {
    super(options.message);
    this.name = 'DomainError';
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.retryable = options.retryable ?? false;
    this.fieldErrors = options.fieldErrors ?? [];
    this.headers = options.headers ?? {};
  }
}

export function getRequestId(req: NextRequest): string {
  const incoming = req.headers.get('x-request-id');
  if (incoming && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    return fwd.split(',')[0]?.trim() || '127.0.0.1';
  }
  return req.headers.get('x-real-ip') || '127.0.0.1';
}

export function getIdempotencyKey(req: NextRequest): string | null {
  const raw = req.headers.get('idempotency-key') || req.headers.get('x-idempotency-key');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > 150) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Idempotency-Key must be between 8 and 150 characters.',
      httpStatus: 400,
    });
  }
  return trimmed;
}

export function enforceSameOriginCsrf(req: NextRequest): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;

  const env = getServerEnv();
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  const host = req.headers.get('host');

  if (!origin && !referer) {
    // Allow non-browser test clients / SSR internal calls when cookie auth is NOT paired with cross-origin headers,
    // or strictly check Sec-Fetch-Site when present.
    const secFetchSite = req.headers.get('sec-fetch-site');
    if (secFetchSite === 'cross-site') {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Cross-origin mutation rejected.',
        httpStatus: 403,
      });
    }
    return;
  }

  const allowedOrigins = new Set<string>();
  try {
    allowedOrigins.add(new URL(env.NEXT_PUBLIC_APP_URL).origin);
  } catch {
    // ignore malformed env URL in dev
  }
  if (host) {
    allowedOrigins.add(`http://${host}`);
    allowedOrigins.add(`https://${host}`);
  }
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (forwardedHost && /^[a-zA-Z0-9.-]+(?::\d+)?$/.test(forwardedHost)) {
    allowedOrigins.add(`http://${forwardedHost}`);
    allowedOrigins.add(`https://${forwardedHost}`);
  }

  let candidateOrigin: string | null = origin;
  if (!candidateOrigin && referer) {
    try {
      candidateOrigin = new URL(referer).origin;
    } catch {
      throw new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Origin verification failed.',
        httpStatus: 403,
      });
    }
  }
  if (candidateOrigin && !allowedOrigins.has(candidateOrigin)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Origin verification failed.',
      httpStatus: 403,
    });
  }
}

export function zodToDomainError(err: ZodError): DomainError {
  const fieldErrors: FieldErrorItem[] = err.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
  return new DomainError({
    code: ERROR_CODES.VALIDATION_FAILED,
    message: fieldErrors[0]?.message || 'Validation failed.',
    httpStatus: 422,
    fieldErrors,
  });
}

function mapPgError(err: unknown): DomainError | null {
  if (!err || typeof err !== 'object') return null;
  const pgErr = err as { code?: string; message?: string };
  if (!pgErr.code) return null;

  switch (pgErr.code) {
    case '23505':
      return new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'A conflicting record already exists.',
        httpStatus: 409,
      });
    case '23503':
    case '23514':
    case '22P02':
      return new DomainError({
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Referenced record or constraint value is invalid.',
        httpStatus: 400,
      });
    case '40001':
    case '40P01':
      return new DomainError({
        code: ERROR_CODES.VERSION_CONFLICT,
        message: 'Concurrent update conflict; please retry.',
        httpStatus: 409,
        retryable: true,
      });
    case '42501':
      return new DomainError({
        code: ERROR_CODES.ACCESS_DENIED,
        message: 'Permission denied.',
        httpStatus: 403,
      });
    case '53300':
    case '57P01':
    case 'ECONNREFUSED':
      return new DomainError({
        code: ERROR_CODES.DATABASE_UNAVAILABLE,
        message: 'Database service temporarily unavailable.',
        httpStatus: 503,
        retryable: true,
      });
    default:
      if (pgErr.code === 'P0001' && pgErr.message === 'SESSION_NOT_FOUND') {
        return new DomainError({
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: 'Academic session not found.',
          httpStatus: 404,
        });
      }
      return null;
  }
}

export function jsonOk<T>(
  data: T,
  requestId: string,
  options?: { status?: number; extra?: Record<string, unknown>; publicCacheSeconds?: number }
): NextResponse {
  const status = options?.status ?? 200;
  const headers: Record<string, string> = {
    'X-Request-Id': requestId,
    'Cache-Control': options?.publicCacheSeconds
      ? `public, s-maxage=${options.publicCacheSeconds}, stale-while-revalidate=${options.publicCacheSeconds}`
      : 'no-store, no-cache, must-revalidate, private',
  };
  return NextResponse.json(
    {
      success: true,
      data,
      requestId,
      ...(options?.extra ?? {}),
    },
    { status, headers }
  );
}

export function toErrorResponse(
  err: unknown,
  requestId: string,
  context?: { operation?: string; actorId?: string; schoolId?: string }
): NextResponse {
  let domainErr: DomainError;
  if (err instanceof DomainError) {
    domainErr = err;
  } else if (err instanceof ZodError) {
    domainErr = zodToDomainError(err);
  } else if (
    err instanceof Error &&
    'httpStatus' in err &&
    'code' in err &&
    typeof (err as { httpStatus?: unknown }).httpStatus === 'number' &&
    typeof (err as { code?: unknown }).code === 'string'
  ) {
    const e = err as Error & { httpStatus: number; code: string; retryable?: boolean };
    domainErr = new DomainError({
      code: e.code,
      message: e.message,
      httpStatus: e.httpStatus,
      retryable: Boolean(e.retryable),
    });
  } else {
    const mapped = mapPgError(err);
    domainErr =
      mapped ??
      new DomainError({
        code: ERROR_CODES.INTERNAL_ERROR,
        message: 'An unexpected server error occurred. Please cite the request reference.',
        httpStatus: 500,
      });
  }

  logStructured({
    severity: domainErr.httpStatus >= 500 ? 'error' : 'warn',
    requestId,
    operation: context?.operation || 'api.request',
    schoolId: context?.schoolId,
    actorId: context?.actorId,
    resultCode: domainErr.code,
    httpStatus: domainErr.httpStatus,
    message: domainErr.httpStatus >= 500 && err instanceof Error ? err.message : domainErr.message,
  });

  return NextResponse.json(
    {
      success: false,
      error: {
        code: domainErr.code,
        message: domainErr.message,
        requestId,
        retryable: domainErr.retryable,
        fieldErrors: domainErr.fieldErrors,
      },
    },
    {
      status: domainErr.httpStatus,
      headers: {
        'X-Request-Id': requestId,
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        ...domainErr.headers,
      },
    }
  );
}
