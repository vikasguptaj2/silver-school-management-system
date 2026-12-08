import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAcademicSession,
  getCalendarYearForAcademicMonth,
  formatAcademicMonth,
  getAcademicMonthsForSession,
  cleanMonthName,
} from './academic-session';

describe('Academic Session Month/Year Resolution', () => {
  it('resolves Session 2026–27 + April => 2026', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2026–27', 'April'), 2026);
    assert.strictEqual(formatAcademicMonth('2026–27', 'April'), 'April 2026');
  });

  it('resolves Session 2026–27 + December => 2026', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2026–27', 'December'), 2026);
    assert.strictEqual(formatAcademicMonth('2026–27', 'December'), 'December 2026');
  });

  it('resolves Session 2026–27 + January => 2027', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2026–27', 'January'), 2027);
    assert.strictEqual(formatAcademicMonth('2026–27', 'January'), 'January 2027');
  });

  it('resolves Session 2026–27 + February => 2027', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2026–27', 'February'), 2027);
    assert.strictEqual(formatAcademicMonth('2026–27', 'February'), 'February 2027');
  });

  it('resolves Session 2026–27 + March => 2027', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2026–27', 'March'), 2027);
    assert.strictEqual(formatAcademicMonth('2026–27', 'March'), 'March 2027');
  });

  it('resolves Session 2025–26 + January => 2026', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2025–26', 'January'), 2026);
    assert.strictEqual(formatAcademicMonth('2025–26', 'January'), 'January 2026');
  });

  it('resolves Session 2025–26 + March => 2026', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2025–26', 'March'), 2026);
    assert.strictEqual(formatAcademicMonth('2025–26', 'March'), 'March 2026');
  });

  it('supports hyphen (2026-27) as well as en-dash (2026–27)', () => {
    assert.strictEqual(getCalendarYearForAcademicMonth('2026-27', 'January'), 2027);
    assert.strictEqual(getCalendarYearForAcademicMonth('2026-27', 'August'), 2026);
  });

  it('generates full 12-month sequence from April to March with correct years', () => {
    const months = getAcademicMonthsForSession('2026–27');
    assert.strictEqual(months.length, 12);
    assert.strictEqual(months[0].label, 'April 2026');
    assert.strictEqual(months[8].label, 'December 2026');
    assert.strictEqual(months[9].label, 'January 2027');
    assert.strictEqual(months[10].label, 'February 2027');
    assert.strictEqual(months[11].label, 'March 2027');
  });

  it('cleans month names from full labels or case variants', () => {
    assert.strictEqual(cleanMonthName('January 2027'), 'January');
    assert.strictEqual(cleanMonthName('august'), 'August');
    assert.strictEqual(cleanMonthName('dec'), 'December');
  });
});
