import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getServerEnv, isLocalIsolatedDatabaseUrl } from '../config/env';
import { DomainError } from '../observability/http';

declare global {
  var __smsPgPool: Pool | undefined;
}

function loadOptionalSslCa(caInput?: string): string | undefined {
  const candidates: string[] = [];
  const pushCandidate = (value: string) => {
    candidates.push(value);
    if (!path.isAbsolute(value)) {
      candidates.push(path.resolve(/*turbopackIgnore: true*/ process.cwd(), value));
      candidates.push(path.resolve(/*turbopackIgnore: true*/ process.cwd(), '../..', value));
    }
  };

  if (caInput && caInput.trim()) {
    const trimmed = caInput.trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
    if (trimmed.includes('-----BEGIN CERTIFICATE-----')) {
      return trimmed.replace(/\\n/g, '\n');
    }
    pushCandidate(trimmed);
  }
  if (process.env.PGSSLROOTCERT?.trim()) {
    pushCandidate(process.env.PGSSLROOTCERT.trim());
  }
  candidates.push(
    path.resolve(process.cwd(), 'supabase/certs/supabase-ca.crt'),
    path.resolve(process.cwd(), '../../supabase/certs/supabase-ca.crt')
  );

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8').trim();
        if (content) return content;
      }
    } catch {
      // Try next candidate safely
    }
  }
  return undefined;
}

export function sanitizeDatabaseConnectionStringForSsl(
  connectionString: string,
  sslMode?: 'disable' | 'require' | 'verify-ca' | 'verify-full'
): string {
  if (!sslMode || sslMode === 'disable') return connectionString;
  try {
    const parsed = new URL(connectionString);
    if (parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode');
    }
    return parsed.toString();
  } catch {
    return connectionString;
  }
}

export function resolvePgSslOption(
  connectionString: string,
  options?: { caInput?: string; sslMode?: 'disable' | 'require' | 'verify-ca' | 'verify-full'; appEnv?: string }
): false | { rejectUnauthorized: boolean; ca?: string } | undefined {
  const isLocal = isLocalIsolatedDatabaseUrl(connectionString);
  const explicitDisable =
    options?.sslMode === 'disable' || /(?:\?|&)sslmode=disable(?:&|$)/i.test(connectionString);

  if (explicitDisable) {
    if (!isLocal && (options?.appEnv === 'production' || options?.appEnv === 'staging')) {
      throw new Error('SECURITY VIOLATION: sslmode=disable is forbidden for remote databases in staging/production.');
    }
    return false;
  }

  if (isLocal) {
    return undefined;
  }

  const ca = loadOptionalSslCa(options?.caInput);
  if ((options?.sslMode === 'verify-full' || options?.sslMode === 'verify-ca') && !ca) {
    throw new Error(
      `TLS verification (${options.sslMode}) failed: Supabase Root CA certificate not found. Place prod-ca-2021.crt at supabase/certs/supabase-ca.crt or configure DATABASE_SSL_CA.`
    );
  }

  // Enforce certificate verification by default for all remote PostgreSQL connections.
  return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
}

export function hasConfiguredSslCa(caInput?: string): boolean {
  return Boolean(loadOptionalSslCa(caInput));
}

export function resolvePoolMaxConnections(configuredMax?: number, nodeEnv?: string): number {
  if (typeof configuredMax === 'number' && Number.isInteger(configuredMax) && configuredMax >= 1 && configuredMax <= 100) {
    return configuredMax;
  }
  return nodeEnv === 'production' ? 10 : 15;
}

export function getPool(): Pool {
  if (globalThis.__smsPgPool) return globalThis.__smsPgPool;
  const env = getServerEnv();
  if (!env.DATABASE_URL) {
    throw new DomainError({
      code: ERROR_CODES.DATABASE_UNAVAILABLE,
      message: 'Database connection is not configured (DATABASE_URL missing).',
      httpStatus: 503,
      retryable: true,
    });
  }
  const ssl = resolvePgSslOption(env.DATABASE_URL, {
    caInput: env.DATABASE_SSL_CA,
    sslMode: env.DATABASE_SSL_MODE,
    appEnv: env.APP_ENV,
  });
  const connectionString = sanitizeDatabaseConnectionStringForSsl(env.DATABASE_URL, env.DATABASE_SSL_MODE);
  const pool = new Pool({
    connectionString,
    ...(ssl !== undefined ? { ssl } : {}),
    max: resolvePoolMaxConnections(env.DATABASE_POOL_MAX, env.NODE_ENV),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
  });
  globalThis.__smsPgPool = pool;
  return pool;
}

export function camelizeKey(key: string): string {
  return key.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

export function camelizeRow<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[camelizeKey(k)] = v;
  }
  return out;
}

export function camelizeRows<T extends Record<string, unknown>>(rows: T[]): Record<string, unknown>[] {
  return rows.map((r) => camelizeRow(r));
}

function camelizeDeepValue(val: unknown): unknown {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Date) return val;
  if (Array.isArray(val)) return val.map((item) => camelizeDeepValue(item));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[camelizeKey(k)] = camelizeDeepValue(v);
  }
  return out;
}

export function camelizeDeepRow<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  return camelizeDeepValue(row) as Record<string, unknown>;
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  options?: { retrySerialization?: boolean }
): Promise<T> {
  const maxAttempts = options?.retrySerialization ? 3 : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL statement_timeout = '15s'");
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      lastError = err;
      const code = (err as { code?: string })?.code;
      if (attempt < maxAttempts && (code === '40001' || code === '40P01')) {
        await new Promise((r) => setTimeout(r, 40 * attempt));
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
  throw lastError;
}

export interface RlsSessionContext {
  userId?: string | null;
  role?: 'anon' | 'authenticated';
}

/**
 * Runs a scoped transaction under PostgreSQL `anon` or `authenticated` role with
 * `request.jwt.claims` set locally, ensuring Supabase RLS policies execute natively
 * even over direct localhost `pg` connections.
 */
export async function withRlsTransaction<T>(
  ctx: RlsSessionContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return withTransaction(async (client) => {
    if (ctx.userId && ctx.role !== 'anon') {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [ctx.userId]);
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true)",
        [JSON.stringify({ sub: ctx.userId, role: 'authenticated' })]
      );
    } else {
      await client.query('SET LOCAL ROLE anon');
      await client.query("SELECT set_config('request.jwt.claim.sub', '', true)");
      await client.query("SELECT set_config('request.jwt.claims', '{}', true)");
    }
    return fn(client);
  });
}

export async function writeAuditLog(
  client: PoolClient,
  entry: {
    schoolId?: string | null;
    actorId?: string | null;
    actorRole?: string | null;
    operation: string;
    resourceType: string;
    resourceId?: string | null;
    result?: 'success' | 'denied' | 'failure';
    requestId?: string | null;
    reason?: string | null;
    changes?: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.audit_logs
       (school_id, actor_id, actor_role, operation, resource_type, resource_id, result, request_id, reason, changes_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
    [
      entry.schoolId ?? null,
      entry.actorId ?? null,
      entry.actorRole ?? null,
      entry.operation,
      entry.resourceType,
      entry.resourceId ?? null,
      entry.result ?? 'success',
      entry.requestId ?? null,
      entry.reason ?? null,
      JSON.stringify(entry.changes ?? {}),
    ]
  );
}

export async function enqueueOutboxEvent(
  client: PoolClient,
  event: {
    schoolId?: string | null;
    eventType: string;
    eventKey: string;
    payload: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.outbox_events (school_id, event_type, event_key, payload_json)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (event_key) DO NOTHING`,
    [event.schoolId ?? null, event.eventType, event.eventKey, JSON.stringify(event.payload)]
  );
}

export function hashPayload(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex');
}

export async function claimIdempotencyKey(
  client: PoolClient,
  params: {
    schoolId: string;
    actorId?: string | null;
    scope: string;
    key: string;
    payload: unknown;
  }
): Promise<{ replayResponse?: { status: number; body: unknown }; claimed: boolean }> {
  const payloadHash = hashPayload(params.payload);

  const insertRes = await client.query<{ id: string }>(
    `INSERT INTO public.idempotency_records
       (school_id, actor_id, operation_scope, idempotency_key, payload_hash, status)
     VALUES ($1, $2, $3, $4, $5, 'in_progress')
     ON CONFLICT (school_id, operation_scope, idempotency_key) DO NOTHING
     RETURNING id`,
    [params.schoolId, params.actorId ?? null, params.scope, params.key, payloadHash]
  );

  if (insertRes.rowCount && insertRes.rowCount > 0) {
    return { claimed: true };
  }

  const existing = await client.query<{
    payload_hash: string;
    status: string;
    response_status: number | null;
    response_body: unknown;
  }>(
    `SELECT payload_hash, status, response_status, response_body
     FROM public.idempotency_records
     WHERE school_id = $1 AND operation_scope = $2 AND idempotency_key = $3`,
    [params.schoolId, params.scope, params.key]
  );

  const row = existing.rows[0];
  if (!row) {
    throw new DomainError({
      code: ERROR_CODES.REQUEST_IN_PROGRESS,
      message: 'Request state could not be verified.',
      httpStatus: 409,
    });
  }

  if (row.payload_hash !== payloadHash) {
    throw new DomainError({
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Idempotency-Key reused with a different request payload.',
      httpStatus: 422,
    });
  }

  if (row.status === 'in_progress') {
    throw new DomainError({
      code: ERROR_CODES.REQUEST_IN_PROGRESS,
      message: 'An identical request is already being processed.',
      httpStatus: 409,
    });
  }

  return {
    claimed: false,
    replayResponse: {
      status: row.response_status ?? 200,
      body: row.response_body,
    },
  };
}

export async function completeIdempotencyKey(
  client: PoolClient,
  params: {
    schoolId: string;
    scope: string;
    key: string;
    status: 'completed' | 'failed';
    responseStatus: number;
    responseBody: unknown;
  }
): Promise<void> {
  await client.query(
    `UPDATE public.idempotency_records
     SET status = $4, response_status = $5, response_body = $6::jsonb
     WHERE school_id = $1 AND operation_scope = $2 AND idempotency_key = $3`,
    [
      params.schoolId,
      params.scope,
      params.key,
      params.status,
      params.responseStatus,
      JSON.stringify(params.responseBody ?? {}),
    ]
  );
}

export async function enforceRateLimit(
  bucketKey: string,
  maxAttempts: number,
  windowSeconds: number
): Promise<void> {
  const res = await dbQuery<{ attempt_count: number; retry_after_sec: number }>(
    `INSERT INTO public.rate_limit_buckets (bucket_key, attempt_count, window_started_at, blocked_until)
     VALUES ($1, 1, now(), NULL)
     ON CONFLICT (bucket_key) DO UPDATE SET
       attempt_count = CASE
         WHEN public.rate_limit_buckets.window_started_at + ($3 || ' seconds')::interval < now() THEN 1
         ELSE public.rate_limit_buckets.attempt_count + 1
       END,
       window_started_at = CASE
         WHEN public.rate_limit_buckets.window_started_at + ($3 || ' seconds')::interval < now() THEN now()
         ELSE public.rate_limit_buckets.window_started_at
       END,
       blocked_until = CASE
         WHEN (
           CASE
             WHEN public.rate_limit_buckets.window_started_at + ($3 || ' seconds')::interval < now() THEN 1
             ELSE public.rate_limit_buckets.attempt_count + 1
           END
         ) > $2 THEN now() + ($3 || ' seconds')::interval
         ELSE NULL
       END
     RETURNING
       attempt_count,
       GREATEST(1, EXTRACT(EPOCH FROM (window_started_at + ($3 || ' seconds')::interval - now()))::int) AS retry_after_sec`,
    [bucketKey, maxAttempts, String(windowSeconds)]
  );

  const row = res.rows[0];
  if (row && row.attempt_count > maxAttempts) {
    throw new DomainError({
      code: ERROR_CODES.RATE_LIMITED,
      message: `Too many requests. Please try again in ${row.retry_after_sec} seconds.`,
      httpStatus: 429,
      retryable: true,
      headers: { 'Retry-After': String(row.retry_after_sec) },
    });
  }
}
