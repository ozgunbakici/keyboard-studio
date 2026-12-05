import {describe, expect, it} from 'vitest';
import {FakeHidDevice} from '@/emulator/fake-hid-device';
import {captureExchanges, captureResponder, parseHex, toHex, type HidCapture} from '../capture';
import {GateronDriver} from './driver';
import {Attr, decodeDeviceInfo, decodeKeyRead, decodeKeyWrite, decodeMatrixRows, isFuncReply, isKeyReadReply} from './protocol';

const text = (s: string) => toHex(Array.from(s, (c) => c.charCodeAt(0)));
const zeros = (n: number) => new Array(n).fill('00').join(' ');
/** A 61-byte read frame: head, the given entries, empty entries up to 14. */
const read = (attr: string, hids: string[]) => `5c 39 23 ed 00 ${[...hids, ...new Array(14 - hids.length).fill('00')].map((h) => `${h} ${attr} 00 00`).join(' ')}`;
const dev = '1caa:0601';

/**
 * Hand-made, in the shape public/tools/hid-capture.js saves, for a board whose
 * matrix holds only Esc, A and S (row 0). Request bytes are the page's
 * (unpadded, as the page passes them to sendReport); replies are what the
 * decoded page expects to read. A real GT60 Pro capture drops in the same way.
 */
const capture: HidCapture = {
  meta: {page: 'https://gamelife.longeplay.cn/', userAgent: 'test', savedAt: '2026-12-05T12:00:00.000Z'},
  log: [
    {t: 0, dir: 'open', dev, name: 'GT60 PRO'} as never,
    {t: 1, dir: 'mark', label: 'connect'},
    {t: 2, dir: 'out', dev, reportId: 0, len: 6, hex: '5c 02 01 93 ff ff'},
    {t: 3, dir: 'in', dev, reportId: 0, len: 64, hex: `5c 3c 81 00 00 01 06 05 0a 00 40 00 00 ${text('GT60PRO00000001')} 00 00 ${text('V1.1.44')}`},
    {t: 4, dir: 'out', dev, reportId: 0, len: 7, hex: '5c 03 2b c0 00 00 01'},
    {t: 5, dir: 'in', dev, reportId: 0, len: 64, hex: `5c 30 ab 00 00 00 29 04 16 ${zeros(18)} 01 ${zeros(21)}`},
    {t: 6, dir: 'out', dev, reportId: 0, len: 7, hex: '5c 03 2b c2 00 02 03'},
    {t: 7, dir: 'in', dev, reportId: 0, len: 64, hex: `5c 30 ab 00 00 02 ${zeros(21)} 03 ${zeros(21)}`},
    {t: 8, dir: 'out', dev, reportId: 0, len: 7, hex: '5c 03 2b c4 00 04 05'},
    {t: 9, dir: 'in', dev, reportId: 0, len: 64, hex: `5c 30 ab 00 00 04 ${zeros(21)} 05 ${zeros(21)}`},
    {t: 10, dir: 'mark', label: 'read'},
    {t: 11, dir: 'out', dev, reportId: 0, len: 61, hex: read('04', ['29', '04', '16'])},
    {t: 12, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 39 a3 00 00 29 04 d0 07 04 04 d0 07 16 04 d0 07'},
    {t: 13, dir: 'out', dev, reportId: 0, len: 61, hex: read('08', ['29', '04', '16'])},
    {t: 14, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 39 a3 00 00 29 08 10 00 04 08 20 00 16 08 20 00'},
    {t: 15, dir: 'out', dev, reportId: 0, len: 61, hex: read('14', ['29', '04', '16'])},
    {t: 16, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 39 a3 00 00 29 14 2c 01 04 14 1e 00 16 14 1e 00'},
    {t: 17, dir: 'out', dev, reportId: 0, len: 61, hex: read('15', ['29', '04', '16'])},
    {t: 18, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 39 a3 00 00 29 15 2c 01 04 15 32 00 16 15 32 00'},
    {t: 19, dir: 'out', dev, reportId: 0, len: 61, hex: read('16', ['29', '04', '16'])},
    {t: 20, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 39 a3 00 00 29 16 00 00 04 16 0a 00 16 16 0a 00'},
    {t: 21, dir: 'out', dev, reportId: 0, len: 61, hex: read('17', ['29', '04', '16'])},
    {t: 22, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 39 a3 00 00 29 17 00 00 04 17 00 00 16 17 00 00'},
    {t: 23, dir: 'out', dev, reportId: 0, len: 8, hex: '5c 03 00 93 a1 ff ff ff'},
    {t: 24, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 03 80 00 00 a1 00'},
    {t: 25, dir: 'mark', label: 'A 0.80 mm'},
    {t: 26, dir: 'out', dev, reportId: 0, len: 9, hex: '5c 39 23 ed 01 04 04 20 03'},
    {t: 27, dir: 'out', dev, reportId: 0, len: 61, hex: read('04', ['04'])},
    {t: 28, dir: 'in', dev, reportId: 0, len: 64, hex: '5c 39 a3 00 00 04 04 20 03'},
  ],
};

describe('Gateron capture replay', () => {
  it('feeds the recorded replies to the decoders', () => {
    const exchanges = captureExchanges(capture);
    expect(exchanges.map((e) => [e.mark, e.replies.length])).toEqual([
      ['connect', 1],
      ['connect', 1],
      ['connect', 1],
      ['connect', 1],
      ...new Array(7).fill(['read', 1]),
      ['A 0.80 mm', 0],
      ['A 0.80 mm', 1],
    ]);
    const [info, rows01, , , actuation, mode, press] = exchanges;
    expect(decodeDeviceInfo(info.replies[0])).toMatchObject({boardId: 0x0a050601, serial: 'GT60PRO00000001', version: 'V1.1.44', runMode: 0});
    expect(decodeMatrixRows(rows01.replies[0])[0].slice(0, 4)).toEqual([0x29, 0x04, 0x16, 0]);
    expect(isKeyReadReply(Attr.Actuation)(actuation.replies[0])).toBe(true);
    expect([...decodeKeyRead(mode.replies[0], Attr.Mode)]).toEqual([
      [0x29, 0x10],
      [0x04, 0x20],
      [0x16, 0x20],
    ]);
    expect(decodeKeyRead(press.replies[0], Attr.Press).get(0x04)).toBe(30);
    expect(isFuncReply(0xa1)(exchanges[10].replies[0])).toBe(true);
    expect(decodeKeyWrite(exchanges[11].out)).toEqual([[0x04, 0x04, 800]]);
  });

  it('runs the driver against the recording and produces the recorded write', async () => {
    const device = new FakeHidDevice({vendorId: 0x1caa, productId: 0x0601, productName: 'GT60 PRO', collections: [{usagePage: 0xffa0, usage: 0x01}], respond: captureResponder(capture)});
    const driver = await GateronDriver.open(device.device, {timeoutMs: 50, writeGapMs: 0, settleMs: 0});
    expect((await driver.info()).keys.map((k) => k.label)).toEqual(['Esc', 'A', 'S']);
    const keys = await driver.readKeys();
    expect(keys[1]).toEqual({key: 0x04, actuation: 2, rapidTrigger: {enabled: true, press: 0.03, release: 0.05, continuous: false}, deadband: {top: 0.01, bottom: 0}});
    await driver.setKeys([0x04], {actuation: 0.8});
    const write = device.sent.find((s) => s.data[2] === 0x23 && s.data[4] === 0x01)!.data;
    // The channel pads to the report length; the recorded frame is the unpadded start of it.
    const recorded = parseHex(capture.log.find((e) => e.t === 26)!.hex!);
    expect(toHex(write.subarray(0, recorded.length))).toBe(toHex(recorded));
    expect(write.subarray(recorded.length).every((b) => b === 0)).toBe(true);
    await driver.close();
  });
});
