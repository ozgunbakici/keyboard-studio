import {describe, expect, it} from 'vitest';
import {HeMode, type HeKeyConfig, type HeProfile} from '@/keychron/protocol';
import {formatDuration, formatMm, keyMark, profileNameError, toKeyOverride} from './format';

const cfg = (c: Partial<HeKeyConfig> = {}): HeKeyConfig => ({mode: 0, actuation: 0, sensitivity: 0, releaseSensitivity: 0, advMode: 0, advData: 0, ...c});
const profile = (keys: HeKeyConfig[]): HeProfile => ({
  index: 0,
  global: cfg({mode: HeMode.Rapid, actuation: 20, sensitivity: 4}),
  keys: [keys],
  okmc: [],
  socd: [],
  name: '',
  crc16: 0,
});

describe('keychron format', () => {
  it('formats millimetres and durations in Turkish', () => {
    expect(formatMm(25)).toBe('2,5 mm');
    expect(formatMm(5)).toBe('0,5 mm');
    expect(formatDuration(30)).toBe('30 sn');
    expect(formatDuration(600)).toBe('10 dk');
    expect(formatDuration(5400)).toBe('1 sa 30 dk');
  });

  it('validates profile names by UTF-8 bytes', () => {
    expect(profileNameError('  ')).toMatch(/boş/);
    expect(profileNameError('Oyun')).toBeNull();
    expect(profileNameError('ç'.repeat(15))).toMatch(/bayt/);
    expect(profileNameError('ç'.repeat(14))).toBeNull();
  });

  it('marks keys that differ from the global settings', () => {
    const p = profile([cfg(), cfg({actuation: 20}), cfg({actuation: 10}), cfg({mode: HeMode.Regular}), cfg({advMode: 4})]);
    expect([0, 1, 2, 3, 4].map((c) => keyMark(p, 0, c))).toEqual([null, null, 'override', 'override', 'advanced']);
  });

  it('keeps fields equal to the global value inherited', () => {
    const p = profile([]);
    expect(toKeyOverride({mode: HeMode.Rapid, actuation: 10, sensitivity: 4, releaseSensitivity: 4}, p)).toEqual({mode: 0, actuation: 10, sensitivity: 0, releaseSensitivity: 0});
    expect(toKeyOverride({mode: HeMode.Regular, actuation: 20, sensitivity: 9, releaseSensitivity: 9}, p)).toEqual({mode: HeMode.Regular, actuation: 0, sensitivity: 0, releaseSensitivity: 0});
    expect(toKeyOverride({mode: HeMode.Global, actuation: 20, sensitivity: 7, releaseSensitivity: 4}, p)).toEqual({mode: 0, actuation: 0, sensitivity: 7, releaseSensitivity: 0});
  });
});
