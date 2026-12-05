import {describe, expect, it} from 'vitest';
import {KeycodeCodec} from '@/keycodes/codec';
import {
  bootKeycodeFor,
  decodeAltRepeatKey,
  decodeCombo,
  decodeEncoder,
  decodeKeyboardId,
  decodeKeyOverride,
  decodeNumberOfEntries,
  decodeQmkSettingsGet,
  decodeQmkSettingsQuery,
  decodeSize,
  decodeTapDance,
  decodeUnlockPoll,
  decodeUnlockStatus,
  definitionPages,
  dynamicStatusOk,
  encodeAltRepeatKeySet,
  encodeComboGet,
  encodeComboSet,
  encodeGetDefinition,
  encodeGetEncoder,
  encodeGetKeyboardId,
  encodeGetNumberOfEntries,
  encodeGetSize,
  encodeGetUnlockStatus,
  encodeKeyOverrideGet,
  encodeKeyOverrideSet,
  encodeLock,
  encodeQmkSettingsGet,
  encodeQmkSettingsQuery,
  encodeQmkSettingsSet,
  encodeSetEncoder,
  encodeTapDanceGet,
  encodeTapDanceSet,
  encodeUnlockPoll,
  encodeUnlockStart,
  isDeniedRequest,
  joinDefinitionPages,
  KeyOverrideOption,
  keycodeProtocolFor,
  qsidWidth,
} from './protocol';

const reply = (bytes: number[], fill = 0) => {
  const out = new Uint8Array(32).fill(fill);
  out.set(bytes);
  return out;
};

describe('Vial requests', () => {
  it('encodes the fixed commands behind the 0xFE prefix', () => {
    expect(encodeGetKeyboardId()).toEqual([0xfe, 0x00]);
    expect(encodeGetSize()).toEqual([0xfe, 0x01]);
    expect(encodeGetUnlockStatus()).toEqual([0xfe, 0x05]);
    expect(encodeUnlockStart()).toEqual([0xfe, 0x06]);
    expect(encodeUnlockPoll()).toEqual([0xfe, 0x07]);
    expect(encodeLock()).toEqual([0xfe, 0x08]);
    expect(encodeGetNumberOfEntries()).toEqual([0xfe, 0x0d, 0x00]);
  });

  it('sends definition pages as a 32-bit little-endian index', () => {
    expect(encodeGetDefinition(0)).toEqual([0xfe, 0x02, 0, 0, 0, 0]);
    expect(encodeGetDefinition(0x1234)).toEqual([0xfe, 0x02, 0x34, 0x12, 0, 0]);
  });

  it('encodes encoders with big-endian keycodes and a direction byte', () => {
    expect(encodeGetEncoder(2, 1)).toEqual([0xfe, 0x03, 2, 1]);
    expect(encodeSetEncoder(1, 0, true, 0x7c00)).toEqual([0xfe, 0x04, 1, 0, 1, 0x7c, 0x00]);
    expect(encodeSetEncoder(1, 0, false, 0x0081)).toEqual([0xfe, 0x04, 1, 0, 0, 0x00, 0x81]);
    expect(decodeEncoder(reply([0x00, 0x81, 0x00, 0x80]))).toEqual([0x81, 0x80]);
  });

  it('encodes QMK settings ids and values little-endian with the setting width', () => {
    expect(encodeQmkSettingsQuery(0)).toEqual([0xfe, 0x09, 0, 0]);
    expect(encodeQmkSettingsQuery(0x0115)).toEqual([0xfe, 0x09, 0x15, 0x01]);
    expect(encodeQmkSettingsGet(7)).toEqual([0xfe, 0x0a, 7, 0]);
    expect(encodeQmkSettingsSet(7, 0x1234, 2)).toEqual([0xfe, 0x0b, 7, 0, 0x34, 0x12]);
    expect(encodeQmkSettingsSet(21, 0x80000001, 4)).toEqual([0xfe, 0x0b, 21, 0, 0x01, 0, 0, 0x80]);
    expect(() => encodeQmkSettingsSet(20, 256, 1)).toThrow(RangeError);
    expect(() => encodeQmkSettingsSet(7, -1, 2)).toThrow(RangeError);
    expect(qsidWidth(21)).toBe(4);
    expect(qsidWidth(999)).toBeUndefined();
  });

  it('packs tap dance, combo, key override and alt repeat entries as vial.h lays them out', () => {
    expect(encodeTapDanceGet(3)).toEqual([0xfe, 0x0d, 0x01, 3]);
    expect(encodeTapDanceSet(1, {onTap: 0x0029, onHold: 0x0035, onDoubleTap: 0x0039, onTapHold: 0x7c00, tappingTerm: 200})).toEqual([
      0xfe, 0x0d, 0x02, 1, 0x29, 0x00, 0x35, 0x00, 0x39, 0x00, 0x00, 0x7c, 200, 0,
    ]);
    expect(encodeComboGet(0)).toEqual([0xfe, 0x0d, 0x03, 0]);
    expect(encodeComboSet(2, {keys: [0x0d, 0x0e, 0, 0], output: 0x0029})).toEqual([0xfe, 0x0d, 0x04, 2, 0x0d, 0, 0x0e, 0, 0, 0, 0, 0, 0x29, 0]);
    expect(encodeKeyOverrideGet(5)).toEqual([0xfe, 0x0d, 0x05, 5]);
    expect(
      encodeKeyOverrideSet(0, {trigger: 0x2a, replacement: 0x4c, layers: 0xffff, triggerMods: 0x22, negativeModMask: 0x01, suppressedMods: 0x22, options: 0x87}),
    ).toEqual([0xfe, 0x0d, 0x06, 0, 0x2a, 0, 0x4c, 0, 0xff, 0xff, 0x22, 0x01, 0x22, 0x87]);
    expect(encodeAltRepeatKeySet(1, {keycode: 0x04, altKeycode: 0x1d, allowedMods: 0x02, options: 0x08})).toEqual([0xfe, 0x0d, 0x08, 1, 0x04, 0, 0x1d, 0, 0x02, 0x08]);
  });

  it('every request fits in one report', () => {
    expect(encodeKeyOverrideSet(0, {trigger: 0, replacement: 0, layers: 0, triggerMods: 0, negativeModMask: 0, suppressedMods: 0, options: 0}).length).toBeLessThanOrEqual(32);
  });
});

describe('Vial replies', () => {
  it('decodes the keyboard id: protocol, UID and flags', () => {
    const id = decodeKeyboardId(reply([6, 0, 0, 0, 0x4b, 0x53, 0x56, 0x49, 0x41, 0x4c, 0x34, 0x30, 1]));
    expect(id).toEqual({protocol: 6, uid: '4b535649414c3430', flags: 1});
  });

  it('rejects replies that cannot come from Vial firmware', () => {
    // QMK's "unhandled" reply: 0xFF over the command byte, the rest echoed.
    expect(decodeKeyboardId(reply([0xff, 0x00]))).toBeNull();
    // Firmware that echoes unknown reports unchanged.
    expect(decodeKeyboardId(reply([0xfe, 0x00]))).toBeNull();
    // Zeroed buffers and absurd versions.
    expect(decodeKeyboardId(reply([]))).toBeNull();
    expect(decodeKeyboardId(reply([6, 0, 1, 0, 1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    expect(decodeKeyboardId(reply([6, 0, 0, 0], 0xff))).toBeNull();
  });

  it('decodes the definition size and splits pages', () => {
    expect(decodeSize(reply([0x34, 0x01, 0, 0]))).toBe(0x134);
    expect(definitionPages(308)).toBe(10);
    expect(definitionPages(320)).toBe(10);
    const pages = [reply(new Array(32).fill(1)), reply([2, 3, 4], 9)];
    expect(Array.from(joinDefinitionPages(pages, 35))).toEqual([...new Array(32).fill(1), 2, 3, 4]);
  });

  it('decodes unlock status keys until the 0xFF padding', () => {
    const status = decodeUnlockStatus(reply([0, 1, 1, 0, 1, 11], 0xff));
    expect(status).toEqual({unlocked: false, inProgress: true, keys: [{row: 1, col: 0}, {row: 1, col: 11}]});
    expect(decodeUnlockStatus(reply([1, 0], 0xff))).toEqual({unlocked: true, inProgress: false, keys: []});
    expect(decodeUnlockPoll(reply([0, 1, 37]))).toEqual({unlocked: false, inProgress: true, counter: 37});
  });

  it('decodes QMK settings query pages and values', () => {
    expect(decodeQmkSettingsQuery(reply([1, 0, 2, 0, 0x15, 0x01], 0xff))).toEqual([1, 2, 0x115]);
    expect(decodeQmkSettingsQuery(reply([], 0xff))).toEqual([]);
    expect(decodeQmkSettingsGet(reply([0, 200, 0]), 2)).toBe(200);
    expect(decodeQmkSettingsGet(reply([0, 1, 0, 0, 0x80]), 4)).toBe(0x80000001);
    expect(decodeQmkSettingsGet(reply([0xff]), 2)).toBeNull();
  });

  it('decodes entry counts and feature bits from the last byte', () => {
    const r = reply([8, 8, 8, 4]);
    r[31] = 0x03;
    expect(decodeNumberOfEntries(r, 6)).toEqual({
      counts: {tapDance: 8, combo: 8, keyOverride: 8, altRepeatKey: 4},
      features: {capsWord: true, layerLock: true, persistentDefaultLayer: true, repeatKey: true},
    });
    expect(decodeNumberOfEntries(reply([4, 0, 0, 0]), 4).features).toEqual({capsWord: false, layerLock: false, persistentDefaultLayer: false, repeatKey: false});
  });

  it('decodes entries after the status byte', () => {
    expect(dynamicStatusOk(reply([0]))).toBe(true);
    expect(dynamicStatusOk(reply([0xff]))).toBe(false);
    expect(decodeTapDance(reply([0, 0x29, 0, 0x35, 0, 0x39, 0, 0, 0, 200, 0]))).toEqual({onTap: 0x29, onHold: 0x35, onDoubleTap: 0x39, onTapHold: 0, tappingTerm: 200});
    expect(decodeCombo(reply([0, 0x0d, 0, 0x0e, 0, 0, 0, 0, 0, 0x29, 0]))).toEqual({keys: [0x0d, 0x0e, 0, 0], output: 0x29});
    expect(decodeKeyOverride(reply([0, 0x2a, 0, 0x4c, 0, 0xff, 0xff, 0x22, 0, 0x22, KeyOverrideOption.Enabled]))).toEqual({
      trigger: 0x2a,
      replacement: 0x4c,
      layers: 0xffff,
      triggerMods: 0x22,
      negativeModMask: 0,
      suppressedMods: 0x22,
      options: 0x80,
    });
    expect(decodeAltRepeatKey(reply([0, 0x04, 0, 0x1d, 0, 2, 8]))).toEqual({keycode: 4, altKeycode: 0x1d, allowedMods: 2, options: 8});
  });
});

describe('deny list', () => {
  it('blocks bootloader jump, EEPROM reset and QMK settings reset', () => {
    expect(isDeniedRequest([0x0b])).toBe(true);
    expect(isDeniedRequest([0x0a])).toBe(true);
    expect(isDeniedRequest([0xfe, 0x0c])).toBe(true);
    expect(isDeniedRequest([0xfe, 0x0b, 7, 0, 200, 0])).toBe(false);
    expect(isDeniedRequest([0xfe, 0x00])).toBe(false);
  });
});

describe('keycodes on Vial boards', () => {
  it('uses QMK 0.19+ numbering from Vial protocol 6 although the board reports VIA protocol 9', () => {
    expect(keycodeProtocolFor(6, 9)).toBe(13);
    expect(keycodeProtocolFor(5, 9)).toBe(9);
    expect(bootKeycodeFor(6)).toBe(0x7c00);
    expect(bootKeycodeFor(5)).toBe(0x5c00);
    const modern = KeycodeCodec.forProtocol(keycodeProtocolFor(6, 9));
    // Values from vial-gui keycodes_v6.py / vial-qmk keycodes.h.
    expect(modern.parse('QK_BOOT')).toBe(0x7c00);
    expect(modern.parse('MO(1)')).toBe(0x5221);
    expect(modern.parse('CW_TOGG')).toBe(0x7c73);
    expect(modern.parse('QK_LLCK')).toBe(0x7c7b);
    expect(modern.parse('USER(0)')).toBe(0x7e00);
    const legacy = KeycodeCodec.forProtocol(keycodeProtocolFor(5, 9));
    // keycodes_v5.py: MO(1) = 0x5101, QK_BOOT (RESET) = 0x5C00.
    expect(legacy.parse('MO(1)')).toBe(0x5101);
    expect(legacy.parse('RESET')).toBe(0x5c00);
  });

  it('formats and parses tap dance keys in both generations', () => {
    for (const protocol of [9, 13]) {
      const codec = KeycodeCodec.forProtocol(protocol);
      expect(codec.parse('TD(0)')).toBe(0x5700);
      expect(codec.parse('TD(31)')).toBe(0x571f);
      expect(codec.parse('TD(256)')).toBeNull();
      expect(codec.format(0x5703)).toBe('TD(3)');
    }
  });
});
