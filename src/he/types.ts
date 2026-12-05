/**
 * Shared shape of the magnetic (Hall effect) keyboard drivers for boards that
 * do not speak VIA (Wraith / WitMod, Geonworks Venom / SharpKB, Gateron /
 * WAKE). Everything at
 * this interface is in millimetres; each driver converts to its board's raw
 * units using the resolution the board reports.
 */

/** Platform behind a driver. */
export type HeVendor = 'wraith' | 'sharpkb' | 'gateron' | (string & {});

/** One switch on the board, in key units (1 = one 1u key), top-left origin. */
export type HeLayoutKey = {
  /** Opaque, driver-defined key id (Wraith: row * 22 + col, SharpKB: key_address − 1, Gateron: the key's default HID usage). */
  id: number;
  /** Electrical matrix position, when the platform has one worth showing. */
  matrix?: {row: number; col: number};
  label: string;
  x: number;
  y: number;
  w: number;
  h?: number;
};

export type HeRange = {min: number; max: number};

export type HeInfo = {
  vendor: HeVendor;
  /** Display name, e.g. "Wraith W75". */
  model: string;
  /** What the board calls itself: WitMod product code (W75HEARGB) or SharpKB product id (0x4100). */
  modelCode: string;
  firmware?: string;
  /** Millimetres per raw step (0.01 means raw 150 = 1.5 mm). */
  mmPerStep: number;
  /** Allowed actuation point, mm. */
  actuation: HeRange;
  /** Allowed Rapid Trigger press / release sensitivity, mm. */
  sensitivity: HeRange;
  /**
   * Fixed steps the board accepts, when it publishes a table instead of a
   * linear range (WitMod "travel table"); values snap to the nearest step.
   */
  actuationSteps?: number[];
  sensitivitySteps?: number[];
  /** Per-key dead zones, if the board has them: which ends exist and the largest value, mm. */
  deadband?: {top: boolean; bottom: boolean; max: number};
  /** Rapid Trigger can use different press and release distances. */
  separateSensitivity: boolean;
  /** Continuous Rapid Trigger (resets only at the very top) is available. */
  continuousRapidTrigger: boolean;
  /**
   * The board has one continuous Rapid Trigger switch for all keys (Gateron):
   * every key reports the same `rapidTrigger.continuous`, and changing it
   * needs `setKeys('all', …)` (or every key in the list).
   */
  continuousRapidTriggerGlobal?: boolean;
  /**
   * Onboard profiles, or null when the board keeps a single configuration.
   * `switchable` false means the current index can be read but only the board switches it.
   */
  profiles: {count: number; switchable: boolean} | null;
  keys: HeLayoutKey[];
};

export type HeRapidTrigger = {
  enabled: boolean;
  /** Distance back down that re-presses the key, mm. */
  press: number;
  /** Distance up that releases the key, mm. */
  release: number;
  continuous: boolean;
};

export type HeKeySettings = {
  actuation: number;
  rapidTrigger: HeRapidTrigger;
  /** Ignored travel at the top / bottom, mm. Only on boards that report `info.deadband`. */
  deadband?: {top: number; bottom: number};
};

export type HeKeyState = HeKeySettings & {key: number};

export type HeKeyPatch = {
  actuation?: number;
  rapidTrigger?: Partial<HeRapidTrigger>;
  deadband?: Partial<{top: number; bottom: number}>;
};

export type HeProfiles = {count: number; current: number; switchable: boolean};

export type HeDepthSample = {key: number; depth: number};

export interface HeDriver {
  /** Stable per-page id of the HID device. */
  readonly id: string;
  readonly vendor: HeVendor;
  readonly model: string;
  info(): Promise<HeInfo>;
  /** Current settings of every key in `info().keys`, in that order. */
  readKeys(): Promise<HeKeyState[]>;
  /** Applies the patch to the given keys; fields left out keep each key's own value. Saved on the board at once. */
  setKeys(keys: number[] | 'all', patch: HeKeyPatch): Promise<void>;
  /** Onboard profiles, or null when the board has none. */
  profiles(): Promise<HeProfiles | null>;
  selectProfile(index: number): Promise<void>;
  /** Reports key depth (mm) for the given keys until stopDepth(); the driver streams or polls as its board needs. */
  startDepth(keys: number[] | 'all', onDepth: (samples: HeDepthSample[]) => void): Promise<void>;
  stopDepth(): Promise<void>;
  close(): Promise<void>;
}

export type HeErrorCode = 'unsupported' | 'timeout' | 'rejected' | 'invalid' | 'forbidden' | 'closed' | 'unknown';

export class HeError extends Error {
  constructor(
    message: string,
    readonly code: HeErrorCode = 'unknown',
  ) {
    super(message);
    this.name = 'HeError';
  }
}

/** Raw steps → mm without float noise (0.1 + 0.2 style). */
export const toMm = (raw: number, mmPerStep: number) => Math.round(raw * mmPerStep * 10000) / 10000;

/** mm → nearest raw step. */
export const toRaw = (mm: number, mmPerStep: number) => Math.round(mm / mmPerStep);

/** Nearest entry of a sorted step table. */
export const snapToStep = (value: number, steps: readonly number[]) =>
  steps.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best), steps[0]);

/**
 * Checks a mm value against a range (half a step of slack for rounding) and
 * returns it clamped to the range.
 */
export const checkMm = (value: number, range: HeRange, mmPerStep: number, what: string): number => {
  const slack = mmPerStep / 2;
  if (!Number.isFinite(value) || value < range.min - slack || value > range.max + slack) {
    throw new HeError(`${what} geçersiz: ${value} mm (${range.min}–${range.max} mm arası olmalı).`, 'invalid');
  }
  return Math.min(range.max, Math.max(range.min, value));
};
