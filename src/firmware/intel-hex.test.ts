import {afterEach, describe, expect, it, vi} from 'vitest';
import {FirmwareError, builtinFirmware, loadBuiltinFirmware, loadFirmwareFile, parseIntelHex} from './index';
import osdetectHex from '../../public/firmware/wilba_tech_wt60_h1_via_osdetect.hex?raw';
import mousekeyHex from '../../public/firmware/wilba_tech_wt60_h1_via_mousekey.hex?raw';
import stockHex from '../../public/firmware/wilba_tech_wt60_h1_via_stock.hex?raw';

const record = (type: number, address: number, bytes: number[] = []): string => {
  const all = [bytes.length, (address >> 8) & 0xff, address & 0xff, type, ...bytes];
  const checksum = (0x100 - (all.reduce((a, b) => a + b, 0) & 0xff)) & 0xff;
  return ':' + [...all, checksum].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
};
const EOF = record(0x01, 0);

const expectCode = (fn: () => unknown, code: string) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(FirmwareError);
    expect((error as FirmwareError).code).toBe(code);
    return error as FirmwareError;
  }
  throw new Error('expected an error');
};

const hexFiles: Record<string, string> = {
  wilba_tech_wt60_h1_via_mousekey: mousekeyHex,
  wilba_tech_wt60_h1_via_stock: stockHex,
  wilba_tech_wt60_h1_via_osdetect: osdetectHex,
};
const fileBytes = (file: string) => new TextEncoder().encode(hexFiles[file.replace(/\.hex$/, '')]);

describe('parseIntelHex', () => {
  it('parses data records and fills gaps with 0xFF', () => {
    const text = [record(0, 0x0000, [1, 2, 3]), record(0, 0x0010, [0xaa, 0xbb]), EOF].join('\n');
    const {data, size} = parseIntelHex(text);
    expect(size).toBe(0x12);
    expect(data.length).toBe(0x12);
    expect(Array.from(data.subarray(0, 4))).toEqual([1, 2, 3, 0xff]);
    expect(Array.from(data.subarray(0x10))).toEqual([0xaa, 0xbb]);
  });

  it('accepts CRLF line endings, lower case and trailing blank lines', () => {
    const text = [record(0, 0, [0x12]).toLowerCase(), EOF, '', ''].join('\r\n');
    expect(parseIntelHex(text).size).toBe(1);
  });

  it('applies extended linear (04) and segment (02) addresses', () => {
    const linear = parseIntelHex([record(0x04, 0, [0x00, 0x01]), record(0, 0x0002, [7]), EOF].join('\n'));
    expect(linear.size).toBe(0x10003);
    expect(linear.data[0x10002]).toBe(7);

    const segment = parseIntelHex([record(0x02, 0, [0x01, 0x00]), record(0, 0x0004, [9]), EOF].join('\n'));
    expect(segment.size).toBe(0x1005);
    expect(segment.data[0x1004]).toBe(9);
  });

  it('ignores start address records (03, 05) and anything after EOF', () => {
    const text = [record(0, 0, [5]), record(0x03, 0, [0, 0, 0, 0]), record(0x05, 0, [0, 0, 0, 0]), EOF, 'garbage'].join('\n');
    expect(parseIntelHex(text).size).toBe(1);
  });

  it('rejects bad checksums, malformed records and unknown types', () => {
    const good = record(0, 0, [1, 2]);
    const badChecksum = good.slice(0, -2) + ((parseInt(good.slice(-2), 16) + 1) & 0xff).toString(16).padStart(2, '0');
    expect(expectCode(() => parseIntelHex([badChecksum, EOF].join('\n')), 'hex').message).toMatch(/1\. satırda sağlama/);
    expectCode(() => parseIntelHex(['10000000', EOF].join('\n')), 'hex');
    expectCode(() => parseIntelHex([':0100000001', EOF].join('\n')), 'hex'); // length mismatch
    expectCode(() => parseIntelHex([':zz00000000', EOF].join('\n')), 'hex');
    expectCode(() => parseIntelHex([record(0x07, 0, []), EOF].join('\n')), 'hex');
  });

  it('rejects files without EOF or without data', () => {
    expectCode(() => parseIntelHex(record(0, 0, [1])), 'hex');
    expectCode(() => parseIntelHex(EOF), 'hex');
    expectCode(() => parseIntelHex(''), 'hex');
  });

  it('rejects addresses far outside any keyboard flash', () => {
    expectCode(() => parseIntelHex([record(0x04, 0, [0x01, 0x00]), record(0, 0, [1]), EOF].join('\n')), 'too-large');
  });

  it('parses the bundled WT60-H1 firmware files', () => {
    const mousekey = parseIntelHex(mousekeyHex);
    expect(mousekey.size).toBe(19804);
    // Interrupt vector table starts with JMP instructions.
    expect(Array.from(mousekey.data.subarray(0, 4))).toEqual([0xa2, 0xc2, 0x00, 0x00]);
    const stock = parseIntelHex(stockHex);
    expect(stock.size).toBeGreaterThan(0);
    expect(stock.size).toBeLessThanOrEqual(28672);
    expect(stock.size).toBeLessThan(mousekey.size);
  });
});

describe('firmware loading', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the bundled firmware for the WT60-H1', () => {
    expect(builtinFirmware.map((f) => f.id)).toEqual(['wt60-h1-mousekey', 'wt60-h1-stock', 'wt60-h1-osdetect']);
    for (const fw of builtinFirmware) {
      expect(fw.vendorProductId).toBe(0x6582 * 65536 + 0x0024);
      expect(fw.keyboard).toBe('wilba.tech WT60-H1');
    }
  });

  it('parses the OS-detection image (20306 bytes, 6582:0024 descriptor)', () => {
    const image = parseIntelHex(osdetectHex);
    expect(image.size).toBe(20306);
    expect(image.size).toBeLessThanOrEqual(28672);
  });

  it('downloads a builtin firmware and verifies its SHA-256', async () => {
    const fw = builtinFirmware[0];
    const bytes = fileBytes(fw.file);
    const fetchMock = vi.fn(async () => new Response(bytes));
    vi.stubGlobal('fetch', fetchMock);
    const image = await loadBuiltinFirmware(fw);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/firmware\/wilba_tech_wt60_h1_via_mousekey\.hex$/));
    expect(image.sha256).toBe(fw.sha256);
    expect(image.size).toBe(19804);
    expect(image.name).toBe(fw.file);
  });

  it('rejects a builtin firmware with a wrong hash or a failed download', async () => {
    const fw = builtinFirmware[1];
    const bytes = fileBytes(fw.file);
    bytes[20] ^= 1;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes)));
    await expect(loadBuiltinFirmware(fw)).rejects.toMatchObject({code: 'download'});

    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', {status: 404})));
    await expect(loadBuiltinFirmware(fw)).rejects.toMatchObject({code: 'download'});

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(loadBuiltinFirmware(fw)).rejects.toMatchObject({code: 'download'});
  });

  it('loads a user-selected .hex file and rejects other files', async () => {
    const text = stockHex;
    const image = await loadFirmwareFile(new File([text], 'my_firmware.HEX'));
    expect(image.name).toBe('my_firmware.HEX');
    expect(image.sha256).toBe(builtinFirmware[1].sha256);

    await expect(loadFirmwareFile(new File([text], 'firmware.bin'))).rejects.toMatchObject({code: 'hex'});
    await expect(loadFirmwareFile(new File(['not a hex file'], 'broken.hex'))).rejects.toMatchObject({code: 'hex'});
  });
});
