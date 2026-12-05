import {describe, expect, it} from 'vitest';
import {
  buildFeatures,
  decodeDebounce,
  decodeFirmwareVersion,
  decodeKeyConfig,
  decodeMiscInfo,
  decodeNkro,
  decodeProfile,
  decodeProfileRawChunk,
  decodeProfilesInfo,
  decodeProtocolVersion,
  decodeRealtimeTravel,
  decodeReportRate,
  decodeSnapClickGet,
  decodeSnapClickInfo,
  decodeSupportFeature,
  decodeWirelessLpm,
  effectiveKeyConfig,
  encodeDebounceGet,
  encodeDebounceSet,
  encodeKeyConfig,
  encodeNkroSet,
  encodeProfile,
  encodeProfileNameBytes,
  encodeProfileRawGet,
  encodeRealtimeTravel,
  encodeReportRateSet,
  encodeRowMasks,
  encodeSaveProfile,
  encodeSelectProfile,
  encodeSetProfileName,
  encodeSetTravel,
  encodeSnapClickGet,
  encodeSnapClickSave,
  encodeSnapClickSet,
  encodeWirelessLpmSet,
  FeatureFlag,
  groupKeysBySettings,
  heProfileLayout,
  isForbiddenRequest,
  KeychronError,
  MiscFlag,
  normalizeTravel,
  reportRateHz,
  type HeKeyConfig,
  type HeProfile,
} from './protocol';

/** Pads a reply to the 32 byte report size, like the firmware's buffer. */
const reply = (...bytes: number[]) => {
  const out = new Uint8Array(32);
  out.set(bytes);
  return out;
};

const key = (mode = 0, actuation = 0, sensitivity = 0, releaseSensitivity = 0, advMode = 0, advData = 0): HeKeyConfig => ({mode, actuation, sensitivity, releaseSensitivity, advMode, advData});

describe('detection', () => {
  it('reads 0xA0 and the firmware string', () => {
    // keychron_raw_hid.c:152: [1]=PROTOCOL_VERSION 0x02, [2]=0, [3]=QMK_COMMAND_SET 2.
    expect(decodeProtocolVersion(reply(0xa0, 0x02, 0x00, 0x02))).toEqual({version: 2, commandSet: 2});
    const text = 'v1.2.1 2025-10-30-12:00:00';
    expect(decodeFirmwareVersion(reply(0xa1, ...Array.from(text, (c) => c.charCodeAt(0)), 0))).toBe(text);
  });

  it('decodes a K2 HE feature set', () => {
    // K2 HE build: DEFAULT_LAYER|BLUETOOTH|P24G|ANALOG_MATRIX|STATE_NOTIFY|KEYCHRON_RGB = 0x9F, high byte QUICK_START|NKRO = 0x03.
    const flags = decodeSupportFeature(reply(0xa2, 0x00, 0x9f, 0x03));
    expect(flags).toBe(0x039f);
    // MISC: DFU_INFO|LANGUAGE|WIRELESS_LPM|QUICK_START|NKRO = 0xD3; version 0x0002 LE.
    const misc = decodeMiscInfo(reply(0xa7, 0x01, 0x00, 0x02, 0x00, 0xd3));
    expect(misc).toEqual({version: 2, flags: 0xd3});
    const features = buildFeatures({protocolVersion: 2, featureFlags: flags, miscFlags: misc.flags, miscVersion: misc.version, analogVersion: 0x04});
    expect(features).toMatchObject({
      analog: true,
      bluetooth: true,
      p24g: true,
      keychronRgb: true,
      wirelessLpm: true,
      nkro: true,
      debounce: false,
      snapClick: false,
      reportRate: false,
    });
  });

  it('decodes a V1 feature set (custom debounce and snap click, no wireless)', () => {
    const featureFlags = FeatureFlag.DefaultLayer | FeatureFlag.StateNotify | FeatureFlag.DynamicDebounce | FeatureFlag.SnapClick | FeatureFlag.QuickStart | FeatureFlag.Nkro;
    const miscFlags = MiscFlag.DfuInfo | MiscFlag.Language | MiscFlag.Debounce | MiscFlag.SnapClick | MiscFlag.QuickStart | MiscFlag.Nkro;
    expect(miscFlags).toBe(0xcf);
    const features = buildFeatures({protocolVersion: 2, featureFlags, miscFlags});
    expect(features).toMatchObject({debounce: true, snapClick: true, nkro: true, wirelessLpm: false, analog: false, bluetooth: false});
  });

  it('needs the analog flag and a known analog version for HE settings', () => {
    expect(buildFeatures({protocolVersion: 2, featureFlags: FeatureFlag.AnalogMatrix}).analog).toBe(false);
    expect(buildFeatures({protocolVersion: 2, featureFlags: FeatureFlag.AnalogMatrix, analogVersion: 0x05}).analog).toBe(false);
    expect(buildFeatures({protocolVersion: 2, featureFlags: 0, analogVersion: 0x04}).analog).toBe(false);
  });

  it('rejects a failed misc reply', () => {
    expect(() => decodeMiscInfo(reply(0xa7, 0x01, 0x01))).toThrow(KeychronError);
  });
});

describe('misc group 0xA7', () => {
  it('debounce get/set', () => {
    expect(encodeDebounceGet()).toEqual([0xa7, 0x05]);
    // debounce_rx: [2]=0, [3]=DEBOUNCE_SET_QMK, [4]=type, [5]=time.
    expect(decodeDebounce(reply(0xa7, 0x05, 0x00, 0x00, 0x04, 0x05))).toEqual({type: 4, ms: 5});
    expect(encodeDebounceSet({type: 2, ms: 12})).toEqual([0xa7, 0x06, 0x02, 0x0c]);
    // The asymmetric type is clamped to 127 ms, the others to 255.
    expect(encodeDebounceSet({type: 5, ms: 200})).toEqual([0xa7, 0x06, 0x05, 0x7f]);
    expect(encodeDebounceSet({type: 0, ms: 999})).toEqual([0xa7, 0x06, 0x00, 0xff]);
    expect(() => encodeDebounceSet({type: 7, ms: 5})).toThrow(KeychronError);
    expect(() => decodeDebounce(reply(0xa7, 0x05, 0x01))).toThrow(/reddetti/);
  });

  it('snap click get/set/save', () => {
    expect(decodeSnapClickInfo(reply(0xa7, 0x07, 0x00, 20))).toBe(20);
    expect(encodeSnapClickGet(9, 9)).toEqual([0xa7, 0x08, 9, 9]);
    expect(() => encodeSnapClickGet(0, 10)).toThrow(KeychronError);
    // Payload copied to [3]: (type, key1, key2) per pair.
    expect(decodeSnapClickGet(reply(0xa7, 0x08, 0x00, 0x02, 0x04, 0x07, 0x00, 0x00, 0x00), 2)).toEqual([
      {type: 2, key1: 0x04, key2: 0x07},
      {type: 0, key1: 0, key2: 0},
    ]);
    expect(
      encodeSnapClickSet(0, [
        {type: 2, key1: 0x04, key2: 0x07},
        {type: 0, key1: 0x16, key2: 0},
      ]),
    ).toEqual([0xa7, 0x09, 0x00, 0x02, 0x02, 0x04, 0x07, 0x00, 0x00, 0x00]);
    // Firmware rule: a non-zero type needs two non-zero 8-bit keys.
    expect(() => encodeSnapClickSet(0, [{type: 1, key1: 0x04, key2: 0}])).toThrow(KeychronError);
    expect(() => encodeSnapClickSet(0, [{type: 1, key1: 0x04, key2: 0x104}])).toThrow(KeychronError);
    expect(() => encodeSnapClickSet(0, [{type: 6, key1: 1, key2: 2}])).toThrow(KeychronError);
    expect(encodeSnapClickSave()).toEqual([0xa7, 0x0a]);
  });

  it('nkro', () => {
    // bit0 enabled, bit1 toggleable, bit2 adaptive (APDAPTIVE_NKRO_ENABLE builds).
    expect(decodeNkro(reply(0xa7, 0x12, 0x00, 0x05))).toEqual({enabled: true, toggleable: false, adaptive: true});
    expect(decodeNkro(reply(0xa7, 0x12, 0x00, 0x02))).toEqual({enabled: false, toggleable: true, adaptive: false});
    expect(encodeNkroSet(true)).toEqual([0xa7, 0x13, 0x01]);
  });

  it('report rate', () => {
    expect(decodeReportRate(reply(0xa7, 0x0d, 0x00, 0x03, 0x7f))).toEqual({divider: 3, supportedMask: 0x7f});
    expect(reportRateHz(0)).toBe(8000);
    expect(reportRateHz(3)).toBe(1000);
    expect(encodeReportRateSet(1)).toEqual([0xa7, 0x0e, 0x01]);
    expect(() => encodeReportRateSet(7)).toThrow(KeychronError);
  });

  it('wireless low power settings', () => {
    // 600 s = 0x0258, 7200 s = 0x1C20, little-endian.
    expect(decodeWirelessLpm(reply(0xa7, 0x0b, 0x00, 0x58, 0x02, 0x20, 0x1c))).toEqual({backlightOffSeconds: 600, idleSleepSeconds: 7200});
    expect(encodeWirelessLpmSet({backlightOffSeconds: 600, idleSleepSeconds: 7200})).toEqual([0xa7, 0x0c, 0x58, 0x02, 0x20, 0x1c]);
    // Below the firmware minimums (5 s, 60 s) the values are raised.
    expect(encodeWirelessLpmSet({backlightOffSeconds: 1, idleSleepSeconds: 10})).toEqual([0xa7, 0x0c, 0x05, 0x00, 0x3c, 0x00]);
  });
});

describe('analog matrix 0xA9', () => {
  it('profile layout matches PROFILE_SIZE for the K2 HE', () => {
    // 2 + 4 * (6 * 16 + 1) + 30 + 19 * 20 + 3 * 20 = 860
    expect(heProfileLayout(6, 16, 20, 20)).toEqual({size: 860, keysOffset: 4, okmcOffset: 388, socdOffset: 768, nameOffset: 828, crcOffset: 858});
    expect(decodeProfilesInfo(reply(0xa9, 0x10, 0x01, 0x03, 0x5c, 0x03, 0x14, 0x14))).toEqual({current: 1, count: 3, profileSize: 860, okmcCount: 20, socdCount: 20});
  });

  it('packs analog_key_config_t bit-fields', () => {
    // mode 2 | act 15 << 2 = 0x3E; sens 3 | (rls 5 & 3) << 6 = 0x43; rls >> 2 = 1.
    expect(encodeKeyConfig(key(2, 15, 3, 5))).toEqual([0x3e, 0x43, 0x01, 0x00]);
    expect(decodeKeyConfig([0x3e, 0x43, 0x01, 0x00])).toEqual(key(2, 15, 3, 5));
    // Release sensitivity 39 = 0b100111 straddles bytes 1 and 2.
    expect(encodeKeyConfig(key(1, 39, 39, 39))).toEqual([0x9d, 0xe7, 0x09, 0x00]);
    expect(decodeKeyConfig([0x9d, 0xe7, 0x09, 0x00])).toEqual(key(1, 39, 39, 39));
    // Profile 3 default gamepad key: JSM(16) -> adv_mode 4, js_axis 16.
    expect(encodeKeyConfig(key(0, 0, 0, 0, 4, 16))).toEqual([0x00, 0x00, 0x40, 0x10]);
    for (let bits = 0; bits < 0xffffff; bits += 0x10101) {
      const bytes = [bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, 0x5a];
      expect(encodeKeyConfig(decodeKeyConfig(bytes))).toEqual(bytes);
    }
  });

  it('reads raw profile chunks', () => {
    expect(encodeProfileRawGet(1, 858, 2)).toEqual([0xa9, 0x12, 0x01, 0x5a, 0x03, 0x02]);
    expect(() => encodeProfileRawGet(0, 0, 27)).toThrow(KeychronError);
    expect(decodeProfileRawChunk(reply(0xa9, 0x12, 0x01, 0x5a, 0x03, 0x02, 0xaa, 0xbb, 0xcc), 2)).toEqual([0xaa, 0xbb]);
  });

  it('decodes a whole profile', () => {
    const bytes = new Array(860).fill(0);
    bytes.splice(0, 4, 0x0a, 0x04, 0x01, 0x00); // global: mode 2, act 2, sens 4, rls 4
    bytes.splice(4 + (2 * 16 + 3) * 4, 4, 0x3e, 0x43, 0x01, 0x00); // key (2,3)
    bytes.splice(828, 4, 0x4f, 0x79, 0x75, 0x6e); // "Oyun"
    bytes.splice(858, 2, 0x34, 0x12);
    bytes[388] = 0x77; // first DKS byte stays raw
    const profile = decodeProfile(bytes, {index: 1, rows: 6, cols: 16, okmcCount: 20, socdCount: 20});
    expect(profile.global).toEqual(key(2, 2, 4, 4));
    expect(profile.keys[2][3]).toEqual(key(2, 15, 3, 5));
    expect(profile.keys[0][0]).toEqual(key());
    expect(profile.name).toBe('Oyun');
    expect(profile.crc16).toBe(0x1234);
    expect(profile.okmc).toHaveLength(20);
    expect(profile.okmc[0][0]).toBe(0x77);
    expect(profile.socd).toHaveLength(20);
    expect(encodeProfile(profile)).toEqual(bytes);
    expect(() => decodeProfile(bytes.slice(0, 100), {index: 0, rows: 6, cols: 16, okmcCount: 20, socdCount: 20})).toThrow(KeychronError);
  });

  it('encodes SET_TRAVAL for the global config and for keys', () => {
    expect(encodeSetTravel(0, {mode: 2, actuation: 15, sensitivity: 3, releaseSensitivity: 5}, 'global')).toEqual([0xa9, 0x14, 0x00, 0x02, 0x0f, 0x03, 0x05, 0x01]);
    // Six rows of 3-byte little-endian masks from byte 8: (0,0), (2,15), (5,8).
    const keys = [
      {row: 0, col: 0},
      {row: 2, col: 15},
      {row: 5, col: 8},
    ];
    const request = encodeSetTravel(1, {mode: 1, actuation: 20, sensitivity: 0, releaseSensitivity: 0}, {keys, rows: 6});
    expect(request).toEqual([0xa9, 0x14, 0x01, 0x01, 0x14, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00]);
    expect(request.length).toBeLessThanOrEqual(32);
    // Eight rows is the most one report can carry.
    expect(encodeRowMasks([{row: 7, col: 23}], 8)).toHaveLength(24);
    expect(() => encodeRowMasks([], 9)).toThrow(KeychronError);
    expect(() => encodeRowMasks([{row: 0, col: 24}], 6)).toThrow(KeychronError);
  });

  it('clamps travel to the firmware-safe ranges', () => {
    // Global: mode 1..2, every value 1..39 (0.1–3.9 mm).
    expect(normalizeTravel({mode: 1, actuation: 0, sensitivity: 80, releaseSensitivity: -3}, 'global')).toEqual({mode: 1, actuation: 1, sensitivity: 39, releaseSensitivity: 1});
    expect(() => normalizeTravel({mode: 0, actuation: 20, sensitivity: 4, releaseSensitivity: 4}, 'global')).toThrow(KeychronError);
    expect(() => normalizeTravel({mode: 3, actuation: 20, sensitivity: 4, releaseSensitivity: 4}, 'keys')).toThrow(KeychronError);
    // Keys keep 0 as "inherit".
    expect(normalizeTravel({mode: 0, actuation: 0, sensitivity: 45, releaseSensitivity: 0.2}, 'keys')).toEqual({mode: 0, actuation: 0, sensitivity: 39, releaseSensitivity: 0});
    expect(encodeSetTravel(0, {mode: 2, actuation: 40, sensitivity: 0, releaseSensitivity: 50}, 'global').slice(3)).toEqual([2, 39, 1, 39, 1]);
  });

  it('select, save, name and realtime travel', () => {
    expect(encodeSelectProfile(2)).toEqual([0xa9, 0x11, 0x02]);
    expect(encodeSaveProfile(1)).toEqual([0xa9, 0x1f, 0x01]);
    expect(encodeSetProfileName(0, 'Oyun')).toEqual([0xa9, 0x13, 0x00, 0x04, 0x4f, 0x79, 0x75, 0x6e]);
    // UTF-8 is cut at 28 bytes without splitting a character.
    expect(encodeProfileNameBytes('ğ'.repeat(15))).toHaveLength(28);
    expect(encodeProfileNameBytes('a' + 'ğ'.repeat(15))).toHaveLength(27);
    expect(encodeRealtimeTravel(2, 3)).toEqual([0xa9, 0x30, 0x02, 0x03]);
    // [3]=row [4]=col [5]=travel/6 [6]=raw [7..8]=adc [9..10]=zero [11..12]=full [13]=0x11 pressed.
    expect(decodeRealtimeTravel(reply(0xa9, 0x30, 0x00, 0x02, 0x03, 20, 120, 0xf6, 0x09, 0xb8, 0x0b, 0x34, 0x08, 0x11))).toEqual({
      row: 2,
      col: 3,
      travel: 20,
      rawTravel: 120,
      adc: 2550,
      zeroTravel: 3000,
      fullTravel: 2100,
      pressed: true,
    });
    expect(() => decodeRealtimeTravel(reply(0xa9, 0x30, 0x01))).toThrow(KeychronError);
  });

  it('resolves inherited values like update_key_config', () => {
    const profile: HeProfile = {
      index: 0,
      global: key(2, 20, 4, 0),
      keys: [[key(), key(1, 10, 0, 7), key(0, 0, 0, 0, 4, 16)]],
      okmc: [],
      socd: [],
      name: '',
      crc16: 0,
    };
    // Release sensitivity falls back to the global press sensitivity when both are 0.
    expect(effectiveKeyConfig(profile, 0, 0)).toEqual({mode: 2, advMode: 0, actuation: 20, sensitivity: 4, releaseSensitivity: 4});
    expect(effectiveKeyConfig(profile, 0, 1)).toEqual({mode: 1, advMode: 0, actuation: 10, sensitivity: 4, releaseSensitivity: 7});
    expect(effectiveKeyConfig(profile, 0, 2).mode).toBe(4);
    expect(groupKeysBySettings(profile).map((g) => g.keys.length)).toEqual([2, 1]);
  });

  it('never lets dangerous commands through', () => {
    for (const request of [[0xaa], [0xab, 0x01], [0xa9, 0x1e, 0], [0xa9, 0x40, 3], [0xa9, 0x41], [0xa9, 0x42, 0xff, 0xff], [0xa7, 0x11], [0xa7, 0x10]]) {
      expect(isForbiddenRequest(request)).toBe(true);
    }
    for (const request of [[0xa0], [0xa7, 0x06], [0xa9, 0x14], [0xa9, 0x1f], [0xa9, 0x30], [0x01]]) {
      expect(isForbiddenRequest(request)).toBe(false);
    }
  });
});
