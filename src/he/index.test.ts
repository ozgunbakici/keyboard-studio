import {describe, expect, it} from 'vitest';
import {FakeHidDevice} from '@/emulator/fake-hid-device';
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
  });

  it('opens the right driver end to end', async () => {
    const wraith = await openHeDriver(createWraithDevice({product: 'AP61HEARGB'}).device.device);
    expect(wraith.model).toBe('Wraith W60');
    await wraith.close();
    const venom = await openHeDriver(createSharpKbDevice().device.device);
    expect(venom.vendor).toBe('sharpkb');
    await venom.close();
    await expect(openHeDriver(fake(1, 2, []))).rejects.toMatchObject({code: 'unsupported'});
  });
});
