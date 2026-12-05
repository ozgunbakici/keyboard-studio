import {afterEach, describe, expect, it} from 'vitest';
import {createSharpKbDevice, type SharpKbFirmwareConfig} from '@/emulator/sharpkb-firmware';
import {FakeHidDevice} from '@/emulator/fake-hid-device';
import type {HeDepthSample} from '../types';
import {SharpKbDriver} from './driver';
import {SkbTable} from './protocol';

const opened: SharpKbDriver[] = [];

const setup = async (config: SharpKbFirmwareConfig = {}) => {
  const {firmware, device} = createSharpKbDevice(config);
  const driver = await SharpKbDriver.open(device.device, {timeoutMs: 50, retries: 0, depthIntervalMs: 5});
  opened.push(driver);
  return {firmware, device, driver};
};

afterEach(async () => {
  await Promise.all(opened.splice(0).map((d) => d.close()));
});

// Venom 6U: A = address 14 (id 13), S = id 15, Space = id 31.
const A = 13;
const S = 15;

describe('SharpKbDriver info', () => {
  it('reads the resolution and range', async () => {
    const {driver} = await setup();
    expect(driver.model).toBe('Geonworks Venom 60 HE');
    expect(await driver.info()).toMatchObject({
      vendor: 'sharpkb',
      modelCode: '0x4100',
      firmware: '173',
      mmPerStep: 0.05,
      actuation: {min: 0.1, max: 4},
      sensitivity: {min: 0.1, max: 2},
      deadband: {top: true, bottom: false, max: 0.5},
      continuousRapidTrigger: true,
      profiles: {count: 4, switchable: true},
    });
  });

  it('follows a finer resolution', async () => {
    const {driver} = await setup({stepsPerMm: 200, maxRaw: 800});
    expect(await driver.info()).toMatchObject({mmPerStep: 0.005, actuation: {min: 0.1, max: 4}, sensitivity: {min: 0.01, max: 2}});
  });

  it('falls back to the page defaults when 02 is not answered', async () => {
    const {driver} = await setup({silentInfo: true});
    expect((await driver.info()).mmPerStep).toBe(0.05);
  });

  it('opens the 7U layout by product id and refuses others', async () => {
    const {driver} = await setup({productId: 0x4102});
    expect((await driver.info()).keys).toHaveLength(63);
    const other = createSharpKbDevice({productId: 0x3301});
    await expect(SharpKbDriver.open(other.device.device)).rejects.toMatchObject({code: 'unsupported'});
  });

  it('never opens the bootloader collection', async () => {
    const boot = new FakeHidDevice({vendorId: 0x534b, productId: 0x4100, productName: 'boot', collections: [{usagePage: 0xff53, usage: 0x62}], respond: () => []});
    await expect(SharpKbDriver.open(boot.device)).rejects.toMatchObject({code: 'unsupported'});
    expect(boot.opened).toBe(false);
    const bootPid = new FakeHidDevice({vendorId: 0x534b, productId: 0x1000, productName: 'boot', collections: [{usagePage: 0xff53, usage: 0x61}], respond: () => []});
    await expect(SharpKbDriver.open(bootPid.device)).rejects.toMatchObject({code: 'unsupported'});
  });
});

describe('SharpKbDriver reads', () => {
  it('reads the five tables in 4 chunks each (addresses < 64)', async () => {
    const {driver, firmware} = await setup();
    firmware.table(SkbTable.Actuation)[A] = 16;
    firmware.table(SkbTable.RtMode)[A] = 2;
    firmware.table(SkbTable.Press)[A] = 6;
    firmware.table(SkbTable.Release)[A] = 10;
    firmware.table(SkbTable.Deadzone)[A] = 2;
    firmware.log.length = 0;
    const keys = await driver.readKeys();
    expect(firmware.log.filter((r) => r[0] >= 0x90 && r[0] < 0xa0).map((r) => r[0].toString(16) + '/' + r[2])).toEqual(['90', '91', '92', '93', '94'].flatMap((t) => [0, 1, 2, 3].map((c) => `${t}/${c}`)));
    expect(keys).toHaveLength(61);
    expect(keys.find((k) => k.key === A)).toEqual({key: A, actuation: 0.8, rapidTrigger: {enabled: true, press: 0.3, release: 0.5, continuous: true}, deadband: {top: 0.1, bottom: 0}});
  });

  it('fails when a table chunk is refused', async () => {
    const {driver, device} = await setup();
    const respond = device.config.respond;
    device.config.respond = (id, data) => (data[0] === 0x92 ? [{reportId: 0, data: new Uint8Array([0x92, 0, 0xff])}] : respond(id, data));
    await expect(driver.readKeys()).rejects.toMatchObject({code: 'rejected'});
  });
});

describe('SharpKbDriver writes', () => {
  it('sets listed keys with one report per 8 keys and reads back', async () => {
    const {driver, firmware} = await setup();
    const ids = (await driver.info()).keys.slice(0, 10).map((k) => k.id);
    firmware.log.length = 0;
    await driver.setKeys(ids, {actuation: 1.5});
    const sets = firmware.log.filter((r) => r[0] === 0xa0);
    expect(sets.map((r) => r[3])).toEqual([8, 2]);
    expect(sets[0].slice(1, 3)).toEqual([0, 30]);
    expect(ids.every((id) => firmware.table(SkbTable.Actuation)[id] === 30)).toBe(true);
    expect(firmware.log.some((r) => r[0] === 0x90)).toBe(true);
  });

  it('sets all keys like the page: 0x9A flags, then FF', async () => {
    const {driver, firmware} = await setup();
    // A key set alone has its global flag cleared in the model; the FF write must still reach it.
    await driver.setKeys([A], {actuation: 0.5});
    firmware.log.length = 0;
    await driver.setKeys('all', {actuation: 2.25});
    const kinds = firmware.log.filter((r) => r[0] !== 0x90).map((r) => r[0]);
    expect(kinds).toEqual([...new Array(8).fill(0x9a), 0xa0]);
    expect(firmware.log.find((r) => r[0] === 0xa0)!.slice(0, 4)).toEqual([0xa0, 0, 45, 0xff]);
    expect(firmware.table(SkbTable.Actuation)[A]).toBe(45);
  });

  it('writes press, release, mode and dead zone with their own commands', async () => {
    const {driver, firmware} = await setup();
    await driver.setKeys([A, S], {rapidTrigger: {enabled: true, press: 0.3, release: 0.5}, deadband: {top: 0.2}});
    expect(firmware.table(SkbTable.Press)[A]).toBe(6);
    expect(firmware.table(SkbTable.Release)[S]).toBe(10);
    expect(firmware.table(SkbTable.RtMode)[A]).toBe(1);
    expect(firmware.table(SkbTable.Deadzone)[S]).toBe(4);
    await driver.setKeys([A], {rapidTrigger: {continuous: true}});
    expect(firmware.table(SkbTable.RtMode)[A]).toBe(2);
    expect(firmware.table(SkbTable.RtMode)[S]).toBe(1);
    // Continuous only changes keys that have Rapid Trigger on.
    await driver.setKeys([31], {rapidTrigger: {continuous: true}});
    expect(firmware.table(SkbTable.RtMode)[31]).toBe(0);
    await driver.setKeys([A, S], {rapidTrigger: {enabled: false}});
    expect(firmware.table(SkbTable.RtMode)[A]).toBe(0);
  });

  it('writes the dead zone for all keys without the FF form', async () => {
    const {driver, firmware} = await setup();
    firmware.log.length = 0;
    await driver.setKeys('all', {deadband: {top: 0.1}});
    expect(firmware.log.filter((r) => r[0] === 0xa4).map((r) => r[3])).toEqual([8, 8, 8, 8, 8, 8, 8, 5]);
    expect(firmware.log.some((r) => r[0] === 0x9a)).toBe(false);
  });

  it('refuses out-of-range values and the bottom dead zone', async () => {
    const {driver, firmware} = await setup();
    await expect(driver.setKeys([A], {actuation: 0.05})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([A], {rapidTrigger: {press: 2.5}})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([A], {deadband: {top: 0.6}})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([A], {deadband: {bottom: 0.1}})).rejects.toMatchObject({code: 'unsupported'});
    await expect(driver.setKeys([99], {actuation: 1})).rejects.toMatchObject({code: 'invalid'});
    expect(firmware.log.some((r) => r[0] >= 0xa0 && r[0] <= 0xaf)).toBe(false);
  });

  it('notices when the board did not take a write', async () => {
    const {driver} = await setup({ignoreWrites: true});
    await expect(driver.setKeys([A], {actuation: 3})).rejects.toMatchObject({code: 'rejected'});
  });
});

describe('SharpKbDriver profiles', () => {
  it('switches between the four onboard profiles', async () => {
    const {driver, firmware} = await setup();
    expect(await driver.profiles()).toEqual({count: 4, current: 0, switchable: true});
    await driver.setKeys([A], {actuation: 1});
    await driver.selectProfile(2);
    expect(firmware.currentProfile).toBe(2);
    expect((await driver.readKeys()).find((k) => k.key === A)!.actuation).toBe(1.5);
    await driver.selectProfile(0);
    expect((await driver.readKeys()).find((k) => k.key === A)!.actuation).toBe(1);
    await expect(driver.selectProfile(4)).rejects.toMatchObject({code: 'invalid'});
  });
});

describe('SharpKbDriver live depth', () => {
  it('polls D3 for the chunks of the chosen keys until stopped', async () => {
    const {driver, firmware} = await setup();
    firmware.depth[A] = 40;
    firmware.depth[S] = 12;
    const samples: HeDepthSample[][] = [];
    await driver.startDepth([A, S], (s) => samples.push(s));
    await new Promise((r) => setTimeout(r, 30));
    await driver.stopDepth();
    expect(samples.length).toBeGreaterThan(0);
    expect(samples[0]).toEqual([
      {key: A, depth: 2},
      {key: S, depth: 0.6},
    ]);
    // Keys 13 and 15 both live in chunk 0.
    expect(new Set(firmware.log.filter((r) => r[0] === 0xd3).map((r) => r[2]))).toEqual(new Set([0]));
    const count = firmware.log.length;
    await new Promise((r) => setTimeout(r, 20));
    expect(firmware.log.length).toBe(count);
  });

  it('keeps polling through a missed reply', async () => {
    const {driver, device} = await setup();
    const respond = device.config.respond;
    let drop = 1;
    device.config.respond = (id, data) => (data[0] === 0xd3 && drop-- > 0 ? [] : respond(id, data));
    const samples: HeDepthSample[][] = [];
    await driver.startDepth([A], (s) => samples.push(s));
    await new Promise((r) => setTimeout(r, 120));
    await driver.stopDepth();
    expect(samples.length).toBeGreaterThan(0);
  });
});

describe('SharpKbDriver safety', () => {
  it('never sends a deny-listed command during a full session', async () => {
    const {driver, firmware} = await setup();
    await driver.readKeys();
    await driver.setKeys('all', {actuation: 2, rapidTrigger: {enabled: true, continuous: true, press: 0.2, release: 0.4}, deadband: {top: 0.05}});
    await driver.startDepth('all', () => undefined);
    await new Promise((r) => setTimeout(r, 10));
    await driver.stopDepth();
    await driver.selectProfile(1);
    expect(firmware.forbidden).toEqual([]);
  });
});
