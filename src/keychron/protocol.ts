/**
 * Keychron raw HID extensions (command ids 0xA0–0xA9) that sit next to VIA on
 * Keychron boards. Pure encoders and decoders only: every function builds a
 * request (command bytes without padding) or reads a 32 byte reply.
 *
 * Byte layouts follow Keychron/qmk_firmware, branch 2025q3,
 * keyboards/keychron/common/ (GPL-2.0-or-later). File references below are
 * relative to that directory.
 *
 * Deliberately absent: calibration (0xA9 0x40–0x42), RESET_PROFILE (0xA9 0x1E),
 * wireless DFU (0xAA), factory test (0xAB). See README.md.
 */

export const KEYCHRON_VENDOR_ID = 0x3434;

/** Only Keychron's own VID is probed; no other vendor id is shown to use this protocol in the source tree. */
export const isKeychronVendor = (vendorId: number) => vendorId === KEYCHRON_VENDOR_ID;

/** Top level ids, keychron_raw_hid.h. */
export const KcCommand = {
  ProtocolVersion: 0xa0,
  FirmwareVersion: 0xa1,
  SupportFeature: 0xa2,
  DefaultLayer: 0xa3,
  Misc: 0xa7,
  Rgb: 0xa8,
  Analog: 0xa9,
  WirelessDfu: 0xaa,
  FactoryTest: 0xab,
} as const;

/** 0xA7 sub-commands (keychron_raw_hid.h, enum starting at MISC_GET_PROTOCOL_VER). */
export const MiscCommand = {
  GetProtocolVersion: 0x01,
  DebounceGet: 0x05,
  DebounceSet: 0x06,
  SnapClickGetInfo: 0x07,
  SnapClickGet: 0x08,
  SnapClickSet: 0x09,
  SnapClickSave: 0x0a,
  WirelessLpmGet: 0x0b,
  WirelessLpmSet: 0x0c,
  ReportRateGet: 0x0d,
  ReportRateSet: 0x0e,
  NkroGet: 0x12,
  NkroSet: 0x13,
} as const;

/** 0xA9 sub-commands (analog_matrix/analog_matrix.c:80). Only the safe subset. */
export const AnalogCommand = {
  GetVersion: 0x01,
  GetProfilesInfo: 0x10,
  SelectProfile: 0x11,
  GetProfileRaw: 0x12,
  SetProfileName: 0x13,
  SetTravel: 0x14,
  SaveProfile: 0x1f,
  GetRealtimeTravel: 0x30,
} as const;

/** 0xA2 reply, 16 bits: byte [2] low, byte [3] high (keychron_raw_hid.h:35, keychron_raw_hid.c:48). */
export const FeatureFlag = {
  DefaultLayer: 1 << 0,
  Bluetooth: 1 << 1,
  P24g: 1 << 2,
  AnalogMatrix: 1 << 3,
  StateNotify: 1 << 4,
  DynamicDebounce: 1 << 5,
  SnapClick: 1 << 6,
  KeychronRgb: 1 << 7,
  QuickStart: 1 << 8,
  Nkro: 1 << 9,
} as const;

/** 0xA7/0x01 reply byte [5] (keychron_raw_hid.h:50). */
export const MiscFlag = {
  DfuInfo: 1 << 0,
  Language: 1 << 1,
  Debounce: 1 << 2,
  SnapClick: 1 << 3,
  WirelessLpm: 1 << 4,
  ReportRate: 1 << 5,
  QuickStart: 1 << 6,
  Nkro: 1 << 7,
} as const;

/** analog_matrix_eeconfig.h: KC_ANALOG_MATRIX_VERSION 0x34340004; the reply carries the low byte. */
export const SUPPORTED_ANALOG_VERSION = 0x04;

export type KeychronErrorCode = 'unsupported' | 'timeout' | 'rejected' | 'invalid' | 'closed' | 'unknown';

export class KeychronError extends Error {
  constructor(
    message: string,
    readonly code: KeychronErrorCode = 'unknown',
  ) {
    super(message);
    this.name = 'KeychronError';
  }
}

type Bytes = ArrayLike<number>;

const u16le = (bytes: Bytes, at: number) => (bytes[at] & 0xff) | ((bytes[at + 1] & 0xff) << 8);
const le16 = (value: number) => [value & 0xff, (value >> 8) & 0xff];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

const requireInt = (value: number, min: number, max: number, what: string) => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new KeychronError(`${what} geçersiz: ${value} (${min}–${max} arası olmalı).`, 'invalid');
  }
  return value;
};

/** Most Keychron replies put a status at [2]: 0 ok, 1 fail (KC_SUCCESS / KC_FAIL). */
export const checkStatus = (reply: Bytes, what: string) => {
  if (reply[2] !== 0) throw new KeychronError(`${what}: klavye isteği reddetti.`, 'rejected');
};

/**
 * Commands this app must never send, whatever builds them: firmware update,
 * factory test, profile reset, calibration, factory reset and DIP switch.
 */
export const isForbiddenRequest = (request: Bytes): boolean => {
  const [cmd, sub] = [request[0], request[1]];
  if (cmd === KcCommand.WirelessDfu || cmd === KcCommand.FactoryTest) return true;
  if (cmd === KcCommand.Analog) return sub === 0x1e || (sub >= 0x40 && sub <= 0x42);
  if (cmd === KcCommand.Misc) return sub === 0x0f || sub === 0x10 || sub === 0x11;
  return false;
};

// ---------------------------------------------------------------------------
// Detection

export type KeychronFeatures = {
  /** 0xA0 [1]: PROTOCOL_VERSION (0x02 in the 2025q3 tree). */
  protocolVersion: number;
  /** 0xA1, e.g. "v1.2.1 2025-07-01-12:00:00". */
  firmwareVersion?: string;
  /** Raw 0xA2 bits, see FeatureFlag. */
  featureFlags: number;
  /** Raw 0xA7/0x01 mask, see MiscFlag; 0 when the misc group is missing. */
  miscFlags: number;
  miscVersion?: number;
  /** 0xA9/0x01 low byte; only read when the analog flag is set. */
  analogVersion?: number;
  bluetooth: boolean;
  p24g: boolean;
  keychronRgb: boolean;
  stateNotify: boolean;
  debounce: boolean;
  snapClick: boolean;
  nkro: boolean;
  reportRate: boolean;
  wirelessLpm: boolean;
  /** Hall-effect settings (0xA9) with a profile layout this app understands. */
  analog: boolean;
};

export const encodeProtocolVersion = () => [KcCommand.ProtocolVersion];
export const decodeProtocolVersion = (reply: Bytes) => ({version: reply[1], commandSet: reply[3]});

export const encodeFirmwareVersion = () => [KcCommand.FirmwareVersion];
/** ASCII from [1] up to the first NUL (keychron_raw_hid.c:102). */
export const decodeFirmwareVersion = (reply: Bytes): string => {
  let text = '';
  for (let i = 1; i < reply.length && reply[i] !== 0; i++) text += String.fromCharCode(reply[i]);
  return text.trim();
};

export const encodeSupportFeature = () => [KcCommand.SupportFeature];
/** get_support_feature(&data[1]) writes ptr[0]=0, ptr[1]=low, ptr[2]=high. */
export const decodeSupportFeature = (reply: Bytes) => (reply[2] & 0xff) | ((reply[3] & 0xff) << 8);

export const encodeMiscInfo = () => [KcCommand.Misc, MiscCommand.GetProtocolVersion];
/** keychron_raw_hid.c:173: [2]=0, [3..4]=MISC_PROTOCOL_VERSION LE, [5]=mask. */
export const decodeMiscInfo = (reply: Bytes) => {
  checkStatus(reply, 'Keychron özellikleri');
  return {version: u16le(reply, 3), flags: reply[5]};
};

export const encodeAnalogVersion = () => [KcCommand.Analog, AnalogCommand.GetVersion];
export const decodeAnalogVersion = (reply: Bytes) => reply[2];

export const buildFeatures = (input: {
  protocolVersion: number;
  firmwareVersion?: string;
  featureFlags: number;
  miscFlags?: number;
  miscVersion?: number;
  analogVersion?: number;
}): KeychronFeatures => {
  const f = input.featureFlags;
  const m = input.miscFlags ?? 0;
  return {
    protocolVersion: input.protocolVersion,
    firmwareVersion: input.firmwareVersion,
    featureFlags: f,
    miscFlags: m,
    miscVersion: input.miscVersion,
    analogVersion: input.analogVersion,
    bluetooth: !!(f & FeatureFlag.Bluetooth),
    p24g: !!(f & FeatureFlag.P24g),
    keychronRgb: !!(f & FeatureFlag.KeychronRgb),
    stateNotify: !!(f & FeatureFlag.StateNotify),
    // Misc features are gated on the misc mask: the handlers are compiled under the same conditions.
    debounce: !!(m & MiscFlag.Debounce),
    snapClick: !!(m & MiscFlag.SnapClick),
    nkro: !!(m & MiscFlag.Nkro),
    reportRate: !!(m & MiscFlag.ReportRate),
    wirelessLpm: !!(m & MiscFlag.WirelessLpm),
    analog: !!(f & FeatureFlag.AnalogMatrix) && input.analogVersion === SUPPORTED_ANALOG_VERSION,
  };
};

// ---------------------------------------------------------------------------
// Debounce (debounce/keychron_debounce.c). Applied and saved to EEPROM at once.

/** debounce/keychron_debounce.h:23 */
export const DebounceType = {
  SymDeferGlobal: 0,
  SymDeferPerRow: 1,
  SymDeferPerKey: 2,
  SymEagerPerRow: 3,
  SymEagerPerKey: 4,
  AsymEagerDeferPerKey: 5,
  None: 6,
} as const;

export const DEBOUNCE_TYPES: {value: number; id: string; label: string}[] = [
  {value: 0, id: 'sym_defer_g', label: 'Simetrik gecikmeli, tüm klavye'},
  {value: 1, id: 'sym_defer_pr', label: 'Simetrik gecikmeli, satır başına'},
  {value: 2, id: 'sym_defer_pk', label: 'Simetrik gecikmeli, tuş başına'},
  {value: 3, id: 'sym_eager_pr', label: 'Simetrik anında, satır başına'},
  {value: 4, id: 'sym_eager_pk', label: 'Simetrik anında, tuş başına'},
  {value: 5, id: 'asym_eager_defer_pk', label: 'Asimetrik (basış anında, bırakış gecikmeli), tuş başına'},
  {value: 6, id: 'none', label: 'Debounce yok'},
];

export const DEBOUNCE_MAX_MS = 255;
/** keychron_debounce.c debounce_set(): the asymmetric type clamps the time to 127. */
export const DEBOUNCE_ASYM_MAX_MS = 127;

export type DebounceSettings = {type: number; ms: number};

export const encodeDebounceGet = () => [KcCommand.Misc, MiscCommand.DebounceGet];
/** debounce_rx: [2]=0, [3]=DEBOUNCE_SET_QMK, [4]=type, [5]=time. */
export const decodeDebounce = (reply: Bytes): DebounceSettings => {
  checkStatus(reply, 'Debounce');
  return {type: reply[4], ms: reply[5]};
};
/** Request is [A7, 06, type, time] (no mode byte); a time of 0 behaves as "none". */
export const encodeDebounceSet = ({type, ms}: DebounceSettings) => {
  requireInt(type, 0, DebounceType.None, 'Debounce türü');
  const max = type === DebounceType.AsymEagerDeferPerKey ? DEBOUNCE_ASYM_MAX_MS : DEBOUNCE_MAX_MS;
  return [KcCommand.Misc, MiscCommand.DebounceSet, type, clamp(ms, 0, max)];
};

// ---------------------------------------------------------------------------
// Snap Click (snap_click/snap_click.c). SET only changes RAM; SAVE writes EEPROM.

/** snap_click.c:29 */
export const SnapClickType = {
  None: 0,
  Regular: 1,
  LastInput: 2,
  FirstKey: 3,
  SecondKey: 4,
  Neutral: 5,
} as const;

export const SNAP_CLICK_TYPES: {value: number; label: string}[] = [
  {value: 0, label: 'Kapalı'},
  {value: 1, label: 'Normal (son basılan kazanır, bırakınca diğeri dönmez)'},
  {value: 2, label: 'Son basılan kazanır'},
  {value: 3, label: 'Birinci tuş öncelikli'},
  {value: 4, label: 'İkinci tuş öncelikli'},
  {value: 5, label: 'Nötr (ikisi birden basılınca hiçbiri)'},
];

/** Pairs per GET/SET report (snap_click.c snap_click_get: count > 9 fails). */
export const SNAP_CLICK_CHUNK = 9;
/** Default SNAP_CLICK_COUNT (snap_click/eeconfig_snap_click.h); the real value comes from GET_INFO. */
export const SNAP_CLICK_DEFAULT_COUNT = 20;

/** Keys are 8-bit basic keycodes (snap_click_config_t.key is uint8_t). */
export type SnapClickEntry = {type: number; key1: number; key2: number};

export const encodeSnapClickInfo = () => [KcCommand.Misc, MiscCommand.SnapClickGetInfo];
/** [2]=status, [3]=SNAP_CLICK_COUNT. */
export const decodeSnapClickInfo = (reply: Bytes): number => {
  checkStatus(reply, 'Snap Click');
  return reply[3];
};

export const encodeSnapClickGet = (start: number, count: number) => {
  requireInt(count, 1, SNAP_CLICK_CHUNK, 'Snap Click sayısı');
  requireInt(start, 0, 255 - count, 'Snap Click başlangıcı');
  return [KcCommand.Misc, MiscCommand.SnapClickGet, start, count];
};
/** snap_click_get copies to &data[3]: reply [3..] = count × (type, key1, key2); status at [2]. */
export const decodeSnapClickGet = (reply: Bytes, count: number): SnapClickEntry[] => {
  checkStatus(reply, 'Snap Click');
  return Array.from({length: count}, (_, i) => ({type: reply[3 + i * 3], key1: reply[4 + i * 3], key2: reply[5 + i * 3]}));
};

/** Throws on entries the firmware would refuse (snap_click_set validation). */
export const validateSnapClickEntry = (entry: SnapClickEntry) => {
  requireInt(entry.type, 0, SnapClickType.Neutral, 'Snap Click türü');
  if (entry.type === SnapClickType.None) return;
  requireInt(entry.key1, 1, 0xff, 'Snap Click birinci tuşu');
  requireInt(entry.key2, 1, 0xff, 'Snap Click ikinci tuşu');
};

export const encodeSnapClickSet = (start: number, entries: SnapClickEntry[]) => {
  requireInt(entries.length, 1, SNAP_CLICK_CHUNK, 'Snap Click sayısı');
  requireInt(start, 0, 255 - entries.length, 'Snap Click başlangıcı');
  entries.forEach(validateSnapClickEntry);
  // A cleared slot is stored as zeros so it reads back the same.
  const bytes = entries.flatMap((e) => (e.type === SnapClickType.None ? [0, 0, 0] : [e.type, e.key1, e.key2]));
  return [KcCommand.Misc, MiscCommand.SnapClickSet, start, entries.length, ...bytes];
};

export const encodeSnapClickSave = () => [KcCommand.Misc, MiscCommand.SnapClickSave];

// ---------------------------------------------------------------------------
// NKRO (nkro.c). Builds with APDAPTIVE_NKRO_ENABLE (keychron_common.mk) refuse SET.

export type NkroState = {enabled: boolean; /** SET is accepted (NKRO_ENABLE without adaptive NKRO). */ toggleable: boolean; adaptive: boolean};

export const encodeNkroGet = () => [KcCommand.Misc, MiscCommand.NkroGet];
/** [3] bit0 enabled, bit1 toggleable, bit2 adaptive. */
export const decodeNkro = (reply: Bytes): NkroState => {
  checkStatus(reply, 'NKRO');
  return {enabled: !!(reply[3] & 1), toggleable: !!(reply[3] & 2), adaptive: !!(reply[3] & 4)};
};
export const encodeNkroSet = (enabled: boolean) => [KcCommand.Misc, MiscCommand.NkroSet, enabled ? 1 : 0];

// ---------------------------------------------------------------------------
// USB report rate (usb_report_rate.c). Saved to EEPROM at once.

/** Divider 0..6; polling interval is 2^div USB microframes of 125 µs, so 8000 Hz >> div. */
export const REPORT_RATE_MAX_DIVIDER = 6;
export const reportRateHz = (divider: number) => 8000 >> divider;

export type ReportRate = {divider: number; /** Reply byte [4]; the firmware always sends 0x7F (inferred: dividers 0–6 allowed). */ supportedMask: number};

export const encodeReportRateGet = () => [KcCommand.Misc, MiscCommand.ReportRateGet];
/** report_rate_get(&data[2]) writes [3]=div, [4]=0x7F; status at [2]. */
export const decodeReportRate = (reply: Bytes): ReportRate => {
  checkStatus(reply, 'Rapor hızı');
  return {divider: reply[3], supportedMask: reply[4]};
};
export const encodeReportRateSet = (divider: number) => [KcCommand.Misc, MiscCommand.ReportRateSet, requireInt(divider, 0, REPORT_RATE_MAX_DIVIDER, 'Rapor hızı')];

// ---------------------------------------------------------------------------
// Wireless low power settings (wireless/wireless.c:665). Saved to EEPROM at once.

/** wireless_lpm_set rejects backlit < 5 or idle < 60 (seconds). */
export const LPM_MIN_BACKLIGHT_SECONDS = 5;
export const LPM_MIN_IDLE_SECONDS = 60;
export const LPM_MAX_SECONDS = 0xffff;
/** Firmware defaults: CONNECTED_BACKLIGHT_DISABLE_TIMEOUT 600, CONNECTED_IDLE_TIME 7200. */
export const LPM_DEFAULTS = {backlightOffSeconds: 600, idleSleepSeconds: 7200};

export type WirelessLpm = {backlightOffSeconds: number; idleSleepSeconds: number};

export const encodeWirelessLpmGet = () => [KcCommand.Misc, MiscCommand.WirelessLpmGet];
/** wireless_lpm_get(&data[2]) copies u16 LE values to [3..4] and [5..6]. */
export const decodeWirelessLpm = (reply: Bytes): WirelessLpm => {
  checkStatus(reply, 'Kablosuz güç ayarı');
  return {backlightOffSeconds: u16le(reply, 3), idleSleepSeconds: u16le(reply, 5)};
};
/** wireless_lpm_set reads u16 LE from [2..3] and [4..5]. Values are clamped to the firmware's limits. */
export const encodeWirelessLpmSet = ({backlightOffSeconds, idleSleepSeconds}: WirelessLpm) => [
  KcCommand.Misc,
  MiscCommand.WirelessLpmSet,
  ...le16(clamp(backlightOffSeconds, LPM_MIN_BACKLIGHT_SECONDS, LPM_MAX_SECONDS)),
  ...le16(clamp(idleSleepSeconds, LPM_MIN_IDLE_SECONDS, LPM_MAX_SECONDS)),
];

// ---------------------------------------------------------------------------
// Hall-effect (analog matrix) group 0xA9: analog_matrix.c, profile.c, analog_matrix_type.h.

/** Basic key mode (analog_matrix_type.h AKM_*). 0 on a key means "use the profile's global mode". */
export const HeMode = {Global: 0, Regular: 1, Rapid: 2} as const;
/** Advanced mode nibble stored per key; 0 means none. */
export const HeAdvMode = {None: 0, Dks: 3, Gamepad: 4, Toggle: 5} as const;

/** All travel values are in 0.1 mm. Full travel is 4.0 mm (analog_matrix.h FULL_TRAVEL_UNIT 40). */
export const HE_FULL_TRAVEL = 40;
/** profile_set_traval accepts act_pt 0..39; 0 on a key means "inherit", the global value must be ≥ 1 (profile_init resets 0). */
export const HE_ACTUATION_MIN = 1;
export const HE_ACTUATION_MAX = 39;
/** Sensitivities are 6-bit fields the setter does not check; profile_init resets 0 or > 39, so 1..39 is the safe range. */
export const HE_SENSITIVITY_MIN = 1;
export const HE_SENSITIVITY_MAX = 39;
/** analog_matrix.h DEFAULT_ACTUATION_POINT / DEFAULT_RAPID_TRIGGER_SENSITIVITY. */
export const HE_DEFAULT_ACTUATION = 20;
export const HE_DEFAULT_SENSITIVITY = 4;
/** GET_PROFILE_RAW payload starts at [6]: at most 26 bytes fit (the firmware does not check this). */
export const HE_RAW_CHUNK = 26;
export const HE_PROFILE_NAME_BYTES = 30;
/** profile_set_name: len > 28 fails. */
export const HE_PROFILE_NAME_MAX = 28;
/** SET_TRAVAL row masks start at [8], 3 bytes per row: 8 rows fit in one report. */
export const HE_MAX_ROWS = 8;
export const HE_MAX_COLS = 24;

export type HeProfilesInfo = {current: number; count: number; profileSize: number; okmcCount: number; socdCount: number};

/** analog_key_config_t, 4 bytes. On a key, 0 in mode/actuation/sensitivities means "inherit the global value". */
export type HeKeyConfig = {
  mode: number;
  /** Actuation point, 0.1 mm. */
  actuation: number;
  /** Rapid Trigger press sensitivity, 0.1 mm. */
  sensitivity: number;
  /** Rapid Trigger release sensitivity, 0.1 mm. */
  releaseSensitivity: number;
  advMode: number;
  /** DKS slot, gamepad axis or 0 (kept as is). */
  advData: number;
};

export type HeProfile = {
  index: number;
  global: HeKeyConfig;
  /** [row][col] */
  keys: HeKeyConfig[][];
  /** Dynamic keystroke (okmc_config_t, 19 bytes each), kept raw. */
  okmc: number[][];
  /** SOCD pairs (socd_config_t, 3 bytes each), kept raw. */
  socd: number[][];
  name: string;
  crc16: number;
};

export type HeProfileLayout = {size: number; keysOffset: number; okmcOffset: number; socdOffset: number; nameOffset: number; crcOffset: number};

/**
 * analog_matrix_profile_t: global(4) key_config[rows][cols](4 each) okmc[n](19)
 * socd[n](3) name[30] crc16(2); equals PROFILE_SIZE in analog_matrix_eeconfig.h.
 */
export const heProfileLayout = (rows: number, cols: number, okmcCount: number, socdCount: number): HeProfileLayout => {
  const keysOffset = 4;
  const okmcOffset = keysOffset + rows * cols * 4;
  const socdOffset = okmcOffset + okmcCount * 19;
  const nameOffset = socdOffset + socdCount * 3;
  const crcOffset = nameOffset + HE_PROFILE_NAME_BYTES;
  return {size: crcOffset + 2, keysOffset, okmcOffset, socdOffset, nameOffset, crcOffset};
};

/**
 * Packed GCC bit-fields, LSB first (analog_matrix_type.h:82):
 * byte0 = mode:2 | act_pt:6; bits 8..13 rpd_trig_sen; bits 14..19
 * rpd_trig_sen_deact (straddles bytes 1–2); bits 20..23 adv_mode; byte3 data.
 * Placement is inferred from the ABI; sizeof == 4 is confirmed by PROFILE_SIZE.
 */
export const decodeKeyConfig = (bytes: Bytes, at = 0): HeKeyConfig => {
  const [b0, b1, b2, b3] = [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]];
  return {
    mode: b0 & 0x03,
    actuation: (b0 >> 2) & 0x3f,
    sensitivity: b1 & 0x3f,
    releaseSensitivity: ((b1 >> 6) & 0x03) | ((b2 & 0x0f) << 2),
    advMode: (b2 >> 4) & 0x0f,
    advData: b3 & 0xff,
  };
};

export const encodeKeyConfig = (c: HeKeyConfig): number[] => [
  (c.mode & 0x03) | ((c.actuation & 0x3f) << 2),
  (c.sensitivity & 0x3f) | ((c.releaseSensitivity & 0x03) << 6),
  ((c.releaseSensitivity >> 2) & 0x0f) | ((c.advMode & 0x0f) << 4),
  c.advData & 0xff,
];

export const encodeProfilesInfo = () => [KcCommand.Analog, AnalogCommand.GetProfilesInfo];
/** analog_matrix.c:873: [2]=current, [3]=count, [4..5]=PROFILE_SIZE LE, [6]=OKMC_COUNT, [7]=SOCD_COUNT. No status byte. */
export const decodeProfilesInfo = (reply: Bytes): HeProfilesInfo => ({
  current: reply[2],
  count: reply[3],
  profileSize: u16le(reply, 4),
  okmcCount: reply[6],
  socdCount: reply[7],
});

/** Saves the current profile index to EEPROM at once (profile_select). */
export const encodeSelectProfile = (index: number) => [KcCommand.Analog, AnalogCommand.SelectProfile, requireInt(index, 0, 255, 'Profil')];

/** [A9, 12, idx, offset LE, size]; the reply has no status, the payload is at [6]. */
export const encodeProfileRawGet = (index: number, offset: number, size: number) => {
  requireInt(index, 0, 255, 'Profil');
  requireInt(size, 1, HE_RAW_CHUNK, 'Okuma boyu');
  requireInt(offset, 0, 0xffff - size, 'Okuma konumu');
  return [KcCommand.Analog, AnalogCommand.GetProfileRaw, index, ...le16(offset), size];
};
export const decodeProfileRawChunk = (reply: Bytes, size: number): number[] => Array.from({length: size}, (_, i) => reply[6 + i]);

const decodeName = (bytes: Bytes, at: number) => {
  const raw: number[] = [];
  for (let i = 0; i < HE_PROFILE_NAME_BYTES && bytes[at + i]; i++) raw.push(bytes[at + i]);
  return new TextDecoder().decode(new Uint8Array(raw));
};

/** Decodes a whole profile read with GET_PROFILE_RAW. */
export const decodeProfile = (bytes: Bytes, options: {index: number; rows: number; cols: number; okmcCount: number; socdCount: number}): HeProfile => {
  const {index, rows, cols, okmcCount, socdCount} = options;
  const layout = heProfileLayout(rows, cols, okmcCount, socdCount);
  if (bytes.length < layout.size) throw new KeychronError(`Profil verisi eksik (${bytes.length}/${layout.size} bayt).`, 'invalid');
  const slice = (from: number, length: number) => Array.from({length}, (_, i) => bytes[from + i]);
  return {
    index,
    global: decodeKeyConfig(bytes, 0),
    keys: Array.from({length: rows}, (_, r) => Array.from({length: cols}, (_, c) => decodeKeyConfig(bytes, layout.keysOffset + (r * cols + c) * 4))),
    okmc: Array.from({length: okmcCount}, (_, i) => slice(layout.okmcOffset + i * 19, 19)),
    socd: Array.from({length: socdCount}, (_, i) => slice(layout.socdOffset + i * 3, 3)),
    name: decodeName(bytes, layout.nameOffset),
    crc16: u16le(bytes, layout.crcOffset),
  };
};

/** Encodes a profile back to bytes (used by the emulator and tests). */
export const encodeProfile = (profile: HeProfile): number[] => {
  const rows = profile.keys.length;
  const cols = profile.keys[0]?.length ?? 0;
  const layout = heProfileLayout(rows, cols, profile.okmc.length, profile.socd.length);
  const out = new Array<number>(layout.size).fill(0);
  out.splice(0, 4, ...encodeKeyConfig(profile.global));
  profile.keys.forEach((row, r) => row.forEach((key, c) => out.splice(layout.keysOffset + (r * cols + c) * 4, 4, ...encodeKeyConfig(key))));
  profile.okmc.forEach((entry, i) => out.splice(layout.okmcOffset + i * 19, 19, ...entry.slice(0, 19)));
  profile.socd.forEach((entry, i) => out.splice(layout.socdOffset + i * 3, 3, ...entry.slice(0, 3)));
  encodeProfileNameBytes(profile.name).forEach((b, i) => (out[layout.nameOffset + i] = b));
  out.splice(layout.crcOffset, 2, ...le16(profile.crc16));
  return out;
};

/** UTF-8, cut to 28 bytes without splitting a character. */
export const encodeProfileNameBytes = (name: string): number[] => {
  const out: number[] = [];
  for (const char of name) {
    const bytes = Array.from(new TextEncoder().encode(char));
    if (out.length + bytes.length > HE_PROFILE_NAME_MAX) break;
    out.push(...bytes);
  }
  return out;
};

/** [A9, 13, idx, len, name...]; RAM only until SAVE_PROFILE. */
export const encodeSetProfileName = (index: number, name: string) => {
  const bytes = encodeProfileNameBytes(name);
  return [KcCommand.Analog, AnalogCommand.SetProfileName, requireInt(index, 0, 255, 'Profil'), bytes.length, ...bytes];
};

export type HeTravelSettings = {mode: number; actuation: number; sensitivity: number; releaseSensitivity: number};

const clampTravel = (value: number, inheritable: boolean, min: number, max: number) => (inheritable && Math.round(value) <= 0 ? 0 : clamp(value, min, max));

/** Brings values into the firmware's safe ranges. Keys may use 0 for "inherit"; the global config may not. */
export const normalizeTravel = (s: HeTravelSettings, scope: 'global' | 'keys'): HeTravelSettings => {
  const keys = scope === 'keys';
  const mode = requireInt(s.mode, keys ? HeMode.Global : HeMode.Regular, HeMode.Rapid, 'Tuş modu');
  return {
    mode,
    actuation: clampTravel(s.actuation, keys, HE_ACTUATION_MIN, HE_ACTUATION_MAX),
    sensitivity: clampTravel(s.sensitivity, keys, HE_SENSITIVITY_MIN, HE_SENSITIVITY_MAX),
    releaseSensitivity: clampTravel(s.releaseSensitivity, keys, HE_SENSITIVITY_MIN, HE_SENSITIVITY_MAX),
  };
};

export type MatrixPosition = {row: number; col: number};

/** 24-bit little-endian column mask per row, copied into a uint32 by the firmware (analog_matrix.c:909). */
export const encodeRowMasks = (keys: MatrixPosition[], rows: number): number[] => {
  requireInt(rows, 1, HE_MAX_ROWS, 'Satır sayısı');
  const masks = new Array<number>(rows).fill(0);
  for (const {row, col} of keys) {
    requireInt(row, 0, rows - 1, 'Satır');
    requireInt(col, 0, HE_MAX_COLS - 1, 'Sütun');
    masks[row] |= 1 << col;
  }
  return masks.flatMap((m) => [m & 0xff, (m >> 8) & 0xff, (m >> 16) & 0xff]);
};

/**
 * SET_TRAVAL [A9, 14, profile, mode, act, sens, rls_sens, entire, rowmask×rows].
 * All rows fit in one report for up to 8 rows. RAM only until SAVE_PROFILE.
 * Firmware quirk: the global branch does not refresh the live key state
 * (profile_set_traval never calls update_key_config for it).
 */
export const encodeSetTravel = (profile: number, settings: HeTravelSettings, target: 'global' | {keys: MatrixPosition[]; rows: number}) => {
  requireInt(profile, 0, 255, 'Profil');
  const global = target === 'global';
  const s = normalizeTravel(settings, global ? 'global' : 'keys');
  const head = [KcCommand.Analog, AnalogCommand.SetTravel, profile, s.mode, s.actuation, s.sensitivity, s.releaseSensitivity, global ? 1 : 0];
  return global ? head : [...head, ...encodeRowMasks(target.keys, target.rows)];
};

/** Writes the profile (all of it) to EEPROM. */
export const encodeSaveProfile = (index: number) => [KcCommand.Analog, AnalogCommand.SaveProfile, requireInt(index, 0, 255, 'Profil')];

export type RealtimeTravel = {
  row: number;
  col: number;
  /** Current depth, 0.1 mm (travel / TRAVEL_SCALE). */
  travel: number;
  /** Firmware's internal travel, 1/6 of 0.1 mm. */
  rawTravel: number;
  adc: number;
  zeroTravel: number;
  fullTravel: number;
  pressed: boolean;
};

export const encodeRealtimeTravel = (row: number, col: number) => [KcCommand.Analog, AnalogCommand.GetRealtimeTravel, requireInt(row, 0, 255, 'Satır'), requireInt(col, 0, 255, 'Sütun')];
/** get_realtime_travel (analog_matrix.c:786): [2]=status, [3]=row, [4]=col, [5]=travel, [6]=raw, [7..12]=u16 LE adc/zero/full, [13]=0x11 pressed. */
export const decodeRealtimeTravel = (reply: Bytes): RealtimeTravel => {
  checkStatus(reply, 'Tuş derinliği');
  return {
    row: reply[3],
    col: reply[4],
    travel: reply[5],
    rawTravel: reply[6],
    adc: u16le(reply, 7),
    zeroTravel: u16le(reply, 9),
    fullTravel: u16le(reply, 11),
    pressed: reply[13] === 0x11,
  };
};

/**
 * What the firmware actually uses for a key, resolving "inherit" the way
 * update_key_config() does (analog_matrix.c:163). `mode` may be an
 * advanced mode (3–5) when one is set on the key.
 */
export const effectiveKeyConfig = (profile: HeProfile, row: number, col: number): HeTravelSettings & {advMode: number} => {
  const key = profile.keys[row][col];
  const g = profile.global;
  return {
    mode: key.advMode || (key.mode === HeMode.Global ? g.mode : key.mode),
    advMode: key.advMode,
    actuation: key.actuation || g.actuation,
    sensitivity: key.sensitivity || g.sensitivity,
    releaseSensitivity: key.releaseSensitivity || g.releaseSensitivity || g.sensitivity,
  };
};

/** Groups keys by their stored travel settings (used to re-apply them live). */
export const groupKeysBySettings = (profile: HeProfile): {settings: HeTravelSettings; keys: MatrixPosition[]}[] => {
  const groups = new Map<string, {settings: HeTravelSettings; keys: MatrixPosition[]}>();
  profile.keys.forEach((row, r) =>
    row.forEach((k, c) => {
      const settings = {mode: k.mode, actuation: k.actuation, sensitivity: k.sensitivity, releaseSensitivity: k.releaseSensitivity};
      const id = `${k.mode}:${k.actuation}:${k.sensitivity}:${k.releaseSensitivity}`;
      const group = groups.get(id) ?? {settings, keys: []};
      group.keys.push({row: r, col: c});
      groups.set(id, group);
    }),
  );
  return [...groups.values()];
};
