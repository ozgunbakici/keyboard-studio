import {afterEach, describe, expect, it} from 'vitest';
import {
  AtmelDfu,
  FirmwareError,
  atmega32u4,
  flashFirmware,
  parseIntelHex,
  planBlocks,
  requestDfuDevice,
  webUsbSupported,
  type FirmwareImage,
  type FlashProgress,
  type FlashStep,
} from './index';
import mousekeyHex from '../../public/firmware/wilba_tech_wt60_h1_via_mousekey.hex?raw';
import {createFakeDfuDevice, installFakeUsb, type FakeDfuOptions} from './dfu-simulator';

const realImage = (): FirmwareImage => {
  const {data, size} = parseIntelHex(mousekeyHex);
  return {name: 'mousekey.hex', data, size, sha256: ''};
};

const imageOf = (size: number, fill: (address: number) => number): FirmwareImage => {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i++) data[i] = fill(i);
  return {name: 'test.hex', data, size, sha256: ''};
};

const setup = async (options: FakeDfuOptions = {}) => {
  const sim = createFakeDfuDevice(options);
  const dfu = await AtmelDfu.open(sim.device);
  return {sim, dfu};
};

const expectFirmwareError = async (promise: Promise<unknown>, code: string) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(FirmwareError);
  expect((error as FirmwareError).code).toBe(code);
  expect((error as FirmwareError).message.length).toBeGreaterThan(10);
  return error as FirmwareError;
};

const STEPS: FlashStep[] = ['check', 'erase', 'write', 'verify', 'start'];

describe('AtmelDfu', () => {
  it('opens the device and reads signature and bootloader version', async () => {
    const {sim, dfu} = await setup({bootloaderVersion: 0x04});
    expect(sim.device.opened).toBe(true);
    expect(dfu.productName).toBe('ATm32U4DFU');
    expect(await dfu.readSignature()).toEqual([0x1e, 0x95, 0x87]);
    expect(await dfu.bootloaderVersion()).toBe(0x04);
    await dfu.close();
    expect(sim.device.opened).toBe(false);
  });

  it('maps an access failure on open to FirmwareError(access)', async () => {
    const sim = createFakeDfuDevice({denyAccess: true});
    const error = await expectFirmwareError(AtmelDfu.open(sim.device), 'access');
    expect(error.message).toMatch(/Zadig/);
    expect(error.message).toMatch(/udev/);
  });
});

describe('planBlocks', () => {
  it('pads partial pages, skips blank pages and keeps blocks within 1 KB windows', () => {
    // Data at 0x000-0x004 and 0x0500-0x0901; page 0x80-0x4ff blank.
    const image = imageOf(0x902, (a) => (a < 5 || a >= 0x500 ? a & 0x7f : 0xff));
    const {blocks, buffer} = planBlocks(image, 128);
    expect(blocks).toEqual([
      {start: 0x000, length: 0x80},
      {start: 0x500, length: 0x300},
      {start: 0x800, length: 0x180},
    ]);
    expect(buffer.length).toBe(0x980);
    expect(buffer[0x902]).toBe(0xff);
    for (const b of blocks) {
      expect(b.length).toBeLessThanOrEqual(1024);
      expect(b.start % 128).toBe(0);
      expect(Math.floor(b.start / 1024)).toBe(Math.floor((b.start + b.length - 1) / 1024));
    }
  });
});

describe('flashFirmware', () => {
  it('flashes the real mousekey image: flash equals the image, progress is monotonic', async () => {
    const {sim, dfu} = await setup();
    const image = realImage();
    const events: FlashProgress[] = [];
    await flashFirmware(dfu, image, (p) => events.push(p));

    expect(Array.from(sim.flash.subarray(0, image.size))).toEqual(Array.from(image.data.subarray(0, image.size)));
    expect(sim.flash.subarray(image.size).every((b) => b === 0xff)).toBe(true);
    expect(sim.erases).toBe(1);
    expect(sim.started).toBe(true);
    expect(sim.log.indexOf('erase')).toBeLessThan(sim.log.findIndex((l) => l.startsWith('write')));

    // Steps in order, done never decreases within a step, each step completes.
    let stepIndex = 0;
    let lastDone = -1;
    for (const e of events) {
      const index = STEPS.indexOf(e.step);
      expect(index).toBeGreaterThanOrEqual(stepIndex);
      if (index > stepIndex) {
        stepIndex = index;
        lastDone = -1;
      }
      expect(e.done).toBeGreaterThanOrEqual(lastDone);
      expect(e.done).toBeLessThanOrEqual(e.total);
      lastDone = e.done;
    }
    for (const step of STEPS) {
      const last = events.filter((e) => e.step === step).at(-1)!;
      expect(last.done).toBe(last.total);
    }
    const write = events.filter((e) => e.step === 'write').at(-1)!;
    expect(write.total).toBe(Math.ceil(image.size / 128) * 128);
    expect(events.filter((e) => e.step === 'verify').at(-1)!.total).toBe(write.total);
  });

  it('erases old content and writes only pages with data', async () => {
    const {sim, dfu} = await setup();
    sim.flash.fill(0x00, 0, 0x7000); // previous firmware
    const image = imageOf(0x300, (a) => (a >= 0x100 && a < 0x180 ? 0xff : (a * 7) & 0xff));
    await flashFirmware(dfu, image);
    expect(sim.log.filter((l) => l.startsWith('write'))).toEqual(['write 0x0000-0x00ff', 'write 0x0180-0x02ff']);
    expect(Array.from(sim.flash.subarray(0, 0x300))).toEqual(Array.from(image.data));
    expect(sim.flash.subarray(0x300, 0x7000).every((b) => b === 0xff)).toBe(true);
  });

  it('stops before erasing when the signature does not match', async () => {
    const {sim, dfu} = await setup({signature: [0x1e, 0x95, 0x82]});
    const error = await expectFirmwareError(flashFirmware(dfu, realImage()), 'signature');
    expect(error.message).toMatch(/1E 95 82/);
    expect(sim.erases).toBe(0);
    expect(sim.log.some((l) => l === 'erase' || l.startsWith('write'))).toBe(false);
  });

  it('stops before erasing when the image does not fit the application area', async () => {
    const {sim, dfu} = await setup();
    sim.flash.fill(0x00, 0, 0x7000);
    const events: FlashProgress[] = [];
    await expectFirmwareError(
      flashFirmware(dfu, imageOf(0x7001, () => 0), (p) => events.push(p)),
      'too-large',
    );
    expect(sim.erases).toBe(0);
    expect(sim.flash[0]).toBe(0x00);
    expect(events.every((e) => e.step === 'check')).toBe(true);
    // Exactly the application size is fine.
    await flashFirmware(dfu, imageOf(0x7000, (a) => a & 0xff));
    expect(sim.flash[0x6fff]).toBe(0xff);
  });

  it('waits for a slow erase that reports NOTDONE', async () => {
    const {sim, dfu} = await setup({eraseBusyPolls: 3});
    const image = imageOf(0x200, (a) => a & 0xff);
    await flashFirmware(dfu, image);
    expect(sim.erases).toBe(1);
    expect(Array.from(sim.flash.subarray(0, 0x200))).toEqual(Array.from(image.data));
  });

  it('reports a stalled write as FirmwareError(write)', async () => {
    const {sim, dfu} = await setup({writeStallAt: 0x0410});
    const error = await expectFirmwareError(flashFirmware(dfu, realImage()), 'write');
    expect(error.message).toMatch(/0x0400/);
    expect(sim.started).toBe(false);
  });

  it('detects a verify mismatch', async () => {
    const {sim, dfu} = await setup({corruptAt: 0x1234});
    const error = await expectFirmwareError(flashFirmware(dfu, realImage()), 'verify');
    expect(error.message).toMatch(/0x1234/);
    expect(sim.started).toBe(false);
  });

  it('retries flaky reads during verify', async () => {
    const {sim, dfu} = await setup({flakyReads: 2});
    await flashFirmware(dfu, realImage());
    expect(sim.started).toBe(true);
  });

  it('fails verify when reads keep failing', async () => {
    const {dfu} = await setup({flakyReads: 100});
    await expectFirmwareError(flashFirmware(dfu, realImage()), 'verify');
  });

  it('ignores the transfer error caused by the reset when starting the app', async () => {
    for (const resetError of [true, false]) {
      const {sim, dfu} = await setup({resetError});
      await flashFirmware(dfu, imageOf(0x80, () => 0x42));
      expect(sim.started).toBe(true);
      await dfu.close(); // must not throw on a vanished device
    }
  });

  it('can be cancelled between blocks', async () => {
    const {sim, dfu} = await setup();
    const controller = new AbortController();
    const result = flashFirmware(
      dfu,
      realImage(),
      (p) => {
        if (p.step === 'write' && p.done >= 2048) controller.abort();
      },
      atmega32u4,
      {signal: controller.signal},
    );
    await expectFirmwareError(result, 'cancelled');
    expect(sim.started).toBe(false);
  });
});

describe('requestDfuDevice', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'usb');
    delete window.__fakeDfu;
  });

  it('throws unsupported without WebUSB', async () => {
    expect(webUsbSupported()).toBe(false);
    await expectFirmwareError(requestDfuDevice(), 'unsupported');
  });

  it('returns an opened driver from the fake navigator.usb', async () => {
    installFakeUsb();
    expect(webUsbSupported()).toBe(true);
    const dfu = await requestDfuDevice();
    expect(dfu).toBeInstanceOf(AtmelDfu);
    await flashFirmware(dfu!, imageOf(0x100, (a) => a));
    expect(window.__fakeDfu!.readFlash(0, 4)).toEqual([0, 1, 2, 3]);
    expect(window.__fakeDfu!.started).toBe(true);
  });

  it('returns null when the user cancels the picker', async () => {
    installFakeUsb({cancel: true});
    expect(await requestDfuDevice()).toBeNull();
    expect(window.__fakeDfu!.requests).toBe(1);
  });

  it('maps a denied open to access', async () => {
    installFakeUsb({denyAccess: true});
    await expectFirmwareError(requestDfuDevice(), 'access');
  });
});
