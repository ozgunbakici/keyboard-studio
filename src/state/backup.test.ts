import {describe, expect, it} from 'vitest';
import {KeycodeCodec} from '@/keycodes/codec';
import {encodeVialMacros} from '@/vial/macros';
import {encodeMacros, type Macro} from '@/via/macro-bytes';
import {createBackup, planRestore, type SnapshotInput} from './backup';

const macros: Macro[] = [[{type: 'text', text: 'git pull'}, {type: 'delay', ms: 300}, {type: 'tap', keycode: 0x28}], [{type: 'text', text: 'ad@gmail.com'}], []];

const input = (macroBytes: number[], vialProtocol?: number): SnapshotInput => ({
  name: 'Test',
  vendorId: 1,
  productId: 2,
  vendorProductId: 0x10002,
  protocol: vialProtocol === undefined ? 12 : 9,
  vialProtocol,
  matrix: {rows: 1, cols: 2},
  keymap: [[4, 5]],
  encoders: [],
  macroCount: 3,
  macroBufferSize: 128,
  macroBytes,
  menuValues: {},
  menuCommands: {},
});

describe('backup macros', () => {
  const codec = KeycodeCodec.forProtocol(13);

  it('decodes Vial macro bytes as Vial and survives a restore plan', () => {
    const backup = createBackup(input(encodeVialMacros(macros, 6), 6), codec);
    expect(backup.vialProtocol).toBe(6);
    expect(backup.macros?.expressions[0]).toContain('git pull');
    const plan = planRestore(backup, codec, {layerCount: 1, rows: 1, cols: 2, protocol: 12, macroCount: 3});
    expect(plan.warnings).toEqual([]);
    expect(plan.macros?.[0].some((a) => a.type === 'delay' && a.ms === 300)).toBe(true);
    expect(plan.macros?.[1]).toEqual([{type: 'text', text: 'ad@gmail.com'}]);
  });

  it('keeps reading VIA backups (no vialProtocol) as VIA macros', () => {
    const backup = createBackup(input(encodeMacros(macros, 12)), codec);
    expect(backup.vialProtocol).toBeUndefined();
    const plan = planRestore(backup, codec, {layerCount: 1, rows: 1, cols: 2, protocol: 12, macroCount: 3});
    expect(plan.macros?.[1]).toEqual([{type: 'text', text: 'ad@gmail.com'}]);
    expect(plan.macros?.[0].some((a) => a.type === 'delay' && a.ms === 300)).toBe(true);
  });
});
