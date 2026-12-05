import {row, run} from '../layout';
import type {HeLayoutKey} from '../types';
import {keyPosition} from './protocol';

/**
 * Key positions of the supported Wraith boards. Ids are WitMod key indexes
 * (row * 22 + col) as listed in the vendor's per-product key files
 * (config/keys/W75HEARGB.json, AP61HEARGB.json); geometry is re-expressed
 * here as standard key units. The W75 rotary knob (index 15) is not a
 * magnetic switch and is left out.
 */

const withMatrix = (keys: HeLayoutKey[]) => keys.map((k) => ({...k, matrix: keyPosition(k.id)}));

const W75: HeLayoutKey[] = withMatrix([
  ...row(0, [[0, 'Esc'], 0.25, ...run(2, 'F1 F2 F3 F4'), 0.25, ...run(6, 'F5 F6 F7 F8'), 0.25, ...run(10, 'F9 F10 F11 F12'), 0.25, [14, 'Del']]),
  ...row(1.25, [...run(22, '` 1 2 3 4 5 6 7 8 9 0 - ='), [36, 'Backspace', 2], 0.25, [37, 'Home']]),
  ...row(2.25, [[44, 'Tab', 1.5], ...run(45, 'Q W E R T Y U I O P [ ]'), [58, '\\', 1.5], 0.25, [59, 'PgUp']]),
  ...row(3.25, [[66, 'Caps', 1.75], ...run(68, "A S D F G H J K L ; '"), [80, 'Enter', 2.25], 0.25, [81, 'PgDn']]),
  ...row(4.25, [[88, 'Shift', 2.25], ...run(90, 'Z X C V B N M , . /'), [101, 'Shift', 1.75]]),
  ...row(4.5, [[102, '↑']], 14.25),
  ...row(5.25, [[110, 'Ctrl', 1.25], [111, 'Win', 1.25], [112, 'Alt', 1.25], [116, 'Space', 6.25], [120, 'Alt'], [121, 'Fn'], [122, 'Ctrl']]),
  ...row(5.5, [[123, '←'], [124, '↓'], [125, '→']], 13.25),
]);

const W60: HeLayoutKey[] = withMatrix([
  ...row(0, [[22, 'Esc'], ...run(23, '1 2 3 4 5 6 7 8 9 0 - ='), [36, 'Backspace', 2]]),
  ...row(1, [[44, 'Tab', 1.5], ...run(45, 'Q W E R T Y U I O P [ ]'), [58, '\\', 1.5]]),
  ...row(2, [[66, 'Caps', 1.75], ...run(68, "A S D F G H J K L ; '"), [80, 'Enter', 2.25]]),
  ...row(3, [[88, 'Shift', 2.25], ...run(90, 'Z X C V B N M , . /'), [100, 'Shift', 2.75]]),
  ...row(4, [[110, 'Ctrl', 1.25], [111, 'Win', 1.25], [112, 'Alt', 1.25], [116, 'Space', 6.25], [119, 'Alt', 1.25], [120, 'Menu', 1.25], [121, 'Ctrl', 1.25], [122, 'Fn', 1.25]]),
]);

export type WraithModel = {name: string; keys: HeLayoutKey[]};

/** By the product field of the 0x0d model string. */
export const WRAITH_MODELS: Record<string, WraithModel> = {
  W75HEARGB: {name: 'Wraith W75', keys: W75},
  AP61HEARGB: {name: 'Wraith W60', keys: W60},
};
