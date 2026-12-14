import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { ERROR_CODES } from '@sdicusasa/shared';
import { getServerEnv } from '../config/env';
import { DomainError } from '../observability/http';

/**
 * Validates Authorization: Bearer <CRON_SECRET> using constant-time comparison.
 * Rejects missing, placeholder, short, or mismatched scheduler credentials.
 */
export function verifyCronSecretRequest(req: NextRequest): void {
  const env = getServerEnv();
  const configuredSecret = (env.CRON_SECRET || '').trim();
  const authHeader = (req.headers.get('authorization') || '').trim();

  if (
    !configuredSecret ||
    configuredSecret.length < 16 ||
    configuredSecret.includes('replace_with_') ||
    !authHeader.startsWith('Bearer ')
  ) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Unauthorized scheduler call.',
      httpStatus: 401,
    });
  }

  const presentedToken = authHeader.slice('Bearer '.length).trim();
  const expectedBuf = Buffer.from(configuredSecret, 'utf8');
  const providedBuf = Buffer.from(presentedToken, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    throw new DomainError({
      code: ERROR_CODES.ACCESS_DENIED,
      message: 'Unauthorized scheduler call.',
      httpStatus: 401,
    });
  }
}
