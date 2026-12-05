/**
 * Gateron "WAKE" cloud-driver protocol (gamelife.longeplay.cn, the page
 * gamelife.gateron.cn redirects to) as used by the Gateron GT60 Pro. Pure
 * encoders and decoders, re-implemented from a reading of the decoded page
 * and its decrypted command table (see src/he/README.md for line
 * references); no vendor code is copied.
 *
 * Output and input reports have no report id. A frame is
 * `5C [len] [group] [check] [rw] …`; the page sends it unpadded (at most 61
 * bytes), replies are 64-byte input reports `5C [len] [code] …`. Keys are
 * addressed by their default HID usage (04 = A) as read from the board's
 * 6 × 21 matrix; per-key values are 4-byte entries `[hid, attr, lo, hi]`,
 * little-endian micrometres.
 */

export const GATERON_USAGE_PAGE = 0xffa0;
export const GATERON_REPORT_ID = 0;
/** Input reports are 64 bytes; HeChannel pads output frames to the output report length (see driver). */
export const GATERON_INPUT_SIZE = 64;
/** Longest frame the driver (and the page, outside firmware updates) sends. */
export const MAX_FRAME = 61;
export const FRAME_START = 0x5c;

/** `config.verifyDevices` of the page (VID:PID only; 1c4f:ee88 is listed twice there). */
export const GATERON_DEVICES: {vendorId: number; productId: number}[] = [
  {vendorId: 0x1c4f, productId: 0xee88},
  {vendorId: 0x1ca2, productId: 0x0807},
  {vendorId: 0x1caa, productId: 0x0603},
  {vendorId: 0x1caa, productId: 0x0601},
  {vendorId: 0x1caa, productId: 0x0807},
  {vendorId: 0x1caa, productId: 0x0806},
  {vendorId: 0x1ca5, productId: 0x0601},
  {vendorId: 0x1caa, productId: 0x0607},
  {vendorId: 0x1caa, productId: 0x0811},
  {vendorId: 0x1caa, productId: 0x060d},
  {vendorId: 0x5438, productId: 0x0201},
  {vendorId: 0x3879, productId: 0x0806},
];

/** GT60 PRO board ids → protocol version (DeviceList entry "GT60 PRO"). */
export const GT60_PRO_BOARD_IDS: Record<number, number> = {
  0x0a050601: 1,
  0x1a15161b: 2,
};

/** Other boards of the same app, only for a clearer refusal message. */
export const OTHER_WAKE_BOARDS: Record<number, string> = {
  0x0a020807: 'GT60',
  0x1a151618: 'GT60 PRO+',
  0x1a15161f: 'GT60 PRO+',
  0x1a151616: 'GT60 PRO+ (endüktif)',
  0x1a151619: 'GT60 ULTRA',
  0x1a15161a: 'GT60 LITE',
};

/** Command group, byte [2] of a frame. */
export const Group = {
  Func: 0x00,
  Info: 0x01,
  Matrix: 0x12,
  KeyAttr: 0x23,
  GlobalJourney: 0x29,
  DefaultKeys: 0x2b,
} as const;

/** Reply code, byte [2] of a reply. */
export const Reply = {
  Func: 0x80,
  Info: 0x81,
  Depth: 0x92,
  KeyAttr: 0xa3,
  DefaultKeys: 0xab,
} as const;

/** Byte [4] of a group-0 frame / [5] of its 0x80 reply. */
export const Func = {
  CalibrateStart: 0x0c,
  CalibrateStop: 0x0d,
  FactoryReset: 0x11,
  Profile: 0x70,
  RtAll: 0xa1,
  SerialWrite: 0xb1,
  SerialRead: 0xb2,
  FirstFlag: 0xb3,
} as const;

/** Per-key attribute (entry byte 1). */
export const Attr = {
  Actuation: 0x04,
  Mode: 0x08,
  /** "RT down": press sensitivity (UI label "Press"). */
  Press: 0x14,
  /** "RT up": release sensitivity (UI label "Release"). */
  Release: 0x15,
  DeadTop: 0x16,
  DeadBottom: 0x17,
} as const;

export type GtAttr = (typeof Attr)[keyof typeof Attr];
export const KEY_ATTRS: GtAttr[] = [Attr.Actuation, Attr.Mode, Attr.Press, Attr.Release, Attr.DeadTop, Attr.DeadBottom];

/** Mode byte: high nibble 0x20 Rapid Trigger on, 0x10 off; low nibble the key's working mode (0 normal, 1 DKS, …). */
export const RT_ON = 0x20;
export const RT_OFF = 0x10;
export const isRtOn = (mode: number) => (mode & RT_ON) !== 0;
export const workingMode = (mode: number) => mode & 0x0f;

export const MATRIX_ROWS = 6;
export const MATRIX_COLS = 21;
export const ENTRIES_PER_FRAME = 14;
export const PROFILE_COUNT = 4;
/** µm limits the allow-list accepts (max travel 3.3 mm, dead zones ≤ 0.3 mm on the page). */
export const MAX_TRAVEL_UM = 3300;
export const MAX_DEADZONE_UM = 300;

/** The page's `getCRC`: 0x91 + len + group + x, kept to a byte. */
export const headerCheck = (len: number, group: number, x: number) => (0x91 + len + group + x) & 0xff;

const KEY_HEAD_LEN = 0x39;
/** Fixed check byte of a per-key frame that is not a full 61 bytes (0x91 + 0x39 + 0x23). */
export const KEY_HEAD_CHECK = headerCheck(KEY_HEAD_LEN, Group.KeyAttr, 0);

const u16 = (value: number) => {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new RangeError(`Gateron value out of range: ${value}`);
  return [value & 0xff, value >> 8];
};

// ---------------------------------------------------------------------------
// Fixed frames (bytes as in the page's command table)

export const encodeDeviceInfo = () => [0x5c, 0x02, Group.Info, 0x93, 0xff, 0xff];
/** `5C 03 2B [check] 00 [rowA] [rowB]` for the row pairs 0–1, 2–3, 4–5. */
export const encodeMatrixRead = (pair: number) => {
  if (!Number.isInteger(pair) || pair < 0 || pair > 2) throw new RangeError(`Gateron matrix pair out of range: ${pair}`);
  return [0x5c, 0x03, Group.DefaultKeys, headerCheck(0x03, Group.DefaultKeys, 2 * pair + 1), 0x00, 2 * pair, 2 * pair + 1];
};
export const encodeRtAllRead = () => [0x5c, 0x03, Group.Func, 0x93, Func.RtAll, 0xff, 0xff, 0xff];
export const encodeRtAllSet = (on: boolean) => [0x5c, 0x03, Group.Func, 0x93, Func.RtAll, on ? 1 : 0, 0xff, 0xff];
export const encodeProfileRead = () => [0x5c, 0x04, Group.Func, 0x94, Func.Profile, 0xff, 0xff, 0xff];
/** Page 1 = matrix rows 0–2, page 2 = rows 3–5. */
export const encodeDepthRead = (page: 1 | 2) => [0x5c, 0x04, Group.Matrix, 0xa6, 0x02, page, 0xff, 0xff];

/**
 * `5C 0F 29 C9 01 00 00 [lo] [hi] C8 00 C8 00 00×6`: actuation of every key.
 * Bytes 9–12 (two times 200 µm) are sent as the table has them; the page never changes them.
 */
export const encodeGlobalActuation = (um: number) => [0x5c, 0x0f, Group.GlobalJourney, 0xc9, 0x01, 0x00, 0x00, ...u16(um), 0xc8, 0x00, 0xc8, 0x00, 0, 0, 0, 0, 0, 0];

// ---------------------------------------------------------------------------
// Device info (reply 0x81)

export type GtDeviceInfo = {
  boardId: number;
  fwSize: number;
  /** > 0: the board runs its updater (the page then only offers a firmware update). */
  runMode: number;
  serial: string;
  version: string;
  /** 0 USB, 1–3 Bluetooth, 4 2.4 GHz. */
  connectMode: number;
};

const ascii = (bytes: ArrayLike<number>, from: number, to: number) =>
  Array.from(Array.prototype.slice.call(bytes, from, to) as number[])
    .filter((b) => b >= 0x20 && b < 0x7f)
    .map((b) => String.fromCharCode(b))
    .join('')
    .trim();

export const isInfoReply = (r: Uint8Array) => r[0] === FRAME_START && r[2] === Reply.Info;

/** BoardID LE u32 at [5..8], FW size [10], run mode [11], serial [13..29), version [30..42), connect mode low nibble of [46]. */
export const decodeDeviceInfo = (r: ArrayLike<number>): GtDeviceInfo => ({
  boardId: (r[5] | (r[6] << 8) | (r[7] << 16) | (r[8] << 24)) >>> 0,
  fwSize: r[10],
  runMode: r[11],
  serial: ascii(r, 13, 29),
  version: ascii(r, 30, 42),
  connectMode: r[46] & 0x0f,
});

export const boardIdHex = (id: number) => `0x${id.toString(16).toUpperCase().padStart(8, '0')}`;

// ---------------------------------------------------------------------------
// Default key matrix (reply 0xAB)

export const isMatrixReply = (r: Uint8Array) => r[0] === FRAME_START && r[2] === Reply.DefaultKeys;

/** Two matrix rows of 21 HID usages each, at [6..27) and [28..49); 0 = no key. */
export const decodeMatrixRows = (r: ArrayLike<number>): [number[], number[]] => [
  Array.prototype.slice.call(r, 6, 6 + MATRIX_COLS) as number[],
  Array.prototype.slice.call(r, 28, 28 + MATRIX_COLS) as number[],
];

// ---------------------------------------------------------------------------
// Per-key attributes (group 0x23, reply 0xA3)

export type KeyEntry = [hid: number, attr: number, value: number];

/**
 * Reads: `5C 39 23 ED 00` + 14 entries `[hid, attr, 00, 00]`, the last frame
 * padded with `[00, attr, 00, 00]`. (The page's padding loop adds one entry
 * too many, giving a 65-byte last frame; we stop at 61 bytes.)
 */
export const encodeKeyRead = (attr: GtAttr, hids: number[]): number[][] => {
  const frames: number[][] = [];
  for (let i = 0; i < hids.length; i += ENTRIES_PER_FRAME) {
    const group = hids.slice(i, i + ENTRIES_PER_FRAME);
    const entries = Array.from({length: ENTRIES_PER_FRAME}, (_, j) => [group[j] ?? 0, attr, 0, 0]).flat();
    frames.push([0x5c, KEY_HEAD_LEN, Group.KeyAttr, KEY_HEAD_CHECK, 0x00, ...entries]);
  }
  return frames;
};

/** The page files a 0xA3 reply under the attribute at [6] (`setMatrixLayoutData`). */
export const isKeyReadReply = (attr: number) => (r: Uint8Array) => r[0] === FRAME_START && r[2] === Reply.KeyAttr && r[6] === attr;

/** Entries at [5..61): hid → value for the requested attribute (padding entries skipped). */
export const decodeKeyRead = (r: ArrayLike<number>, attr: number): Map<number, number> => {
  const values = new Map<number, number>();
  for (let i = 5; i + 3 < 5 + ENTRIES_PER_FRAME * 4; i += 4) {
    if (r[i] !== 0 && r[i + 1] === attr) values.set(r[i], r[i + 2] | (r[i + 3] << 8));
  }
  return values;
};

/** Check byte of a per-key write: the last byte counts only when the frame is a full 61 bytes. */
export const keyWriteCheck = (frame: ArrayLike<number>) => headerCheck(KEY_HEAD_LEN, Group.KeyAttr, frame.length === MAX_FRAME ? frame[frame.length - 1] : 0);

/**
 * Packs entries the way the page's `getButton*Command` helpers do: entry
 * bytes cut into `chunk`-byte pieces, a frame closed on every `every`-th piece
 * and on the last (so the first frame takes one piece more than the rest).
 * Length byte stays 0x39 whatever the frame size.
 */
export const packKeyWrites = (entries: KeyEntry[], chunk: number, every: number): number[][] => {
  const bytes = entries.flatMap(([hid, attr, value]) => [hid, attr, ...u16(value)]);
  const pieces: number[][] = [];
  for (let i = 0; i < bytes.length; i += chunk) pieces.push(bytes.slice(i, i + chunk));
  const frames: number[][] = [];
  let body: number[] = [];
  pieces.forEach((piece, i) => {
    body.push(...piece);
    if ((i !== 0 && i % every === 0) || i === pieces.length - 1) {
      const frame = [0x5c, KEY_HEAD_LEN, Group.KeyAttr, 0, 0x01, ...body];
      frame[3] = keyWriteCheck(frame);
      frames.push(frame);
      body = [];
    }
  });
  return frames;
};

/** `getButtonJourneyCommand`: `[hid, 04, µm]`, 14 entries in the first frame, 12 after. */
export const encodeActuationWrite = (keys: {hid: number; um: number}[]) => packKeyWrites(keys.map((k) => [k.hid, Attr.Actuation, k.um]), 8, 6);

/**
 * `getButtonRTCommand` / `getButtonRTSwitchCommand`: per key
 * `[hid, 08, mode, 00] [hid, 14, press] [hid, 15, release]`, 4 keys in the first frame, 3 after.
 */
export const encodeRtWrite = (keys: {hid: number; mode: number; press: number; release: number}[]) =>
  packKeyWrites(
    keys.flatMap((k): KeyEntry[] => [
      [k.hid, Attr.Mode, k.mode & 0xff],
      [k.hid, Attr.Press, k.press],
      [k.hid, Attr.Release, k.release],
    ]),
    12,
    3,
  );

/** `getButtonSafeZoneCommand`: `[hid, 16, top] [hid, 17, bottom]`, 6 keys in the first frame, 4½ after. */
export const encodeDeadzoneWrite = (keys: {hid: number; top: number; bottom: number}[]) =>
  packKeyWrites(
    keys.flatMap((k): KeyEntry[] => [
      [k.hid, Attr.DeadTop, k.top],
      [k.hid, Attr.DeadBottom, k.bottom],
    ]),
    12,
    3,
  );

/** Entries of a per-key write, up to the first empty slot (padding). */
export const decodeKeyWrite = (frame: ArrayLike<number>): KeyEntry[] => {
  const entries: KeyEntry[] = [];
  for (let i = 5; i + 3 < frame.length; i += 4) {
    if (frame[i] === 0) break;
    entries.push([frame[i], frame[i + 1], frame[i + 2] | (frame[i + 3] << 8)]);
  }
  return entries;
};

// ---------------------------------------------------------------------------
// Global function replies (0x80): RT whole travel, profile

export const isFuncReply = (func: number) => (r: Uint8Array) => r[0] === FRAME_START && r[2] === Reply.Func && r[5] === func;
/** `5C .. 80 .. .. [func] [value]`. */
export const decodeFuncValue = (r: ArrayLike<number>) => r[6];

// ---------------------------------------------------------------------------
// Live depth (reply 0x92 + two reports without header)

/** Bytes of one depth page: 63 × u16 = 126. */
export const DEPTH_PAGE_BYTES = MATRIX_COLS * 3 * 2;

/**
 * Matches the three reports of one depth page: the `5C .. 92` header report,
 * then the next two reports whatever their first byte (they carry no header;
 * the page takes them in order too).
 */
export const depthMatcher = () => {
  let seen = 0;
  return (r: Uint8Array) => {
    if (seen === 0 && !(r[0] === FRAME_START && r[2] === Reply.Depth)) return false;
    seen++;
    return true;
  };
};

/** Header report [6..64), second report [0..64), third [0..4): 63 LE u16 in µm, row-major for three matrix rows. */
export const assembleDepth = (reports: ArrayLike<number>[]): (number | undefined)[] => {
  const bytes: number[] = [];
  reports.forEach((r, i) => bytes.push(...(Array.prototype.slice.call(r, i === 0 ? 6 : 0, i === 0 ? 64 : i === 1 ? 64 : 4) as number[])));
  return Array.from({length: DEPTH_PAGE_BYTES / 2}, (_, i) => (2 * i + 1 < bytes.length ? bytes[2 * i] | (bytes[2 * i + 1] << 8) : undefined));
};

// ---------------------------------------------------------------------------
// Deny-list and allow-list

/**
 * Commands that must never reach the board, whatever the caller. Works on
 * padded or unpadded frames (the emulator checks padded ones).
 */
export const gateronDenied = (r: ArrayLike<number>): string | null => {
  if (r[0] !== FRAME_START) return null;
  const group = r[2];
  // Firmware update: sign 08, erase 09, reboot 0A, app sign 0B, write 0C, read 0D, CRC 0E.
  if (group === 0x0a) return 'yeniden başlatma (önyükleyici)';
  if (group >= 0x08 && group <= 0x0e) return 'firmware güncelleme';
  if (group === Group.Func) {
    const func = r[4];
    if (func === Func.FactoryReset) return 'fabrika ayarları';
    if (func === Func.CalibrateStart || func === Func.CalibrateStop) return 'kalibrasyon';
    if (func === Func.SerialWrite) return 'seri numarası yazma';
    if (func === Func.FirstFlag) return 'ilk kurulum işareti';
  }
  // SET_DEVICE_BUTTON_DEL_CMD: a mode entry without either RT flag (removes an advanced function), or an empty key slot inside a write.
  if (group === Group.KeyAttr && r[4] === 0x01) {
    for (let i = 5; i + 1 < r.length; i += 4) {
      if (r[i] === 0) {
        const rest = Array.prototype.slice.call(r, i) as number[];
        if (rest.some((b) => b !== 0)) return 'tuş silme';
        break;
      }
      if (r[i + 1] === Attr.Mode && (r[i + 2] & (RT_ON | RT_OFF)) === 0) return 'tuş silme';
    }
  }
  return null;
};

const same = (r: ArrayLike<number>, frame: number[]) => r.length === frame.length && frame.every((b, i) => r[i] === b);

const valueOk = (attr: number, value: number) => {
  if (attr === Attr.Actuation || attr === Attr.Press || attr === Attr.Release) return value >= 1 && value <= MAX_TRAVEL_UM;
  if (attr === Attr.DeadTop || attr === Attr.DeadBottom) return value <= MAX_DEADZONE_UM;
  // Mode: low byte RT on/off + working mode, high byte 0.
  return value <= 0xff && ((value & 0xf0) === RT_ON || (value & 0xf0) === RT_OFF);
};

const keyReadOk = (r: ArrayLike<number>) => {
  if (r.length !== MAX_FRAME || r[1] !== KEY_HEAD_LEN || r[3] !== KEY_HEAD_CHECK) return false;
  const attr = r[6];
  if (!(KEY_ATTRS as number[]).includes(attr)) return false;
  for (let i = 5; i < MAX_FRAME; i += 4) if (r[i + 1] !== attr || r[i + 2] !== 0 || r[i + 3] !== 0) return false;
  return true;
};

const keyWriteOk = (r: ArrayLike<number>) => {
  const n = (r.length - 5) / 4;
  if (!Number.isInteger(n) || n < 1 || n > ENTRIES_PER_FRAME || r[1] !== KEY_HEAD_LEN || r[3] !== keyWriteCheck(r)) return false;
  return decodeKeyWrite(r).length === n && decodeKeyWrite(r).every(([, attr, value]) => (KEY_ATTRS as number[]).includes(attr) && valueOk(attr, value));
};

/**
 * Reason a request must never be sent, or null. The deny-list first, then an
 * allow-list: only the exact frames this driver builds may leave.
 */
export const gateronForbidden = (r: ArrayLike<number>): string | null => {
  const denied = gateronDenied(r);
  if (denied) return denied;
  const ok =
    r[0] === FRAME_START &&
    (same(r, encodeDeviceInfo()) ||
      [0, 1, 2].some((p) => same(r, encodeMatrixRead(p))) ||
      same(r, encodeRtAllRead()) ||
      same(r, encodeRtAllSet(false)) ||
      same(r, encodeRtAllSet(true)) ||
      same(r, encodeProfileRead()) ||
      same(r, encodeDepthRead(1)) ||
      same(r, encodeDepthRead(2)) ||
      (r.length === 19 && valueOk(Attr.Actuation, r[7] | (r[8] << 8)) && same(r, encodeGlobalActuation(r[7] | (r[8] << 8)))) ||
      (r[2] === Group.KeyAttr && r[4] === 0x00 && keyReadOk(r)) ||
      (r[2] === Group.KeyAttr && r[4] === 0x01 && keyWriteOk(r)));
  return ok ? null : 'tanınmayan komut';
};
