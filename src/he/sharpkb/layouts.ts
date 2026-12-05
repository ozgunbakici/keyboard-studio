import {row, type RowItem} from '../layout';
import type {HeLayoutKey} from '../types';

/**
 * Key positions of the supported SharpKB boards. Ids are key addresses − 1
 * (the order of `key_address` in the vendor's /skb/layout/<pid>.json matches
 * the layout's keys); geometry follows the same file. The files carry no
 * legends: labels below are by position, and the bottom-right modifiers are
 * guesses (the keymap decides what they do).
 */

const ids = (list: number[], labels: string): RowItem[] => labels.split(' ').map((label, i) => [list[i], label]);

const ROW0 = ids([9, 10, 12, 17, 18, 20, 22, 33, 34, 36, 38, 41, 42], 'Esc 1 2 3 4 5 6 7 8 9 0 - =');
const ROW1 = ids([11, 14, 16, 19, 21, 23, 32, 35, 37, 39, 40, 43], 'Q W E R T Y U I O P [ ]');
const ROW2 = ids([13, 15, 24, 25, 26, 28, 57, 58, 60, 62, 63], "A S D F G H J K L ; '");
const ROW3 = ids([5, 6, 4, 27, 29, 30, 56, 59, 49, 50], 'Z X C V B N M , . /');

const VENOM_6U: HeLayoutKey[] = [
  ...row(0, [...ROW0, [46, 'Backspace', 2]]),
  ...row(1, [[8, 'Tab', 1.5], ...ROW1, [45, '\\', 1.5]]),
  ...row(2, [[2, 'Caps', 1.75], ...ROW2, [61, 'Enter', 2.25]]),
  ...row(3, [[1, 'Shift', 2.25], ...ROW3, [54, 'Shift', 2.75]]),
  ...row(4, [[0, 'Ctrl', 1.25], [3, 'Win', 1.25], [7, 'Alt', 1.25], [31, 'Space', 6.25], [48, 'Alt', 1.25], [51, 'Fn', 1.25], [53, 'Menu', 1.25], [55, 'Ctrl', 1.25]]),
];

/**
 * The 7U file also lists two extra keys right of the 2u Backspace (matrix
 * 0,14 and 0,15, addresses 45 and 48) at x 15 and 16, outside the 15u board;
 * they are kept where the file puts them (probably split-Backspace positions).
 */
const VENOM_7U: HeLayoutKey[] = [
  ...row(0, [...ROW0, [46, 'Backspace', 2], [44, ''], [47, '']]),
  ...row(1, [[8, 'Tab', 1.5], ...ROW1, [45, '\\', 1.5]]),
  ...row(2, [[2, 'Caps', 1.75], ...ROW2, [61, 'Enter', 2.25]]),
  ...row(3, [[1, 'Shift', 2.25], ...ROW3, [54, 'Shift', 1.75], [55, 'Fn']]),
  ...row(4, [[0, 'Ctrl', 1.5], [3, 'Win'], [7, 'Alt', 1.5], [31, 'Space', 7], [48, 'Alt', 1.5], [51, 'Win'], [53, 'Ctrl', 1.5]]),
];

export type SharpKbModel = {name: string; keys: HeLayoutKey[]};

/** By USB product id. */
export const SHARPKB_MODELS: Record<number, SharpKbModel> = {
  0x4100: {name: 'Geonworks Venom 60 HE', keys: VENOM_6U},
  0x4102: {name: 'Geonworks Venom 60 HE (7U)', keys: VENOM_7U},
};
