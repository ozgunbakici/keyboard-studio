/**
 * Model of the board side of the WitMod protocol (Wraith W75 / W60) for the
 * driver tests and a demo. Answers like the real boards as far as the
 * decoded web page and AulaControl's WIN60HE captures show: two 0x0d
 * strings, travel range, per-key records with the position echoed at
 * [15..16], `21 00 00 00 01 00` write acks, depth reports while the key test
 * is on, dead band pages. Commands on the deny-list are recorded (and, for
 * the resets, carried out) so a test notices if one ever gets through.
 */
import {WRAITH_MODELS} from '@/he/wraith/layouts';
import {
  DEADBAND_BYTES,
  DEADBAND_CHUNK,
  DEADBAND_PAGES,
  decodeWriteKeys,
  KEY_COLS,
  keyPosition,
  maskKeys,
  WITMOD_REPORT_ID,
  WITMOD_REPORT_SIZE,
  WITMOD_USAGE,
  WITMOD_USAGE_PAGE,
  WRAITH_VENDOR_ID,
  witmodForbidden,
  type WitmodKeyRaw,
} from '@/he/wraith/protocol';
import {FakeHidDevice, padReport, type HidReport} from './fake-hid-device';

export type WraithFirmwareConfig = {
  /** Product field of the model string, e.g. W75HEARGB. */
  product: string;
  version?: string;
  /** [7] of the 0x21/0x04 reply; 1 = 0.01 mm. */
  unitCode?: number;
  highPrecision?: boolean;
  maxRaw?: number;
  minRaw?: number;
  /** Publish a step table instead of a range. */
  travelTable?: {actuation: number[]; sensitivity: number[]};
  deadband?: boolean;
  /** Answer 0x21/0x11 with an onboard profile index (the WIN60HE does not). */
  onboardProfiles?: boolean;
  ackWrites?: boolean;
  /** Echo row/col at [15..16] of per-key replies (seen on the WIN60HE). */
  echoPosition?: boolean;
  /** Send the build-date string before the model string. */
  dateFirst?: boolean;
  /** Key indexes the board has; defaults to the layout of `product`. */
  keys?: number[];
};

type Profile = {keys: Map<number, WitmodKeyRaw>; deadband: Uint8Array};

const reply = (bytes: number[]): HidReport => ({reportId: WITMOD_REPORT_ID, data: padReport(bytes, WITMOD_REPORT_SIZE)});
const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

export class WraithFirmware {
  readonly config: Required<Omit<WraithFirmwareConfig, 'travelTable'>> & Pick<WraithFirmwareConfig, 'travelTable'>;
  /** Every request received (payload, report id stripped). */
  readonly log: number[][] = [];
  /** Requests that matched the deny-list. Tests expect this to stay empty. */
  readonly forbidden: number[][] = [];
  /** Wire profile number 1–4. */
  currentProfile = 1;
  /** Keys whose depth is streamed, or null when the key test is off. */
  streaming: Set<number> | null = null;
  /** Set by the device wrapper; used for unsolicited depth reports. */
  emit: ((report: HidReport) => void) | null = null;
  private profiles: Profile[];

  constructor(config: WraithFirmwareConfig) {
    this.config = {
      version: 'V3.22.07',
      unitCode: 1,
      highPrecision: false,
      maxRaw: 400,
      minRaw: 10,
      deadband: true,
      onboardProfiles: false,
      ackWrites: true,
      echoPosition: true,
      dateFirst: false,
      keys: WRAITH_MODELS[config.product]?.keys.map((k) => k.id) ?? [],
      ...config,
    };
    this.profiles = Array.from({length: 4}, () => this.defaults());
  }

  private defaults(): Profile {
    const keys = new Map<number, WitmodKeyRaw>();
    const travel = Math.floor(this.config.maxRaw / 2);
    for (const id of this.config.keys) keys.set(id, {mode: 0, travel, travel2: travel, press: 30, release: 30});
    const deadband = new Uint8Array(DEADBAND_BYTES);
    for (const id of this.config.keys) deadband.set([2, 2], 2 * id);
    return {keys, deadband};
  }

  get profile(): Profile {
    return this.profiles[this.config.onboardProfiles ? this.currentProfile - 1 : 0];
  }

  key(index: number): WitmodKeyRaw | undefined {
    return this.profile.keys.get(index);
  }

  /** Moves a key to `raw` depth; sends a depth report if the key test is on for it. */
  press(index: number, raw: number, kind = 5) {
    if (!this.streaming?.has(index)) return;
    const {row, col} = keyPosition(index);
    this.emit?.(reply([0x21, 0, 0, 0, kind, 0x01, row, col, raw & 0xff, raw >> 8]));
  }

  handle(reportId: number, data: Uint8Array): HidReport[] {
    if (reportId !== WITMOD_REPORT_ID) return [];
    const r = Array.from(data);
    this.log.push(r);
    if (witmodForbidden(r)) {
      this.forbidden.push(r);
      if ((r[0] === 0x14 && r[5] === 1) || (r[0] === 0x21 && r[5] === 0x06)) this.profiles[this.config.onboardProfiles ? this.currentProfile - 1 : 0] = this.defaults();
      return [];
    }
    switch (r[0]) {
      case 0x01: {
        const flags17 = 0x6f | (this.config.deadband ? 0x10 : 0);
        const flags18 = this.config.highPrecision ? 0x01 : 0;
        return [reply([0x01, 0, 0, 0, 0x11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, flags17, flags18, 1, 1])];
      }
      case 0x0d: {
        const model = reply([0x0d, 0, 0, 0, 0x32, ...ascii(`W669,34,KB,ML,${this.config.product},${this.config.version}`)]);
        const date = reply([0x0d, 0, 0, 1, 0x32, ...ascii('Apr 15 2026,11:20:35')]);
        return this.config.dateFirst ? [date, model] : [model, date];
      }
      case 0x21:
        return this.trigger(r);
      case 0x26:
        return this.deadbandCommand(r);
      default:
        return [];
    }
  }

  private ack() {
    return this.config.ackWrites ? [reply([0x21, 0, 0, 0, 0x01, 0x00])] : [];
  }

  private trigger(r: number[]): HidReport[] {
    if (r[4] === 0 && r[5] === 0x11) return this.config.onboardProfiles ? [reply([0x21, 0, 0, 0, 0x02, 0x11, this.currentProfile])] : [];
    if (r[4] === 0 && r[5] === 0x12) {
      if (!this.config.onboardProfiles || r[6] < 1 || r[6] > 4) return [];
      this.currentProfile = r[6];
      return [reply([0x21, 0, 0, 0, 0x02, 0x11, this.currentProfile])];
    }
    if (r[4] !== 0x18) return [];
    const {maxRaw, minRaw, unitCode, travelTable} = this.config;
    switch (r[5]) {
      case 0x02:
        this.streaming = new Set(maskKeys(r.slice(6, 6 + KEY_COLS)));
        return this.ack();
      case 0x03:
        this.streaming = null;
        return this.ack();
      case 0x04:
        if (travelTable) {
          const {actuation: a, sensitivity: s} = travelTable;
          return [reply([0x21, 0, 0, 0, 0x30, 0x04, 0, unitCode, a.length, ...a, s.length, ...s])];
        }
        return [reply([0x21, 0, 0, 0, 0x06, 0x04, maxRaw & 0xff, unitCode, 1, maxRaw >> 8, minRaw])];
      case 0x05: {
        const index = r[6] * KEY_COLS + r[7];
        const k = this.key(index) ?? {mode: 0, travel: 0, travel2: 0, press: 0, release: 0};
        const pos = this.config.echoPosition ? [r[6], r[7]] : [0, 0];
        return [reply([0x21, 0, 0, 0, 0x0c, 0x05, k.mode, k.travel, k.travel2, k.press, k.release, k.travel >> 8, k.travel2 >> 8, k.press >> 8, k.release >> 8, ...pos])];
      }
      default: {
        const write = decodeWriteKeys(r);
        for (const index of write.keys) {
          if (!this.profile.keys.has(index)) continue;
          this.profile.keys.set(index, {mode: write.mode, travel: write.travel, travel2: write.travel2, press: write.press, release: write.release});
        }
        return this.ack();
      }
    }
  }

  private deadbandCommand(r: number[]): HidReport[] {
    if (!this.config.deadband) return [];
    const buffer = this.profile.deadband;
    if (r[1] === 0x00) {
      return Array.from({length: DEADBAND_PAGES}, (_, page) => {
        const bytes = Array.from(buffer.subarray(page * DEADBAND_CHUNK, (page + 1) * DEADBAND_CHUNK));
        return reply([0x26, 0x00, page >> 8, page & 0xff, bytes.length, ...bytes]);
      });
    }
    if (r[1] === 0x01) {
      const chunk = (r[2] << 8) | r[3];
      buffer.set(r.slice(5, 5 + Math.min(r[4], DEADBAND_CHUNK)).slice(0, DEADBAND_BYTES - chunk * DEADBAND_CHUNK), chunk * DEADBAND_CHUNK);
    }
    return [];
  }
}

/** A Wraith board behind a fake HIDDevice, for tests and the demo. */
export const createWraithDevice = (config: WraithFirmwareConfig = {product: 'W75HEARGB'}, latencyMs = 0) => {
  const firmware = new WraithFirmware(config);
  const device = new FakeHidDevice({
    vendorId: WRAITH_VENDOR_ID,
    productId: 0xc365,
    productName: 'Wraith',
    collections: [{usagePage: WITMOD_USAGE_PAGE, usage: WITMOD_USAGE, inputReports: [WITMOD_REPORT_ID], outputReports: [WITMOD_REPORT_ID]}],
    respond: (reportId, data) => firmware.handle(reportId, data),
    latencyMs,
  });
  firmware.emit = (report) => device.emit(report);
  return {firmware, device};
};
