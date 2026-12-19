import { describe, expect, it } from 'vitest';
import {
  MONTH_NAMES, WEEKS_IN_2027, YEAR, addDays, daysInMonth, daysInYear, diffDays, formatLong, formatShort,
  fromEpochDay, isIn2027, isValidYMD, isoWeek, monthGrid, parseYMD, relativeDays, toEpochDay, toYMD, todayYMD,
  week2027Of, weekEnd2027, weekStart2027, weekdayIndex,
} from './dates';

describe('2027 calendar facts', () => {
  it('1 January 2027 is a Friday', () => {
    expect(weekdayIndex('2027-01-01')).toBe(4);
    expect(formatLong('2027-01-01')).toBe('Friday 1 January 2027');
  });

  it('2027 has 365 days and is not a leap year', () => {
    expect(daysInYear(YEAR)).toBe(365);
    expect(daysInMonth(YEAR, 2)).toBe(28);
    const total = MONTH_NAMES.reduce((n, _, i) => n + daysInMonth(YEAR, i + 1), 0);
    expect(total).toBe(365);
    expect(diffDays('2027-01-01', '2027-12-31')).toBe(364);
  });

  it('31 December 2027 is a Friday', () => {
    expect(weekdayIndex('2027-12-31')).toBe(4);
  });

  it('agrees with the platform Date for every day of 2027', () => {
    let date = '2027-01-01';
    for (let i = 0; i < 365; i++) {
      const [y, m, d] = date.split('-').map(Number) as [number, number, number];
      const local = new Date(y, m - 1, d, 12);
      expect(weekdayIndex(date)).toBe((local.getDay() + 6) % 7);
      date = addDays(date, 1);
    }
    expect(date).toBe('2028-01-01');
  });
});

describe('parsing and formatting', () => {
  it('parses real dates only', () => {
    expect(parseYMD('2027-03-09')).toEqual({ year: 2027, month: 3, day: 9 });
    for (const bad of ['2027-02-29', '2027-13-01', '2027-00-10', '2027-1-1', '27-01-01', '', 'tomorrow', null, 20270101]) {
      expect(parseYMD(bad)).toBeNull();
      expect(isValidYMD(bad)).toBe(false);
    }
    expect(isValidYMD('2028-02-29')).toBe(true);
  });

  it('knows which dates are in 2027', () => {
    expect(isIn2027('2027-06-15')).toBe(true);
    expect(isIn2027('2026-12-31')).toBe(false);
    expect(isIn2027('2028-01-01')).toBe(false);
    expect(isIn2027('nope')).toBe(false);
  });

  it('pads and formats', () => {
    expect(toYMD(2027, 1, 4)).toBe('2027-01-04');
    expect(formatShort('2027-01-04')).toBe('Mon 4 Jan');
    expect(formatShort('2026-12-18')).toBe('Fri 18 Dec 2026');
    expect(formatLong('bad')).toBe('');
  });

  it('describes relative days', () => {
    expect(relativeDays('2027-01-01', '2027-01-01')).toBe('today');
    expect(relativeDays('2027-01-01', '2027-01-02')).toBe('tomorrow');
    expect(relativeDays('2027-01-02', '2027-01-01')).toBe('yesterday');
    expect(relativeDays('2026-12-18', '2027-01-01')).toBe('in 14 days');
    expect(relativeDays('2027-01-10', '2027-01-01')).toBe('9 days ago');
  });
});

describe('date arithmetic', () => {
  it('round-trips epoch days', () => {
    expect(toEpochDay('1970-01-01')).toBe(0);
    expect(fromEpochDay(toEpochDay('2027-07-19'))).toBe('2027-07-19');
  });

  it('adds days across months, years and DST changes', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-13', 2)).toBe('2027-03-15'); // US spring-forward weekend
    expect(addDays('2027-11-06', 2)).toBe('2027-11-08'); // US fall-back weekend
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('throws on invalid input rather than guessing', () => {
    expect(() => addDays('2027-02-30', 1)).toThrow(RangeError);
  });
});

describe('todayYMD uses the local calendar, not UTC', () => {
  it('reads local date parts', () => {
    expect(todayYMD(new Date(2027, 0, 1, 0, 5))).toBe('2027-01-01');
    expect(todayYMD(new Date(2027, 0, 1, 23, 55))).toBe('2027-01-01');
    expect(todayYMD(new Date(2026, 11, 18, 9))).toBe('2026-12-18');
  });
});

describe('ISO weeks', () => {
  it('matches known ISO week numbers', () => {
    expect(isoWeek('2027-01-01')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2027-01-03')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2027-01-04')).toEqual({ year: 2027, week: 1 });
    expect(isoWeek('2027-12-31')).toEqual({ year: 2027, week: 52 });
    expect(isoWeek('2028-01-02')).toEqual({ year: 2027, week: 52 });
    expect(isoWeek('2028-01-03')).toEqual({ year: 2028, week: 1 });
    expect(isoWeek('2026-12-18')).toEqual({ year: 2026, week: 51 });
    expect(isoWeek('2024-12-30')).toEqual({ year: 2025, week: 1 });
    expect(isoWeek('2021-01-03')).toEqual({ year: 2020, week: 53 });
  });

  it('2027 has exactly 52 ISO weeks', () => {
    const weeks = new Set<number>();
    for (let d = '2026-12-20'; d <= '2028-01-15'; d = addDays(d, 1)) {
      const w = week2027Of(d);
      if (w !== null) weeks.add(w);
    }
    expect(weeks.size).toBe(WEEKS_IN_2027);
    expect(Math.max(...weeks)).toBe(52);
  });

  it('maps dates to 2027 weeks and back', () => {
    expect(week2027Of('2027-01-02')).toBeNull();
    expect(week2027Of('2027-01-04')).toBe(1);
    expect(week2027Of('2027-01-10')).toBe(1);
    expect(week2027Of('2027-01-11')).toBe(2);
    expect(week2027Of('garbage')).toBeNull();
    expect(weekStart2027(1)).toBe('2027-01-04');
    expect(weekEnd2027(1)).toBe('2027-01-10');
    expect(weekStart2027(52)).toBe('2027-12-27');
    expect(weekEnd2027(52)).toBe('2028-01-02');
    for (let w = 1; w <= 52; w++) {
      expect(weekdayIndex(weekStart2027(w))).toBe(0);
      expect(week2027Of(weekStart2027(w))).toBe(w);
      expect(week2027Of(weekEnd2027(w))).toBe(w);
    }
  });
});

describe('monthGrid', () => {
  it('starts weeks on Monday: January 2027 begins on a Friday', () => {
    const jan = monthGrid(2027, 1);
    expect(jan[0]).toEqual([null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(jan[1]?.[0]).toBe('2027-01-04');
  });

  it('covers every day of 2027 exactly once, in rows of seven', () => {
    const seen: string[] = [];
    for (let month = 1; month <= 12; month++) {
      for (const week of monthGrid(2027, month)) {
        expect(week).toHaveLength(7);
        week.forEach((cell, column) => {
          if (cell === null) return;
          expect(weekdayIndex(cell)).toBe(column);
          seen.push(cell);
        });
      }
    }
    expect(seen).toHaveLength(365);
    expect(new Set(seen).size).toBe(365);
    expect(seen[0]).toBe('2027-01-01');
    expect(seen[364]).toBe('2027-12-31');
  });

  it('handles a month that starts on Monday and one that ends on Sunday', () => {
    expect(monthGrid(2027, 2)[0]?.[0]).toBe('2027-02-01');
    expect(monthGrid(2027, 2)).toHaveLength(4);
    expect(monthGrid(2027, 10).at(-1)?.[6]).toBe('2027-10-31');
  });
});
