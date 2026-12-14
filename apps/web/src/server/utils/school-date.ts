/**
 * Canonical school-local calendar date helper (IST / Asia/Kolkata) so counter
 * cash collections, drawer closings, and ledger exports never split across UTC midnight.
 */
export function getSchoolLocalDateIso(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}
