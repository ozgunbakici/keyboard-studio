import {describe, expect, it} from 'vitest';
import {createK2HeDemo} from '@/emulator/keychron-demo';
import {KeychronFirmware, type KeychronFirmwareConfig} from '@/emulator/keychron-firmware';
import {VirtualKeyboard, VirtualTransport} from '@/emulator/virtual-keyboard';
import {ViaApi} from '@/via/api';
import {ViaChannel} from '@/via/transport';
import {KeychronClient} from './client';
import {FeatureFlag, KeychronError, MiscFlag, SnapClickType} from './protocol';

const MATRIX = {rows: 6, cols: 16};

const viaOnly = (commandHook?: (data: Uint8Array) => boolean) =>
  new VirtualKeyboard({
    name: 'Test',
    vendorId: 0x3434,
    productId: 0x0310,
    protocol: 12,
    rows: 6,
    cols: 16,
    layers: 4,
    encoders: 0,
    macroCount: 0,
    macroBufferSize: 0,
    keymap: Array.from({length: 4}, () => new Array(96).fill(4)),
    commandHook,
  });

const open = async (keyboard: VirtualKeyboard) => {
  const channel = new ViaChannel(new VirtualTransport(keyboard), 200);
  await channel.open();
  return {channel, client: new KeychronClient(channel), api: new ViaApi(channel)};
};

const openK2He = async () => {
  const {keyboard, firmware} = createK2HeDemo();
  firmware.motion = null;
  return {firmware, ...(await open(keyboard))};
};

/** A V1 (wired, custom debounce, snap click) as built from the same tree, plus report rate for coverage. */
const v1Config: KeychronFirmwareConfig = {
  firmwareVersion: 'v1.0.0 2025-10-30-12:00:00',
  featureFlags: FeatureFlag.DefaultLayer | FeatureFlag.StateNotify | FeatureFlag.DynamicDebounce | FeatureFlag.SnapClick | FeatureFlag.QuickStart | FeatureFlag.Nkro,
  miscFlags: MiscFlag.DfuInfo | MiscFlag.Language | MiscFlag.Debounce | MiscFlag.SnapClick | MiscFlag.ReportRate | MiscFlag.QuickStart | MiscFlag.Nkro,
  debounce: {type: 4, ms: 50},
  snapClickCount: 20,
  nkro: {enabled: true, toggleable: false, adaptive: true},
  reportRateDivider: 3,
};

const openV1 = async (config = v1Config) => {
  const firmware = new KeychronFirmware(config);
  return {firmware, ...(await open(viaOnly((data) => firmware.handle(data))))};
};

describe('KeychronClient detection', () => {
  it('detects the K2 HE features', async () => {
    const {client} = await openK2He();
    expect(await client.detect()).toMatchObject({
      protocolVersion: 2,
      firmwareVersion: 'v1.2.1 2025-10-30-12:00:00',
      analogVersion: 4,
      analog: true,
      wirelessLpm: true,
      nkro: true,
      debounce: false,
      snapClick: false,
      reportRate: false,
      keychronRgb: true,
    });
  });

  it('detects a V1 with debounce and snap click', async () => {
    const {client} = await openV1();
    expect(await client.detect()).toMatchObject({analog: false, debounce: true, snapClick: true, reportRate: true, wirelessLpm: false});
  });

  it('returns null for plain VIA firmware', async () => {
    const {client, api} = await open(viaOnly());
    expect(await client.detect()).toBeNull();
    // VIA still works on the same channel afterwards.
    expect(await api.getProtocolVersion()).toBe(12);
  });

  it('interleaves with VIA commands on one channel without mixing replies', async () => {
    const {client, api} = await openK2He();
    const [features, layers, info, keycode] = await Promise.all([client.detect(), api.getLayerCount(12), client.getProfilesInfo(), api.getKeycode(0, 2, 1)]);
    expect(features?.analog).toBe(true);
    expect(layers).toBe(4);
    expect(info.count).toBe(3);
    expect(keycode).toBe(0x14); // KC_Q
  });

  it('refuses to send forbidden commands', async () => {
    const {client, firmware} = await openK2He();
    const send = (client as unknown as {send: (r: number[]) => Promise<Uint8Array>}).send.bind(client);
    await expect(send([0xa9, 0x40, 3])).rejects.toThrow(KeychronError);
    await expect(send([0xaa, 0x01])).rejects.toThrow(KeychronError);
    expect(firmware.log).toHaveLength(0);
  });
});

describe('KeychronClient misc settings', () => {
  it('reads and writes debounce (saved at once)', async () => {
    const {client, firmware} = await openV1();
    expect(await client.getDebounce()).toEqual({type: 4, ms: 50});
    expect(await client.setDebounce({type: 5, ms: 200})).toEqual({type: 5, ms: 127});
    expect(await client.getDebounce()).toEqual({type: 5, ms: 127});
    expect(firmware.savedDebounce).toEqual({type: 5, ms: 127});
  });

  it('keeps snap click in RAM until saved', async () => {
    const {client, firmware} = await openV1();
    expect(await client.getSnapClickCount()).toBe(20);
    const entries = Array.from({length: 20}, (_, i) => (i % 2 ? {type: SnapClickType.LastInput, key1: 0x04, key2: 0x07 + i} : {type: 0, key1: 0, key2: 0}));
    await client.setSnapClicks(entries);
    expect(await client.getSnapClicks()).toEqual(entries);
    firmware.replug();
    expect((await client.getSnapClicks()).every((e) => e.type === 0)).toBe(true);
    await client.setSnapClicks(entries);
    await client.saveSnapClicks();
    firmware.replug();
    expect(await client.getSnapClicks()).toEqual(entries);
  });

  it('reports the firmware rejecting a write', async () => {
    const {client} = await openV1();
    // Starting past the slot count fails in snap_click_set; the client checks the status byte.
    await expect(client.setSnapClicks([{type: 1, key1: 4, key2: 7}], 20)).rejects.toThrow(/reddetti/);
  });

  it('treats NKRO as read-only on adaptive builds', async () => {
    const {client} = await openV1();
    expect(await client.getNkro()).toEqual({enabled: true, toggleable: false, adaptive: true});
    await expect(client.setNkro(false)).rejects.toMatchObject({code: 'rejected'});
  });

  it('report rate', async () => {
    const {client, firmware} = await openV1();
    expect(await client.getReportRate()).toEqual({divider: 3, supportedMask: 0x7f});
    await client.setReportRate(0);
    expect(firmware.currentReportRate).toBe(0);
  });

  it('wireless LPM is clamped to the minimums and saved', async () => {
    const {client, firmware} = await openK2He();
    expect(await client.getWirelessLpm()).toEqual({backlightOffSeconds: 600, idleSleepSeconds: 7200});
    expect(await client.setWirelessLpm({backlightOffSeconds: 2, idleSleepSeconds: 30})).toEqual({backlightOffSeconds: 5, idleSleepSeconds: 60});
    expect(firmware.savedLpm).toEqual({backlit: 5, idle: 60});
  });

  it('maps unsupported misc commands to KeychronError', async () => {
    const {client} = await openK2He();
    // The K2 HE has no dynamic debounce: the firmware answers 0xFF.
    await expect(client.getDebounce()).rejects.toMatchObject({code: expect.stringMatching(/unsupported|timeout/)});
  });
});

describe('KeychronClient hall-effect profiles', () => {
  it('reads profiles with the defaults from the source', async () => {
    const {client} = await openK2He();
    const info = await client.getProfilesInfo();
    expect(info).toEqual({current: 0, count: 3, profileSize: 860, okmcCount: 20, socdCount: 20});
    const p0 = await client.readProfile(0, info, MATRIX);
    // profile_reset: global mode from profile_gobal_mode[], act 2.0 mm, sensitivity 0.4 mm.
    expect(p0.global).toMatchObject({mode: 1, actuation: 20, sensitivity: 4, releaseSensitivity: 4});
    expect(p0.keys[2][1]).toMatchObject({mode: 0, actuation: 0});
    const p2 = await client.readProfile(2, info, MATRIX);
    expect(p2.global.mode).toBe(2);
    // XB_A on (4,11): gamepad button 0 -> adv mode 4, axis 13.
    expect(p2.keys[4][11]).toMatchObject({advMode: 4, advData: 13});
    await expect(client.readProfile(0, info, {rows: 5, cols: 16})).rejects.toMatchObject({code: 'unsupported'});
  });

  it('decodes exactly what the emulator stores', async () => {
    const {client, firmware} = await openK2He();
    expect(await client.readProfileBytes(2, 860)).toEqual(firmware.profileBytes(2));
  });

  it('sets per-key travel live, keeps it in RAM until SAVE_PROFILE', async () => {
    const {client, firmware} = await openK2He();
    const info = await client.getProfilesInfo();
    await client.setKeyTravel(0, {mode: 2, actuation: 12, sensitivity: 2, releaseSensitivity: 3}, [{row: 2, col: 1}, {row: 3, col: 2}], 6);
    expect(firmware.liveKey(2, 1)).toEqual({mode: 2, act: 12, sens: 2, rls: 3});
    const profile = await client.readProfile(0, info, MATRIX);
    expect(profile.keys[3][2]).toMatchObject({mode: 2, actuation: 12, sensitivity: 2, releaseSensitivity: 3});
    expect(profile.keys[2][2]).toMatchObject({mode: 0, actuation: 0});
    firmware.replug();
    expect((await client.readProfile(0, info, MATRIX)).keys[3][2].actuation).toBe(0);
    await client.setKeyTravel(0, {mode: 2, actuation: 12, sensitivity: 2, releaseSensitivity: 3}, [{row: 3, col: 2}], 6);
    await client.saveProfile(0);
    firmware.replug();
    expect((await client.readProfile(0, info, MATRIX)).keys[3][2].actuation).toBe(12);
  });

  it('re-applies keys so a global change takes effect without a profile switch', async () => {
    const {client, firmware} = await openK2He();
    const info = await client.getProfilesInfo();
    await client.setKeyTravel(0, {mode: 1, actuation: 30, sensitivity: 0, releaseSensitivity: 0}, [{row: 0, col: 0}], 6);
    await client.setGlobalTravel(0, {mode: 2, actuation: 15, sensitivity: 3, releaseSensitivity: 5});
    // Firmware quirk: the global write alone does not reach the live key state.
    expect(firmware.liveKey(2, 1)).toEqual({mode: 1, act: 20, sens: 4, rls: 4});
    const profile = await client.readProfile(0, info, MATRIX);
    await client.reapplyKeys(profile);
    expect(firmware.liveKey(2, 1)).toEqual({mode: 2, act: 15, sens: 3, rls: 5});
    // Keys with their own values keep them.
    expect(firmware.liveKey(0, 0)).toEqual({mode: 1, act: 30, sens: 3, rls: 5});
    // Nothing stored changed.
    expect(await client.readProfile(0, info, MATRIX)).toEqual(profile);
  });

  it('writes nothing back when a stored key value could not be sent unchanged', async () => {
    const {client, firmware} = await openK2He();
    const info = await client.getProfilesInfo();
    const profile = await client.readProfile(0, info, MATRIX);
    // A 6-bit field can hold 50, which the encoder would clamp to 39 and so alter.
    const odd = {...profile, keys: profile.keys.map((row, r) => row.map((k, c) => (r === 1 && c === 1 ? {...k, actuation: 50} : k)))};
    const before = firmware.log.length;
    await expect(client.reapplyKeys(odd)).rejects.toBeInstanceOf(KeychronError);
    expect(firmware.log.length).toBe(before);
  });

  it('selects profiles and renames them', async () => {
    const {client, firmware} = await openK2He();
    await client.selectProfile(1);
    expect((await client.getProfilesInfo()).current).toBe(1);
    expect(firmware.activeProfile).toBe(1);
    await expect(client.selectProfile(3)).rejects.toThrow(KeychronError);
    await client.setProfileName(1, 'Oyun profili');
    const info = await client.getProfilesInfo();
    expect((await client.readProfile(1, info, MATRIX)).name).toBe('Oyun profili');
  });

  it('reads realtime travel', async () => {
    const {client, firmware} = await openK2He();
    firmware.setKeyTravel(2, 2, 25);
    expect(await client.getRealtimeTravel(2, 2)).toMatchObject({row: 2, col: 2, travel: 25, rawTravel: 150, pressed: true});
    expect(await client.getRealtimeTravel(2, 3)).toMatchObject({travel: 0, pressed: false});
    await expect(client.getRealtimeTravel(6, 0)).rejects.toThrow(KeychronError);
  });
});
