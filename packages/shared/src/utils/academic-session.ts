/**
 * Academic Session & Month/Year Utilities for Indian School Calendar (April to March)
 *
 * Business Rule:
 * An academic session "YYYY–YY" (or "YYYY-YY") starts in April of YYYY and concludes in March of YYYY+1.
 * - April through December belongs to the session start year (YYYY).
 * - January through March belongs to the session end year (YYYY + 1).
 */

export const ACADEMIC_MONTHS = [
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
  'January',
  'February',
  'March',
] as const;

export type AcademicMonth = (typeof ACADEMIC_MONTHS)[number];

export interface AcademicSessionDescriptor {
  name?: string;
  startDate?: string | Date;
  startYear?: number;
  endYear?: number;
  sessionName?: string;
}

export interface AcademicSessionInfo extends AcademicSessionDescriptor {
  startYear: number;
  endYear: number;
  sessionName: string; // e.g. "2026-27"
}

export type AcademicSessionInput =
  | string
  | number
  | AcademicSessionDescriptor
  | null
  | undefined;

export interface AcademicMonthInfo {
  month: AcademicMonth;
  year: number;
  label: string; // e.g. "January 2027"
  monthIndex: number; // 1-12 (Jan=1, Apr=4, Dec=12)
}

/**
 * Normalizes input month name to the canonical AcademicMonth title-case string.
 * Supports strings like "January 2027", "january", "JAN", "Jan 2027", etc.
 */
export function cleanMonthName(monthInput?: string | null): AcademicMonth | null {
  if (!monthInput || typeof monthInput !== 'string') return null;
  const trimmed = monthInput.trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') return null;

  // Extract first word (in case input is "January 2027")
  const firstWord = trimmed.split(/[\s_-]+/)[0].toLowerCase();

  const found = ACADEMIC_MONTHS.find(
    (m) => m.toLowerCase() === firstWord || m.toLowerCase().startsWith(firstWord)
  );

  return found || null;
}

/**
 * Returns 1-based calendar month number (1 = Jan, ..., 12 = Dec).
 */
export function getMonthNumber(month: string): number {
  const clean = cleanMonthName(month);
  switch (clean) {
    case 'January':
      return 1;
    case 'February':
      return 2;
    case 'March':
      return 3;
    case 'April':
      return 4;
    case 'May':
      return 5;
    case 'June':
      return 6;
    case 'July':
      return 7;
    case 'August':
      return 8;
    case 'September':
      return 9;
    case 'October':
      return 10;
    case 'November':
      return 11;
    case 'December':
      return 12;
    default:
      return 0;
  }
}

/**
 * Determines whether a month falls in the second calendar year of the academic cycle (Jan-Mar).
 */
export function isSecondYearAcademicMonth(month: string | number): boolean {
  if (typeof month === 'number') {
    return month >= 1 && month <= 3;
  }
  const monthNum = getMonthNumber(month);
  return monthNum >= 1 && monthNum <= 3;
}

/**
 * Parses academic session from name, object, date, or number.
 * Supports: "2026-27", "2026–27" (en-dash), "2026—27" (em-dash), "2026-2027", 2026,
 * or objects containing { name, startDate, startYear, endYear }.
 * Fallback derives current academic session dynamically from the current date (no hardcoded year).
 */
export function parseAcademicSession(
  session?: AcademicSessionInput
): AcademicSessionInfo {
  let rawStr = '';

  if (typeof session === 'number') {
    const startYear = session;
    const endYear = session + 1;
    return {
      startYear,
      endYear,
      sessionName: `${startYear}-${String(endYear).slice(-2)}`,
    };
  }

  if (typeof session === 'object' && session !== null) {
    if ('startYear' in session && typeof session.startYear === 'number') {
      const startYear = session.startYear;
      const endYear =
        'endYear' in session && typeof session.endYear === 'number'
          ? session.endYear
          : startYear + 1;
      return {
        startYear,
        endYear,
        sessionName:
          'sessionName' in session && typeof session.sessionName === 'string'
            ? session.sessionName
            : `${startYear}-${String(endYear).slice(-2)}`,
      };
    }
    if ('name' in session && typeof session.name === 'string' && session.name) {
      rawStr = session.name;
    } else if ('startDate' in session && session.startDate) {
      const d =
        typeof session.startDate === 'string'
          ? new Date(session.startDate)
          : session.startDate;
      if (!isNaN(d.getTime())) {
        const calYear = d.getUTCFullYear();
        const calMonth = d.getUTCMonth() + 1;
        const startYear = calMonth >= 4 ? calYear : calYear - 1;
        const endYear = startYear + 1;
        return {
          startYear,
          endYear,
          sessionName: `${startYear}-${String(endYear).slice(-2)}`,
        };
      }
    }
  } else if (typeof session === 'string') {
    rawStr = session;
  }

  const trimmed = rawStr.trim();

  // Match "YYYY-YY", "YYYY–YY", "YYYY/YY", "YYYY-YYYY", "YYYY–YYYY"
  const rangeMatch = trimmed.match(/^(\d{4})\s*[-–—/]\s*(\d{2,4})$/);
  if (rangeMatch) {
    const startYear = parseInt(rangeMatch[1], 10);
    const rawEnd = rangeMatch[2];
    const endYear =
      rawEnd.length === 2
        ? Math.floor(startYear / 100) * 100 + parseInt(rawEnd, 10)
        : parseInt(rawEnd, 10);
    return {
      startYear,
      endYear,
      sessionName: `${startYear}-${String(endYear).slice(-2)}`,
    };
  }

  // Match ISO date strings e.g. "2035-04-01" or "2035-02-15" (April-March cycle)
  const isoDateMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (isoDateMatch) {
    const calYear = parseInt(isoDateMatch[1], 10);
    const calMonth = parseInt(isoDateMatch[2], 10);
    const startYear = calMonth >= 4 ? calYear : calYear - 1;
    const endYear = startYear + 1;
    return {
      startYear,
      endYear,
      sessionName: `${startYear}-${String(endYear).slice(-2)}`,
    };
  }

  // Match standalone 4-digit year e.g. "2026"
  const singleYearMatch = trimmed.match(/^(\d{4})$/);
  if (singleYearMatch) {
    const startYear = parseInt(singleYearMatch[1], 10);
    const endYear = startYear + 1;
    return {
      startYear,
      endYear,
      sessionName: `${startYear}-${String(endYear).slice(-2)}`,
    };
  }

  // Dynamic fallback based on current system date (April to March cycle)
  const now = new Date();
  const currentCalYear = now.getFullYear();
  const currentMonthNum = now.getMonth() + 1; // 1-12
  const startYear = currentMonthNum >= 4 ? currentCalYear : currentCalYear - 1;
  const endYear = startYear + 1;

  return {
    startYear,
    endYear,
    sessionName: `${startYear}-${String(endYear).slice(-2)}`,
  };
}

/**
 * Returns the exact 4-digit calendar year for a given month within an academic session.
 * - April–December => session.startYear
 * - January–March  => session.startYear + 1 (session.endYear)
 */
export function getCalendarYearForAcademicMonth(
  session: AcademicSessionInput,
  month: string | number
): number {
  const sessionInfo = parseAcademicSession(session);
  return isSecondYearAcademicMonth(month) ? sessionInfo.endYear : sessionInfo.startYear;
}

/**
 * Formats month name and calendar year into canonical string, e.g. "January 2027", "April 2026".
 */
export function formatAcademicMonth(
  session: AcademicSessionInput,
  month: string
): string {
  const clean = cleanMonthName(month) || month;
  const year = getCalendarYearForAcademicMonth(session, clean);
  return `${clean} ${year}`;
}

/**
 * Generates the full 12-month array (April -> March) with resolved calendar years and labels.
 */
export function getAcademicMonthsForSession(
  session: AcademicSessionInput
): AcademicMonthInfo[] {
  const sessionInfo = parseAcademicSession(session);
  return ACADEMIC_MONTHS.map((month) => {
    const year = isSecondYearAcademicMonth(month) ? sessionInfo.endYear : sessionInfo.startYear;
    const monthIndex = getMonthNumber(month);
    return {
      month,
      year,
      label: `${month} ${year}`,
      monthIndex,
    };
  });
}

/**
 * Returns the default academic month label for the session matching the current date,
 * or the first month (April YYYY) if the current date is outside the session.
 */
export function getDefaultAcademicMonth(
  session: AcademicSessionInput
): AcademicMonthInfo {
  const months = getAcademicMonthsForSession(session);
  const now = new Date();
  const currentMonthNum = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  const found = months.find((m) => m.monthIndex === currentMonthNum && m.year === currentYear);
  if (found) return found;

  const currentMonthName = ACADEMIC_MONTHS.find((m) => getMonthNumber(m) === currentMonthNum);
  if (currentMonthName) {
    const match = months.find((m) => m.month === currentMonthName);
    if (match) return match;
  }

  return months[4] || months[0]; // August or April
}
