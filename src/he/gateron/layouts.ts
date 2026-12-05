import {row, type RowItem} from '../layout';
import type {HeLayoutKey} from '../types';

/**
 * GT60 Pro key positions. Gateron keys are addressed by their default HID
 * usage, which the board reports in its 6 × 21 matrix (`5C 03 2B …`); the
 * page draws them over a product photo, so the geometry below is a plain
 * ANSI 60 % re-expressed in key units. Which keys exist and where they sit in
 * the matrix always comes from the board: a key the matrix lacks is left
 * out, one this table lacks goes to an extra row underneath.
 */

const hid = (list: number[], labels: string): RowItem[] => labels.split(' ').map((label, i) => [list[i], label]);

/** HID usages of the ANSI rows. */
const NUM = [0x29, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x2d, 0x2e];
const TOP = [0x14, 0x1a, 0x08, 0x15, 0x17, 0x1c, 0x18, 0x0c, 0x12, 0x13, 0x2f, 0x30];
const HOME = [0x04, 0x16, 0x07, 0x09, 0x0a, 0x0b, 0x0d, 0x0e, 0x0f, 0x33, 0x34];
const BOTTOM = [0x1d, 0x1b, 0x06, 0x19, 0x05, 0x11, 0x10, 0x36, 0x37, 0x38];

/** Fn is usage 0x01 in the page's key table. */
export const FN = 0x01;
const MENU = 0x65;
const RWIN = 0xe7;

export const GT60_PRO_LAYOUT: HeLayoutKey[] = [
  ...row(0, [...hid(NUM, 'Esc 1 2 3 4 5 6 7 8 9 0 - ='), [0x2a, 'Backspace', 2]]),
  ...row(1, [[0x2b, 'Tab', 1.5], ...hid(TOP, 'Q W E R T Y U I O P [ ]'), [0x31, '\\', 1.5]]),
  ...row(2, [[0x39, 'Caps', 1.75], ...hid(HOME, "A S D F G H J K L ; '"), [0x28, 'Enter', 2.25]]),
  ...row(3, [[0xe1, 'Shift', 2.25], ...hid(BOTTOM, 'Z X C V B N M , . /'), [0xe5, 'Shift', 2.75]]),
  ...row(4, [[0xe0, 'Ctrl', 1.25], [0xe3, 'Win', 1.25], [0xe2, 'Alt', 1.25], [0x2c, 'Space', 6.25], [0xe6, 'Alt', 1.25], [FN, 'Fn', 1.25], [MENU, 'Menu', 1.25], [0xe4, 'Ctrl', 1.25]]),
];

/** A usage that may take another's place when that one is missing (right Win instead of Menu). */
const STAND_INS: Record<number, number> = {[RWIN]: MENU};

/** Labels for keys outside the table (extra row). */
const EXTRA_LABELS: Record<number, string> = {
  [RWIN]: 'Win',
  0x02: 'Fn2',
  0x03: 'Fn3',
  0x4c: 'Del',
  0x49: 'Ins',
  0x4a: 'Home',
  0x4d: 'End',
  0x4b: 'PgUp',
  0x4e: 'PgDn',
  0x52: '↑',
  0x51: '↓',
  0x50: '←',
  0x4f: '→',
  0x35: '`',
  0xf0: 'Space',
  0xf1: 'Space',
};

export const hidLabel = (usage: number) =>
  EXTRA_LABELS[usage] ?? GT60_PRO_LAYOUT.find((k) => k.id === usage)?.label ?? `0x${usage.toString(16).padStart(2, '0')}`;

/**
 * Keys of the board from its matrix (rows of HID usages, 0 = empty), in the
 * table's order, each with its matrix position. A usage seen twice keeps its
 * first position: both cells answer to the same id on the wire.
 */
export const buildLayout = (matrix: number[][]): HeLayoutKey[] => {
  const cells = new Map<number, {row: number; col: number}>();
  matrix.forEach((cols, r) => cols.forEach((usage, c) => usage && !cells.has(usage) && cells.set(usage, {row: r, col: c})));
  const placed = new Set<number>();
  const keys: HeLayoutKey[] = [];
  for (const slot of GT60_PRO_LAYOUT) {
    const usage = cells.has(slot.id) ? slot.id : Object.entries(STAND_INS).map(([alt, main]) => (main === slot.id && cells.has(+alt) ? +alt : 0)).find(Boolean);
    if (!usage) continue;
    keys.push({...slot, id: usage, label: usage === slot.id ? slot.label : hidLabel(usage), matrix: cells.get(usage)});
    placed.add(usage);
  }
  let x = 0;
  for (const [usage, position] of cells) {
    if (placed.has(usage)) continue;
    keys.push({id: usage, label: hidLabel(usage), x, y: 5.25, w: 1, matrix: position});
    x += 1;
  }
  return keys;
};
