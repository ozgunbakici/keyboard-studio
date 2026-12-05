/**
 * Software model of Keychron's raw HID extensions (0xA0–0xA9), written after
 * Keychron/qmk_firmware branch 2025q3, keyboards/keychron/common/
 * (keychron_raw_hid.c, debounce/, snap_click/, nkro.c, usb_report_rate.c,
 * wireless/wireless.c, analog_matrix/). It answers in place like the
 * firmware's via_command_kb() hook and keeps RAM and "EEPROM" apart, so tests
 * can check what survives a replug. Calibration, profile reset, DFU and
 * factory test are not modelled: they answer like unsupported commands.
 */

const KC_PROTOCOL_VERSION = 0x02;
const QMK_COMMAND_SET = 2;
const MISC_PROTOCOL_VERSION = 0x0002;
const ANALOG_VERSION_LOW_BYTE = 0x04;

/** Same bit layout as the firmware's analog_key_config_t, kept as fields. */
export type KeyConfigFields = {mode: number; actPt: number; sens: number; sensDeact: number; advMode: number; advData: number};

type Profile = {global: KeyConfigFields; keys: KeyConfigFields[][]; okmc: Uint8Array; socd: Uint8Array; name: Uint8Array; crc16: number};

export type KeychronFirmwareConfig = {
  firmwareVersion: string;
  /** 16-bit 0xA2 flags. */
  featureFlags: number;
  /** 0xA7/0x01 mask. */
  miscFlags: number;
  debounce?: {type: number; ms: number};
  snapClickCount?: number;
  nkro?: {enabled: boolean; toggleable: boolean; adaptive: boolean};
  reportRateDivider?: number;
  wirelessLpm?: {backlit: number; idle: number};
  analog?: {
    rows: number;
    cols: number;
    profileCount: number;
    okmcCount: number;
    socdCount: number;
    /** profile_gobal_mode[] */
    globalModes: number[];
    /** default_profiles[p][r][c] codes: bits 0–1 mode, 2–4 adv mode, 5+ gamepad axis (xinput_keycodes.h). */
    defaultKeyCodes?: (profile: number, row: number, col: number) => number;
    /** Zero/full travel ADC values reported by GET_REALTIME_TRAVEL. */
    zeroTravel?: number;
    fullTravel?: number;
  };
};

const emptyKey = (): KeyConfigFields => ({mode: 0, actPt: 0, sens: 0, sensDeact: 0, advMode: 0, advData: 0});

/** Packs analog_key_config_t exactly like GCC lays out the packed bit-fields. */
const packKey = (k: KeyConfigFields): number[] => {
  const bits = (k.mode & 3) | ((k.actPt & 63) << 2) | ((k.sens & 63) << 8) | ((k.sensDeact & 63) << 14) | ((k.advMode & 15) << 20) | ((k.advData & 255) << 24);
  return [bits & 0xff, (bits >>> 8) & 0xff, (bits >>> 16) & 0xff, (bits >>> 24) & 0xff];
};

const cloneProfile = (p: Profile): Profile => ({
  global: {...p.global},
  keys: p.keys.map((row) => row.map((k) => ({...k}))),
  okmc: p.okmc.slice(),
  socd: p.socd.slice(),
  name: p.name.slice(),
  crc16: p.crc16,
});

export class KeychronFirmware {
  readonly config: KeychronFirmwareConfig;
  /** Every Keychron report received, for tests. */
  readonly log: number[][] = [];

  private debounce: {type: number; ms: number};
  private eepromDebounce: {type: number; ms: number};
  private snapRam: Uint8Array;
  private snapEeprom: Uint8Array;
  private nkro: {enabled: boolean; toggleable: boolean; adaptive: boolean};
  private reportRate: number;
  private lpm: {backlit: number; idle: number};
  private eepromLpm: {backlit: number; idle: number};
  private profiles: Profile[] = [];
  private eepromProfiles: Profile[] = [];
  private currentProfile = 0;
  private eepromCurrentProfile = 0;
  /** What the scan loop uses per key (analog_key_matrix), refreshed like update_key_config(). */
  private live: {mode: number; act: number; sens: number; rls: number}[][] = [];
  private travel = new Map<string, number>();
  /** Optional time-based key motion for the demo's live depth view. */
  motion: ((row: number, col: number, now: number) => number | undefined) | null = null;

  constructor(config: KeychronFirmwareConfig) {
    this.config = config;
    this.debounce = {...(config.debounce ?? {type: 4, ms: 5})};
    this.eepromDebounce = {...this.debounce};
    this.snapRam = new Uint8Array((config.snapClickCount ?? 0) * 3);
    this.snapEeprom = this.snapRam.slice();
    this.nkro = {...(config.nkro ?? {enabled: true, toggleable: false, adaptive: true})};
    this.reportRate = config.reportRateDivider ?? 3;
    this.lpm = {...(config.wirelessLpm ?? {backlit: 600, idle: 7200})};
    this.eepromLpm = {...this.lpm};
    if (config.analog) {
      for (let p = 0; p < config.analog.profileCount; p++) this.profiles.push(this.defaultProfile(p));
      this.eepromProfiles = this.profiles.map(cloneProfile);
      this.updateTravelConfigs();
    }
  }

  // -------------------------------------------------------------------------
  // Test helpers

  /** Simulates unplugging: RAM is reloaded from "EEPROM" (profile_init, snap_click_init, …). */
  replug() {
    this.debounce = {...this.eepromDebounce};
    this.snapRam = this.snapEeprom.slice();
    this.lpm = {...this.eepromLpm};
    this.profiles = this.eepromProfiles.map(cloneProfile);
    this.currentProfile = this.eepromCurrentProfile;
    this.updateTravelConfigs();
  }

  /** Key depth in 0.1 mm for GET_REALTIME_TRAVEL. */
  setKeyTravel(row: number, col: number, travel: number) {
    this.travel.set(`${row},${col}`, travel);
  }

  get activeProfile() {
    return this.currentProfile;
  }
  get savedDebounce() {
    return {...this.eepromDebounce};
  }
  get savedSnapClicks() {
    return Array.from(this.snapEeprom);
  }
  get savedLpm() {
    return {...this.eepromLpm};
  }
  get nkroEnabled() {
    return this.nkro.enabled;
  }
  get currentReportRate() {
    return this.reportRate;
  }
  /** Raw RAM bytes of a profile (what GET_PROFILE_RAW returns). */
  profileBytes(index: number, saved = false) {
    return this.serialize((saved ? this.eepromProfiles : this.profiles)[index]);
  }
  /** Effective settings the scan loop uses right now, in 0.1 mm. */
  liveKey(row: number, col: number) {
    return {...this.live[row][col]};
  }

  // -------------------------------------------------------------------------

  /** Handles one report in place. Returns false for ids that fall through to VIA. */
  handle(data: Uint8Array): boolean {
    const cmd = data[0];
    if (cmd < 0xa0 || cmd > 0xab) return false;
    this.log.push(Array.from(data));
    switch (cmd) {
      case 0xa0:
        data[1] = KC_PROTOCOL_VERSION;
        data[2] = 0;
        data[3] = QMK_COMMAND_SET;
        return true;
      case 0xa1: {
        const text = this.config.firmwareVersion.slice(0, 30);
        data.fill(0, 1);
        for (let i = 0; i < text.length; i++) data[1 + i] = text.charCodeAt(i) & 0x7f;
        return true;
      }
      case 0xa2:
        data[1] = 0;
        data[2] = this.config.featureFlags & 0xff;
        data[3] = (this.config.featureFlags >> 8) & 0xff;
        return true;
      case 0xa3:
        data[1] = 0;
        data[2] = 0;
        return true;
      case 0xa7:
        this.misc(data);
        return true;
      case 0xa9:
        if (!this.config.analog) return false;
        this.analog(data);
        return true;
      default:
        // 0xA8 (RGB), 0xAA (wireless DFU), 0xAB (factory test): not modelled.
        return false;
    }
  }

  private misc(data: Uint8Array) {
    const flags = this.config.miscFlags;
    const sub = data[1];
    const unknown = () => {
      // keychron_raw_hid.c:230
      data[0] = 0xff;
      data[1] = 0x00;
    };
    switch (sub) {
      case 0x01:
        data[2] = 0;
        data[3] = MISC_PROTOCOL_VERSION & 0xff;
        data[4] = MISC_PROTOCOL_VERSION >> 8;
        data[5] = flags;
        return;
      case 0x05:
      case 0x06:
        if (!(flags & 0x04)) return unknown();
        if (sub === 0x05) {
          data[2] = 0;
          data[3] = 0;
          data[4] = this.debounce.type;
          data[5] = this.debounce.ms;
        } else if (data[2] < 7) {
          this.debounce = {type: data[2], ms: data[2] === 5 ? Math.min(data[3], 127) : data[3]};
          this.eepromDebounce = {...this.debounce};
          data[2] = 0;
        } else data[2] = 1;
        return;
      case 0x07:
      case 0x08:
      case 0x09:
      case 0x0a:
        if (!(flags & 0x08)) return unknown();
        data[2] = this.snapClick(sub, data) ? 0 : 1;
        return;
      case 0x0b:
      case 0x0c:
        if (!(flags & 0x10)) return unknown();
        if (sub === 0x0b) {
          data.set([this.lpm.backlit & 0xff, this.lpm.backlit >> 8, this.lpm.idle & 0xff, this.lpm.idle >> 8], 3);
          data[2] = 0;
        } else {
          const backlit = data[2] | (data[3] << 8);
          const idle = data[4] | (data[5] << 8);
          if (backlit < 5 || idle < 60) {
            this.lpm = {...this.eepromLpm};
            data[2] = 1;
          } else {
            this.lpm = {backlit, idle};
            this.eepromLpm = {...this.lpm};
            data[2] = 0;
          }
        }
        return;
      case 0x0d:
      case 0x0e:
        if (!(flags & 0x20)) return unknown();
        if (sub === 0x0d) {
          data[3] = this.reportRate;
          data[4] = 0x7f;
          data[2] = 0;
        } else if (data[2] > 6) data[2] = 1;
        else {
          this.reportRate = data[2];
          data[2] = 0;
        }
        return;
      case 0x12:
        data[2] = 0;
        data[3] = (this.nkro.enabled ? 1 : 0) | (this.nkro.toggleable ? 2 : 0) | (this.nkro.adaptive ? 4 : 0);
        return;
      case 0x13:
        if (data[2] > 1 || !this.nkro.toggleable) data[2] = 1;
        else {
          this.nkro.enabled = data[2] === 1;
          data[2] = 0;
        }
        return;
      default:
        unknown();
    }
  }

  /** snap_click_rx; the caller writes the status to [2]. */
  private snapClick(sub: number, data: Uint8Array): boolean {
    const count = this.snapRam.length / 3;
    const start = data[2];
    const n = data[3];
    switch (sub) {
      case 0x07:
        data[3] = count;
        return true;
      case 0x08:
        if (n > 9 || start + n > count) return false;
        data.set(this.snapRam.subarray(start * 3, (start + n) * 3), 3);
        return true;
      case 0x09: {
        if (n > 9 || start + n > count) return false;
        for (let i = 0; i < n; i++) {
          const [type, k1, k2] = data.subarray(4 + i * 3, 7 + i * 3);
          if (type >= 6 || (type !== 0 && (k1 === 0 || k2 === 0))) return false;
        }
        this.snapRam.set(data.subarray(4, 4 + n * 3), start * 3);
        return true;
      }
      default:
        this.snapEeprom = this.snapRam.slice();
        return true;
    }
  }

  private analog(data: Uint8Array) {
    const a = this.config.analog!;
    const ok = (success: boolean) => (data[2] = success ? 0 : 1);
    switch (data[1]) {
      case 0x01:
        data[2] = ANALOG_VERSION_LOW_BYTE;
        return;
      case 0x10: {
        const size = this.profileSize();
        data.set([this.currentProfile, a.profileCount, size & 0xff, size >> 8, a.okmcCount, a.socdCount], 2);
        return;
      }
      case 0x11: {
        const index = data[2];
        if (index >= a.profileCount) return ok(false);
        if (index !== this.currentProfile) {
          this.currentProfile = index;
          this.eepromCurrentProfile = index;
          this.updateTravelConfigs();
        }
        return ok(true);
      }
      case 0x12: {
        // profile_get_raw_data: no status byte; payload at [6].
        const [index, offset, size] = [data[2], data[3] | (data[4] << 8), data[5]];
        if (index >= a.profileCount || offset + size > this.profileSize() * a.profileCount) return;
        const bytes = this.serialize(this.profiles[index]);
        for (let i = 0; i < size && 6 + i < data.length; i++) data[6 + i] = bytes[offset + i] ?? 0;
        return;
      }
      case 0x13: {
        const [index, len] = [data[2], data[3]];
        if (index >= a.profileCount || len > 28) return ok(false);
        this.profiles[index].name.fill(0);
        this.profiles[index].name.set(data.subarray(4, 4 + len));
        return ok(true);
      }
      case 0x14:
        return ok(this.setTravel(data));
      case 0x1f: {
        const index = data[2];
        if (index >= a.profileCount) return ok(false);
        this.eepromProfiles[index] = cloneProfile(this.profiles[index]);
        return ok(true);
      }
      case 0x30: {
        const [row, col] = [data[2], data[3]];
        if (row >= a.rows || col >= a.cols) return ok(false);
        const travel = Math.max(0, Math.min(40, Math.round(this.motion?.(row, col, Date.now()) ?? this.travel.get(`${row},${col}`) ?? 0)));
        const raw = travel * 6;
        const zero = a.zeroTravel ?? 3000;
        const full = a.fullTravel ?? 2100;
        const adc = Math.round(zero - ((zero - full) * travel) / 40);
        data.set([row, col, travel, raw, adc & 0xff, adc >> 8, zero & 0xff, zero >> 8, full & 0xff, full >> 8], 3);
        data[13] = travel > 0 && raw >= this.live[row][col].act * 6 ? 0x11 : 0x10;
        return ok(true);
      }
      default:
        // Unknown or unmodelled sub-commands come back unchanged, like analog_matrix_rx.
        return;
    }
  }

  /** profile_set_traval */
  private setTravel(data: Uint8Array): boolean {
    const a = this.config.analog!;
    const [index, mode, act, sens, rls, entire] = data.subarray(2, 8);
    if (index >= a.profileCount || mode > 2 || act > 39 || (entire && mode === 0)) return false;
    const profile = this.profiles[index];
    if (entire) {
      Object.assign(profile.global, {mode, actPt: act & 63, sens: sens & 63, sensDeact: rls & 63});
      // Like the firmware, the live key state is not refreshed here.
      return true;
    }
    for (let r = 0; r < a.rows; r++) {
      const mask = data[8 + r * 3] | (data[9 + r * 3] << 8) | (data[10 + r * 3] << 16);
      for (let c = 0; c < a.cols; c++) {
        if (!(mask & (1 << c))) continue;
        Object.assign(profile.keys[r][c], {mode, actPt: act & 63, sens: sens & 63, sensDeact: rls & 63});
        if (index === this.currentProfile) this.updateKey(r, c);
      }
    }
    return true;
  }

  private profileSize() {
    const a = this.config.analog!;
    return 2 + 4 * (a.rows * a.cols + 1) + 30 + 19 * a.okmcCount + 3 * a.socdCount;
  }

  private serialize(p: Profile): number[] {
    const out = [...packKey(p.global)];
    p.keys.forEach((row) => row.forEach((k) => out.push(...packKey(k))));
    out.push(...p.okmc, ...p.socd, ...p.name, p.crc16 & 0xff, p.crc16 >> 8);
    return out;
  }

  /** profile_reset() defaults (not reachable over HID here). */
  private defaultProfile(index: number): Profile {
    const a = this.config.analog!;
    const keys = Array.from({length: a.rows}, (_, r) =>
      Array.from({length: a.cols}, (_, c) => {
        const code = a.defaultKeyCodes?.(index, r, c) ?? 0;
        const key = emptyKey();
        key.mode = code & 3;
        key.advMode = (code >> 2) & 7;
        if (key.advMode === 4) key.advData = (code >> 5) & 0xff;
        return key;
      }),
    );
    return {
      global: {mode: a.globalModes[index] ?? 1, actPt: 20, sens: 4, sensDeact: 4, advMode: 0, advData: 0},
      keys,
      okmc: new Uint8Array(19 * a.okmcCount),
      socd: new Uint8Array(3 * a.socdCount),
      name: new Uint8Array(30),
      crc16: 0,
    };
  }

  /** update_travel_configs() */
  private updateTravelConfigs() {
    const a = this.config.analog;
    if (!a) return;
    this.live = Array.from({length: a.rows}, () => Array.from({length: a.cols}, () => ({mode: 0, act: 0, sens: 0, rls: 0})));
    for (let r = 0; r < a.rows; r++) for (let c = 0; c < a.cols; c++) this.updateKey(r, c);
  }

  /** update_key_config() without the scaling by TRAVEL_SCALE. */
  private updateKey(r: number, c: number) {
    const p = this.profiles[this.currentProfile];
    const k = p.keys[r][c];
    const g = p.global;
    this.live[r][c] = {
      mode: k.advMode || (k.mode === 0 ? g.mode : k.mode),
      act: k.actPt || g.actPt,
      sens: k.sens || g.sens,
      rls: k.sensDeact || (g.sensDeact === 0 ? g.sens : g.sensDeact),
    };
  }
}
