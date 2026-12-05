import {describe, expect, it} from 'vitest';
import {createDemoKeyboard} from '@/emulator/demo';
import {createVialDemo, vialDemoDefinitionBytes, vialDemoSettings, type VialDemoOptions} from '@/emulator/vial-demo';
import {VialFirmware} from '@/emulator/vial-firmware';
import {VirtualKeyboard, VirtualTransport} from '@/emulator/virtual-keyboard';
import {ViaApi} from '@/via/api';
import {ViaChannel, type HidTransport} from '@/via/transport';
import {VialClient, VialError, VialLockedError} from './client';
import {decodeVialDefinition} from './definition';
import {decodeVialMacros} from './macros';
import {VialViaApi} from './via-api';

const MATRIX = {rows: 4, cols: 12};
const KC_BSPC = 0x2a;
const QK_BOOT = 0x7c00;

const openChannel = async (transport: HidTransport, timeoutMs = 300) => {
  const channel = new ViaChannel(transport, timeoutMs);
  await channel.open();
  return channel;
};

const openDemo = async (options: VialDemoOptions = {}) => {
  const {keyboard, firmware} = createVialDemo({unlockStepMs: 0, unlockCounterMax: 3, ...options});
  const channel = await openChannel(new VirtualTransport(keyboard));
  const client = await VialClient.probe(channel);
  if (!client) throw new Error('probe failed');
  return {keyboard, firmware, channel, client, api: new VialViaApi(channel, client)};
};

const unlockDemo = async (client: VialClient, firmware: VialFirmware) => {
  firmware.press(1, 0);
  firmware.press(1, 11);
  expect(await client.unlock({intervalMs: 1})).toBe(true);
};

describe('Vial detection', () => {
  it('finds a Vial board and reads its id', async () => {
    const {client, firmware} = await openDemo();
    expect(client.protocol).toBe(6);
    expect(client.id.uid).toBe('4b535649414c3430');
    expect(firmware.log).toEqual([0x00]);
  });

  it('does not take the VIA demo for a Vial board, and the board keeps working', async () => {
    const channel = await openChannel(new VirtualTransport(createDemoKeyboard()));
    expect(await VialClient.probe(channel)).toBeNull();
    expect(await new ViaApi(channel).getProtocolVersion()).toBe(12);
  });

  it('ignores firmware that echoes unknown reports back', async () => {
    const keyboard = createDemoKeyboard();
    const echo = new VirtualKeyboard({...keyboard.config, commandHook: (data) => data[0] === 0xfe});
    const channel = await openChannel(new VirtualTransport(echo));
    expect(await VialClient.probe(channel)).toBeNull();
  });

  it('gives up on firmware that never answers 0xFE', async () => {
    const inner = new VirtualTransport(createDemoKeyboard());
    const silent: HidTransport = {
      kind: 'virtual',
      id: 'silent',
      vendorId: 1,
      productId: 2,
      productName: 'Silent',
      open: () => inner.open(),
      close: () => inner.close(),
      send: (report) => (report[0] === 0xfe ? Promise.resolve() : inner.send(report)),
      onReport: (handler) => inner.onReport(handler),
    };
    const channel = await openChannel(silent, 50);
    expect(await VialClient.probe(channel)).toBeNull();
    expect(await new ViaApi(channel).getProtocolVersion()).toBe(12);
  });
});

describe('Vial definition download', () => {
  it('reads the compressed definition page by page', async () => {
    const {client} = await openDemo();
    const progress: number[] = [];
    const bytes = await client.readDefinition((done) => progress.push(done));
    expect(Array.from(bytes)).toEqual(Array.from(vialDemoDefinitionBytes()));
    expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const {definition} = await decodeVialDefinition(bytes, {vendorId: 0x4b53, productId: 0x40, productName: ''});
    expect(definition.layouts.keys).toHaveLength(45);
  });

  it('keeps pages that start with 0xFF (which ViaChannel calls "unhandled")', async () => {
    const definition = Uint8Array.from({length: 70}, (_, i) => (i === 32 || i === 64 ? 0xff : (i * 7) & 0xff));
    const {keyboard, firmware} = createVialDemo();
    const custom = new VialFirmware({...firmware.config, definition});
    const channel = await openChannel(new VirtualTransport(new VirtualKeyboard({...keyboard.config, commandHook: (d) => custom.handle(d)})));
    const client = (await VialClient.probe(channel))!;
    expect(Array.from(await client.readDefinition())).toEqual(Array.from(definition));
  });
});

describe('Vial settings and entries', () => {
  it('reads every QMK setting across query pages', async () => {
    const {client} = await openDemo();
    const settings = await client.readSettings();
    expect(settings.supported).toEqual(Object.keys(vialDemoSettings).map(Number));
    expect(settings.values).toEqual(vialDemoSettings);
  });

  it('writes QMK settings with their width', async () => {
    const {client, firmware} = await openDemo();
    await client.setSetting(7, 180);
    await client.setSetting(21, 0x81);
    expect(firmware.settings.get(7)).toBe(180);
    expect(firmware.settings.get(21)).toBe(0x81);
    expect(await client.getSetting(7)).toBe(180);
    await expect(client.setSetting(8, 1)).rejects.toBeInstanceOf(VialError);
    await expect(client.setSetting(999, 1)).rejects.toBeInstanceOf(VialError);
  });

  it('reads counts, features and the 40% demo entries', async () => {
    const {client} = await openDemo();
    const {counts, features} = await client.getCounts();
    expect(counts).toEqual({tapDance: 8, combo: 8, keyOverride: 8, altRepeatKey: 4});
    expect(features).toEqual({capsWord: true, layerLock: true, persistentDefaultLayer: true, repeatKey: true});
    const tapDances = await client.readTapDances(counts.tapDance);
    expect(tapDances[0]).toEqual({onTap: 0x29, onHold: 0x35, onDoubleTap: 0x39, onTapHold: 0, tappingTerm: 200});
    expect(tapDances[1]).toEqual({onTap: 0x33, onHold: 0x34, onDoubleTap: 0x233, onTapHold: 0, tappingTerm: 200});
    const combos = await client.readCombos(counts.combo);
    expect(combos[0]).toEqual({keys: [0x0d, 0x0e, 0, 0], output: 0x29});
    const overrides = await client.readKeyOverrides(counts.keyOverride);
    expect(overrides[0]).toMatchObject({trigger: KC_BSPC, replacement: 0x4c, layers: 0xffff, triggerMods: 0x22, options: 0x87});
    expect(await client.readAltRepeatKeys(counts.altRepeatKey)).toHaveLength(4);
    await expect(client.getTapDance(8)).rejects.toBeInstanceOf(VialError);
  });

  it('writes entries and reads them back', async () => {
    const {client, firmware} = await openDemo();
    const td = {onTap: 0x04, onHold: 0xe1, onDoubleTap: 0x05, onTapHold: 0x06, tappingTerm: 250};
    await client.setTapDance(2, td);
    expect(firmware.tapDances[2]).toEqual(td);
    await client.setCombo(3, {keys: [0x14, 0x1a, 0x08, 0], output: 0x2b});
    expect(await client.getCombo(3)).toEqual({keys: [0x14, 0x1a, 0x08, 0], output: 0x2b});
    const ko = {trigger: 0x1e, replacement: 0x3a, layers: 0x0002, triggerMods: 0x01, negativeModMask: 0x04, suppressedMods: 0x01, options: 0x81};
    await client.setKeyOverride(1, ko);
    expect(await client.getKeyOverride(1)).toEqual(ko);
    await client.setAltRepeatKey(0, {keycode: 0x04, altKeycode: 0x05, allowedMods: 0, options: 0x08});
    expect(firmware.altRepeatKeys[0]).toEqual({keycode: 0x04, altKeycode: 0x05, allowedMods: 0, options: 0x08});
    await expect(client.setCombo(8, {keys: [1, 0, 0, 0], output: 1})).rejects.toBeInstanceOf(VialError);
  });

  it('reads and writes encoders with Vial commands', async () => {
    const {api, firmware} = await openDemo({encoders: 1});
    expect(await api.getEncoder(0, 0, false)).toBe(0xaa); // KC_VOLD in QMK 0.19+
    expect(await api.getEncoder(0, 0, true)).toBe(0xa9); // KC_VOLU
    await api.setEncoder(1, 0, true, 0x52);
    expect(firmware.encoderAt(1, 0)).toEqual([0xaa, 0x52]);
    // vial-qmk has no VIA encoder commands (VIA protocol 9).
    await expect(new ViaApi(api.channel).getEncoder(0, 0, false)).rejects.toThrow();
  });
});

describe('Vial lock', () => {
  it('reports the unlock keys from the firmware', async () => {
    const {client} = await openDemo();
    expect(await client.getUnlockStatus()).toEqual({unlocked: false, inProgress: false, keys: [{row: 1, col: 0}, {row: 1, col: 11}]});
  });

  it('unlocks while the keys are held, with progress, and locks again', async () => {
    const {client, firmware} = await openDemo();
    firmware.press(1, 0);
    firmware.press(1, 11);
    const counters: number[] = [];
    expect(await client.unlock({intervalMs: 1, onProgress: (p) => counters.push(p.counter)})).toBe(true);
    expect(counters).toEqual([2, 1, 0]);
    expect(firmware.unlocked).toBe(true);
    expect(client.unlocked).toBe(true);
    await client.lock();
    expect(firmware.unlocked).toBe(false);
    expect((await client.getUnlockStatus()).unlocked).toBe(false);
  });

  it('does not count polls that come too quickly (firmware resets the counter)', async () => {
    const {client, firmware} = await openDemo({unlockStepMs: 10_000});
    firmware.press(1, 0);
    firmware.press(1, 11);
    const controller = new AbortController();
    const counters: number[] = [];
    setTimeout(() => controller.abort(), 40);
    expect(await client.unlock({intervalMs: 1, signal: controller.signal, onProgress: (p) => counters.push(p.counter)})).toBe(false);
    expect(new Set(counters)).toEqual(new Set([3]));
  });

  it('cancelling leaves the firmware in unlock mode, where VIA commands are ignored', async () => {
    const {client, firmware, api} = await openDemo();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    expect(await client.unlock({intervalMs: 1, signal: controller.signal})).toBe(false);
    expect(firmware.unlockInProgress).toBe(true);
    // The firmware echoes the request: the layer count reads as 0.
    expect(await new ViaApi(api.channel).getLayerCount(9)).toBe(0);
    await expect(api.setKeycode(0, 0, 0, 0x04)).rejects.toBeInstanceOf(VialError);
    // Holding the keys finishes it.
    await unlockDemo(client, firmware);
    expect(firmware.unlockInProgress).toBe(false);
    expect(await api.getLayerCount(9)).toBe(4);
  });

  it('refuses QK_BOOT while locked instead of letting the firmware drop it', async () => {
    const {client, firmware, api, keyboard} = await openDemo();
    await expect(client.setTapDance(0, {onTap: QK_BOOT, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 200})).rejects.toBeInstanceOf(VialLockedError);
    await expect(api.setKeycode(3, 0, 0, QK_BOOT)).rejects.toBeInstanceOf(VialLockedError);
    expect(keyboard.keycodeAt(3, 0, 0)).toBe(0x01);
    expect(firmware.tapDances[0].onTap).toBe(0x29);
    await unlockDemo(client, firmware);
    await client.setTapDance(0, {onTap: QK_BOOT, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 200});
    await api.setKeycode(3, 0, 0, QK_BOOT);
    expect(firmware.tapDances[0].onTap).toBe(QK_BOOT);
    expect(keyboard.keycodeAt(3, 0, 0)).toBe(QK_BOOT);
  });

  it('models the firmware keymap filter for raw buffer writes while locked', async () => {
    const {keyboard, channel} = await openDemo();
    // Bypass the guard: write QK_BOOT into layer 3, key 0 with the plain VIA api. The
    // firmware rewrites the bytes in the reply buffer too, so the reply no longer
    // echoes the request and ViaChannel times out, as it would on hardware.
    await expect(new ViaApi(channel).setKeymapBuffer(3 * 48 * 2, [0x7c, 0x00, 0x00, 0x04])).rejects.toThrow();
    expect(keyboard.keycodeAt(3, 0, 0)).toBe(0xffff);
    expect(keyboard.keycodeAt(3, 0, 1)).toBe(0x04);
  });
});

describe('VIA api on a Vial board', () => {
  it('refuses macro writes while locked so a locked board keeps its macros', async () => {
    const {api, keyboard, client, firmware} = await openDemo();
    const before = keyboard.macroBytes;
    await expect(api.writeMacroBuffer([0x61, 0], 512)).rejects.toBeInstanceOf(VialLockedError);
    await expect(api.resetMacros()).rejects.toBeInstanceOf(VialLockedError);
    expect(keyboard.macroBytes).toEqual(before);
    await unlockDemo(client, firmware);
    await api.writeMacroBuffer([0x61, 0], 512);
    expect(decodeVialMacros(keyboard.macroBytes, 1, 6)).toEqual([[{type: 'text', text: 'a'}]]);
  });

  it('hides the switch matrix until unlocked', async () => {
    const {api, keyboard, client, firmware} = await openDemo();
    keyboard.press(0, 1);
    await expect(api.getMatrixState(MATRIX, 9)).rejects.toBeInstanceOf(VialError);
    // Even bypassing the guard, the firmware does not report it.
    expect((await new ViaApi(api.channel).getMatrixState(MATRIX, 9)).every((b) => b === 0)).toBe(true);
    await unlockDemo(client, firmware);
    expect((await api.getMatrixState(MATRIX, 9))[1]).toBe(0x02);
  });

  it('never sends bootloader jump or EEPROM reset', async () => {
    const {api, firmware, client} = await openDemo();
    await unlockDemo(client, firmware);
    await expect(api.jumpToBootloader()).rejects.toBeInstanceOf(VialError);
    await expect(api.eepromReset()).rejects.toBeInstanceOf(VialError);
    await expect((client as unknown as {send: (r: number[]) => Promise<Uint8Array>}).send([0xfe, 0x0c])).rejects.toBeInstanceOf(VialError);
    expect(firmware.forbidden).toEqual([]);
  });

  it('decodes the demo macros in Vial format', async () => {
    const {api} = await openDemo();
    const bytes = await api.readMacroBuffer(512);
    const macros = decodeVialMacros(bytes, 16, 6);
    expect(macros[1]).toEqual([{type: 'text', text: 'git pull'}, {type: 'delay', ms: 300}, {type: 'tap', keycode: 0x28}]);
  });
});
