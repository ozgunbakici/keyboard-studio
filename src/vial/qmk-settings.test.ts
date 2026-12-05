import {describe, expect, it} from 'vitest';
import {QSID_WIDTHS} from './protocol';
import {QMK_GROUPS, readBoolField, visibleQmkGroups, writeBoolField, type QmkBoolField} from './qmk-settings';

describe('QMK settings metadata', () => {
  it('only uses ids with a known width, and bits that fit', () => {
    for (const field of QMK_GROUPS.flatMap((g) => g.fields)) {
      const width = QSID_WIDTHS[field.qsid];
      expect(width, `qsid ${field.qsid}`).toBeDefined();
      if (field.kind === 'bool' && field.bit !== undefined) expect(field.bit).toBeLessThan(width * 8);
      if (field.kind === 'number') expect(field.max).toBeLessThan(2 ** (width * 8));
    }
  });

  it('reads and writes single bits', () => {
    const field: QmkBoolField = {kind: 'bool', qsid: 21, bit: 7, label: ''};
    expect(readBoolField(field, 0x80)).toBe(true);
    expect(readBoolField(field, 0x7f)).toBe(false);
    expect(writeBoolField(field, 0x01, true)).toBe(0x81);
    expect(writeBoolField(field, 0x81, false)).toBe(0x01);
    expect(writeBoolField(field, 0x81, true)).toBe(0x81);
    const whole: QmkBoolField = {kind: 'bool', qsid: 22, label: ''};
    expect(readBoolField(whole, 1)).toBe(true);
    expect(writeBoolField(whole, 1, false)).toBe(0);
  });

  it('hides groups the board does not list', () => {
    const groups = visibleQmkGroups([2, 7], {2: 50, 7: 200});
    expect(groups.map((g) => g.id)).toEqual(['tap-hold', 'combo']);
    expect(groups[0].fields).toHaveLength(1);
  });
});
