import {afterEach, describe, expect, it} from 'vitest';
import {keychronFirmwareOf} from '@/emulator/keychron-demo';
import {VirtualKeyboard, VirtualTransport} from '@/emulator/virtual-keyboard';
import {ViaChannel} from '@/via/transport';
import {closeSession, connectKeychronDemo, getController} from './actions';
import {
  flushKeychronSaves,
  hasPendingKeychronSave,
  initKeychron,
  readHeTravel,
  selectHeProfile,
  setHeGlobalTravel,
  setHeKeyTravel,
  setKeychronDebounce,
  setKeychronWirelessLpm,
} from './keychron';
import {getState, setState, type KeyboardData} from './store';

const waitFor = async (check: () => boolean, timeoutMs = 4000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const openDemo = async () => {
  await connectKeychronDemo();
  const id = getState().selectedId!;
  await waitFor(() => getState().data[id]?.keychron?.loading === false);
  const transport = getController(id)!.transport as VirtualTransport;
  const firmware = keychronFirmwareOf(transport.keyboard)!;
  firmware.motion = null;
  return {id, firmware};
};

const keychron = (id: string) => getState().data[id]!.keychron!;

afterEach(async () => {
  for (const id of Object.keys(getState().sessions)) await closeSession(id);
  setState({toasts: []});
});

describe('Keychron store integration', () => {
  it('probes the K2 HE demo on connect and reads its settings', async () => {
    const {id} = await openDemo();
    const k = keychron(id);
    expect(getState().sessions[id].status).toBe('ready');
    expect(k.features).toMatchObject({analog: true, wirelessLpm: true, debounce: false});
    expect(k.wirelessLpm).toEqual({backlightOffSeconds: 600, idleSleepSeconds: 7200});
    expect(k.nkro).toEqual({enabled: true, toggleable: false, adaptive: true});
    expect(k.debounce).toBeUndefined();
    expect(k.he?.info).toMatchObject({current: 0, count: 3});
    expect(k.he?.profiles[0]?.global).toMatchObject({mode: 1, actuation: 20});
    expect(k.error).toBeUndefined();
    // Unsupported settings are refused without touching the board.
    expect(await setKeychronDebounce(id, {type: 4, ms: 5})).toBe(false);
  });

  it('writes global travel live and saves the profile after the changes settle', async () => {
    const {id, firmware} = await openDemo();
    expect(await setHeGlobalTravel(id, 0, {mode: 2, actuation: 15, sensitivity: 3, releaseSensitivity: 3})).toBe(true);
    expect(keychron(id).he?.profiles[0]?.global).toMatchObject({mode: 2, actuation: 15, sensitivity: 3});
    expect(firmware.liveKey(2, 1)).toEqual({mode: 2, act: 15, sens: 3, rls: 3});
    expect(hasPendingKeychronSave(id)).toBe(true);
    expect(firmware.profileBytes(0, true)).not.toEqual(firmware.profileBytes(0));
    await flushKeychronSaves(id);
    expect(firmware.profileBytes(0, true)).toEqual(firmware.profileBytes(0));
    expect(getState().toasts.some((t) => t.kind === 'success' && /Profil 1/.test(t.text))).toBe(true);
  });

  it('writes per-key travel, clamping to the safe range', async () => {
    const {id, firmware} = await openDemo();
    expect(await setHeKeyTravel(id, 0, [{row: 3, col: 1}], {mode: 1, actuation: 50, sensitivity: 0, releaseSensitivity: 0})).toBe(true);
    expect(keychron(id).he?.profiles[0]?.keys[3][1]).toMatchObject({mode: 1, actuation: 39});
    expect(firmware.liveKey(3, 1).act).toBe(39);
    await flushKeychronSaves(id);
    firmware.replug();
    expect(firmware.liveKey(3, 1).act).toBe(39);
  });

  it('switches profiles and loads the new one', async () => {
    const {id, firmware} = await openDemo();
    expect(await selectHeProfile(id, 2)).toBe(true);
    expect(firmware.activeProfile).toBe(2);
    expect(keychron(id).he?.info.current).toBe(2);
    expect(keychron(id).he?.profiles[2]?.keys[4][11]).toMatchObject({advMode: 4});
  });

  it('wireless LPM and realtime travel', async () => {
    const {id, firmware} = await openDemo();
    expect(await setKeychronWirelessLpm(id, {backlightOffSeconds: 1, idleSleepSeconds: 120})).toBe(true);
    expect(keychron(id).wirelessLpm).toEqual({backlightOffSeconds: 5, idleSleepSeconds: 120});
    expect(firmware.savedLpm).toEqual({backlit: 5, idle: 120});
    firmware.setKeyTravel(2, 2, 30);
    expect(await readHeTravel(id, 2, 2)).toMatchObject({travel: 30, pressed: true});
  });

  it('leaves boards that do not answer the probe alone', async () => {
    const keyboard = new VirtualKeyboard({
      name: 'Plain VIA',
      vendorId: 0x3434,
      productId: 0x0310,
      protocol: 12,
      rows: 1,
      cols: 1,
      layers: 1,
      encoders: 0,
      macroCount: 0,
      macroBufferSize: 0,
      keymap: [[4]],
    });
    const channel = new ViaChannel(new VirtualTransport(keyboard), 200);
    await channel.open();
    setState((s) => ({data: {...s.data, plain: {matrix: {rows: 1, cols: 1}} as KeyboardData}}));
    await expect(initKeychron('plain', channel, 0x3434)).resolves.toBeUndefined();
    expect(getState().data.plain.keychron).toBeUndefined();
    setState((s) => {
      const data = {...s.data};
      delete data.plain;
      return {data};
    });
  });
});
