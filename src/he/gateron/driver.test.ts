import {afterEach, describe, expect, it} from 'vitest';
import {createGateronDevice, type GateronFirmwareConfig} from '@/emulator/gateron-firmware';
import {FakeHidDevice} from '@/emulator/fake-hid-device';
import {HeError, type HeDepthSample} from '../types';
import {GateronDriver, outputReportLength} from './driver';
import {Attr, decodeKeyWrite} from './protocol';

const opened: GateronDriver[] = [];

const setup = async (config: GateronFirmwareConfig = {}, options = {}) => {
  const {firmware, device} = createGateronDevice(config);
  const driver = await GateronDriver.open(device.device, {timeoutMs: 50, writeGapMs: 0, settleMs: 0, settlePerFrameMs: 0, depthIntervalMs: 5, depthTimeoutMs: 30, ...options});
  opened.push(driver);
  return {firmware, device, driver};
};

/** Per-key writes the board received, decoded. */
const keyWrites = (log: number[][]) => log.filter((r) => r[2] === 0x23 && r[4] === 0x01).map(decodeKeyWrite);

afterEach(async () => {
  await Promise.all(opened.splice(0).map((d) => d.close()));
});

const A = 0x04;
const S = 0x16;
const SPACE = 0x2c;

describe('GateronDriver identification', () => {
  it('accepts both GT60 Pro board ids', async () => {
    const {driver} = await setup();
    expect(driver.model).toBe('Gateron GT60 Pro');
    expect(driver.vendor).toBe('gateron');
    expect(driver.identity.protocolVersion).toBe(1);
    const v2 = await setup({boardId: 0x1a15161b, productId: 0xee88, vendorId: 0x1c4f});
    expect(v2.driver.identity.protocolVersion).toBe(2);
    expect((await v2.driver.info()).modelCode).toBe('0x1A15161B');
  });

  it('refuses other boards of the same app and closes the device', async () => {
    const {device} = createGateronDevice({boardId: 0x1a151618});
    await expect(GateronDriver.open(device.device, {timeoutMs: 50})).rejects.toMatchObject({code: 'unsupported', message: expect.stringContaining('GT60 PRO+')});
    expect(device.opened).toBe(false);
    const unknown = createGateronDevice({boardId: 0x12345678});
    await expect(GateronDriver.open(unknown.device.device, {timeoutMs: 50})).rejects.toMatchObject({message: expect.stringContaining('0x12345678')});
  });

  it('refuses a board in its updater', async () => {
    const {device} = createGateronDevice({runMode: 1});
    await expect(GateronDriver.open(device.device, {timeoutMs: 50})).rejects.toMatchObject({code: 'unsupported'});
  });

  it('fails cleanly when the board says nothing', async () => {
    const {device} = createGateronDevice();
    device.config.respond = () => [];
    await expect(GateronDriver.open(device.device, {timeoutMs: 20})).rejects.toMatchObject({code: 'unsupported'});
    expect(device.opened).toBe(false);
  });

  it('only opens the 0xFFA0 interface of a listed device', async () => {
    const keyboard = new FakeHidDevice({vendorId: 0x1caa, productId: 0x0601, productName: 'kbd', collections: [{usagePage: 0x01, usage: 0x06}], respond: () => []});
    await expect(GateronDriver.open(keyboard.device)).rejects.toMatchObject({code: 'unsupported'});
    expect(keyboard.opened).toBe(false);
  });

  it('pads to the output report length the descriptor gives', () => {
    const device = (bits: number[]) =>
      ({collections: [{usagePage: 0xffa0, outputReports: [{reportId: 0, items: bits.map((n) => ({reportSize: 8, reportCount: n}))}]}]}) as unknown as HIDDevice;
    expect(outputReportLength(device([64]))).toBe(64);
    expect(outputReportLength(device([60, 1]))).toBe(61);
    expect(outputReportLength(device([]))).toBeNull();
  });
});

describe('GateronDriver info and reads', () => {
  it('reports µm values in mm, ranges and a read-only profile index', async () => {
    const {driver} = await setup();
    const info = await driver.info();
    expect(info).toMatchObject({
      vendor: 'gateron',
      modelCode: '0x0A050601',
      firmware: 'V1.1.44',
      mmPerStep: 0.01,
      actuation: {min: 0.01, max: 3.3},
      sensitivity: {min: 0.01, max: 3.3},
      deadband: {top: true, bottom: true, max: 0.3},
      separateSensitivity: true,
      continuousRapidTrigger: true,
      continuousRapidTriggerGlobal: true,
      profiles: {count: 4, switchable: false},
    });
    expect(info.keys).toHaveLength(61);
    expect(info.keys.find((k) => k.id === A)?.matrix).toEqual({row: 3, col: 1});
  });

  it('builds the key list from the board’s matrix', async () => {
    const matrix = Array.from({length: 6}, () => new Array(21).fill(0));
    matrix[0].splice(0, 4, 0x29, A, S, 0x4c);
    const {driver} = await setup({matrix});
    expect((await driver.info()).keys.map((k) => k.label)).toEqual(['Esc', 'A', 'S', 'Del']);
  });

  it('reads every attribute, 14 keys per frame, and the whole-travel flag', async () => {
    const {driver, firmware} = await setup();
    const a = firmware.key(A)!;
    a.set(Attr.Actuation, 1205).set(Attr.Mode, 0x21).set(Attr.Press, 150).set(Attr.Release, 420).set(Attr.DeadTop, 100).set(Attr.DeadBottom, 50);
    firmware.rtAll = true;
    firmware.log.length = 0;
    const keys = await driver.readKeys();
    const reads = firmware.log.filter((r) => r[2] === 0x23 && r[4] === 0x00);
    // 61 keys → 5 frames per attribute.
    expect(reads.map((r) => r[6])).toEqual([0x04, 0x08, 0x14, 0x15, 0x16, 0x17].flatMap((attr) => new Array(5).fill(attr)));
    expect(keys).toHaveLength(61);
    expect(keys.find((k) => k.key === A)).toEqual({key: A, actuation: 1.205, rapidTrigger: {enabled: true, press: 0.15, release: 0.42, continuous: true}, deadband: {top: 0.1, bottom: 0.05}});
    expect(keys.find((k) => k.key === S)).toMatchObject({actuation: 2, rapidTrigger: {enabled: false, continuous: true}});
  });

  it('fails when a key is missing from the replies', async () => {
    const {driver, device} = await setup();
    const respond = device.config.respond;
    device.config.respond = (id, data) => {
      const replies = respond(id, data) ?? [];
      // Blank the key of the first entry of every attribute reply.
      if (data[2] === 0x23) replies.forEach((r) => (r.data[5] = 0));
      return replies;
    };
    await expect(driver.readKeys()).rejects.toMatchObject({code: 'rejected'});
  });
});

describe('GateronDriver writes', () => {
  it('sets listed keys with [hid, 04, µm] entries and reads them back', async () => {
    const {driver, firmware} = await setup();
    await driver.setKeys([A, S], {actuation: 0.8});
    expect(keyWrites(firmware.log)).toEqual([
      [
        [A, 0x04, 800],
        [S, 0x04, 800],
      ],
    ]);
    expect(firmware.key(A)!.get(Attr.Actuation)).toBe(800);
    expect(firmware.log.some((r) => r[2] === 0x29)).toBe(false);
  });

  it('sets all keys with the global frame and only re-sends the keys that did not follow', async () => {
    const {driver, firmware} = await setup();
    firmware.log.length = 0;
    await driver.setKeys('all', {actuation: 1.5});
    expect(firmware.log.filter((r) => r[2] === 0x29).map((r) => r.slice(0, 13))).toEqual([[0x5c, 0x0f, 0x29, 0xc9, 0x01, 0, 0, 0xdc, 0x05, 0xc8, 0, 0xc8, 0]]);
    expect(keyWrites(firmware.log)).toEqual([]);

    const other = await setup({globalSetsKeys: false});
    other.firmware.key(A)!.set(Attr.Actuation, 1500);
    other.firmware.log.length = 0;
    await other.driver.setKeys('all', {actuation: 1.5});
    const writes = keyWrites(other.firmware.log);
    expect(writes.map((w) => w.length)).toEqual([14, 12, 12, 12, 10]);
    expect(writes.flat().some(([hid]) => hid === A)).toBe(false);
    expect(other.firmware.hids.every((hid) => other.firmware.key(hid)!.get(Attr.Actuation) === 1500)).toBe(true);
  });

  it('writes mode, press and release together and keeps the working mode', async () => {
    const {driver, firmware} = await setup();
    // A is a DKS key (working mode 1) with Rapid Trigger off.
    firmware.key(A)!.set(Attr.Mode, 0x11);
    firmware.log.length = 0;
    await driver.setKeys([A, S], {rapidTrigger: {enabled: true, press: 0.3, release: 0.5}});
    expect(keyWrites(firmware.log)).toEqual([
      [
        [A, 0x08, 0x21],
        [A, 0x14, 300],
        [A, 0x15, 500],
        [S, 0x08, 0x20],
        [S, 0x14, 300],
        [S, 0x15, 500],
      ],
    ]);
    // Only the release: mode and press stay as they are.
    await driver.setKeys([A], {rapidTrigger: {release: 0.25}});
    expect(keyWrites(firmware.log).at(-1)).toEqual([
      [A, 0x08, 0x21],
      [A, 0x14, 300],
      [A, 0x15, 250],
    ]);
    await driver.setKeys([A, S], {rapidTrigger: {enabled: false}});
    expect(firmware.key(A)!.get(Attr.Mode)).toBe(0x11);
    expect(firmware.key(S)!.get(Attr.Mode)).toBe(0x10);
    expect(firmware.key(A)!.get(Attr.Release)).toBe(250);
  });

  it('writes both dead zones, keeping the other end', async () => {
    const {driver, firmware} = await setup();
    firmware.key(A)!.set(Attr.DeadBottom, 120);
    await driver.setKeys([A], {deadband: {top: 0.1}});
    expect(keyWrites(firmware.log)).toEqual([
      [
        [A, 0x16, 100],
        [A, 0x17, 120],
      ],
    ]);
  });

  it('switches the whole-travel flag only for all keys', async () => {
    const {driver, firmware} = await setup();
    await expect(driver.setKeys([A], {rapidTrigger: {continuous: true}})).rejects.toMatchObject({code: 'unsupported'});
    expect(firmware.rtAll).toBe(false);
    // Asking for the value it already has is fine.
    await driver.setKeys([A], {rapidTrigger: {continuous: false}});
    await driver.setKeys('all', {rapidTrigger: {continuous: true}});
    expect(firmware.rtAll).toBe(true);
    expect(firmware.log.filter((r) => r[4] === 0xa1 && r[5] !== 0xff).map((r) => r.slice(0, 8))).toEqual([[0x5c, 0x03, 0x00, 0x93, 0xa1, 0x01, 0xff, 0xff]]);
    expect((await driver.readKeys()).every((k) => k.rapidTrigger.continuous)).toBe(true);
  });

  it('refuses out-of-range values and unknown keys before writing', async () => {
    const {driver, firmware} = await setup();
    await expect(driver.setKeys([A], {actuation: 3.4})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([A], {actuation: 0})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([A], {rapidTrigger: {press: 0}})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([A], {deadband: {bottom: 0.4}})).rejects.toMatchObject({code: 'invalid'});
    await expect(driver.setKeys([0x99], {actuation: 1})).rejects.toMatchObject({code: 'invalid'});
    expect(keyWrites(firmware.log)).toEqual([]);
  });

  it('waits for a slow board and notices one that ignores writes', async () => {
    const slow = await setup({applyDelayMs: 15}, {settleMs: 10});
    await slow.driver.setKeys([A], {actuation: 1});
    expect(slow.firmware.key(A)!.get(Attr.Actuation)).toBe(1000);
    const {driver} = await setup({ignoreWrites: true});
    await expect(driver.setKeys([A], {actuation: 3})).rejects.toMatchObject({code: 'rejected'});
  });

  it('sends check bytes the board accepts', async () => {
    const {driver, firmware} = await setup();
    await driver.readKeys();
    await driver.setKeys('all', {rapidTrigger: {enabled: true, press: 0.2, release: 0.2}, deadband: {top: 0.05, bottom: 0.1}});
    await driver.setKeys(
      (await driver.info()).keys.slice(0, 20).map((k) => k.id),
      {actuation: 2.07},
    );
    expect(firmware.badCheck).toEqual([]);
    expect(firmware.key(A)!.get(Attr.Mode)).toBe(0x20);
  });
});

describe('GateronDriver profiles', () => {
  it('reads the active profile and cannot switch it', async () => {
    const {driver, firmware} = await setup();
    firmware.currentProfile = 2;
    expect(await driver.profiles()).toEqual({count: 4, current: 2, switchable: false});
    await expect(driver.selectProfile(0)).rejects.toMatchObject({code: 'unsupported'});
    expect(firmware.log.some((r) => r[4] === 0x70 && r[5] !== 0xff)).toBe(false);
  });
});

describe('GateronDriver live depth', () => {
  it('polls only the pages holding the chosen keys and maps cells to keys', async () => {
    const {driver, firmware} = await setup();
    firmware.press(A, 1520);
    firmware.press(SPACE, 92);
    const samples: HeDepthSample[][] = [];
    // A is in matrix row 3 (page 2), so is Space (row 5).
    await driver.startDepth([A, SPACE], (s) => samples.push(s));
    await new Promise((r) => setTimeout(r, 30));
    await driver.stopDepth();
    expect(samples[0]).toEqual([
      {key: A, depth: 1.52},
      {key: SPACE, depth: 0.092},
    ]);
    expect(new Set(firmware.log.filter((r) => r[2] === 0x12).map((r) => r[5]))).toEqual(new Set([2]));
    const count = firmware.log.length;
    await new Promise((r) => setTimeout(r, 20));
    expect(firmware.log.length).toBe(count);
  });

  it('never has two polls in flight and keeps going through a missed page', async () => {
    const {driver, device, firmware} = await setup();
    const respond = device.config.respond;
    let drop = 1;
    device.config.respond = (id, data) => (data[2] === 0x12 && drop-- > 0 ? [] : respond(id, data));
    firmware.press(0x29, 300);
    const samples: HeDepthSample[][] = [];
    await driver.startDepth('all', (s) => samples.push(s));
    await new Promise((r) => setTimeout(r, 120));
    await driver.stopDepth();
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.at(-1)!.find((s) => s.key === 0x29)?.depth).toBe(0.3);
    expect(driver.channel.load).toBe(0);
  });
});

describe('GateronDriver safety', () => {
  it('never sends a deny-listed command during a full session', async () => {
    const {driver, firmware} = await setup();
    await driver.readKeys();
    await driver.setKeys('all', {actuation: 2, rapidTrigger: {enabled: true, continuous: true, press: 0.2, release: 0.4}, deadband: {top: 0.05, bottom: 0.05}});
    await driver.startDepth('all', () => undefined);
    await new Promise((r) => setTimeout(r, 10));
    await driver.stopDepth();
    await driver.profiles();
    expect(firmware.forbidden).toEqual([]);
    expect(firmware.badCheck).toEqual([]);
  });

  it('reports a closed connection', async () => {
    const {driver} = await setup();
    await driver.close();
    await expect(driver.readKeys()).rejects.toBeInstanceOf(HeError);
  });
});
