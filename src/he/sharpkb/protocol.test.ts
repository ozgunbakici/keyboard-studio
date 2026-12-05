import {describe, expect, it} from 'vitest';
import {SHARPKB_MODELS} from './layouts';
import {
  chunksFor,
  decodeFirmwareNumber,
  decodeInfo,
  decodeSet,
  decodeTableChunk,
  encodeDepthRead,
  encodeGlobalFlagsAll,
  encodeProfileSet,
  encodeSetAll,
  encodeSetKeys,
  encodeTableRead,
  encodeTableWrite,
  isTableReply,
  minActuationRaw,
  setCommand,
  sharpkbForbidden,
  SKB_DEFAULT_INFO,
  SkbTable,
} from './protocol';

const bytes = (list: number[]) => {
  const out = new Uint8Array(64);
  out.set(list);
  return out;
};

describe('SharpKB info', () => {
  it('decodes resolution and range from 02', () => {
    expect(decodeInfo(bytes([0x02, 0x08, 3, 0x20, 0xc8, 0, 0x03, 0x00, 2]))).toEqual({flags: 8, minRaw: 3, maxRaw: 0x320, stepsPerMm: 200, version: 2, defaulted: false});
    expect(decodeInfo(bytes([0x02]))).toBe(SKB_DEFAULT_INFO);
  });

  it('computes the minimum actuation like the page', () => {
    expect(minActuationRaw({...SKB_DEFAULT_INFO})).toBe(2);
    expect(minActuationRaw({...SKB_DEFAULT_INFO, stepsPerMm: 200})).toBe(20);
    expect(minActuationRaw({...SKB_DEFAULT_INFO, stepsPerMm: 200, flags: 0x08})).toBe(12);
  });

  it('decodes the firmware number', () => expect(decodeFirmwareNumber(bytes([0xe3, 0xad, 0x00]))).toBe(173));
});

describe('SharpKB tables', () => {
  it('reads 16 little-endian values per chunk', () => {
    expect(encodeTableRead(SkbTable.Actuation, 3).slice(0, 3)).toEqual([0x90, 0, 3]);
    const reply = bytes([0x90, 0, 3, ...Array.from({length: 16}, (_, i) => [i * 300 & 0xff, (i * 300) >> 8]).flat()]);
    expect(decodeTableChunk(reply)).toEqual(Array.from({length: 16}, (_, i) => i * 300));
    expect(isTableReply(0x90, 3)(reply)).toBe(true);
    expect(isTableReply(0x90, 2)(reply)).toBe(false);
    expect(isTableReply(0x91, 3)(reply)).toBe(false);
    expect(decodeTableChunk(bytes([0x90, 0, 0xff]))).toBeNull();
    expect(decodeTableChunk(bytes([0xff]))).toBeNull();
  });

  it('round-trips a bulk chunk write', () => {
    const values = Array.from({length: 16}, (_, i) => 1000 + i);
    const frame = encodeTableWrite(SkbTable.Press, 5, values);
    expect(frame.slice(0, 3)).toEqual([0x92, 0, 0x85]);
    expect(decodeTableChunk([0x92, 0, 5, ...frame.slice(3)])).toEqual(values);
    expect(() => encodeTableWrite(SkbTable.Press, 0, [1])).toThrow(RangeError);
  });

  it('sets selected keys big-endian, at most 8 per report', () => {
    const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const reports = encodeSetKeys(setCommand(SkbTable.Actuation), 0x0123, keys);
    expect(reports).toHaveLength(2);
    expect(reports[0].slice(0, 12)).toEqual([0xa0, 0x01, 0x23, 8, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(reports[1].slice(0, 6)).toEqual([0xa0, 0x01, 0x23, 2, 9, 10]);
    expect(decodeSet(reports[1])).toEqual({value: 0x123, keys: [9, 10]});
    expect(() => encodeSetKeys(0xa0, 1, [128])).toThrow(RangeError);
  });

  it('sets all keys with FF after the page’s global-flag write', () => {
    expect(encodeSetAll(setCommand(SkbTable.RtMode), 2).slice(0, 4)).toEqual([0xa3, 0, 2, 0xff]);
    expect(decodeSet(encodeSetAll(0xa1, 30))).toEqual({value: 30, keys: 'all'});
    const flags = encodeGlobalFlagsAll();
    expect(flags).toHaveLength(8);
    expect(flags[7].slice(0, 7)).toEqual([0x9a, 0, 0x87, 1, 0, 1, 0]);
  });

  it('maps every table to its set command', () => {
    expect([SkbTable.Actuation, SkbTable.Release, SkbTable.Press, SkbTable.RtMode, SkbTable.Deadzone, SkbTable.Actuation2].map(setCommand)).toEqual([0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa7]);
  });

  it('finds the chunks that hold given keys', () => {
    expect(chunksFor([0, 15, 16, 63])).toEqual([0, 1, 3]);
    expect(chunksFor(SHARPKB_MODELS[0x4100].keys.map((k) => k.id))).toEqual([0, 1, 2, 3]);
  });

  it('encodes profile switch and depth reads', () => {
    expect(encodeProfileSet(3).slice(0, 2)).toEqual([0x50, 3]);
    expect(() => encodeProfileSet(4)).toThrow(RangeError);
    expect(encodeDepthRead(2).slice(0, 3)).toEqual([0xd3, 0, 2]);
  });
});

describe('SharpKB layouts', () => {
  it('uses each key address once', () => {
    for (const model of Object.values(SHARPKB_MODELS)) {
      const ids = model.keys.map((k) => k.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => id >= 0 && id < 128)).toBe(true);
    }
    expect(SHARPKB_MODELS[0x4100].keys).toHaveLength(61);
    expect(SHARPKB_MODELS[0x4102].keys).toHaveLength(63);
  });
});

describe('SharpKB deny-list', () => {
  const cases: [string, number[]][] = [
    ['factory reset', [0xee, 0xff, 0xff]],
    ['reboot to bootloader', [0xef, 0x53, 0x4b]],
    ['bootloader write', [0x80, 0x3c, 0, 0]],
    ['bootloader unlock', [0x81, 0, 0, 0, 0x08]],
    ['bootloader verify', [0x82, 0x3c]],
    ['bootloader exit', [0x83, 0x01]],
    ['any other 0x8x', [0x8f]],
    ['recalibrate', [0xd6, 0x00]],
    ['calibration data', [0xd6, 0x01, 3, 1, 1]],
    ['calibration step', [0xd6, 0x02, 5]],
    ['auto-calibration toggle', [0xd5, 0x01, 0x01]],
  ];
  for (const [name, request] of cases) {
    it(`refuses ${name}`, () => expect(sharpkbForbidden(request)).not.toBeNull());
  }

  it('lets reads and settings through', () => {
    for (const request of [[0x02], [0xe3], [0x40], [0x50, 1], [0x90, 0, 0], [0xa0, 0, 30, 1, 5], [0xd3, 0, 0], ...encodeGlobalFlagsAll()]) {
      expect(sharpkbForbidden(request)).toBeNull();
    }
  });
});

describe('SharpKB allow-list', () => {
  it('refuses anything the driver does not build', () => {
    for (const request of [[0xd5, 0], [0x01], [0x60, 1], [0x90, 0, 0x81], [0xaa, 0, 1, 0xff], [0x00]]) {
      expect(sharpkbForbidden(request)).toBe('tanınmayan komut');
    }
  });
});
