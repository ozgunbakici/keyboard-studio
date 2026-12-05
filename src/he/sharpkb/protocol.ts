/**
 * SharpKB web-configurator protocol (venom.how) used by the Geonworks Venom
 * 60 HE. Pure encoders and decoders, re-implemented from a reading of the
 * vendor page (see src/he/README.md for line references); no vendor code is
 * copied.
 *
 * 64-byte output reports without a report id (`sendReport(0, …)`); every
 * reply starts with the command byte, or 0xFF as a generic ack. Per-key
 * tables hold 128 u16 entries indexed by key address (layout key_address − 1),
 * read and bulk-written in 8 chunks of 16 little-endian values. The "set
 * selected keys" commands carry the value big-endian.
 */

export const SHARPKB_VENDOR_ID = 0x534b;
export const SHARPKB_USAGE_PAGE = 0xff53;
export const SHARPKB_USAGE = 0x61;
/** The bootloader collection. Never opened. */
export const SHARPKB_BOOT_USAGE = 0x62;
/** Product ids the page only lists for bootloader-mode devices. */
export const SHARPKB_BOOT_PIDS = [0x1000, 0x1100];
export const SHARPKB_REPORT_ID = 0;
export const SHARPKB_REPORT_SIZE = 64;

export const SkbCommand = {
  Info: 0x02,
  FirmwareNumber: 0xe3,
  ProfileGet: 0x40,
  ProfileSet: 0x50,
  PressedMap: 0xd1,
  Depth: 0xd3,
  Ack: 0xff,
} as const;

/** Per-key tables (read / bulk write); the matching "set selected keys" command is table + 0x10. */
export const SkbTable = {
  Actuation: 0x90,
  Release: 0x91,
  Press: 0x92,
  RtMode: 0x93,
  Deadzone: 0x94,
  Actuation2: 0x97,
  /** Per-key "global" flag (u8 in the low byte); the page sets it to 1 on every key before an all-keys write. */
  GlobalFlag: 0x9a,
} as const;

export type SkbTableId = (typeof SkbTable)[keyof typeof SkbTable];

export const setCommand = (table: SkbTableId) => table + 0x10;

/** 0 off, 1 Rapid Trigger, 2 continuous Rapid Trigger. */
export const RtMode = {Off: 0, On: 1, Continuous: 2} as const;

export const TABLE_SIZE = 128;
export const CHUNK_VALUES = 16;
export const TABLE_CHUNKS = TABLE_SIZE / CHUNK_VALUES;
export const KEYS_PER_SET = 8;
export const SHARPKB_PROFILE_COUNT = 4;

const pad = (bytes: number[]) => {
  const out = new Array(SHARPKB_REPORT_SIZE).fill(0);
  bytes.forEach((b, i) => (out[i] = b & 0xff));
  return out;
};

const checkU16 = (value: number) => {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new RangeError(`SharpKB value out of range: ${value}`);
};

// ---------------------------------------------------------------------------
// Deny-list

/** Reason a request must never be sent, or null. */
export const sharpkbForbidden = (request: ArrayLike<number>): string | null => {
  const cmd = request[0];
  if (cmd === 0xee) return 'fabrika ayarları';
  if (cmd === 0xef) return 'önyükleyici (bootloader)';
  if (cmd >= 0x80 && cmd <= 0x8f) return 'firmware yükleme';
  if (cmd === 0xd6) return 'kalibrasyon';
  if (cmd === 0xd5 && request[1] !== 0) return 'otomatik kalibrasyon ayarı';
  // Allow-list on top: only the frames this driver builds may leave.
  const tables: number[] = Object.values(SkbTable);
  const read = tables.includes(cmd) && request[1] === 0 && (request[2] & 0x80) === 0;
  // Bulk table writes are only used for the per-key "global" flag.
  const bulk = cmd === SkbTable.GlobalFlag && request[1] === 0 && (request[2] & 0x80) !== 0;
  const set = tables.filter((t) => t !== SkbTable.GlobalFlag).map((t) => t + 0x10).includes(cmd);
  const plain = ([SkbCommand.Info, SkbCommand.FirmwareNumber, SkbCommand.ProfileGet, SkbCommand.ProfileSet, SkbCommand.PressedMap, SkbCommand.Depth] as number[]).includes(cmd);
  return read || bulk || set || plain ? null : 'tanınmayan komut';
};

// ---------------------------------------------------------------------------
// Info

export type SkbInfo = {
  flags: number;
  /** Smallest actuation, raw. */
  minRaw: number;
  /** Full travel, raw. */
  maxRaw: number;
  /** Raw steps per millimetre ("oh" in the page). */
  stepsPerMm: number;
  version: number;
  /** True when the reply was missing or unusable and the page's defaults were used. */
  defaulted: boolean;
};

/** The page's defaults when `02` does not answer: min 2, max 80, 20 steps per mm. */
export const SKB_DEFAULT_INFO: SkbInfo = {flags: 0, minRaw: 2, maxRaw: 80, stepsPerMm: 20, version: 0, defaulted: true};

export const encodeInfo = () => pad([SkbCommand.Info]);

/** `02 [flags] [min] [maxLo] [ohLo] .. [maxHi] [ohHi] [version]`. Flag 0x08 lowers the minimum actuation to 0.06 mm. */
export const decodeInfo = (r: ArrayLike<number>): SkbInfo => {
  const stepsPerMm = r[4] | (r[7] << 8);
  const maxRaw = r[3] | (r[6] << 8);
  if (!stepsPerMm || !maxRaw) return SKB_DEFAULT_INFO;
  return {flags: r[1], minRaw: r[2], maxRaw, stepsPerMm, version: r[8], defaulted: false};
};

/** Page: actuation ≥ max(min, ceil((flag 0x08 ? 0.06 : 0.1) × steps per mm)). */
export const minActuationRaw = (info: SkbInfo) => Math.max(info.minRaw, Math.ceil(((info.flags & 0x08) !== 0 ? 0.06 : 0.1) * info.stepsPerMm));

export const encodeFirmwareNumber = () => pad([SkbCommand.FirmwareNumber]);
export const decodeFirmwareNumber = (r: ArrayLike<number>) => r[1] | (r[2] << 8);

/** Reply to a command: same first byte, or the 0xFF generic ack. */
export const isReplyTo = (cmd: number) => (r: Uint8Array) => r[0] === cmd || r[0] === SkbCommand.Ack;

// ---------------------------------------------------------------------------
// Tables

export const encodeTableRead = (table: number, chunk: number) => pad([table, 0, chunk]);

export const isTableReply = (table: number, chunk: number) => (r: Uint8Array) => (r[0] === table && (r[2] === chunk || r[2] === 0xff)) || r[0] === SkbCommand.Ack;

/** `[cmd] 00 [chunk] v0lo v0hi … v15lo v15hi`; null when the board refused ([2] = 0xFF or a bare ack). */
export const decodeTableChunk = (r: ArrayLike<number>): number[] | null => {
  if (r[0] === SkbCommand.Ack || r[2] === 0xff) return null;
  return Array.from({length: CHUNK_VALUES}, (_, i) => r[3 + 2 * i] | (r[4 + 2 * i] << 8));
};

/** `[cmd] 00 [chunk | 0x80] 16 × u16 LE` (the page's import path). */
export const encodeTableWrite = (table: number, chunk: number, values: number[]) => {
  if (values.length !== CHUNK_VALUES) throw new RangeError(`SharpKB table chunk needs ${CHUNK_VALUES} values`);
  values.forEach(checkU16);
  return pad([table, 0, chunk | 0x80, ...values.flatMap((v) => [v & 0xff, v >> 8])]);
};

/** Chunks that hold the given key addresses. */
export const chunksFor = (keys: Iterable<number>) => [...new Set([...keys].map((k) => Math.floor(k / CHUNK_VALUES)))].sort((a, b) => a - b);

/** `[set] [hi] [lo] [n] k1…k8`, as many reports as needed. */
export const encodeSetKeys = (set: number, value: number, keys: number[]): number[][] => {
  checkU16(value);
  keys.forEach((k) => {
    if (!Number.isInteger(k) || k < 0 || k >= TABLE_SIZE) throw new RangeError(`SharpKB key address out of range: ${k}`);
  });
  const reports: number[][] = [];
  for (let i = 0; i < keys.length; i += KEYS_PER_SET) {
    const group = keys.slice(i, i + KEYS_PER_SET);
    reports.push(pad([set, value >> 8, value & 0xff, group.length, ...group]));
  }
  return reports;
};

/** `[set] [hi] [lo] FF`: every key. The page writes the 0x9A flag to 1 on all keys first (see encodeGlobalFlagsAll). */
export const encodeSetAll = (set: number, value: number) => {
  checkU16(value);
  return pad([set, value >> 8, value & 0xff, 0xff]);
};

/** The page's `9A 00 (c | 80) 01 00 × 16` for each chunk, sent before every all-keys write. */
export const encodeGlobalFlagsAll = () => Array.from({length: TABLE_CHUNKS}, (_, c) => encodeTableWrite(SkbTable.GlobalFlag, c, new Array(CHUNK_VALUES).fill(1)));

export const decodeSet = (r: ArrayLike<number>) => {
  const value = (r[1] << 8) | r[2];
  if (r[3] === 0xff) return {value, keys: 'all' as const};
  return {value, keys: Array.prototype.slice.call(r, 4, 4 + Math.min(r[3], KEYS_PER_SET)) as number[]};
};

// ---------------------------------------------------------------------------
// Profiles and live depth

export const encodeProfileGet = () => pad([SkbCommand.ProfileGet]);
export const encodeProfileSet = (index: number) => {
  if (!Number.isInteger(index) || index < 0 || index >= SHARPKB_PROFILE_COUNT) throw new RangeError(`SharpKB profile out of range: ${index}`);
  return pad([SkbCommand.ProfileSet, index]);
};
/** `40 [current]` / `50 [current]`, 0-based. */
export const decodeProfile = (r: ArrayLike<number>) => r[1];

/** `D3 00 [chunk]` → 16 × u16 travel in raw units (polled by the page every 40 ms). */
export const encodeDepthRead = (chunk: number) => pad([SkbCommand.Depth, 0, chunk]);
