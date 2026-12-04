// Atmel DFU (FLIP protocol) driver for AVR USB bootloaders over WebUSB.
//
// The command bytes, the flash write framing and the erase/start-app
// sequences follow dfu-programmer (https://github.com/dfu-programmer/dfu-programmer,
// GPL-2.0-or-later), src/atmel.c and src/dfu.c. This is an independent
// TypeScript implementation; GPL-2.0-or-later is compatible with this
// project's GPL-3.0-or-later.

import {FirmwareError, accessMessage} from './errors';
import type {FirmwareImage} from './image';

export type ChipInfo = {
  name: string;
  flashSize: number;
  pageSize: number;
  bootloaderSize: number;
  signature: number[];
};

export const atmega32u4: ChipInfo = {
  name: 'ATmega32U4',
  flashSize: 32 * 1024,
  pageSize: 128,
  bootloaderSize: 4 * 1024,
  signature: [0x1e, 0x95, 0x87],
};

export const DFU_VENDOR_ID = 0x03eb;
export const DFU_PRODUCT_ID = 0x2ff4;

// DFU class requests
const DNLOAD = 1;
const UPLOAD = 2;
const GETSTATUS = 3;
const CLRSTATUS = 4;
const ABORT = 6;

// DFU status / state values
const STATUS_OK = 0x00;
const STATUS_ERR_NOTDONE = 0x09;
const STATE_DFU_IDLE = 2;
const STATE_DNLOAD_SYNC = 3;
const STATE_DNBUSY = 4;
const STATE_DNLOAD_IDLE = 5;
const STATE_MANIFEST_SYNC = 6;
const STATE_UPLOAD_IDLE = 9;
const STATE_DFU_ERROR = 10;

const MAX_TRANSFER = 1024;
const HEADER_SIZE = 32;
const SUFFIX = [0, 0, 0, 0, 16, 0x44, 0x46, 0x55, 0x01, 0x10, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const TRANSFER_TIMEOUT_MS = 5_000;
const ERASE_TIMEOUT_MS = 20_000;
const ERASE_POLL_MS = 100;
const READ_ATTEMPTS = 3;

type DfuStatus = {status: number; pollTimeout: number; state: number};

/** Low-level failure of one step; converted to FirmwareError by callers. */
class DfuError extends Error {}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DfuError('USB isteği zaman aşımına uğradı')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const domErrorName = (error: unknown): string | undefined =>
  error && typeof error === 'object' && 'name' in error ? String((error as {name: unknown}).name) : undefined;

export const webUsbSupported = (): boolean =>
  typeof navigator !== 'undefined' && 'usb' in navigator && navigator.usb != null;

export class AtmelDfu {
  readonly productName: string;
  readonly device: USBDevice;
  private transaction = 0;

  private constructor(device: USBDevice) {
    this.device = device;
    this.productName = device.productName || 'Atmel DFU';
  }

  /** Opens the device and claims the DFU interface. */
  static async open(device: USBDevice): Promise<AtmelDfu> {
    try {
      if (!device.opened) await device.open();
      if (device.configuration?.configurationValue !== 1) await device.selectConfiguration(1);
      await device.claimInterface(0);
    } catch {
      // SecurityError (blocked / no driver), NetworkError (busy or claimed elsewhere) and the rest.
      throw new FirmwareError('access', accessMessage);
    }
    const dfu = new AtmelDfu(device);
    await dfu.makeIdle();
    return dfu;
  }

  async readSignature(): Promise<number[]> {
    return this.guard('access', async () => [
      await this.readConfigByte(0x01, 0x30),
      await this.readConfigByte(0x01, 0x31),
      await this.readConfigByte(0x01, 0x60),
    ]);
  }

  async bootloaderVersion(): Promise<number> {
    return this.guard('access', () => this.readConfigByte(0x00, 0x00));
  }

  /** Erases the whole application area. */
  async eraseAll(): Promise<void> {
    await this.dnload(new Uint8Array([0x04, 0x00, 0xff]));
    const started = Date.now();
    let failures = 0;
    while (Date.now() - started < ERASE_TIMEOUT_MS) {
      let status: DfuStatus;
      try {
        status = await this.getStatus(ERASE_TIMEOUT_MS);
      } catch {
        await this.clearStatusQuietly();
        if (++failures >= 10) throw new DfuError('silme durumu okunamadı');
        continue;
      }
      if (status.status === STATUS_ERR_NOTDONE && status.state === STATE_DNBUSY) {
        await sleep(ERASE_POLL_MS);
        continue;
      }
      if (status.status !== STATUS_OK) {
        await this.clearStatusQuietly();
        throw new DfuError(`silme başarısız (durum ${status.status})`);
      }
      return;
    }
    throw new DfuError('silme zaman aşımına uğradı');
  }

  /** Selects the 64 KB flash page (always 0 on 32 KB parts). */
  async selectPage(page: number): Promise<void> {
    await this.dnload(new Uint8Array([0x06, 0x03, 0x00, page & 0xff]));
    await this.expectOk('sayfa seçilemedi');
  }

  /** Programs one block (≤ 1024 bytes, within one 64 KB page). */
  async writeBlock(start: number, data: Uint8Array): Promise<void> {
    if (data.length === 0 || data.length > MAX_TRANSFER) throw new DfuError('geçersiz blok boyutu');
    const end = start + data.length - 1;
    const message = new Uint8Array(HEADER_SIZE + data.length + SUFFIX.length);
    message.set([0x01, 0x00, (start >> 8) & 0xff, start & 0xff, (end >> 8) & 0xff, end & 0xff]);
    message.set(data, HEADER_SIZE);
    message.set(SUFFIX, HEADER_SIZE + data.length);
    try {
      await this.dnload(message);
    } catch (error) {
      // A stall here means the bootloader refused the write (e.g. protected area).
      await this.clearStatusQuietly();
      throw error;
    }
    await this.expectOk('yazma reddedildi');
  }

  /** Reads one block (≤ 1024 bytes). */
  async readBlock(start: number, length: number): Promise<Uint8Array> {
    if (length <= 0 || length > MAX_TRANSFER) throw new DfuError('geçersiz blok boyutu');
    const end = start + length - 1;
    await this.dnload(new Uint8Array([0x03, 0x00, (start >> 8) & 0xff, start & 0xff, (end >> 8) & 0xff, end & 0xff]));
    try {
      const data = await this.upload(length);
      if (data.length !== length) throw new DfuError('eksik veri okundu');
      return data;
    } catch (error) {
      await this.clearStatusQuietly();
      throw error;
    }
  }

  /** Leaves the bootloader and starts the application; the device resets. */
  async startApp(): Promise<void> {
    await this.dnload(new Uint8Array([0x04, 0x03, 0x00]));
    try {
      await this.dnload(new Uint8Array(0));
    } catch {
      // Expected: the device resets before or while answering.
    }
  }

  async close(): Promise<void> {
    try {
      await this.device.releaseInterface(0);
    } catch {
      // Already gone (e.g. after reset).
    }
    try {
      await this.device.close();
    } catch {
      // Same.
    }
  }

  // ---- protocol helpers ----

  private setup(request: number, value: number): USBControlTransferParameters {
    return {requestType: 'class', recipient: 'interface', request, value, index: 0};
  }

  private async out(request: number, data: Uint8Array | undefined, value = 0, timeout = TRANSFER_TIMEOUT_MS) {
    const payload = data ? new Uint8Array(data) : undefined;
    const result = await withTimeout(this.device.controlTransferOut(this.setup(request, value), payload), timeout);
    if (result.status !== 'ok') throw new DfuError(`USB aktarımı başarısız (${result.status})`);
  }

  private async in(request: number, length: number, value = 0, timeout = TRANSFER_TIMEOUT_MS): Promise<Uint8Array> {
    const result = await withTimeout(this.device.controlTransferIn(this.setup(request, value), length), timeout);
    if (result.status !== 'ok' || !result.data) throw new DfuError(`USB aktarımı başarısız (${result.status})`);
    return new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
  }

  private nextTransaction(): number {
    const value = this.transaction;
    this.transaction = (this.transaction + 1) & 0xffff;
    return value;
  }

  private dnload(data: Uint8Array): Promise<void> {
    return this.out(DNLOAD, data, this.nextTransaction());
  }

  private upload(length: number): Promise<Uint8Array> {
    return this.in(UPLOAD, length, this.nextTransaction());
  }

  private async getStatus(timeout = TRANSFER_TIMEOUT_MS): Promise<DfuStatus> {
    const bytes = await this.in(GETSTATUS, 6, 0, timeout);
    if (bytes.length < 6) throw new DfuError('durum okunamadı');
    return {status: bytes[0], pollTimeout: bytes[1] | (bytes[2] << 8) | (bytes[3] << 16), state: bytes[4]};
  }

  private async clearStatusQuietly(): Promise<void> {
    try {
      await this.out(CLRSTATUS, undefined);
    } catch {
      // Best effort.
    }
  }

  private async expectOk(what: string): Promise<void> {
    const status = await this.getStatus();
    if (status.status !== STATUS_OK) {
      await this.clearStatusQuietly();
      throw new DfuError(`${what} (durum ${status.status})`);
    }
  }

  private async readConfigByte(a: number, b: number): Promise<number> {
    await this.dnload(new Uint8Array([0x05, a, b]));
    await this.expectOk('bilgi okunamadı');
    const data = await this.upload(1);
    if (data.length < 1) throw new DfuError('bilgi okunamadı');
    return data[0];
  }

  /** Brings the bootloader back to dfuIDLE after an interrupted session. */
  private async makeIdle(): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      let status: DfuStatus;
      try {
        status = await this.getStatus();
      } catch {
        await this.clearStatusQuietly();
        continue;
      }
      if (status.state === STATE_DFU_IDLE && status.status === STATUS_OK) return;
      try {
        if (status.state === STATE_DFU_ERROR || status.state === STATE_DFU_IDLE) {
          await this.out(CLRSTATUS, undefined);
        } else if (
          [STATE_DNLOAD_SYNC, STATE_DNBUSY, STATE_DNLOAD_IDLE, STATE_MANIFEST_SYNC, STATE_UPLOAD_IDLE].includes(status.state)
        ) {
          await this.out(ABORT, undefined);
        } else {
          return;
        }
      } catch {
        // Try again.
      }
    }
  }

  private async guard<T>(code: 'access', run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof FirmwareError) throw error;
      throw new FirmwareError(code, `Yükleyiciyle iletişim kurulamadı: ${describe(error)}. Klavyeyi çıkarıp yeniden yükleme moduna al.`);
    }
  }
}

const describe = (error: unknown): string => {
  if (error instanceof DfuError) return error.message;
  const name = domErrorName(error);
  if (name === 'NetworkError' || name === 'NotFoundError') return 'bağlantı koptu';
  return error instanceof Error ? error.message : String(error);
};

/** Shows the browser's device picker for the Atmel DFU bootloader. Returns null if the user cancels. */
export const requestDfuDevice = async (): Promise<AtmelDfu | null> => {
  if (!webUsbSupported()) {
    throw new FirmwareError(
      'unsupported',
      'Bu tarayıcı WebUSB desteklemiyor. Firmware yüklemek için masaüstünde Chrome, Edge ya da başka bir Chromium tabanlı tarayıcı kullan.',
    );
  }
  let device: USBDevice;
  try {
    device = await navigator.usb.requestDevice({filters: [{vendorId: DFU_VENDOR_ID, productId: DFU_PRODUCT_ID}]});
  } catch (error) {
    if (domErrorName(error) === 'NotFoundError') return null;
    throw new FirmwareError('access', accessMessage);
  }
  return AtmelDfu.open(device);
};

export type FlashStep = 'check' | 'erase' | 'write' | 'verify' | 'start';
export type FlashProgress = {step: FlashStep; done: number; total: number};
export type FlashOptions = {signal?: AbortSignal};

type Block = {start: number; length: number};

/**
 * Splits the image into blocks to program: whole pages that contain data
 * (blank pages are skipped, erase already left them 0xFF), at most 1024 bytes
 * per block and never crossing a 1024-byte boundary.
 */
export const planBlocks = (image: FirmwareImage, pageSize: number): {blocks: Block[]; buffer: Uint8Array} => {
  const end = Math.ceil(image.size / pageSize) * pageSize;
  const buffer = new Uint8Array(end).fill(0xff);
  buffer.set(image.data.subarray(0, Math.min(image.size, image.data.length)));
  const blocks: Block[] = [];
  let current: Block | null = null;
  for (let page = 0; page < end; page += pageSize) {
    const blank = buffer.subarray(page, page + pageSize).every((b) => b === 0xff);
    if (blank) {
      current = null;
      continue;
    }
    if (current && current.start + current.length === page && page % MAX_TRANSFER !== 0 && current.length + pageSize <= MAX_TRANSFER) {
      current.length += pageSize;
    } else {
      current = {start: page, length: pageSize};
      blocks.push(current);
    }
  }
  return {blocks, buffer};
};

const hexBytes = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

/**
 * Programs the image: check → erase → write → verify → start.
 * Nothing is erased unless the chip signature and the image size check out.
 */
export const flashFirmware = async (
  dfu: AtmelDfu,
  image: FirmwareImage,
  onProgress?: (p: FlashProgress) => void,
  chip: ChipInfo = atmega32u4,
  options: FlashOptions = {},
): Promise<void> => {
  const report = (step: FlashStep, done: number, total: number) => onProgress?.({step, done, total});
  const checkCancelled = () => {
    if (options.signal?.aborted) throw new FirmwareError('cancelled', 'Firmware yükleme iptal edildi.');
  };
  const run = async <T>(code: 'write' | 'verify', what: string, action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (error) {
      if (error instanceof FirmwareError) throw error;
      throw new FirmwareError(
        code,
        `${what}: ${describe(error)}. Yükleyici ayrı bir bölümde olduğu için klavye bozulmaz; klavyeyi yeniden yükleme moduna alıp tekrar dene.`,
      );
    }
  };

  // check
  report('check', 0, 1);
  checkCancelled();
  const appSize = chip.flashSize - chip.bootloaderSize;
  if (image.size <= 0) throw new FirmwareError('hex', 'Firmware dosyasında yazılacak veri yok.');
  if (image.size > appSize) {
    throw new FirmwareError(
      'too-large',
      `Firmware bu klavyeye sığmıyor: ${image.size.toLocaleString('tr-TR')} bayt, en fazla ${appSize.toLocaleString('tr-TR')} bayt olabilir.`,
    );
  }
  const signature = await dfu.readSignature();
  if (signature.length !== chip.signature.length || signature.some((b, i) => b !== chip.signature[i])) {
    throw new FirmwareError(
      'signature',
      `Bağlı aygıt bir ${chip.name} değil (imza ${hexBytes(signature)}, beklenen ${hexBytes(chip.signature)}). Bu firmware bu aygıta yüklenemez.`,
    );
  }
  const {blocks, buffer} = planBlocks(image, chip.pageSize);
  const total = blocks.reduce((sum, b) => sum + b.length, 0);
  report('check', 1, 1);

  // erase
  checkCancelled();
  report('erase', 0, 1);
  await run('write', 'Bellek silinemedi', () => dfu.eraseAll());
  report('erase', 1, 1);

  // write
  let done = 0;
  report('write', 0, total);
  await run('write', 'Bellek sayfası seçilemedi', () => dfu.selectPage(0));
  for (const block of blocks) {
    checkCancelled();
    await run('write', `Yazma başarısız (adres 0x${block.start.toString(16).padStart(4, '0')})`, () =>
      dfu.writeBlock(block.start, buffer.subarray(block.start, block.start + block.length)),
    );
    done += block.length;
    report('write', done, total);
  }

  // verify
  done = 0;
  report('verify', 0, total);
  for (const block of blocks) {
    checkCancelled();
    const read = await run('verify', 'Doğrulama için okunamadı', async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await dfu.readBlock(block.start, block.length);
        } catch (error) {
          if (attempt >= READ_ATTEMPTS) throw error;
        }
      }
    });
    for (let i = 0; i < block.length; i++) {
      if (read[i] !== buffer[block.start + i]) {
        throw new FirmwareError(
          'verify',
          `Doğrulama başarısız: 0x${(block.start + i).toString(16).padStart(4, '0')} adresindeki bayt yazılanla aynı değil. Klavyeyi yeniden yükleme moduna alıp tekrar dene.`,
        );
      }
    }
    done += block.length;
    report('verify', done, total);
  }

  // start (the image is verified; if the reset fails, replugging starts it anyway)
  report('start', 0, 1);
  try {
    await dfu.startApp();
  } catch {
    // Ignored.
  }
  report('start', 1, 1);
};
