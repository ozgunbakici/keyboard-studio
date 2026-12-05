/**
 * WitMod ("W669") web-driver protocol as used by Wraith W75 V2 / W60 (and
 * AULA, Machenike, … on the same OEM platform). Pure encoders and decoders.
 *
 * Re-implemented from a reading of the vendor page (wraith.software, segment
 * 9 of the decoded app; see src/he/README.md for line references) and checked
 * against AulaControl (github.com/sgtflixy/AulaControl, Apache-2.0), whose
 * captures come from a real AULA WIN60HE on the same platform. No vendor code
 * is copied.
 *
 * Frames are 63-byte output reports with report id 1; replies come as input
 * report 1. Offsets below are payload offsets (report id stripped).
 */

export const WITMOD_REPORT_ID = 1;
export const WITMOD_REPORT_SIZE = 63;
export const WITMOD_USAGE_PAGE = 0xff1b;
export const WITMOD_USAGE = 0x91;
export const WRAITH_VENDOR_ID = 0x2e3c;

export const WmCommand = {
  Info: 0x01,
  Strings: 0x0d,
  System: 0x14,
  Trigger: 0x21,
  Deadband: 0x26,
} as const;

/** `21 00 00 00 18 [sub]` (or `21 00 00 00 00 [sub]` for profiles). */
export const TriggerSub = {
  WriteAck: 0x00,
  Depth: 0x01,
  TestStart: 0x02,
  TestStop: 0x03,
  ReadTravel: 0x04,
  ReadKey: 0x05,
  ResetAll: 0x06,
  ProfileGet: 0x11,
  ProfileSet: 0x12,
} as const;

/** Trigger mode byte: fixed actuation, Rapid Trigger, Rapid Trigger with separate press/release. */
export const TriggerMode = {Off: 0, Rapid: 12, RapidSplit: 13} as const;

export const isRapidMode = (mode: number) => mode === TriggerMode.Rapid || mode === TriggerMode.RapidSplit;

/** Keys are addressed as index = row * 22 + col; bit masks are 22 bytes, byte = col, bit = row. */
export const KEY_COLS = 22;
/** Vendor buffers hold 132 keys (6 rows); the deadband buffer is 2 bytes per key. */
export const KEY_SLOTS = 132;
export const DEADBAND_BYTES = KEY_SLOTS * 2;
export const DEADBAND_CHUNK = 58;
export const DEADBAND_PAGES = Math.ceil(DEADBAND_BYTES / DEADBAND_CHUNK);

/** Onboard profiles are numbered 1–4 on the wire (the page's hidden radio 0 is the browser-stored default). */
export const WITMOD_PROFILE_COUNT = 4;

export const keyPosition = (index: number) => ({row: Math.floor(index / KEY_COLS), col: index % KEY_COLS});

const pad = (bytes: number[]) => {
  const out = new Array(WITMOD_REPORT_SIZE).fill(0);
  bytes.forEach((b, i) => (out[i] = b & 0xff));
  return out;
};

const checkIndex = (index: number) => {
  if (!Number.isInteger(index) || index < 0 || index >= KEY_SLOTS) throw new RangeError(`WitMod key index out of range: ${index}`);
};

// ---------------------------------------------------------------------------
// Deny-list

/**
 * Reason a request must never be sent, or null. Every report the Wraith
 * driver sends goes through this (see HeChannel).
 */
export const witmodForbidden = (request: ArrayLike<number>): string | null => {
  const cmd = request[0];
  // 0x14 is the system group: `14 00 00 00 01 01` factory reset, `14 03 .. 01 m` gamepad mode,
  // performance flags and sleep timers. The driver needs none of it.
  if (cmd === WmCommand.System) {
    if (request[1] === 0x03) return 'gamepad modu';
    if (request[5] === 0x01) return 'fabrika ayarları';
    return 'sistem ayarları';
  }
  if (cmd === WmCommand.Trigger && request[4] === 0x18) {
    const sub = request[5];
    if (sub === TriggerSub.ResetAll) return 'basış ayarlarını sıfırlama';
    if (sub === 0x07 || sub === 0x08 || sub === 0x0f || sub === 0x10) return 'kalibrasyon';
  }
  // Allow-list on top: only the frames this driver builds may leave.
  const ok =
    cmd === WmCommand.Info ||
    cmd === WmCommand.Strings ||
    (cmd === WmCommand.Deadband && (request[1] === 0x00 || request[1] === 0x01)) ||
    (cmd === WmCommand.Trigger &&
      ((request[4] === 0x18 && [TriggerMode.Off, TriggerMode.Rapid, TriggerMode.RapidSplit, TriggerSub.TestStart, TriggerSub.TestStop, TriggerSub.ReadTravel, TriggerSub.ReadKey].includes(request[5] as 0)) ||
        (request[4] === 0x00 && (request[5] === TriggerSub.ProfileGet || request[5] === TriggerSub.ProfileSet))));
  return ok ? null : 'tanınmayan komut';
};

// ---------------------------------------------------------------------------
// Info (0x01) and model string (0x0d)

export type WitmodFlags = {
  /** Reply [17] bit 4. */
  deadband: boolean;
  /** Reply [18] bit 0: raw unit is code / 1000 mm instead of / 100. */
  highPrecision: boolean;
  /** Reply [18] bit 7 ("travel precision"): when clear the page tries to read a step table from 0x21/0x04. */
  noTravelTable: boolean;
  /** Reply [18] bit 2. */
  gamepad: boolean;
};

export const NO_FLAGS: WitmodFlags = {deadband: false, highPrecision: false, noTravelTable: false, gamepad: false};

export const encodeInfo = () => pad([WmCommand.Info]);

export const isInfoReply = (r: Uint8Array) => r[0] === WmCommand.Info;

/** Capability bytes sit at [5 + 12] and [5 + 13]. AulaControl's WIN60HE answers `… [17]=7f [18]=00`. */
export const decodeInfo = (r: ArrayLike<number>): {connection: number; flags: WitmodFlags} => ({
  connection: r[1],
  flags: {deadband: (r[17] & 0x10) !== 0, highPrecision: (r[18] & 0x01) !== 0, noTravelTable: (r[18] & 0x80) !== 0, gamepad: (r[18] & 0x04) !== 0},
});

export const encodeStrings = () => pad([WmCommand.Strings]);

export const isStringReply = (r: Uint8Array) => r[0] === WmCommand.Strings;

/**
 * `0d 00 00 [idx] [len] ascii…`. idx 0 is the model string, idx 1 the build
 * date; one request yields both packets. The text is read up to the first NUL
 * (the vendor page slices [5, len) and strips control characters).
 */
export const decodeString = (r: ArrayLike<number>): {index: number; text: string} => {
  let text = '';
  for (let i = 5; i < r.length && r[i] !== 0; i++) text += String.fromCharCode(r[i]);
  return {index: r[3], text: text.replace(/[\x00-\x1f\x7f]/g, '').trim()};
};

export type WitmodModel = {platform: string; product: string; version?: string; raw: string};

/** `W669,34,KB,ML,AP61HEARGB,V3.22.19` → product field 4, version field 5 ("V" dropped, "_" → "."). */
export const parseModelString = (text: string): WitmodModel | null => {
  const fields = text.split(',');
  if (fields.length < 5 || !fields[4]) return null;
  const version = fields[5]?.replace(/V/g, '').replace(/_/g, '.').trim();
  return {platform: fields[0], product: fields[4].trim(), version: version || undefined, raw: text};
};

// ---------------------------------------------------------------------------
// Travel range (0x21 / 0x04)

const trigger = (sub: number, ...args: number[]) => pad([WmCommand.Trigger, 0, 0, 0, 0x18, sub, ...args]);

export const encodeReadTravel = () => trigger(TriggerSub.ReadTravel);

export const isTravelReply = (r: Uint8Array) => r[0] === WmCommand.Trigger && r[5] === TriggerSub.ReadTravel;

export type WitmodTravel = {
  /** mm per raw step. */
  unit: number;
  maxRaw: number;
  minRaw: number;
  /** Allowed actuation / sensitivity steps when the board sends a table. */
  actuationSteps?: number[];
  sensitivitySteps?: number[];
};

const increasing = (values: number[]) => !values.length || (values[0] > 0 && values.every((v, i) => i === 0 || v > values[i - 1]) && values[values.length - 1] <= 0x1000);

/** [8] = n, [9 .. 9+n) actuation steps, [9+n] = m, then m sensitivity steps; valid only if n is 2–40 and both lists increase. */
const parseTravelTable = (r: ArrayLike<number>) => {
  const n = r[8];
  if (!n || n < 2 || n > 40) return null;
  const first = Array.from({length: n}, (_, i) => r[9 + i]);
  const m = r[9 + n];
  const second = m > 0 && m <= 40 ? Array.from({length: m}, (_, i) => r[10 + n + i]) : [];
  return increasing(first) && increasing(second) ? {first, second} : null;
};

/**
 * `21 .. 04 [6]=maxLo [7]=unitCode [8]=n [9]=maxHi [10]=min`, unit = (code || 10) / 100 mm
 * (/1000 with the high-precision flag). WIN60HE: `21 00 00 00 06 04 54 01 01 01 08` = 0.01 mm,
 * max 340 (3.40 mm), min 8. A zero min falls back like the page does, then to 1.
 */
export const decodeTravel = (r: ArrayLike<number>, flags: WitmodFlags = NO_FLAGS): WitmodTravel => {
  const code = r[7] || 10;
  const table = flags.noTravelTable ? null : parseTravelTable(r);
  if (table) {
    const unit = code / 100;
    return {unit, maxRaw: table.first[table.first.length - 1], minRaw: table.first[0], actuationSteps: table.first, sensitivitySteps: table.second.length ? table.second : undefined};
  }
  const unit = code / (flags.highPrecision ? 1000 : 100);
  let minRaw = r[10];
  if (minRaw === 0 && unit === 0.04) minRaw = 3;
  if (minRaw === 0 && (unit === 0.1 || unit === 0.08)) minRaw = 1;
  return {unit, maxRaw: (r[9] << 8) | r[6], minRaw: Math.max(1, minRaw)};
};

// ---------------------------------------------------------------------------
// Per-key read (0x21 / 0x05) and write (0x21 / mode + bit mask)

export type WitmodKeyRaw = {mode: number; travel: number; travel2: number; press: number; release: number};

export const encodeReadKey = (index: number) => {
  checkIndex(index);
  const {row, col} = keyPosition(index);
  return trigger(TriggerSub.ReadKey, row, col);
};

/**
 * Reply `21 00 00 00 0c 05 [mode] [t] [t2] [p] [r] [tHi] [t2Hi] [pHi] [rHi] .. [15]=row [16]=col`.
 * The page does not look at [15..16]; AulaControl's capture shows the position echoed there,
 * so a reply naming another key is rejected (a zero position is accepted).
 */
export const isKeyReply = (index: number) => {
  const {row, col} = keyPosition(index);
  return (r: Uint8Array) => r[0] === WmCommand.Trigger && r[5] === TriggerSub.ReadKey && ((r[15] === row && r[16] === col) || (r[15] === 0 && r[16] === 0));
};

export const decodeKey = (r: ArrayLike<number>): WitmodKeyRaw => ({
  mode: r[6],
  travel: (r[11] << 8) | r[7],
  travel2: (r[12] << 8) | r[8],
  press: (r[13] << 8) | r[9],
  release: (r[14] << 8) | r[10],
});

/** 22 bytes: byte `index % 22`, bit `floor(index / 22)`. */
export const keyMask = (indices: Iterable<number>): number[] => {
  const mask = new Array(KEY_COLS).fill(0);
  for (const index of indices) {
    checkIndex(index);
    const {row, col} = keyPosition(index);
    mask[col] |= 1 << row;
  }
  return mask;
};

export const maskKeys = (mask: ArrayLike<number>): number[] => {
  const keys: number[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < KEY_COLS; col++) if (mask[col] & (1 << row)) keys.push(row * KEY_COLS + col);
  }
  return keys.sort((a, b) => a - b);
};

/**
 * `21 00 00 00 18 [mode] [mask ×22] [t] [t] [p] [r] [tHi] [tHi] [pHi] [rHi]` (offsets 5, 6–27, 28–35).
 * The page writes the actuation into both travel slots; so do we.
 * AulaControl confirmed this frame on hardware (key A, mode 12 → `… 18 0c 00 00 08 … 1a 1a 18 18`).
 */
export const encodeWriteKeys = (indices: Iterable<number>, value: Omit<WitmodKeyRaw, 'travel2'>) => {
  for (const v of [value.travel, value.press, value.release]) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new RangeError(`WitMod raw value out of range: ${v}`);
  }
  const {mode, travel: t, press: p, release: r} = value;
  return pad([WmCommand.Trigger, 0, 0, 0, 0x18, mode, ...keyMask(indices), t, t, p, r, t >> 8, t >> 8, p >> 8, r >> 8]);
};

export const decodeWriteKeys = (request: ArrayLike<number>) => ({
  mode: request[5],
  keys: maskKeys(Array.prototype.slice.call(request, 6, 28) as number[]),
  travel: (request[32] << 8) | request[28],
  travel2: (request[33] << 8) | request[29],
  press: (request[34] << 8) | request[30],
  release: (request[35] << 8) | request[31],
});

/** Writes are answered `21 00 00 00 01 00` (AulaControl capture); the vendor page never waits for it. */
export const isWriteAck = (r: Uint8Array) => r[0] === WmCommand.Trigger && r[4] === 0x01 && r[5] === TriggerSub.WriteAck;

// ---------------------------------------------------------------------------
// Live depth ("trigger test")

export const encodeDepthStart = (indices: Iterable<number>) => trigger(TriggerSub.TestStart, ...keyMask(indices));
export const encodeDepthStop = () => trigger(TriggerSub.TestStop);

/**
 * While the test is on, the board sends `21 00 00 00 [kind] 01 [row] [col] [lo] [hi] …` per key movement.
 * Kind 5 carries the depth; kind 3 (longer, seen at press/release in AulaControl's capture) also has the depth in [8..9].
 */
export const decodeDepth = (r: Uint8Array): {index: number; raw: number; kind: number} | null => {
  if (r[0] !== WmCommand.Trigger || r[5] !== TriggerSub.Depth) return null;
  return {index: r[6] * KEY_COLS + r[7], raw: (r[9] << 8) | r[8], kind: r[4]};
};

// ---------------------------------------------------------------------------
// Onboard profiles

export const encodeProfileGet = () => pad([WmCommand.Trigger, 0, 0, 0, 0, TriggerSub.ProfileGet]);
export const encodeProfileSet = (wireIndex: number) => {
  if (!Number.isInteger(wireIndex) || wireIndex < 1 || wireIndex > WITMOD_PROFILE_COUNT) throw new RangeError(`WitMod profile out of range: ${wireIndex}`);
  return pad([WmCommand.Trigger, 0, 0, 0, 0, TriggerSub.ProfileSet, wireIndex]);
};

/** `21 .. 11 [idx]`. Boards without onboard profiles do not answer (WIN60HE capture). */
export const isProfileReply = (r: Uint8Array) => r[0] === WmCommand.Trigger && r[5] === TriggerSub.ProfileGet;
export const decodeProfile = (r: ArrayLike<number>) => r[6];

// ---------------------------------------------------------------------------
// Dead band (0x26): 264-byte buffer, [2 * index] = top, [2 * index + 1] = bottom (raw units)

/** The page calls this both readDeadBand and resetDeadBand; it reads on every connect, so it is a read. */
export const encodeDeadbandRead = () => pad([WmCommand.Deadband, 0x00]);

/** Pages `26 00 [pgHi] [pgLo] [len] data…`, 58 bytes (29 keys) each, five pages (last 32 bytes). */
export const isDeadbandPage = (r: Uint8Array) => r[0] === WmCommand.Deadband && r[1] === 0x00;

export const decodeDeadbandPage = (r: ArrayLike<number>) => {
  const page = (r[2] << 8) | r[3];
  const len = Math.min(r[4], DEADBAND_CHUNK);
  return {page, bytes: Array.prototype.slice.call(r, 5, 5 + len) as number[]};
};

export const assembleDeadband = (pages: ArrayLike<number>[]): Uint8Array => {
  const buffer = new Uint8Array(DEADBAND_BYTES);
  for (const r of pages) {
    const {page, bytes} = decodeDeadbandPage(r);
    if (page < DEADBAND_PAGES) buffer.set(bytes.slice(0, DEADBAND_BYTES - page * DEADBAND_CHUNK), page * DEADBAND_CHUNK);
  }
  return buffer;
};

/** `26 01 [chHi] [chLo] [len] data…`, the whole buffer in 58-byte chunks (the page always sends all of it). */
export const encodeDeadbandWrite = (buffer: Uint8Array): number[][] => {
  if (buffer.length !== DEADBAND_BYTES) throw new RangeError(`Deadband buffer must be ${DEADBAND_BYTES} bytes`);
  const reports: number[][] = [];
  for (let chunk = 0; chunk < DEADBAND_PAGES; chunk++) {
    const data = Array.from(buffer.subarray(chunk * DEADBAND_CHUNK, (chunk + 1) * DEADBAND_CHUNK));
    reports.push(pad([WmCommand.Deadband, 0x01, chunk >> 8, chunk & 0xff, data.length, ...data]));
  }
  return reports;
};
