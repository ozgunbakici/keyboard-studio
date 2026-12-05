import {describe, expect, it} from 'vitest';
import {FakeHidDevice} from '@/emulator/fake-hid-device';
import {createGateronDevice} from '@/emulator/gateron-firmware';
import {createSharpKbDevice} from '@/emulator/sharpkb-firmware';
import {createWraithDevice} from '@/emulator/wraith-firmware';
import {detectDriver, HE_FILTERS, openHeDriver} from './index';

const fake = (vendorId: number, productId: number, collections: {usagePage: number; usage: number}[]) =>
  new FakeHidDevice({vendorId, productId, productName: 'x', collections, respond: () => []}).device;

describe('HE driver detection', () => {
  it('requests only the configuration interfaces', () => {
    expect(HE_FILTERS).toEqual([
      {vendorId: 0x2e3c, usagePage: 0xff1b, usage: 0x91},
      {vendorId: 0x534b, usagePage: 0xff53, usage: 0x61},
      ...[
        [0x1c4f, 0xee88],
        [0x1ca2, 0x0807],
        [0x1caa, 0x0603],
        [0x1caa, 0x0601],
        [0x1caa, 0x0807],
        [0x1caa, 0x0806],
        [0x1ca5, 0x0601],
        [0x1caa, 0x0607],
        [0x1caa, 0x0811],
        [0x1caa, 0x060d],
        [0x5438, 0x0201],
        [0x3879, 0x0806],
      ].map(([vendorId, productId]) => ({vendorId, productId, usagePage: 0xffa0})),
    ]);
  });

  it('picks the platform from vendor id and usage', () => {
    expect(detectDriver(fake(0x2e3c, 0xc366, [{usagePage: 0xff1b, usage: 0x91}]))?.vendor).toBe('wraith');
    expect(detectDriver(fake(0x534b, 0x4100, [{usagePage: 0xff53, usage: 0x61}]))?.vendor).toBe('sharpkb');
    // Keyboard boot interface of the same board, other vendors, VIA boards.
    expect(detectDriver(fake(0x2e3c, 0xc366, [{usagePage: 0x01, usage: 0x06}]))).toBeNull();
    expect(detectDriver(fake(0x3434, 0x0e20, [{usagePage: 0xff60, usage: 0x61}]))).toBeNull();
    // SharpKB bootloader: neither the collection nor the boot product ids.
    expect(detectDriver(fake(0x534b, 0x4100, [{usagePage: 0xff53, usage: 0x62}]))).toBeNull();
    expect(detectDriver(fake(0x534b, 0x1100, [{usagePage: 0xff53, usage: 0x61}]))).toBeNull();
    // Gateron: a listed VID:PID with 0xFFA0 as its first collection, like the page checks.
    expect(detectDriver(fake(0x1caa, 0x0601, [{usagePage: 0xffa0, usage: 0x01}]))?.vendor).toBe('gateron');
    expect(detectDriver(fake(0x1c4f, 0xee88, [{usagePage: 0xffa0, usage: 0x01}]))?.vendor).toBe('gateron');
    expect(detectDriver(fake(0x1caa, 0x0601, [{usagePage: 0x01, usage: 0x06}, {usagePage: 0xffa0, usage: 0x01}]))).toBeNull();
    expect(detectDriver(fake(0x1caa, 0x9999, [{usagePage: 0xffa0, usage: 0x01}]))).toBeNull();
  });

  it('opens the right driver end to end', async () => {
    const wraith = await openHeDriver(createWraithDevice({product: 'AP61HEARGB'}).device.device);
    expect(wraith.model).toBe('Wraith W60');
    await wraith.close();
    const venom = await openHeDriver(createSharpKbDevice().device.device);
    expect(venom.vendor).toBe('sharpkb');
    await venom.close();
    const gateron = await openHeDriver(createGateronDevice().device.device);
    expect(gateron.model).toBe('Gateron GT60 Pro');
    await gateron.close();
    await expect(openHeDriver(fake(1, 2, []))).rejects.toMatchObject({code: 'unsupported'});
  });
});
