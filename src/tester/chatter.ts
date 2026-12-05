// Switch chatter detection.
//
// Rule: a chatter is a key going down again `threshold` ms or less after its previous release
// (release -> press gap). A healthy switch cannot be released and pressed again that fast on purpose:
// real double taps are usually > 80 ms apart, so the default threshold is 50 ms and adjustable from 10 to 150 ms.
// OS key-repeat (`repeat: true`) and a down event for a key that is still held are ignored.
// Keys are tracked independently by id, so two different keys never interfere.

export const CHATTER_MIN_MS = 10;
export const CHATTER_MAX_MS = 150;
export const CHATTER_DEFAULT_MS = 50;
const MAX_GAPS = 500;

export type KeyChatter = {
  id: string;
  presses: number;
  held: boolean;
  lastUp: number | null;
  // Every release -> press gap seen so far (ms), capped; the threshold is applied when reading.
  gaps: number[];
};

export type ChatterState = Map<string, KeyChatter>;

export type ChatterEvent = {id: string; type: 'down' | 'up'; time: number; repeat?: boolean};

export type ChatterStat = {id: string; presses: number; chatters: number; shortestGap: number | null};

export const createChatterState = (): ChatterState => new Map();

export const clampThreshold = (ms: number) => Math.min(CHATTER_MAX_MS, Math.max(CHATTER_MIN_MS, Math.round(ms)));

// Returns a new state; the input is not mutated.
export const feedChatter = (state: ChatterState, event: ChatterEvent): ChatterState => {
  if (event.repeat) return state;
  const prev = state.get(event.id) ?? {id: event.id, presses: 0, held: false, lastUp: null, gaps: []};
  let next: KeyChatter;
  if (event.type === 'down') {
    if (prev.held) return state;
    const gap = prev.lastUp === null ? null : Math.max(0, event.time - prev.lastUp);
    next = {...prev, held: true, presses: prev.presses + 1, gaps: gap === null ? prev.gaps : [...prev.gaps, gap].slice(-MAX_GAPS)};
  } else {
    if (!prev.held) return state;
    next = {...prev, held: false, lastUp: event.time};
  }
  const copy = new Map(state);
  copy.set(event.id, next);
  return copy;
};

export const chatterStats = (state: ChatterState, threshold: number): ChatterStat[] =>
  [...state.values()].map((k) => ({
    id: k.id,
    presses: k.presses,
    chatters: k.gaps.filter((g) => g <= threshold).length,
    shortestGap: k.gaps.length ? Math.min(...k.gaps) : null,
  }));

// Suspicious keys first: most chatters, then shortest gap.
export const suspiciousKeys = (state: ChatterState, threshold: number): ChatterStat[] =>
  chatterStats(state, threshold)
    .filter((s) => s.chatters > 0)
    .sort((a, b) => b.chatters - a.chatters || (a.shortestGap ?? Infinity) - (b.shortestGap ?? Infinity));
