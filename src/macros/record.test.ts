import {describe, expect, it} from 'vitest';
import {recordToSteps, type RecordedEvent} from './record';

const d = (code: string, t: number): RecordedEvent => ({type: 'down', code, t});
const u = (code: string, t: number): RecordedEvent => ({type: 'up', code, t});

describe('recordToSteps', () => {
  it('turns a lone press and release into a tap', () => {
    expect(recordToSteps([d('KeyA', 0), u('KeyA', 80)])).toEqual([{kind: 'tap', keycode: 0x04}]);
  });

  it('keeps modifiers held around other keys as down/up', () => {
    const steps = recordToSteps([d('ControlLeft', 0), d('KeyC', 20), u('KeyC', 60), u('ControlLeft', 90)]);
    expect(steps).toEqual([{kind: 'down', keycode: 0xe0}, {kind: 'tap', keycode: 0x06}, {kind: 'up', keycode: 0xe0}]);
  });

  it('keeps overlapping keys as recorded', () => {
    expect(recordToSteps([d('KeyA', 0), d('KeyB', 10), u('KeyA', 20), u('KeyB', 30)])).toEqual([
      {kind: 'down', keycode: 0x04},
      {kind: 'down', keycode: 0x05},
      {kind: 'up', keycode: 0x04},
      {kind: 'up', keycode: 0x05},
    ]);
  });

  it('ignores auto-repeat, unknown keys and releases without a press', () => {
    expect(recordToSteps([u('KeyZ', 0), d('KeyA', 10), d('KeyA', 40), d('KeyA', 70), d('Unidentified', 75), u('KeyA', 100)])).toEqual([{kind: 'tap', keycode: 0x04}]);
  });

  it('releases keys still held at the end', () => {
    expect(recordToSteps([d('ShiftLeft', 0)])).toEqual([{kind: 'tap', keycode: 0xe1}]);
    expect(recordToSteps([d('ShiftLeft', 0), d('KeyA', 10), u('KeyA', 20)])).toEqual([{kind: 'down', keycode: 0xe1}, {kind: 'tap', keycode: 0x04}, {kind: 'up', keycode: 0xe1}]);
  });

  it('adds rounded, capped delays only when asked', () => {
    const events = [d('KeyA', 0), u('KeyA', 10), d('KeyB', 40), u('KeyB', 50), d('KeyC', 1234), u('KeyC', 1240), d('KeyD', 9000), u('KeyD', 9010)];
    expect(recordToSteps(events).every((s) => s.kind === 'tap')).toBe(true);
    expect(recordToSteps(events, {delays: true})).toEqual([
      {kind: 'tap', keycode: 0x04},
      {kind: 'tap', keycode: 0x05},
      {kind: 'delay', ms: 1180},
      {kind: 'tap', keycode: 0x06},
      {kind: 'delay', ms: 2000},
      {kind: 'tap', keycode: 0x07},
    ]);
  });

  it('does not count hold time of a tap as a delay', () => {
    expect(recordToSteps([d('KeyA', 0), u('KeyA', 500)], {delays: true})).toEqual([{kind: 'tap', keycode: 0x04}]);
  });
});
