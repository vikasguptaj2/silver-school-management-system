/**
 * Integer-paise monetary helpers for all INR calculations (PAY-01 / 05_PAYMENT_SECURITY.md).
 * Never perform financial arithmetic in IEEE-754 floating point rupees.
 */

export const MAX_SAFE_PAISE = 100_000_000_00; // ₹1,000,000,000.00 upper bound well below MAX_SAFE_INTEGER

export function assertValidPaise(value: unknown, fieldName = 'amountPaise'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_SAFE_PAISE) {
    throw new Error(`Invalid integer paise value for ${fieldName}`);
  }
  return value;
}

export function assertPositivePaise(value: unknown, fieldName = 'amountPaise'): number {
  const checked = assertValidPaise(value, fieldName);
  if (checked <= 0) {
    throw new Error(`${fieldName} must be greater than zero paise`);
  }
  return checked;
}

export function rupeesToPaise(rupees: number | string): number {
  const num = typeof rupees === 'string' ? Number(rupees.trim()) : rupees;
  if (!Number.isFinite(num) || num < 0) {
    throw new Error('Invalid rupee amount');
  }
  const paise = Math.round(num * 100);
  return assertValidPaise(paise, 'rupeesToPaise');
}

export function paiseToRupees(paise: number): number {
  assertValidPaise(paise, 'paiseToRupees');
  return paise / 100;
}

export function formatInrFromPaise(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.trunc(paise) : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: safe % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe / 100);
}
