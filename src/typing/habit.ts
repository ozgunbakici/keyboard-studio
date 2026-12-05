import type {TypingRecord} from './store';

/*
 * Daily practice habit. Time per run is the record's `durationMs` (the active typing time of the run).
 * Days are local calendar days (the user's time zone), keyed "YYYY-MM-DD". A record belongs to the day it was finished on.
 * The goal is applied to the whole history as it is now: changing it re-judges past days too.
 */

const pad = (n: number) => String(n).padStart(2, '0');

export const dayKey = (at: number | Date) => {
  const d = typeof at === 'number' ? new Date(at) : at;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Moves a day key by whole calendar days; goes through the calendar, so DST changes cannot skip or repeat a day. */
export const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
};

/** 0 = Monday … 6 = Sunday. */
export const weekdayIndex = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
};

export const minutesByDay = (records: TypingRecord[]) => {
  const days = new Map<string, number>();
  for (const r of records) {
    const key = dayKey(r.at);
    days.set(key, (days.get(key) ?? 0) + r.durationMs / 60000);
  }
  return days;
};

export type Habit = {todayMinutes: number; goalMinutes: number; goalMet: boolean; streak: number; best: number};

export const habitStatus = (records: TypingRecord[], goalMinutes: number, now = Date.now()): Habit => {
  const days = minutesByDay(records);
  const met = (key: string) => (days.get(key) ?? 0) >= goalMinutes;
  const today = dayKey(now);
  // Today only extends the streak once the goal is reached; until then the streak stands on yesterday.
  let streak = 0;
  for (let key = met(today) ? today : addDays(today, -1); met(key); key = addDays(key, -1)) streak++;
  let best = 0;
  let run = 0;
  let prev = '';
  for (const key of [...days.keys()].filter(met).sort()) {
    run = prev && addDays(prev, 1) === key ? run + 1 : 1;
    best = Math.max(best, run);
    prev = key;
  }
  const todayMinutes = days.get(today) ?? 0;
  return {todayMinutes, goalMinutes, goalMet: todayMinutes >= goalMinutes, streak, best: Math.max(best, streak)};
};

export type WeekTotals = {minutes: number; wpm: number | null; accuracy: number | null; days: number};

const totals = (records: TypingRecord[], from: string, to: string): WeekTotals => {
  const inRange = records.filter((r) => {
    const key = dayKey(r.at);
    return key >= from && key <= to;
  });
  const ms = inRange.reduce((a, r) => a + r.durationMs, 0);
  const chars = inRange.reduce((a, r) => a + r.chars, 0);
  return {
    minutes: ms / 60000,
    // Speed is weighted by time and accuracy by characters, so a few-second warm-up does not count as much as a long run.
    wpm: ms ? inRange.reduce((a, r) => a + r.wpm * r.durationMs, 0) / ms : null,
    accuracy: chars ? inRange.reduce((a, r) => a + r.accuracy * r.chars, 0) / chars : null,
    days: new Set(inRange.map((r) => dayKey(r.at))).size,
  };
};

export type WeekDay = {key: string; minutes: number; weekday: number; today: boolean};

/** The last 7 days (today included) against the 7 days before them. */
export const weeklySummary = (records: TypingRecord[], now = Date.now()) => {
  const today = dayKey(now);
  const days = minutesByDay(records);
  const strip: WeekDay[] = [];
  for (let i = 6; i >= 0; i--) {
    const key = addDays(today, -i);
    strip.push({key, minutes: days.get(key) ?? 0, weekday: weekdayIndex(key), today: i === 0});
  }
  return {
    current: totals(records, addDays(today, -6), today),
    previous: totals(records, addDays(today, -13), addDays(today, -7)),
    strip,
  };
};
