import {afterEach, describe, expect, it} from 'vitest';
import {vialFirmwareOf, vialDemoSettings} from '@/emulator/vial-demo';
import type {VirtualTransport} from '@/emulator/virtual-keyboard';
import {decodeVialMacros} from '@/vial/macros';
import {closeSession, connectDemo, connectVialDemo, getCodec, getController, writeMacros} from './actions';
import {getState, setState} from './store';
import {getVialClient, lockVial, refreshVial, setVialCombo, setVialQmkSetting, setVialTapDance, startVialUnlock} from './vial';

const waitFor = async (check: () => boolean, timeoutMs = 4000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const openVialDemo = async () => {
  await connectVialDemo();
  const id = getState().selectedId!;
  await waitFor(() => getState().sessions[id]?.status === 'ready');
  const transport = getController(id)!.transport as VirtualTransport;
  return {id, keyboard: transport.keyboard, firmware: vialFirmwareOf(transport.keyboard)!};
};

const vial = (id: string) => getState().data[id]!.vial!;

afterEach(async () => {
  for (const id of Object.keys(getState().sessions)) await closeSession(id);
  setState({toasts: []});
});

describe('Vial connect flow', () => {
  it('loads the keymap from the definition the board carries', async () => {
    const {id} = await openVialDemo();
    const session = getState().sessions[id];
    const data = getState().data[id]!;
    expect(session).toMatchObject({protocol: 9, vendorId: 0x4b53, productId: 0x0040, status: 'ready'});
    expect(data.definitionSource).toBe('vial');
    expect(data.name).toBe('Klavye Stüdyo Vial 40');
    expect(data.matrix).toEqual({rows: 4, cols: 12});
    expect(data.layerCount).toBe(4);
    // Keycodes in the board's own numbering (QMK 0.19+ for Vial protocol 6).
    const codec = getCodec(id)!;
    expect(codec.format(data.keymap[0][0])).toBe('KC_TAB');
    expect(codec.format(data.keymap[0][12])).toBe('TD(0)');
    expect(codec.format(data.keymap[2][2 * 12 + 10])).toBe('CW_TOGG');
    expect(data.macros[1]).toEqual([{type: 'text', text: 'git pull'}, {type: 'delay', ms: 300}, {type: 'tap', keycode: 0x28}]);
    // The switch matrix stays hidden while locked.
    expect(data.matrixTesterSupported).toBe(false);
  });

  it('fills data.vial', async () => {
    const {id} = await openVialDemo();
    const v = vial(id);
    expect(v).toMatchObject({protocol: 6, uid: '4b535649414c3430', unlocked: false, unlockInProgress: false, definitionSize: 308});
    expect(v.unlockKeys).toEqual([
      {row: 1, col: 0},
      {row: 1, col: 11},
    ]);
    expect(v.counts).toEqual({tapDance: 8, combo: 8, keyOverride: 8, altRepeatKey: 4});
    expect(v.features.capsWord).toBe(true);
    expect(v.settings.values).toEqual(vialDemoSettings);
    expect(v.tapDances).toHaveLength(8);
    expect(v.tapDances[0]).toEqual({onTap: 0x29, onHold: 0x35, onDoubleTap: 0x39, onTapHold: 0, tappingTerm: 200});
    expect(v.combos.filter((c) => c.output)).toHaveLength(3);
    expect(v.keyOverrides[0].options).toBe(0x87);
    expect(v.error).toBeUndefined();
  });

  it('keeps the VIA demo a plain VIA board next to the Vial one', async () => {
    const {id: vialId} = await openVialDemo();
    await connectDemo();
    const viaId = getState().selectedId!;
    expect(viaId).not.toBe(vialId);
    await waitFor(() => getState().sessions[viaId]?.status === 'ready');
    expect(getState().data[viaId]!.vial).toBeUndefined();
    expect(getState().data[viaId]!.definitionSource).toBe('demo');
    expect(getVialClient(viaId)).toBeUndefined();
    // Opening the Vial demo again selects the existing one.
    await connectVialDemo();
    expect(getState().selectedId).toBe(vialId);
  });
});

describe('Vial state actions', () => {
  it('writes tap dances, combos and QMK settings', async () => {
    const {id, firmware} = await openVialDemo();
    const td = {onTap: 0x04, onHold: 0xe0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 180};
    expect(await setVialTapDance(id, 2, td)).toBe(true);
    expect(firmware.tapDances[2]).toEqual(td);
    expect(vial(id).tapDances[2]).toEqual(td);
    expect(await setVialCombo(id, 4, {keys: [0x1a, 0x08, 0, 0], output: 0x2a})).toBe(true);
    expect(firmware.combos[4].output).toBe(0x2a);
    expect(await setVialQmkSetting(id, 7, 175)).toBe(true);
    expect(firmware.settings.get(7)).toBe(175);
    expect(vial(id).settings.values[7]).toBe(175);
    // Ids the board does not report are refused without a write.
    expect(await setVialQmkSetting(id, 9, 1)).toBe(false);
    expect(await setVialTapDance(id, 99, td)).toBe(false);
  });

  it('refuses QK_BOOT while locked and shows what the board holds', async () => {
    const {id, firmware} = await openVialDemo();
    expect(await setVialTapDance(id, 0, {onTap: 0x7c00, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 200})).toBe(false);
    await waitFor(() => vial(id).tapDances[0].onTap === 0x29);
    expect(firmware.tapDances[0].onTap).toBe(0x29);
    expect(getState().toasts.some((t) => t.kind === 'error' && /kilidini/.test(t.text))).toBe(true);
  });

  it('unlocks, then allows macro writes and the matrix tester, and locks again', async () => {
    const {id, keyboard, firmware} = await openVialDemo();
    const before = keyboard.macroBytes;
    expect(await writeMacros([[{type: 'text', text: 'x'}]])).toBe(false);
    expect(keyboard.macroBytes).toEqual(before);

    // The demo firmware holds the keys itself; polls must be > 100 ms apart.
    const progress: number[] = [];
    const unsubscribe = (await import('./store')).useStudio.subscribe((s) => {
      const u = s.data[id]?.vial?.unlock;
      if (u) progress.push(u.counter);
    });
    expect(await startVialUnlock(id, {intervalMs: 110})).toBe(true);
    unsubscribe();
    expect(progress.at(-1)).toBe(0);
    expect(vial(id)).toMatchObject({unlocked: true, unlockInProgress: false, unlock: undefined});
    expect(getState().data[id]!.matrixTesterSupported).toBe(true);
    expect(firmware.unlocked).toBe(true);

    const macro = [{type: 'text' as const, text: 'merhaba'}, {type: 'delay' as const, ms: 500}];
    expect(await writeMacros([macro])).toBe(true);
    expect(decodeVialMacros(keyboard.macroBytes, 16, 6)[0]).toEqual(macro);

    expect(await lockVial(id)).toBe(true);
    expect(vial(id).unlocked).toBe(false);
    expect(getState().data[id]!.matrixTesterSupported).toBe(false);
    expect(firmware.forbidden).toEqual([]);
  }, 10_000);

  it('re-reads everything with refreshVial', async () => {
    const {id, firmware} = await openVialDemo();
    firmware.settings.set(2, 80);
    await refreshVial(id);
    expect(vial(id).settings.values[2]).toBe(80);
  });
});
