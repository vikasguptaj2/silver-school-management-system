const SENSITIVE_KEY_PATTERN = /(password|secret|token|cookie|authorization|signature|aadhaar|pan_number|upi_vpa|pin|key|rawBody|encrypted_password)/i;

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > 500 ? `${value.slice(0, 500)}...[truncated]` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactSensitiveData(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitiveData(v, depth + 1);
    }
  }
  return out;
}

export interface LogEvent {
  severity: 'info' | 'warn' | 'error';
  requestId: string;
  operation: string;
  schoolId?: string;
  actorId?: string;
  role?: string;
  resultCode?: string;
  httpStatus?: number;
  latencyMs?: number;
  resourceId?: string;
  message?: string;
  meta?: Record<string, unknown>;
}

export function logStructured(event: LogEvent): void {
  const payload = {
    timestampUtc: new Date().toISOString(),
    ...event,
    ...(event.meta ? { meta: redactSensitiveData(event.meta) } : {}),
  };
  const line = JSON.stringify(payload);
  if (event.severity === 'error') {
    console.error(line);
  } else if (event.severity === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}
