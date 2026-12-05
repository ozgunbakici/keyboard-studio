import {describe, expect, it} from 'vitest';
import {parseHex} from '../capture';
import {WRAITH_MODELS} from './layouts';
import {
  assembleDeadband,
  DEADBAND_BYTES,
  decodeDeadbandPage,
  decodeDepth,
  decodeInfo,
  decodeKey,
  decodeString,
  decodeTravel,
  decodeWriteKeys,
  encodeDeadbandWrite,
  encodeDepthStart,
  encodeDepthStop,
  encodeProfileGet,
  encodeProfileSet,
  encodeReadKey,
  encodeReadTravel,
  encodeWriteKeys,
  isKeyReply,
  isWriteAck,
  keyMask,
  maskKeys,
  NO_FLAGS,
  parseModelString,
  WITMOD_REPORT_SIZE,
  witmodForbidden,
} from './protocol';

const report = (hex: string) => {
  const out = new Uint8Array(WITMOD_REPORT_SIZE);
  out.set(parseHex(hex));
  return out;
};

describe('WitMod frames', () => {
  it('pads every request to 63 bytes', () => {
    expect(encodeReadTravel()).toHaveLength(63);
    expect(encodeReadTravel().slice(0, 6)).toEqual([0x21, 0, 0, 0, 0x18, 0x04]);
    expect(encodeProfileGet().slice(0, 6)).toEqual([0x21, 0, 0, 0, 0, 0x11]);
    expect(encodeProfileSet(3).slice(0, 7)).toEqual([0x21, 0, 0, 0, 0, 0x12, 3]);
    expect(() => encodeProfileSet(0)).toThrow(RangeError);
    expect(encodeDepthStop().slice(0, 6)).toEqual([0x21, 0, 0, 0, 0x18, 0x03]);
  });

  it('addresses a key read by row and column (index / 22, index % 22)', () => {
    expect(encodeReadKey(68).slice(0, 8)).toEqual([0x21, 0, 0, 0, 0x18, 0x05, 3, 2]);
    expect(encodeReadKey(0).slice(5, 8)).toEqual([0x05, 0, 0]);
    expect(() => encodeReadKey(132)).toThrow(RangeError);
  });
});

describe('model string', () => {
  it('reads the model packet captured from a WIN60HE (AulaControl)', () => {
    const r = report('0d 00 00 00 32 ' + Array.from('W669,34,KB,SI,SI2825KZHEARGB,V3.17.07', (c) => c.charCodeAt(0).toString(16)).join(' '));
    expect(decodeString(r)).toEqual({index: 0, text: 'W669,34,KB,SI,SI2825KZHEARGB,V3.17.07'});
    expect(parseModelString(decodeString(r).text)).toMatchObject({platform: 'W669', product: 'SI2825KZHEARGB', version: '3.17.07'});
  });

  it('parses the Wraith strings and rejects short ones', () => {
    expect(parseModelString('W669,34,KB,ML,AP61HEARGB,V3.22.19')).toMatchObject({product: 'AP61HEARGB', version: '3.22.19'});
    expect(parseModelString('W669,34,KB,ML,W75HEARGB,V3_22_07')).toMatchObject({product: 'W75HEARGB', version: '3.22.07'});
    expect(parseModelString('Apr 15 2026,11:20:35')).toBeNull();
  });
});

describe('info and travel range', () => {
  it('decodes the WIN60HE heartbeat flags', () => {
    const flags = decodeInfo(report('01 00 00 00 11 00 00 00 00 00 00 00 00 00 01 00 00 7f 00 01 01')).flags;
    expect(flags).toEqual({deadband: true, highPrecision: false, noTravelTable: false, gamepad: false});
  });

  it('decodes the WIN60HE travel reply: 0.01 mm, max 3.40 mm, min 0.08 mm', () => {
    expect(decodeTravel(report('21 00 00 00 06 04 54 01 01 01 08'))).toEqual({unit: 0.01, maxRaw: 340, minRaw: 8});
  });

  it('uses /1000 with the high-precision flag and falls back on a zero unit and min', () => {
    expect(decodeTravel(report('21 00 00 00 06 04 a0 05 00 0f 00'), {...NO_FLAGS, highPrecision: true})).toEqual({unit: 0.005, maxRaw: 0x0fa0, minRaw: 1});
    expect(decodeTravel(report('21 00 00 00 06 04 28 00 00 00 00'))).toMatchObject({unit: 0.1, maxRaw: 40, minRaw: 1});
    expect(decodeTravel(report('21 00 00 00 06 04 64 04 00 00 00'))).toMatchObject({unit: 0.04, minRaw: 3});
  });

  it('reads a step table when the board sends one, unless the flag says not to', () => {
    // n = 4 steps (10 20 30 40), m = 2 sensitivity steps (2 4)
    const r = report('21 00 00 00 30 04 00 01 04 0a 14 1e 28 02 02 04');
    expect(decodeTravel(r)).toEqual({unit: 0.01, maxRaw: 40, minRaw: 10, actuationSteps: [10, 20, 30, 40], sensitivitySteps: [2, 4]});
    expect(decodeTravel(r, {...NO_FLAGS, noTravelTable: true}).actuationSteps).toBeUndefined();
    // Not increasing → not a table.
    expect(decodeTravel(report('21 00 00 00 30 04 00 01 03 0a 05 1e 00')).actuationSteps).toBeUndefined();
  });
});

describe('per-key records', () => {
  it('decodes the captured per-key reply and checks the echoed position', () => {
    const r = report('21 00 00 00 0c 05 0c 19 19 18 18 00 00 00 00 01 00');
    expect(decodeKey(r)).toEqual({mode: 12, travel: 25, travel2: 25, press: 24, release: 24});
    expect(isKeyReply(22)(r)).toBe(true);
    expect(isKeyReply(23)(r)).toBe(false);
    expect(isKeyReply(23)(report('21 00 00 00 0c 05 0c 19 19 18 18'))).toBe(true);
  });

  it('decodes 16-bit values from the split low/high bytes', () => {
    expect(decodeKey(report('21 00 00 00 0c 05 0d 2c 2c 1e 32 01 01 00 00'))).toEqual({mode: 13, travel: 300, travel2: 300, press: 30, release: 50});
  });

  it('builds the 22-byte mask: byte index % 22, bit index / 22', () => {
    const mask = keyMask([0, 22, 68, 131]);
    expect(mask[0]).toBe(0b11);
    expect(mask[2]).toBe(1 << 3);
    expect(mask[21]).toBe(1 << 5);
    expect(maskKeys(mask)).toEqual([0, 22, 68, 131]);
    // Every W75 key round-trips.
    const ids = WRAITH_MODELS.W75HEARGB.keys.map((k) => k.id);
    expect(maskKeys(keyMask(ids))).toEqual([...ids].sort((a, b) => a - b));
  });

  it('matches the write AulaControl confirmed on hardware (key A, mode 12, 0.26 / 0.24 mm)', () => {
    const captured = parseHex('21 00 00 00 18 0c 00 00 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 1a 1a 18 18');
    const frame = encodeWriteKeys([68], {mode: 12, travel: 26, press: 24, release: 24});
    expect(frame.slice(0, 32)).toEqual(Array.from(captured));
    expect(frame.slice(32).every((b) => b === 0)).toBe(true);
  });

  it('round-trips a write with 16-bit values and many keys', () => {
    const frame = encodeWriteKeys([0, 44, 116, 125], {mode: 13, travel: 350, press: 15, release: 300});
    expect(frame[5]).toBe(13);
    expect(decodeWriteKeys(frame)).toEqual({mode: 13, keys: [0, 44, 116, 125], travel: 350, travel2: 350, press: 15, release: 300});
    expect(() => encodeWriteKeys([0], {mode: 0, travel: 70000, press: 1, release: 1})).toThrow(RangeError);
  });

  it('recognises the write ack and nothing else', () => {
    expect(isWriteAck(report('21 00 00 00 01 00'))).toBe(true);
    expect(isWriteAck(report('21 00 00 00 05 01 03 02 66 00'))).toBe(false);
    expect(isWriteAck(report('21 00 00 00 06 04 54 01'))).toBe(false);
  });
});

describe('live depth', () => {
  it('starts with a key mask at offset 6', () => {
    const frame = encodeDepthStart([68]);
    expect(frame.slice(0, 6)).toEqual([0x21, 0, 0, 0, 0x18, 0x02]);
    expect(frame[8]).toBe(1 << 3);
  });

  it('decodes the depth reports captured on a WIN60HE (key A = row 3, col 2)', () => {
    expect(decodeDepth(report('21 00 00 00 05 01 03 02 a5 00'))).toEqual({index: 68, raw: 0xa5, kind: 5});
    expect(decodeDepth(report('21 00 00 00 03 01 04 04 07 00 ff ff 66 0a'))).toEqual({index: 92, raw: 7, kind: 3});
    expect(decodeDepth(report('21 00 00 00 01 00'))).toBeNull();
  });
});

describe('dead band', () => {
  it('reassembles five pages into the 264-byte buffer and writes it back in 58-byte chunks', () => {
    const buffer = new Uint8Array(DEADBAND_BYTES).map((_, i) => i & 0xff);
    const writes = encodeDeadbandWrite(buffer);
    expect(writes).toHaveLength(5);
    expect(writes[0].slice(0, 5)).toEqual([0x26, 0x01, 0, 0, 58]);
    expect(writes[4].slice(0, 5)).toEqual([0x26, 0x01, 0, 4, 32]);
    // A read page has the same shape with sub 0x00.
    const pages = writes.map((w) => report(w.map((b, i) => (i === 1 ? 0 : b).toString(16)).join(' ')));
    expect(decodeDeadbandPage(pages[1])).toMatchObject({page: 1});
    expect(assembleDeadband(pages)).toEqual(buffer);
  });
});

describe('deny-list', () => {
  const cases: [string, string][] = [
    ['factory reset', '14 00 00 00 01 01'],
    ['gamepad mode', '14 03 00 00 01 01'],
    ['other system settings', '14 00 00 00 01 00 00 00 00 00 00 00 01'],
    ['reset all actuation', '21 00 00 00 18 06'],
    ['calibrate one key', '21 00 00 00 18 07 03 02'],
    ['calibration start', '21 00 00 00 18 08 01'],
    ['calibration step', '21 00 00 00 18 0f 00'],
    ['calibration stop', '21 00 00 00 18 10 00'],
  ];
  for (const [name, hex] of cases) {
    it(`refuses ${name}`, () => expect(witmodForbidden(parseHex(hex))).not.toBeNull());
  }

  it('lets the driver’s own frames through', () => {
    for (const frame of [encodeReadTravel(), encodeReadKey(68), encodeWriteKeys([68], {mode: 13, travel: 1, press: 1, release: 1}), encodeDepthStart([0]), encodeDepthStop(), encodeProfileGet(), encodeProfileSet(1), [0x26, 0], [0x01], [0x0d]]) {
      expect(witmodForbidden(frame)).toBeNull();
    }
  });
});

describe('WitMod allow-list', () => {
  it('refuses anything the driver does not build', () => {
    for (const request of [[0x22, 0x80], [0x21, 0, 0, 0, 0x18, 0x09], [0x21, 0, 0, 0, 0x18, 0x0e], [0x26, 0x02], [0x13], [0x00]]) {
      expect(witmodForbidden(request)).toBe('tanınmayan komut');
    }
  });
});
