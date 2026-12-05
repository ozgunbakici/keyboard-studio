import type {HeLayoutKey} from './types';

/** A key `[id, label, width]` or, as a bare number, an empty gap of that many units. */
export type RowItem = [id: number, label: string, w?: number] | number;

/** Lays out one row from left to right starting at `x`. */
export const row = (y: number, items: RowItem[], x = 0): HeLayoutKey[] => {
  const keys: HeLayoutKey[] = [];
  for (const item of items) {
    if (typeof item === 'number') {
      x += item;
      continue;
    }
    const [id, label, w = 1] = item;
    keys.push({id, label, x, y, w});
    x += w;
  }
  return keys;
};

/** Plain letter / symbol keys of width 1 with consecutive ids. */
export const run = (firstId: number, labels: string): RowItem[] => labels.split(' ').map((label, i) => [firstId + i, label]);
