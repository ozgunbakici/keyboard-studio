import {describe, expect, it} from 'vitest';
import {addDays, dayKey, habitStatus, weekdayIndex, weeklySummary} from './habit';
import type {TypingRecord} from './store';

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const rec = (time: number, minutes: number, wpm = 40, accuracy = 0.95): TypingRecord => ({
  at: time, kind: 'practice', source: 'x', label: 'x', durationMs: minutes * 60000, wpm, raw: wpm, accuracy, chars: Math.round(minutes * wpm * 5), errors: 0, keys: {},
});

describe('days', () => {
  it('uses local calendar days, also around midnight', () => {
    expect(dayKey(at(2026, 3, 9, 23, 59))).toBe('2026-03-09');
    expect(dayKey(at(2026, 3, 10, 0, 1))).toBe('2026-03-10');
  });
  it('adds days across month, year and DST changes', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
  });
  it('numbers weekdays from Monday', () => {
    expect(weekdayIndex('2026-12-07')).toBe(0);
    expect(weekdayIndex('2026-12-13')).toBe(6);
  });
});

describe('habitStatus', () => {
  const now = at(2026, 12, 5, 15);
  it('sums the minutes of today', () => {
    const h = habitStatus([rec(at(2026, 12, 5, 9), 3), rec(at(2026, 12, 5, 14), 4)], 10, now);
    expect(h.todayMinutes).toBeCloseTo(7);
    expect(h.goalMet).toBe(false);
  });
  it('keeps the streak through an unfinished today', () => {
    const records = [rec(at(2026, 12, 2), 10), rec(at(2026, 12, 3), 12), rec(at(2026, 12, 4), 10), rec(at(2026, 12, 5, 9), 2)];
    expect(habitStatus(records, 10, now).streak).toBe(3);
  });
  it('counts today once the goal is met', () => {
    const records = [rec(at(2026, 12, 4), 10), rec(at(2026, 12, 5, 9), 6), rec(at(2026, 12, 5, 11), 4)];
    const h = habitStatus(records, 10, now);
    expect(h.goalMet).toBe(true);
    expect(h.streak).toBe(2);
  });
  it('breaks when yesterday was missed', () => {
    const h = habitStatus([rec(at(2026, 12, 3), 10), rec(at(2026, 12, 5, 9), 10)], 10, now);
    expect(h.streak).toBe(1);
    expect(h.best).toBe(1);
  });
  it('is zero without practice, and finds the best streak in the past', () => {
    expect(habitStatus([], 10, now).streak).toBe(0);
    const old = [1, 2, 3, 4, 8].map((d) => rec(at(2026, 11, d), 10));
    expect(habitStatus(old, 10, now)).toMatchObject({streak: 0, best: 4});
  });
  it('treats late night and early morning as different days', () => {
    const records = [rec(at(2026, 12, 3, 23, 59), 10), rec(at(2026, 12, 4, 0, 1), 10)];
    expect(habitStatus(records, 10, at(2026, 12, 4, 8)).streak).toBe(2);
  });
  it('keeps counting across the spring DST day', () => {
    const records = [28, 29, 30].map((d) => rec(at(2026, 3, d), 10));
    expect(habitStatus(records, 10, at(2026, 3, 30, 20)).streak).toBe(3);
  });
});

describe('weeklySummary', () => {
  const now = at(2026, 12, 5, 15);
  it('compares the last 7 days with the 7 before', () => {
    const records = [rec(at(2026, 12, 5), 10, 50, 1), rec(at(2026, 12, 1), 10, 30, 0.9), rec(at(2026, 11, 28), 5, 20, 0.8), rec(at(2026, 11, 27), 5, 20, 0.8), rec(at(2026, 11, 20), 100)];
    const w = weeklySummary(records, now);
    expect(w.current.minutes).toBeCloseTo(20);
    expect(w.current.days).toBe(2);
    expect(w.current.wpm).toBeCloseTo(40);
    expect(w.current.accuracy).toBeCloseTo(0.95, 1);
    expect(w.previous.minutes).toBeCloseTo(10);
    expect(w.previous.days).toBe(2);
    expect(w.previous.wpm).toBeCloseTo(20);
  });
  it('builds a 7-day strip ending today', () => {
    const w = weeklySummary([rec(at(2026, 12, 4), 6)], now);
    expect(w.strip).toHaveLength(7);
    expect(w.strip[6]).toMatchObject({key: '2026-12-05', today: true, weekday: 5});
    expect(w.strip[5].minutes).toBeCloseTo(6);
    expect(w.strip[0].key).toBe('2026-11-29');
  });
  it('has no averages without runs', () => {
    expect(weeklySummary([], now).current).toEqual({minutes: 0, wpm: null, accuracy: null, days: 0});
  });
});
