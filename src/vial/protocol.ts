// Vial raw HID protocol: pure encoders and decoders, no I/O.
//
// Re-implemented from reading (not copying) vial-qmk (GPL-2.0-or-later) and
// vial-gui (GPL-2.0-or-later); see README.md in this folder for file:line
// references. Vial speaks every VIA command plus its own commands behind the
// 0xFE prefix, on the same 32 byte reports.

export const VIAL_PREFIX = 0xfe;

export const VialCommand = {
  GetKeyboardId: 0x00,
  GetSize: 0x01,
  GetDefinition: 0x02,
  GetEncoder: 0x03,
  SetEncoder: 0x04,
  GetUnlockStatus: 0x05,
  UnlockStart: 0x06,
  UnlockPoll: 0x07,
  Lock: 0x08,
  QmkSettingsQuery: 0x09,
  QmkSettingsGet: 0x0a,
  QmkSettingsSet: 0x0b,
  /** Never sent by this app (see isDeniedRequest). */
  QmkSettingsReset: 0x0c,
  DynamicEntryOp: 0x0d,
} as const;

export const DynamicOp = {
  GetNumberOfEntries: 0x00,
  TapDanceGet: 0x01,
  TapDanceSet: 0x02,
  ComboGet: 0x03,
  ComboSet: 0x04,
  KeyOverrideGet: 0x05,
  KeyOverrideSet: 0x06,
  AltRepeatKeyGet: 0x07,
  AltRepeatKeySet: 0x08,
} as const;

/** Vial protocol milestones (vial-gui protocol/constants.py). */
export const VialProtocol = {
  /** Macros use the 0x01 prefix and support delays. */
  AdvancedMacros: 2,
  /** The switch matrix is only reported while unlocked. */
  MatrixTester: 3,
  /** Tap dance, combos and QMK settings. */
  Dynamic: 4,
  QmkSettings: 4,
  /** 2-byte keycodes in macros, key overrides. */
  ExtMacros: 5,
  KeyOverride: 5,
  /** QMK 0.19+ keycode numbering (the "v6" table in vial-gui). */
  ModernKeycodes: 6,
  /** Newest protocol this code was written against. */
  Latest: 6,
} as const;

/** VIA commands that the Vial client never sends, whatever the caller asks. */
const DENIED_VIA_COMMANDS = new Set([
  0x0a, // id_eeprom_reset
  0x0b, // id_bootloader_jump
]);

/** True for requests this app must not send to a Vial board (bootloader jump, EEPROM / QMK settings reset). */
export const isDeniedRequest = (request: ArrayLike<number>): boolean => {
  if (DENIED_VIA_COMMANDS.has(request[0])) return true;
  return request[0] === VIAL_PREFIX && request[1] === VialCommand.QmkSettingsReset;
};

const u16le = (bytes: ArrayLike<number>, at: number) => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u16be = (bytes: ArrayLike<number>, at: number) => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const u32le = (bytes: ArrayLike<number>, at: number) => (u16le(bytes, at) | (u16le(bytes, at + 2) << 16)) >>> 0;
const le16 = (value: number) => [value & 0xff, (value >> 8) & 0xff];
const be16 = (value: number) => [(value >> 8) & 0xff, value & 0xff];
const le32 = (value: number) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];

const vial = (command: number, ...args: number[]) => [VIAL_PREFIX, command, ...args];

// ---------------------------------------------------------------------------
// Keyboard id and definition

export type VialKeyboardId = {
  protocol: number;
  /** 8-byte keyboard UID as 16 lowercase hex digits, in wire order. */
  uid: string;
  /** Byte 12: bit 0 = VialRGB. */
  flags: number;
};

export const encodeGetKeyboardId = () => vial(VialCommand.GetKeyboardId);

/**
 * Decodes the reply to vial_get_keyboard_id, or returns null when the reply
 * cannot come from Vial firmware: an echo of the request (firmware that copies
 * unknown reports back), an implausible protocol, or an all-zero UID.
 */
export const decodeKeyboardId = (reply: ArrayLike<number>): VialKeyboardId | null => {
  if (reply[0] === VIAL_PREFIX || reply[0] === 0xff) return null;
  const protocol = u32le(reply, 0);
  if (protocol > 0xff) return null;
  const uidBytes = Array.from({length: 8}, (_, i) => reply[4 + i] ?? 0);
  if (uidBytes.every((b) => b === 0) || uidBytes.every((b) => b === 0xff)) return null;
  const uid = uidBytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return {protocol, uid, flags: reply[12] ?? 0};
};

export const VialIdFlag = {VialRgb: 0x01} as const;

export const encodeGetSize = () => vial(VialCommand.GetSize);
export const decodeSize = (reply: ArrayLike<number>) => u32le(reply, 0);

/** Definition page request; the firmware reads a 16-bit page, vial-gui sends 32 bits. */
export const encodeGetDefinition = (page: number) => vial(VialCommand.GetDefinition, ...le32(page));

/** Number of 32 byte pages a definition of `size` bytes spans. */
export const definitionPages = (size: number) => Math.ceil(size / 32);

/** Joins definition pages and trims the last one to `size`. */
export const joinDefinitionPages = (pages: ArrayLike<number>[], size: number): Uint8Array => {
  const out = new Uint8Array(size);
  pages.forEach((page, i) => {
    const start = i * 32;
    for (let j = 0; j < 32 && start + j < size; j++) out[start + j] = page[j] ?? 0;
  });
  return out;
};

/** Definitions are a few KB; anything far bigger is a broken reply. */
export const MAX_DEFINITION_SIZE = 256 * 1024;

// ---------------------------------------------------------------------------
// Encoders (vial_get_encoder / vial_set_encoder; keycodes big-endian)

export const encodeGetEncoder = (layer: number, index: number) => vial(VialCommand.GetEncoder, layer, index);

/** Returns [counter-clockwise, clockwise]. */
export const decodeEncoder = (reply: ArrayLike<number>): [number, number] => [u16be(reply, 0), u16be(reply, 2)];

export const encodeSetEncoder = (layer: number, index: number, clockwise: boolean, keycode: number) =>
  vial(VialCommand.SetEncoder, layer, index, clockwise ? 1 : 0, ...be16(keycode));

// ---------------------------------------------------------------------------
// Unlock

export type MatrixKey = {row: number; col: number};

export type UnlockStatus = {
  unlocked: boolean;
  inProgress: boolean;
  /** Keys to hold; empty on VIAL_INSECURE builds. */
  keys: MatrixKey[];
};

export const encodeGetUnlockStatus = () => vial(VialCommand.GetUnlockStatus);

export const decodeUnlockStatus = (reply: ArrayLike<number>): UnlockStatus => {
  const keys: MatrixKey[] = [];
  for (let i = 0; i < 15; i++) {
    const row = reply[2 + i * 2];
    const col = reply[3 + i * 2];
    if (row === undefined || col === undefined) break;
    if (row !== 0xff && col !== 0xff) keys.push({row, col});
  }
  return {unlocked: reply[0] === 1, inProgress: reply[1] === 1, keys};
};

export const encodeUnlockStart = () => vial(VialCommand.UnlockStart);
export const encodeUnlockPoll = () => vial(VialCommand.UnlockPoll);
export const encodeLock = () => vial(VialCommand.Lock);

export type UnlockPoll = {unlocked: boolean; inProgress: boolean; /** Counts down to 0 while the keys are held. */ counter: number};

export const decodeUnlockPoll = (reply: ArrayLike<number>): UnlockPoll => ({
  unlocked: reply[0] === 1,
  inProgress: reply[1] === 1,
  counter: reply[2] ?? 0,
});

/** VIAL_UNLOCK_COUNTER_MAX in vial.c. */
export const UNLOCK_COUNTER_MAX = 50;

// ---------------------------------------------------------------------------
// QMK settings

/**
 * Byte width of each known QMK setting id (qmk_settings.c protos and
 * vial-gui's qmk_settings.json). Values are little-endian unsigned integers;
 * bit settings (22–24, 26) are a single 0/1 byte.
 */
export const QSID_WIDTHS: Record<number, number> = {
  1: 1, // grave escape override bits
  2: 2, // combo term
  3: 1, // auto shift bits
  4: 2, // auto shift timeout
  5: 1, // one shot tap toggle
  6: 2, // one shot timeout
  7: 2, // tapping term
  8: 1, // legacy tapping bits (no longer declared by current firmware)
  9: 2,
  10: 2,
  11: 2,
  12: 2,
  13: 2,
  14: 2,
  15: 2,
  16: 2,
  17: 2, // mouse keys
  18: 2, // tap code delay
  19: 2, // tap hold caps delay
  20: 1, // tapping toggle
  21: 4, // magic (keymap_config bits)
  22: 1, // permissive hold
  23: 1, // hold on other key press
  24: 1, // retro tapping
  25: 2, // quick tap term
  26: 1, // chordal hold
  27: 2, // flow tap term
};

export const qsidWidth = (qsid: number): number | undefined => QSID_WIDTHS[qsid];

export const encodeQmkSettingsQuery = (greaterThan: number) => vial(VialCommand.QmkSettingsQuery, ...le16(greaterThan));

/** Setting ids in one query reply; 0xFFFF entries are padding. */
export const decodeQmkSettingsQuery = (reply: ArrayLike<number>): number[] => {
  const ids: number[] = [];
  for (let at = 0; at + 1 < Math.min(reply.length, 32); at += 2) {
    const qsid = u16le(reply, at);
    if (qsid !== 0xffff) ids.push(qsid);
  }
  return ids;
};

export const encodeQmkSettingsGet = (qsid: number) => vial(VialCommand.QmkSettingsGet, ...le16(qsid));

/** Returns the value, or null when the firmware reported an error (status byte != 0). */
export const decodeQmkSettingsGet = (reply: ArrayLike<number>, width: number): number | null => {
  if (reply[0] !== 0) return null;
  let value = 0;
  for (let i = 0; i < width; i++) value += (reply[1 + i] ?? 0) * 2 ** (8 * i);
  return value;
};

export const encodeQmkSettingsSet = (qsid: number, value: number, width: number) => {
  if (!Number.isInteger(value) || value < 0 || value >= 2 ** (8 * width)) {
    throw new RangeError(`Ayar ${qsid} için geçersiz değer: ${value}`);
  }
  const bytes = Array.from({length: width}, (_, i) => Math.floor(value / 2 ** (8 * i)) & 0xff);
  return vial(VialCommand.QmkSettingsSet, ...le16(qsid), ...bytes);
};

// ---------------------------------------------------------------------------
// Dynamic entries (tap dance, combo, key override, alt repeat key)

export type DynamicCounts = {tapDance: number; combo: number; keyOverride: number; altRepeatKey: number};

export type VialFeatures = {
  capsWord: boolean;
  layerLock: boolean;
  /** PDF() keycodes: always present in builds from protocol 5 on. */
  persistentDefaultLayer: boolean;
  repeatKey: boolean;
};

const dynamic = (op: number, ...args: number[]) => vial(VialCommand.DynamicEntryOp, op, ...args);

export const encodeGetNumberOfEntries = () => dynamic(DynamicOp.GetNumberOfEntries);

export const decodeNumberOfEntries = (reply: ArrayLike<number>, protocol: number): {counts: DynamicCounts; features: VialFeatures} => {
  const counts = {tapDance: reply[0] ?? 0, combo: reply[1] ?? 0, keyOverride: reply[2] ?? 0, altRepeatKey: reply[3] ?? 0};
  const flags = reply[31] ?? 0;
  return {
    counts,
    features: {
      capsWord: (flags & 0x01) !== 0,
      layerLock: (flags & 0x02) !== 0,
      persistentDefaultLayer: protocol >= VialProtocol.KeyOverride,
      repeatKey: counts.altRepeatKey > 0,
    },
  };
};

/** The firmware puts a status byte first: 0 = ok, anything else (0xFF = -1) = bad index. */
export const dynamicStatusOk = (reply: ArrayLike<number>) => reply[0] === 0;

export type VialTapDance = {onTap: number; onHold: number; onDoubleTap: number; onTapHold: number; tappingTerm: number};

export const encodeTapDanceGet = (index: number) => dynamic(DynamicOp.TapDanceGet, index);

export const decodeTapDance = (reply: ArrayLike<number>): VialTapDance => ({
  onTap: u16le(reply, 1),
  onHold: u16le(reply, 3),
  onDoubleTap: u16le(reply, 5),
  onTapHold: u16le(reply, 7),
  tappingTerm: u16le(reply, 9),
});

export const encodeTapDanceSet = (index: number, td: VialTapDance) =>
  dynamic(DynamicOp.TapDanceSet, index, ...le16(td.onTap), ...le16(td.onHold), ...le16(td.onDoubleTap), ...le16(td.onTapHold), ...le16(td.tappingTerm));

/** A combo fires `output` when all non-zero `keys` are pressed together. */
export type VialCombo = {keys: [number, number, number, number]; output: number};

export const encodeComboGet = (index: number) => dynamic(DynamicOp.ComboGet, index);

export const decodeCombo = (reply: ArrayLike<number>): VialCombo => ({
  keys: [u16le(reply, 1), u16le(reply, 3), u16le(reply, 5), u16le(reply, 7)],
  output: u16le(reply, 9),
});

export const encodeComboSet = (index: number, combo: VialCombo) =>
  dynamic(DynamicOp.ComboSet, index, ...combo.keys.flatMap(le16), ...le16(combo.output));

/** Bits of VialKeyOverride.options (vial_ko_option_* in vial.h). */
export const KeyOverrideOption = {
  ActivationTriggerDown: 1 << 0,
  ActivationRequiredModDown: 1 << 1,
  ActivationNegativeModUp: 1 << 2,
  OneMod: 1 << 3,
  NoReregisterTrigger: 1 << 4,
  NoUnregisterOnOtherKeyDown: 1 << 5,
  Enabled: 1 << 7,
} as const;

/**
 * Mod masks here are QMK's 8-bit MOD_BIT masks (bit 0 LCTL … bit 3 LGUI,
 * bit 4 RCTL … bit 7 RGUI), not the 5-bit form used inside keycodes.
 */
export type VialKeyOverride = {
  trigger: number;
  replacement: number;
  /** Bit n = active on layer n. */
  layers: number;
  triggerMods: number;
  negativeModMask: number;
  suppressedMods: number;
  options: number;
};

export const encodeKeyOverrideGet = (index: number) => dynamic(DynamicOp.KeyOverrideGet, index);

export const decodeKeyOverride = (reply: ArrayLike<number>): VialKeyOverride => ({
  trigger: u16le(reply, 1),
  replacement: u16le(reply, 3),
  layers: u16le(reply, 5),
  triggerMods: reply[7] ?? 0,
  negativeModMask: reply[8] ?? 0,
  suppressedMods: reply[9] ?? 0,
  options: reply[10] ?? 0,
});

export const encodeKeyOverrideSet = (index: number, ko: VialKeyOverride) =>
  dynamic(
    DynamicOp.KeyOverrideSet,
    index,
    ...le16(ko.trigger),
    ...le16(ko.replacement),
    ...le16(ko.layers),
    ko.triggerMods & 0xff,
    ko.negativeModMask & 0xff,
    ko.suppressedMods & 0xff,
    ko.options & 0xff,
  );

/** Bits of VialAltRepeatKey.options (vial_arep_* in vial.h). */
export const AltRepeatKeyOption = {
  DefaultToThisAltKey: 1 << 0,
  Bidirectional: 1 << 1,
  IgnoreModHandedness: 1 << 2,
  Enabled: 1 << 3,
} as const;

export type VialAltRepeatKey = {keycode: number; altKeycode: number; allowedMods: number; options: number};

export const encodeAltRepeatKeyGet = (index: number) => dynamic(DynamicOp.AltRepeatKeyGet, index);

export const decodeAltRepeatKey = (reply: ArrayLike<number>): VialAltRepeatKey => ({
  keycode: u16le(reply, 1),
  altKeycode: u16le(reply, 3),
  allowedMods: reply[5] ?? 0,
  options: reply[6] ?? 0,
});

export const encodeAltRepeatKeySet = (index: number, entry: VialAltRepeatKey) =>
  dynamic(DynamicOp.AltRepeatKeySet, index, ...le16(entry.keycode), ...le16(entry.altKeycode), entry.allowedMods & 0xff, entry.options & 0xff);

// ---------------------------------------------------------------------------
// Keycodes

/**
 * Keycode table (our VIA protocol numbering) that matches a Vial board.
 * vial-qmk reports VIA protocol 9, which would select the pre-0.19 table, but
 * Vial protocol 6 firmware uses QMK 0.19+ keycodes (vial-gui keycodes_v6).
 */
export const keycodeProtocolFor = (vialProtocol: number, viaProtocol: number): number =>
  vialProtocol >= VialProtocol.ModernKeycodes ? 13 : viaProtocol;

/** QK_BOOT / RESET: the one keycode Vial firmware refuses to store while locked. */
export const bootKeycodeFor = (vialProtocol: number) => (vialProtocol >= VialProtocol.ModernKeycodes ? 0x7c00 : 0x5c00);

/** QK_TAP_DANCE base: TD(n) = 0x5700 + n in both keycode generations. */
export const TAP_DANCE_BASE = 0x5700;

// ---------------------------------------------------------------------------
// Demo board ids (kept here so the sidebar can tell demos apart without loading the emulator)

export const VIAL_DEMO_VENDOR_ID = 0x4b53;
export const VIAL_DEMO_PRODUCT_ID = 0x0040;

export const isVialDemoIds = (vendorId: number, productId: number) => vendorId === VIAL_DEMO_VENDOR_ID && productId === VIAL_DEMO_PRODUCT_ID;
