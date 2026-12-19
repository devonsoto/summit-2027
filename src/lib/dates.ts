/**
 * Date helpers that work on local-calendar strings ('YYYY-MM-DD').
 *
 * Nothing here ever calls `new Date('YYYY-MM-DD')`: that form is parsed as UTC
 * midnight and shows up as the previous day west of Greenwich. Arithmetic is
 * done on whole "epoch days" through Date.UTC, which has no time-zone or DST
 * component, and "today" is read from the device's local clock.
 */
import type { YMD } from '../types';

export const YEAR = 2027;
export const YEAR_START: YMD = '2027-01-01';
export const YEAR_END: YMD = '2027-12-31';
/** Monday of ISO week 1 of 2027. */
export const WEEK1_START: YMD = '2027-01-04';
/** 2027 has 52 ISO weeks (its last Thursday, 30 Dec, falls in week 52). */
export const WEEKS_IN_2027 = 52;

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;
/** Monday-first. */
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

const MS_PER_DAY = 86_400_000;
const pad2 = (n: number): string => String(n).padStart(2, '0');

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** month is 1–12. */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

export function toYMD(year: number, month: number, day: number): YMD {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

/** Strict parse; returns null for anything that is not a real calendar date. */
export function parseYMD(value: unknown): DateParts | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1900 || year > 2200) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function isValidYMD(value: unknown): value is YMD {
  return parseYMD(value) !== null;
}

export function isIn2027(value: unknown): value is YMD {
  return parseYMD(value)?.year === YEAR;
}

function mustParse(date: YMD): DateParts {
  const parts = parseYMD(date);
  if (!parts) throw new RangeError(`Invalid date: ${String(date)}`);
  return parts;
}

/** Whole days since 1970-01-01, independent of time zone. */
export function toEpochDay(date: YMD): number {
  const { year, month, day } = mustParse(date);
  return Math.round(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function fromEpochDay(epochDay: number): YMD {
  const d = new Date(epochDay * MS_PER_DAY);
  return toYMD(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: YMD, days: number): YMD {
  return fromEpochDay(toEpochDay(date) + days);
}

/** Days from `from` to `to` (positive when `to` is later). */
export function diffDays(from: YMD, to: YMD): number {
  return toEpochDay(to) - toEpochDay(from);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(date: YMD): number {
  const { year, month, day } = mustParse(date);
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

/** Today's date on the device's local calendar. */
export function todayYMD(now: Date = new Date()): YMD {
  return toYMD(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** ISO-8601 week number and the ISO year it belongs to. */
export function isoWeek(date: YMD): { year: number; week: number } {
  const thursday = addDays(date, 3 - weekdayIndex(date));
  const year = mustParse(thursday).year;
  const week = Math.floor(diffDays(toYMD(year, 1, 1), thursday) / 7) + 1;
  return { year, week };
}

/** ISO week of 2027 (1–52) that contains the date, or null (1–3 Jan 2027 belong to 2026-W53). */
export function week2027Of(date: YMD): number | null {
  if (!isValidYMD(date)) return null;
  const iso = isoWeek(date);
  return iso.year === YEAR ? iso.week : null;
}

/** Monday that starts the given ISO week of 2027. */
export function weekStart2027(week: number): YMD {
  return addDays(WEEK1_START, 7 * (week - 1));
}

export function weekEnd2027(week: number): YMD {
  return addDays(weekStart2027(week), 6);
}

/**
 * Month laid out in Monday-first weeks; cells outside the month are null.
 * month is 1–12.
 */
export function monthGrid(year: number, month: number): (YMD | null)[][] {
  const lead = weekdayIndex(toYMD(year, month, 1));
  const cells: (YMD | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysInMonth(year, month); day++) cells.push(toYMD(year, month, day));
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (YMD | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** 'Friday 1 January 2027' */
export function formatLong(date: YMD): string {
  const p = parseYMD(date);
  if (!p) return '';
  return `${WEEKDAY_NAMES[weekdayIndex(date)]} ${p.day} ${MONTH_NAMES[p.month - 1]} ${p.year}`;
}

/** 'Fri 1 Jan' (the year is added when it is not 2027). */
export function formatShort(date: YMD): string {
  const p = parseYMD(date);
  if (!p) return '';
  const base = `${WEEKDAY_NAMES[weekdayIndex(date)]?.slice(0, 3)} ${p.day} ${MONTH_NAMES[p.month - 1]?.slice(0, 3)}`;
  return p.year === YEAR ? base : `${base} ${p.year}`;
}

/** 'in 12 days', 'tomorrow', 'today', '3 days ago'. */
export function relativeDays(from: YMD, to: YMD): string {
  const n = diffDays(from, to);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
