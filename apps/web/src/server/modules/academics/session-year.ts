import type { PoolClient } from 'pg';
import { parseAcademicSession } from '@sdicusasa/shared';
import { dbQuery } from '../../db/pool';

/**
 * Extracts the 4-digit start year from an academic session name or date,
 * falling back dynamically to the current April-to-March academic start year.
 */
export function extractSessionStartYear(sessionNameOrDate?: string | null): number {
  return parseAcademicSession(sessionNameOrDate).startYear;
}

/**
 * Resolves the authoritative 4-digit academic/sequence year prefix from the
 * requested academic session (or active school default session), never hardcoding years.
 */
export async function resolveSessionYearCode(
  schoolId: string,
  options?: { academicSessionId?: string | null; client?: PoolClient; preferStartDate?: string | null }
): Promise<number> {
  const exec = (sql: string, params: unknown[]) =>
    options?.client ? options.client.query<{ name: string; start_date: string }>(sql, params) : dbQuery<{ name: string; start_date: string }>(sql, params);

  if (options?.academicSessionId) {
    const res = await exec(
      `SELECT name, start_date::text FROM public.academic_sessions WHERE school_id = $1 AND id = $2 LIMIT 1`,
      [schoolId, options.academicSessionId]
    );
    const row = res.rows[0];
    if (row) {
      return parseAcademicSession({ name: row.name, startDate: row.start_date }).startYear;
    }
  }

  const defRes = await exec(
    `SELECT name, start_date::text
     FROM public.academic_sessions
     WHERE school_id = $1
     ORDER BY is_default DESC, (status = 'active') DESC, start_date DESC
     LIMIT 1`,
    [schoolId]
  );
  const defRow = defRes.rows[0];
  if (defRow) {
    return parseAcademicSession({ name: defRow.name, startDate: defRow.start_date }).startYear;
  }

  if (options?.preferStartDate) {
    return parseAcademicSession({ startDate: options.preferStartDate }).startYear;
  }

  return parseAcademicSession().startYear;
}
