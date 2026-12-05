import {afterEach, describe, expect, it} from 'vitest';
import {createWraithDevice, type WraithFirmwareConfig} from '@/emulator/wraith-firmware';
import {HeError, type HeDepthSample} from '../types';
import {WraithDriver} from './driver';
import {decodeWriteKeys} from './protocol';

const opened: WraithDriver[] = [];

const setup = async (config: Partial<WraithFirmwareConfig> = {}) => {
  const {firmware, device} = createWraithDevice({product: 'W75HEARGB', ...config});
  const driver = await WraithDriver.open(device.device, {timeoutMs: 100, probeMs: 30, writeGapMs: 0});
  opened.push(driver);
  return {firmware, device, driver};
};

const writes = (log: number[][]) => log.filter((r) => r[0] === 0x21 && r[4] === 0x18 && ![2, 3, 4, 5].includes(r[5])).map(decodeWriteKeys);

afterEach(async () => {
  await Promise.all(opened.splice(0).map((d) => d.close()));
});

describe('WraithDriver identification', () => {
  it('identifies a W75 and a W60 from the model string', async () => {
    const {driver} = await setup();
    expect(driver.model).toBe('Wraith W75');
    expect(driver.vendor).toBe('wraith');
    const w60 = await setup({product: 'AP61HEARGB', version: 'V3.22.19'});
    expect(w60.driver.model).toBe('Wraith W60');
    expect((await w60.driver.info()).firmware).toBe('3.22.19');
  });

  it('finds the model string when the date packet comes first', async () => {
    const {driver} = await setup({dateFirst: true});
    expect(driver.identity.product).toBe('W75HEARGB');
  });

  it('refuses an unknown WitMod product and closes the device', async () => {
    const {device} = createWraithDevice({product: 'SI2825KZHEARGB', keys: [0]});
    await expect(WraithDriver.open(device.device, {timeoutMs: 100, probeMs: 30})).rejects.toMatchObject({code: 'unsupported'});
    expect(device.opened).toBe(false);
  });

  it('fails cleanly when the board says nothing', async () => {
    const {device} = createWraithDevice();
    device.config.respond = () => [];
    await expect(WraithDriver.open(device.device, {timeoutMs: 30, probeMs: 10})).rejects.toBeInstanceOf(HeError);
  });
});

describe('WraithDriver info and reads', () => {
  it('reports units and ranges in millimetres', async () => {
    const {driver} = await setup({maxRaw: 340, minRaw: 8});
    const info = await driver.info();
    expect(info).toMatchObject({
      vendor: 'wraith',
      modelCode: 'W75HEARGB',
      mmPerStep: 0.01,
      actuation: {min: 0.08, max: 3.4},
      sensitivity: {min: 0.01, max: 1.7},
      deadband: {top: true, bottom: true, max: 1},
      continuousRapidTrigger: false,
      profiles: null,
    });
    expect(info.keys).toHaveLength(81);
  });

  it('snaps to the published step table', async () => {
    const {driver, firmware} = await setup({travelTable: {actuation: [10, 20, 30, 40], sensitivity: [5, 10]}});
    const info = await driver.info();
    expect(info.actuationSteps).toEqual([0.1, 0.2, 0.3, 0.4]);
    await driver.setKeys([68], {actuation: 0.27});
    expect(firmware.key(68)!.travel).toBe(30);
  });

  it('reads every key and the dead bands', async () => {
    const {driver, firmware} = await setup();
    firmware.key(68)!.mode = 13;
    Object.assign(firmware.key(68)!, {travel: 150, press: 30, release: 50});
    const keys = await driver.readKeys();
    expect(keys).toHaveLength(81);
    expect(keys.find((k) => k.key === 68)).toEqual({key: 68, actuation: 1.5, rapidTrigger: {enabled: true, press: 0.3, release: 0.5, continuous: false}, deadband: {top: 0.02, bottom: 0.02}});
    expect(keys.find((k) => k.key === 0)!.rapidTrigger.enabled).toBe(false);
  });

  it('times out on a reply that names another key', async () => {
    const {driver, device} = await setup();
    const respond = device.config.respond;
    device.config.respond = (id, data) => {
      const replies = respond(id, data) ?? [];
      if (data[5] === 0x05) replies.forEach((r) => (r.data[16] = data[7] + 1));
      return replies;
    };
    await expect(driver.readKeys()).rejects.toMatchObject({code: 'timeout'});
  });
});

describe('WraithDriver writes', () => {
  it('writes all keys with one report when they end up equal', async () => {
    const {driver, firmware} = await setup();
    await driver.readKeys();
    firmware.log.length = 0;
    await driver.setKeys('all', {actuation: 1.5});
    const sent = writes(firmware.log);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({mode: 0, travel: 150, travel2: 150});
    expect(sent[0].keys).toHaveLength(81);
    expect([...firmware.config.keys].every((id) => firmware.key(id)!.travel === 150)).toBe(true);
  });

  it('keeps each key’s other values: one report per distinct result', async () => {
    const {driver, firmware} = await setup();
    Object.assign(firmware.key(68)!, {mode: 12, press: 20, release: 20});
    await driver.setKeys([68, 69, 70], {actuation: 0.8});
    const sent = writes(firmware.log);
    expect(sent).toHaveLength(2);
    expect(firmware.key(68)).toMatchObject({mode: 12, travel: 80, press: 20, release: 20});
    expect(firmware.key(69)).toMatchObject({mode: 0, travel: 80, press: 30, release: 30});
  });

  it('maps Rapid Trigger to modes 0 / 12 / 13', async () => {
    const {driver, firmware} = await setup();
    await driver.setKeys([68], {rapidTrigger: {enabled: true, press: 0.3, release: 0.3}});
    expect(firmware.key(68)).toMatchObject({mode: 12, press: 30, release: 30});
    await driver.setKeys([68], {rapidTrigger: {release: 0.5}});
    expect(firmware.key(68)).toMatchObject({mode: 13, press: 30, release: 50});
    await driver.setKeys([68], {rapidTrigger: {enabled: false}});
    expect(firmware.key(68)).toMatchObject({mode: 0, press: 30, release: 50});
    const [state] = (await driver.readKeys()).filter((k) => k.key === 68);
    expect(state.rapidTrigger).toEqual({enabled: false, press: 0.3, release: 0.5, continuous: false});
  });

  it('validates values and keys', async () => {
    const {driver, firmware} = await setup();
    await expect(driver.setKeys([68], {actuation: 9})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([68], {actuation: Number.NaN})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([15], {actuation: 1})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([68], {rapidTrigger: {continuous: true}})).rejects.toMatchObject({code: 'unsupported'});
    expect(writes(firmware.log)).toHaveLength(0);
  });

  it('paces writes when the board does not ack them', async () => {
    const {driver, firmware} = await setup({ackWrites: false});
    await driver.setKeys([68], {actuation: 1});
    await driver.setKeys([69], {actuation: 1.2});
    expect(firmware.key(68)!.travel).toBe(100);
    expect(firmware.key(69)!.travel).toBe(120);
  });

  it('writes dead bands as the whole buffer', async () => {
    const {driver, firmware} = await setup();
    await driver.setKeys([68, 69], {deadband: {top: 0.1}});
    expect(firmware.log.filter((r) => r[0] === 0x26 && r[1] === 1)).toHaveLength(5);
    const keys = await driver.readKeys();
    expect(keys.find((k) => k.key === 68)!.deadband).toEqual({top: 0.1, bottom: 0.02});
    expect(keys.find((k) => k.key === 70)!.deadband).toEqual({top: 0.02, bottom: 0.02});
    await expect(driver.setKeys([68], {deadband: {top: 2}})).rejects.toMatchObject({code: 'invalid'});
  });

  it('refuses dead bands on boards without them', async () => {
    const {driver} = await setup({deadband: false});
    expect((await driver.info()).deadband).toBeUndefined();
    await expect(driver.setKeys([68], {deadband: {top: 0.1}})).rejects.toMatchObject({code: 'unsupported'});
  });
});

describe('WraithDriver live depth', () => {
  it('streams depth for the chosen keys until stopped', async () => {
    const {driver, firmware} = await setup();
    const samples: HeDepthSample[] = [];
    await driver.startDepth([68, 69], (s) => samples.push(...s));
    expect([...firmware.streaming!].sort()).toEqual([68, 69]);
    firmware.press(68, 102);
    firmware.press(69, 7, 3);
    await new Promise((r) => setTimeout(r, 0));
    expect(samples).toEqual([
      {key: 68, depth: 1.02},
      {key: 69, depth: 0.07},
    ]);
    await driver.stopDepth();
    expect(firmware.streaming).toBeNull();
    firmware.streaming = new Set([68]);
    firmware.press(68, 50);
    await new Promise((r) => setTimeout(r, 0));
    expect(samples).toHaveLength(2);
  });
});

describe('WraithDriver profiles', () => {
  it('has none when 0x21/0x11 is not answered (WIN60HE behaviour)', async () => {
    const {driver} = await setup();
    expect(await driver.profiles()).toBeNull();
    await expect(driver.selectProfile(1)).rejects.toMatchObject({code: 'unsupported'});
  });

  it('switches onboard profiles (wire numbers 1–4) and re-reads', async () => {
    const {driver, firmware} = await setup({onboardProfiles: true});
    expect(await driver.profiles()).toEqual({count: 4, current: 0, switchable: true});
    await driver.setKeys([68], {actuation: 1});
    await driver.selectProfile(2);
    expect(firmware.currentProfile).toBe(3);
    expect(await driver.profiles()).toMatchObject({current: 2});
    expect((await driver.readKeys()).find((k) => k.key === 68)!.actuation).toBe(2);
    await expect(driver.selectProfile(4)).rejects.toMatchObject({code: 'invalid'});
  });
});

describe('WraithDriver safety', () => {
  it('never sends a deny-listed command during a full session', async () => {
    const {driver, firmware} = await setup({onboardProfiles: true});
    await driver.readKeys();
    await driver.setKeys('all', {actuation: 2, rapidTrigger: {enabled: true, press: 0.2, release: 0.4}, deadband: {bottom: 0.05}});
    await driver.startDepth('all', () => undefined);
    await driver.stopDepth();
    await driver.selectProfile(1);
    expect(firmware.forbidden).toEqual([]);
    expect(firmware.log.length).toBeGreaterThan(80);
  });

  it('rejects requests after close', async () => {
    const {driver} = await setup();
    await driver.close();
    await expect(driver.readKeys()).rejects.toMatchObject({code: 'closed'});
  });
});
