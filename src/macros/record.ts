import {domCodeToKeycode} from '@/keycodes/dom-codes';
import {KeycodeCodec} from '@/keycodes/codec';
import type {MacroStep} from '@/macros/steps';

export type RecordedEvent = {type: 'down' | 'up'; code: string; t: number};

export type RecordOptions = {
  /** Insert delay steps for pauses between keys. */
  delays?: boolean;
  /** Pauses shorter than this are ignored. */
  minGapMs?: number;
  /** Longest single delay step. */
  maxDelayMs?: number;
  /** Time recording stopped; keys still held at that point are released then. */
  endT?: number;
};

const codec = KeycodeCodec.forProtocol(12);
const cache = new Map<string, number | null>();

/** KeyboardEvent.code -> USB HID usage used by macros (same mapping as the key picker/tester), or null. */
export const domCodeToMacroKeycode = (code: string): number | null => {
  if (cache.has(code)) return cache.get(code)!;
  const name = domCodeToKeycode[code];
  const value = name ? codec.parse(name) : null;
  const result = value !== null && value > 0 && value <= 0xff ? value : null;
  cache.set(code, result);
  return result;
};

/** Turns raw key events into macro steps: lone press+release becomes a tap, everything else stays down/up. */
export const recordToSteps = (events: RecordedEvent[], options: RecordOptions = {}): MacroStep[] => {
  const {delays = false, minGapMs = 50, maxDelayMs = 2000, endT} = options;

  // Clean up: drop auto-repeat, unknown keys and releases of keys that were never pressed.
  const held = new Set<string>();
  const clean: {type: 'down' | 'up'; keycode: number; code: string; t: number}[] = [];
  for (const ev of events) {
    const keycode = domCodeToMacroKeycode(ev.code);
    if (keycode === null) continue;
    if (ev.type === 'down') {
      if (held.has(ev.code)) continue;
      held.add(ev.code);
    } else {
      if (!held.has(ev.code)) continue;
      held.delete(ev.code);
    }
    clean.push({type: ev.type, keycode, code: ev.code, t: ev.t});
  }
  if (clean.length === 0) return [];
  // Release keys still held when recording ended so they do not stay stuck.
  const last = clean[clean.length - 1].t;
  for (const code of held) clean.push({type: 'up', keycode: domCodeToMacroKeycode(code)!, code, t: Math.max(endT ?? last, last)});

  const steps: MacroStep[] = [];
  let prevT: number | null = null;
  for (let i = 0; i < clean.length; i++) {
    const ev = clean[i];
    if (delays && prevT !== null) {
      const gap = ev.t - prevT;
      if (gap >= minGapMs) {
        const ms = Math.min(maxDelayMs, Math.max(10, Math.round(gap / 10) * 10));
        steps.push({kind: 'delay', ms});
      }
    }
    const next = clean[i + 1];
    if (ev.type === 'down' && next && next.type === 'up' && next.code === ev.code) {
      steps.push({kind: 'tap', keycode: ev.keycode});
      prevT = next.t;
      i++;
    } else {
      steps.push({kind: ev.type, keycode: ev.keycode});
      prevT = ev.t;
    }
  }
  return steps;
};
