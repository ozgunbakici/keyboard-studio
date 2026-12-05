import {describe, expect, it} from 'vitest';
import {defaultGateronMatrix} from '@/emulator/gateron-firmware';
import {buildLayout, GT60_PRO_LAYOUT} from './layouts';
import {
  assembleDepth,
  Attr,
  boardIdHex,
  decodeDeviceInfo,
  decodeFuncValue,
  decodeKeyRead,
  decodeKeyWrite,
  decodeMatrixRows,
  depthMatcher,
  encodeActuationWrite,
  encodeDeadzoneWrite,
  encodeDepthRead,
  encodeDeviceInfo,
  encodeGlobalActuation,
  encodeKeyRead,
  encodeMatrixRead,
  encodeProfileRead,
  encodeRtAllRead,
  encodeRtAllSet,
  encodeRtWrite,
  gateronDenied,
  gateronForbidden,
  headerCheck,
  isFuncReply,
  isKeyReadReply,
  keyWriteCheck,
} from './protocol';

const bytes = (list: number[], size = 64) => {
  const out = new Uint8Array(size);
  out.set(list);
  return out;
};

/** Bytes of the page's command table (dec/at.json). */
const TABLE = {
  READ_DEVICE_INFO_CMD: [0x5c, 0x02, 0x01, 0x93, 0xff, 0xff],
  ROW1_ROW2: [0x5c, 0x03, 0x2b, 0xc0, 0x00, 0x00, 0x01],
  ROW3_ROW4: [0x5c, 0x03, 0x2b, 0xc2, 0x00, 0x02, 0x03],
  ROW5_ROW6: [0x5c, 0x03, 0x2b, 0xc4, 0x00, 0x04, 0x05],
  READ_DEVICE_RT_ALL_JOURNEY_CMD: [0x5c, 0x03, 0x00, 0x93, 0xa1, 0xff, 0xff, 0xff],
  SET_DEVICE_RT_ALL_JOURNEY_CMD: [0x5c, 0x03, 0x00, 0x93, 0xa1, 0x00, 0xff, 0xff],
  READ_DEVICE_PROFILE_CMD: [0x5c, 0x04, 0x00, 0x94, 0x70, 0xff, 0xff, 0xff],
  HALL_ROW1_ROW3: [0x5c, 0x04, 0x12, 0xa6, 0x02, 0x01, 0xff, 0xff],
  HALL_ROW4_ROW6: [0x5c, 0x04, 0x12, 0xa6, 0x02, 0x02, 0xff, 0xff],
  SET_GLOBAL_JOURNEY_CMD: [0x5c, 0x0f, 0x29, 0xc9, 0x01, 0x00, 0x00, 0x00, 0x00, 0xc8, 0x00, 0xc8, 0x00, 0, 0, 0, 0, 0, 0],
  READ_LAYOUT_KEY_CUSTOM_HEAD_CMD: [0x5c, 0x39, 0x23, 0xed, 0x00],
};

describe('Gateron frames', () => {
  it('builds the table’s fixed frames byte for byte', () => {
    expect(encodeDeviceInfo()).toEqual(TABLE.READ_DEVICE_INFO_CMD);
    expect([0, 1, 2].map(encodeMatrixRead)).toEqual([TABLE.ROW1_ROW2, TABLE.ROW3_ROW4, TABLE.ROW5_ROW6]);
    expect(encodeRtAllRead()).toEqual(TABLE.READ_DEVICE_RT_ALL_JOURNEY_CMD);
    expect(encodeRtAllSet(false)).toEqual(TABLE.SET_DEVICE_RT_ALL_JOURNEY_CMD);
    expect(encodeRtAllSet(true)[5]).toBe(1);
    expect(encodeProfileRead()).toEqual(TABLE.READ_DEVICE_PROFILE_CMD);
    expect([encodeDepthRead(1), encodeDepthRead(2)]).toEqual([TABLE.HALL_ROW1_ROW3, TABLE.HALL_ROW4_ROW6]);
    expect(encodeGlobalActuation(1500)).toEqual([...TABLE.SET_GLOBAL_JOURNEY_CMD.slice(0, 7), 0xdc, 0x05, ...TABLE.SET_GLOBAL_JOURNEY_CMD.slice(9)]);
  });

  it('matches the check byte formula 0x91 + len + group + last byte on every fixed frame', () => {
    for (const frame of Object.values(TABLE)) expect(frame[3]).toBe(headerCheck(frame[1], frame[2], frame[frame.length - 1]));
  });

  it('reads 14 keys per frame, padded with empty entries to 61 bytes', () => {
    const hids = Array.from({length: 16}, (_, i) => 0x04 + i);
    const frames = encodeKeyRead(Attr.Press, hids);
    expect(frames).toHaveLength(2);
    expect(frames.every((f) => f.length === 61)).toBe(true);
    expect(frames[0].slice(0, 13)).toEqual([...TABLE.READ_LAYOUT_KEY_CUSTOM_HEAD_CMD, 0x04, 0x14, 0, 0, 0x05, 0x14, 0, 0]);
    expect(frames[1].slice(5, 17)).toEqual([0x12, 0x14, 0, 0, 0x13, 0x14, 0, 0, 0x00, 0x14, 0, 0]);
  });

  it('decodes a read reply by HID and attribute', () => {
    const reply = bytes([0x5c, 0x39, 0xa3, 0, 0, 0x04, 0x04, 0xd0, 0x07, 0x16, 0x04, 0x2c, 0x01, 0x00, 0x04, 0, 0]);
    expect(isKeyReadReply(Attr.Actuation)(reply)).toBe(true);
    expect(isKeyReadReply(Attr.Mode)(reply)).toBe(false);
    expect([...decodeKeyRead(reply, Attr.Actuation)]).toEqual([
      [0x04, 2000],
      [0x16, 300],
    ]);
  });

  it('packs actuation writes like getButtonJourneyCommand: 14 keys, then 12', () => {
    const keys = Array.from({length: 30}, (_, i) => ({hid: 0x04 + i, um: 2010}));
    const frames = encodeActuationWrite(keys);
    expect(frames.map((f) => (f.length - 5) / 4)).toEqual([14, 12, 4]);
    expect(frames[0].slice(0, 9)).toEqual([0x5c, 0x39, 0x23, (0xed + 0x07) & 0xff, 0x01, 0x04, 0x04, 0xda, 0x07]);
    // Only a full 61-byte frame counts its last byte.
    expect(frames[0]).toHaveLength(61);
    expect(frames[1][3]).toBe(0xed);
    expect(frames[2][3]).toBe(0xed);
    expect(decodeKeyWrite(frames[2])).toEqual(keys.slice(26).map((k) => [k.hid, 0x04, 2010]));
  });

  it('packs RT writes like getButtonRTCommand: mode, press, release per key; 4 keys, then 3', () => {
    const keys = Array.from({length: 8}, (_, i) => ({hid: 0x04 + i, mode: 0x21, press: 300, release: 500}));
    const frames = encodeRtWrite(keys);
    expect(frames.map((f) => (f.length - 5) / 12)).toEqual([4, 3, 1]);
    expect(frames[0].slice(5, 17)).toEqual([0x04, 0x08, 0x21, 0x00, 0x04, 0x14, 0x2c, 0x01, 0x04, 0x15, 0xf4, 0x01]);
    expect(frames.every((f) => f[3] === 0xed)).toBe(true);
  });

  it('packs dead zone writes like getButtonSafeZoneCommand: 12 entries, then 9', () => {
    const keys = Array.from({length: 11}, (_, i) => ({hid: 0x04 + i, top: 100, bottom: 50}));
    const frames = encodeDeadzoneWrite(keys);
    expect(frames.map((f) => (f.length - 5) / 4)).toEqual([12, 9, 1]);
    expect(frames[0].slice(5, 13)).toEqual([0x04, 0x16, 100, 0, 0x04, 0x17, 50, 0]);
    // A key's two entries may straddle two frames, as on the page.
    expect(decodeKeyWrite(frames[1]).at(-1)).toEqual([0x0e, 0x16, 100]);
    expect(decodeKeyWrite(frames[2])).toEqual([[0x0e, 0x17, 50]]);
  });

  it('computes the write check byte from the frame length', () => {
    expect(keyWriteCheck([0x5c, 0x39, 0x23, 0, 0x01, 0x04, 0x04, 0xd0, 0x07])).toBe(0xed);
    expect(keyWriteCheck(new Array(60).fill(0).concat([0x07]))).toBe(0xf4);
  });
});

describe('Gateron replies', () => {
  it('decodes device info', () => {
    const reply = bytes([0x5c, 0x3c, 0x81, 0, 0, 0x01, 0x06, 0x05, 0x0a, 0, 0x40, 0, 0, ...Array.from('GT60PRO1', (c) => c.charCodeAt(0))]);
    reply.set(Array.from('V1.1.44', (c) => c.charCodeAt(0)), 30);
    reply[46] = 0x10;
    expect(decodeDeviceInfo(reply)).toEqual({boardId: 0x0a050601, fwSize: 0x40, runMode: 0, serial: 'GT60PRO1', version: 'V1.1.44', connectMode: 0});
    expect(boardIdHex(0x1a15161b)).toBe('0x1A15161B');
  });

  it('decodes two matrix rows from an AB reply', () => {
    const rowA = Array.from({length: 21}, (_, i) => i + 1);
    const rowB = Array.from({length: 21}, (_, i) => 0x40 + i);
    const [a, b] = decodeMatrixRows(bytes([0x5c, 0x30, 0xab, 0, 0, 0, ...rowA, 1, ...rowB]));
    expect(a).toEqual(rowA);
    expect(b).toEqual(rowB);
  });

  it('reads global function values from 0x80 replies', () => {
    const reply = bytes([0x5c, 0x04, 0x80, 0, 0, 0x70, 2]);
    expect(isFuncReply(0x70)(reply)).toBe(true);
    expect(isFuncReply(0xa1)(reply)).toBe(false);
    expect(decodeFuncValue(reply)).toBe(2);
  });

  it('joins a depth page from a header report and two bare ones', () => {
    const values = Array.from({length: 63}, (_, i) => i * 50);
    const raw = values.flatMap((v) => [v & 0xff, v >> 8]);
    const reports = [bytes([0x5c, 0x7e, 0x92, 0, 0x02, 0x01, ...raw.slice(0, 58)]), bytes(raw.slice(58, 122)), bytes(raw.slice(122))];
    const match = depthMatcher();
    // A stray report before the header is not taken; the bare ones after it are, even one starting with 0x5C.
    expect(match(bytes([0x00, 1, 2]))).toBe(false);
    expect(match(reports[0])).toBe(true);
    expect(match(bytes([0x5c, 0x01]))).toBe(true);
    expect(assembleDepth(reports)).toEqual(values);
    expect(assembleDepth(reports.slice(0, 1)).slice(28, 30)).toEqual([1400, undefined]);
  });
});

describe('Gateron layout', () => {
  it('places the board’s keys by HID usage with their matrix position', () => {
    const keys = buildLayout(defaultGateronMatrix());
    expect(keys).toHaveLength(61);
    expect(new Set(keys.map((k) => k.id)).size).toBe(61);
    expect(keys.find((k) => k.id === 0x04)).toMatchObject({label: 'A', x: 1.75, y: 2, matrix: {row: 3, col: 1}});
    expect(keys.find((k) => k.id === 0x01)).toMatchObject({label: 'Fn', y: 4});
  });

  it('drops keys the matrix lacks, uses right Win for Menu and puts unknown keys underneath', () => {
    const matrix = [[0x29, 0x04, 0xe7, 0x4c, 0x04, 0, 0x52]];
    const keys = buildLayout(matrix);
    expect(keys.map((k) => [k.id, k.label, k.y])).toEqual([
      [0x29, 'Esc', 0],
      [0x04, 'A', 2],
      [0xe7, 'Win', 4],
      [0x4c, 'Del', 5.25],
      [0x52, '↑', 5.25],
    ]);
    expect(keys[2].x).toBe(GT60_PRO_LAYOUT.find((k) => k.id === 0x65)!.x);
    // A repeated usage keeps its first cell.
    expect(keys[1].matrix).toEqual({row: 0, col: 1});
  });
});

describe('Gateron deny-list', () => {
  const cases: [string, number[]][] = [
    ['factory reset', [0x5c, 0x03, 0x00, 0x93, 0x11, 0xff, 0xff]],
    ['start calibration', [0x5c, 0x03, 0x00, 0x93, 0x0c, 0xff, 0xff]],
    ['stop calibration', [0x5c, 0x03, 0x00, 0x93, 0x0d, 0xff, 0xff]],
    ['firmware sign', [0x5c, 0x27, 0x08, 0xbf, 0x02]],
    ['firmware sign (key)', [0x5c, 0x27, 0x08, 0xbf, 0x02, 0x10, 0x77, 0xc6, 0xf4]],
    ['firmware erase', [0x5c, 0x09, 0x09, 0xa2, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0, 0]],
    ['reboot to bootloader / app', [0x5c, 0x02, 0x0a, 0x9c, 0xff, 0xff]],
    ['firmware sign app', [0x5c, 0x0a, 0x0b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['firmware write', [0x5c, 0xfa, 0x0c, 0xff, 0, 0, 0, 0, 0xf4, 0]],
    ['firmware read', [0x5c, 0x0a, 0x0d, 0x00]],
    ['firmware CRC', [0x5c, 0x0a, 0x0e, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff]],
    ['serial number write', [0x5c, 0x05, 0x00, 0x95, 0xb1, 0x02, 0xff, 0xff, 0xff, 0xff]],
    ['first-run flag write', [0x5c, 0x04, 0x00, 0x94, 0xb3, 0x01, 0xff, 0xff]],
    ['first-run flag read', [0x5c, 0x04, 0x00, 0x94, 0xb3, 0xff, 0xff, 0xff]],
    ['key delete', [0x5c, 0x39, 0x23, 0xed, 0x01, 0x04, 0x08, 0x00, 0x00, 0x16, 0x08, 0x00, 0x00, 0x00, 0x00]],
    ['key delete (table form)', [0x5c, 0x39, 0x23, 0xed, 0x01, 0x00, 0x08, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00]],
  ];
  for (const [name, request] of cases) {
    it(`refuses ${name}`, () => {
      expect(gateronDenied(request)).not.toBeNull();
      expect(gateronDenied(bytes(request))).not.toBeNull();
      expect(gateronForbidden(request)).not.toBeNull();
    });
  }

  it('lets the driver’s frames through', () => {
    const frames = [
      encodeDeviceInfo(),
      ...[0, 1, 2].map(encodeMatrixRead),
      encodeRtAllRead(),
      encodeRtAllSet(true),
      encodeRtAllSet(false),
      encodeProfileRead(),
      encodeDepthRead(1),
      encodeDepthRead(2),
      encodeGlobalActuation(10),
      encodeGlobalActuation(3300),
      ...encodeKeyRead(Attr.DeadBottom, [0x04, 0x05]),
      ...encodeActuationWrite(Array.from({length: 20}, (_, i) => ({hid: 0x04 + i, um: 1500}))),
      ...encodeRtWrite([{hid: 0x04, mode: 0x23, press: 10, release: 3300}]),
      ...encodeRtWrite([{hid: 0x04, mode: 0x10, press: 300, release: 300}]),
      ...encodeDeadzoneWrite([{hid: 0x04, top: 0, bottom: 300}]),
    ];
    for (const frame of frames) expect(gateronForbidden(frame)).toBeNull();
  });
});

describe('Gateron allow-list', () => {
  it('refuses anything the driver does not build', () => {
    const write = encodeActuationWrite([{hid: 0x04, um: 1500}])[0];
    const requests = [
      [0x5c, 0x04, 0x00, 0x94, 0x70, 0x02, 0xff, 0xff], // profile switch (never sent by the page either)
      [0x5c, 0x03, 0x00, 0x93, 0x30, 0x00, 0xff, 0xff], // Windows mode
      [0x5c, 0x05, 0x00, 0x95, 0xb2, 0x02, 0xff, 0xff, 0xff, 0xff], // serial read
      [0x5c, 0x0f, 0x29, 0xc9, 0x00], // global actuation read
      [0x5c, 0x39, 0x2a, 0xff, 0x01], // per-key RGB
      [0x5c, 0x39, 0x23, 0xed, 0x01, 0x04, 0x00, 0x05, 0x00], // keymap (FN0) write
      [0x5c, 0x39, 0x23, 0xed, 0x01, 0x04, 0x19, 0x01, 0x00], // axis write
      [0x5c, 0x39, 0x23, 0xed, 0x01, 0x04, 0x04, 0x00, 0x00], // actuation 0
      [0x5c, 0x39, 0x23, 0xed, 0x01, 0x04, 0x04, 0xe8, 0x03, 0x05], // half an entry
      [0x5c, 0x39, 0x23, 0xed, 0x01, 0x04, 0x16, 0x2d, 0x01], // dead zone 0.301 mm
      [0x5c, 0x39, 0x23, 0xed, 0x01, 0x04, 0x08, 0x30, 0x00], // both RT flags
      [...write.slice(0, 3), write[3] ^ 1, ...write.slice(4)], // wrong check byte
      encodeGlobalActuation(3301),
      [...encodeDeviceInfo(), 0x00], // padded fixed frame
      [0x24, 0x02, 0x01, 0x93, 0xff, 0xff],
      [],
    ];
    for (const request of requests) expect(gateronForbidden(request)).toBe('tanınmayan komut');
    expect(() => encodeMatrixRead(3)).toThrow(RangeError);
    expect(() => encodeActuationWrite([{hid: 4, um: 70000}])).toThrow(RangeError);
  });
});
