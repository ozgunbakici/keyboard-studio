import {describe, expect, it} from 'vitest';
import {FakeHidDevice} from '@/emulator/fake-hid-device';
import {captureExchanges, captureResponder, parseHex, toHex, type HidCapture} from './capture';
import {WraithDriver} from './wraith/driver';
import {decodeDepth, decodeKey, decodeString, decodeTravel, decodeWriteKeys, isWriteAck, parseModelString} from './wraith/protocol';

const text = (s: string) => toHex(Array.from(s, (c) => c.charCodeAt(0)));

/**
 * Hand-made, in the shape public/tools/hid-capture.js saves. The travel,
 * key, write, ack and depth bytes are the ones AulaControl recorded on a
 * WIN60HE; the model string is a W75's. A real capture drops in the same way.
 */
const capture: HidCapture = {
  meta: {page: 'https://wraith.software/', userAgent: 'test', savedAt: '2026-12-05T12:00:00.000Z'},
  log: [
    {t: 0, dir: 'request', filters: undefined} as never,
    {t: 1, dir: 'open', dev: '2e3c:c365', name: 'W75'} as never,
    {t: 2, dir: 'mark', label: 'connect'},
    {t: 3, dir: 'out', dev: '2e3c:c365', reportId: 1, len: 63, hex: '0d'},
    {t: 4, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: `0d 00 00 00 32 ${text('W669,34,KB,ML,W75HEARGB,V3.22.07')}`},
    {t: 5, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: `0d 00 00 01 32 ${text('Apr 15 2026,11:20:35')}`},
    {t: 6, dir: 'out', dev: '2e3c:c365', reportId: 1, len: 63, hex: '01'},
    {t: 7, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: '01 00 00 00 11 00 00 00 00 00 00 00 00 00 01 00 00 7f 00 01 01'},
    {t: 8, dir: 'out', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 18 04'},
    {t: 9, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 06 04 54 01 01 01 08'},
    {t: 10, dir: 'out', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 00 11'},
    {t: 11, dir: 'mark', label: 'read A'},
    {t: 12, dir: 'out', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 18 05 03 02'},
    {t: 13, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 0c 05 0c 19 19 18 18 00 00 00 00 03 02'},
    {t: 14, dir: 'mark', label: 'A 0.26 mm'},
    {t: 15, dir: 'out', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 18 0c 00 00 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 1a 1a 18 18'},
    {t: 16, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 01 00'},
    {t: 17, dir: 'mark', label: 'press A'},
    {t: 18, dir: 'out', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 18 02 00 00 08'},
    {t: 19, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 01 00'},
    {t: 20, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 05 01 03 02 66 00'},
    {t: 21, dir: 'in', dev: '2e3c:c365', reportId: 1, len: 63, hex: '21 00 00 00 05 01 03 02 d0 00'},
  ],
};

describe('capture replay', () => {
  it('pairs requests with their replies and marks', () => {
    const exchanges = captureExchanges(capture);
    expect(exchanges.map((e) => [e.mark, e.out[0], e.replies.length])).toEqual([
      ['connect', 0x0d, 2],
      ['connect', 0x01, 1],
      ['connect', 0x21, 1],
      ['connect', 0x21, 0],
      ['read A', 0x21, 1],
      ['A 0.26 mm', 0x21, 1],
      ['press A', 0x21, 3],
    ]);
    expect(captureExchanges(capture, {dev: '0000:0000'})).toEqual([]);
  });

  it('feeds the recorded replies to the decoders', () => {
    const [strings, , travel, , key, write, depth] = captureExchanges(capture);
    expect(parseModelString(decodeString(strings.replies[0]).text)?.product).toBe('W75HEARGB');
    expect(decodeTravel(travel.replies[0])).toEqual({unit: 0.01, maxRaw: 340, minRaw: 8});
    expect(decodeKey(key.replies[0])).toMatchObject({mode: 12, travel: 25});
    expect(decodeWriteKeys(write.out)).toMatchObject({mode: 12, keys: [68], travel: 26, press: 24, release: 24});
    expect(isWriteAck(write.replies[0])).toBe(true);
    expect(depth.replies.slice(1).map((r) => decodeDepth(r))).toEqual([
      {index: 68, raw: 0x66, kind: 5},
      {index: 68, raw: 0xd0, kind: 5},
    ]);
  });

  it('runs the driver against the recording and produces the recorded write', async () => {
    const device = new FakeHidDevice({
      vendorId: 0x2e3c,
      productId: 0xc365,
      productName: 'W75',
      collections: [{usagePage: 0xff1b, usage: 0x91, inputReports: [1], outputReports: [1]}],
      respond: captureResponder(capture),
    });
    const driver = await WraithDriver.open(device.device, {timeoutMs: 50, probeMs: 20});
    expect(await driver.info()).toMatchObject({model: 'Wraith W75', mmPerStep: 0.01, actuation: {min: 0.08, max: 3.4}, profiles: null});
    await driver.setKeys([68], {actuation: 0.26});
    const sent = device.sent[device.sent.length - 1].data;
    expect(toHex(sent.subarray(0, 32))).toBe(toHex(parseHex(capture.log[15].hex!)));
    const depths: number[] = [];
    await driver.startDepth([68], (s) => depths.push(...s.map((x) => x.depth)));
    await new Promise((r) => setTimeout(r, 0));
    expect(depths).toEqual([1.02, 2.08]);
    await driver.close();
  });
});
