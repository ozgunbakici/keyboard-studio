import {afterEach, describe, expect, it} from 'vitest';
import type {HeKeyState} from '@/he';
import {applyKeyPatch, commonSettings, connectHeDemo, differsFromCommon, disconnectHe, modeOf, setHeKeys, useHe} from './he';

const key = (id: number, actuation: number, enabled = false): HeKeyState => ({key: id, actuation, rapidTrigger: {enabled, press: 0.3, release: 0.3, continuous: false}});

describe('helpers', () => {
  it('modeOf picks the most frequent value, first on a tie', () => {
    expect(modeOf([1, 2, 2, 3])).toBe(2);
    expect(modeOf([1, 2])).toBe(1);
    expect(modeOf([])).toBeUndefined();
  });

  it('commonSettings and differsFromCommon find the odd keys out', () => {
    const keys = [key(0, 1.5), key(1, 1.5), key(2, 2.5)];
    const common = commonSettings(keys)!;
    expect(common.actuation).toBe(1.5);
    expect(keys.filter((k) => differsFromCommon(k, common)).map((k) => k.key)).toEqual([2]);
  });

  it('ignores sensitivities while Rapid Trigger is off', () => {
    const common = commonSettings([key(0, 1.5), key(1, 1.5)])!;
    const other = {...key(2, 1.5), rapidTrigger: {enabled: false, press: 1, release: 1, continuous: false}};
    expect(differsFromCommon(other, common)).toBe(false);
  });

  it('applyKeyPatch merges nested fields', () => {
    const next = applyKeyPatch(key(0, 1.5), {rapidTrigger: {enabled: true}});
    expect(next.rapidTrigger).toEqual({enabled: true, press: 0.3, release: 0.3, continuous: false});
    expect(next.actuation).toBe(1.5);
  });
});

describe('store with the Wraith demo board', () => {
  afterEach(() => disconnectHe(true));

  it('connects, applies a patch to all keys and disconnects', async () => {
    await connectHeDemo('wraith');
    const s = useHe.getState();
    expect(s.status).toBe('ready');
    expect(s.info?.model).toContain('Wraith');
    expect(s.keys.length).toBe(s.info!.keys.length);
    await setHeKeys('all', {actuation: 2});
    expect(useHe.getState().keys.every((k) => k.actuation === 2)).toBe(true);
    await disconnectHe();
    expect(useHe.getState().status).toBe('idle');
  });
});
