/**
 * Model of the board side of the SharpKB protocol (Geonworks Venom 60 HE)
 * for the driver tests and a demo, after the decoded venom.how page: info
 * `02`, firmware `E3`, four profiles of 128-entry tables, chunked table
 * reads and bulk writes, the `Ax` set commands (value big-endian, ≤ 8 keys
 * or FF for all), and `D3` depth polling.
 *
 * Assumption (not visible in the page): an all-keys write (`Ax hi lo FF`)
 * reaches the keys whose 0x9A flag is 1, and a write to listed keys clears
 * their flag. The page sets every flag to 1 before an all-keys write, so
 * either reading gives the same result for it.
 */
import {SHARPKB_MODELS} from '@/he/sharpkb/layouts';
import {
  CHUNK_VALUES,
  SHARPKB_REPORT_ID,
  SHARPKB_REPORT_SIZE,
  SHARPKB_USAGE,
  SHARPKB_USAGE_PAGE,
  SHARPKB_VENDOR_ID,
  sharpkbForbidden,
  SkbTable,
  TABLE_SIZE,
} from '@/he/sharpkb/protocol';
import {FakeHidDevice, padReport, type HidReport} from './fake-hid-device';

export type SharpKbFirmwareConfig = {
  productId?: number;
  stepsPerMm?: number;
  minRaw?: number;
  maxRaw?: number;
  flags?: number;
  version?: number;
  firmwareNumber?: number;
  /** Do not answer `02` (the driver must fall back to the page's defaults). */
  silentInfo?: boolean;
  /** Ignore set commands (the read-back check must notice). */
  ignoreWrites?: boolean;
};

const TABLES = [SkbTable.Actuation, SkbTable.Release, SkbTable.Press, SkbTable.RtMode, SkbTable.Deadzone, SkbTable.Actuation2, SkbTable.GlobalFlag];

const reply = (bytes: number[]): HidReport => ({reportId: SHARPKB_REPORT_ID, data: padReport(bytes, SHARPKB_REPORT_SIZE)});

export class SharpKbFirmware {
  readonly config: Required<SharpKbFirmwareConfig>;
  readonly log: number[][] = [];
  readonly forbidden: number[][] = [];
  currentProfile = 0;
  /** Live travel per key address, raw. */
  readonly depth = new Uint16Array(TABLE_SIZE);
  private profiles: Map<number, Uint16Array>[];

  constructor(config: SharpKbFirmwareConfig = {}) {
    this.config = {
      productId: 0x4100,
      stepsPerMm: 20,
      minRaw: 2,
      maxRaw: 80,
      flags: 0,
      version: 2,
      firmwareNumber: 173,
      silentInfo: false,
      ignoreWrites: false,
      ...config,
    };
    this.profiles = Array.from({length: 4}, () => this.defaults());
  }

  private defaults() {
    const oh = this.config.stepsPerMm;
    const fill = (v: number) => new Uint16Array(TABLE_SIZE).fill(v);
    return new Map<number, Uint16Array>([
      [SkbTable.Actuation, fill(Math.round(1.5 * oh))],
      [SkbTable.Release, fill(Math.round(0.5 * oh))],
      [SkbTable.Press, fill(Math.round(0.5 * oh))],
      [SkbTable.RtMode, fill(0)],
      [SkbTable.Deadzone, fill(0)],
      [SkbTable.Actuation2, fill(Math.round(3 * oh))],
      [SkbTable.GlobalFlag, fill(1)],
    ]);
  }

  table(table: number): Uint16Array {
    return this.profiles[this.currentProfile].get(table)!;
  }

  handle(reportId: number, data: Uint8Array): HidReport[] {
    if (reportId !== SHARPKB_REPORT_ID) return [];
    const r = Array.from(data);
    this.log.push(r);
    if (sharpkbForbidden(r)) {
      this.forbidden.push(r);
      if (r[0] === 0xee) this.profiles = Array.from({length: 4}, () => this.defaults());
      return [];
    }
    const cmd = r[0];
    const {stepsPerMm: oh, minRaw, maxRaw, flags, version, firmwareNumber} = this.config;
    if (cmd === 0x02) return this.config.silentInfo ? [] : [reply([0x02, flags, minRaw, maxRaw & 0xff, oh & 0xff, 0, maxRaw >> 8, oh >> 8, version])];
    if (cmd === 0xe3) return [reply([0xe3, firmwareNumber & 0xff, firmwareNumber >> 8])];
    if (cmd === 0x40) return [reply([0x40, this.currentProfile])];
    if (cmd === 0x50) {
      if (r[1] < 4) this.currentProfile = r[1];
      return [reply([0x50, this.currentProfile])];
    }
    if (cmd === 0xd3) return [this.chunkReply(0xd3, r[2], this.depth)];
    if (TABLES.includes(cmd as (typeof TABLES)[number])) {
      const values = this.table(cmd);
      if (r[2] & 0x80) {
        const chunk = r[2] & 0x7f;
        if (chunk < 8) for (let i = 0; i < CHUNK_VALUES; i++) values[chunk * CHUNK_VALUES + i] = r[3 + 2 * i] | (r[4 + 2 * i] << 8);
        return [reply([cmd, 0, r[2]])];
      }
      return [r[2] < 8 ? this.chunkReply(cmd, r[2], values) : reply([cmd, 0, 0xff])];
    }
    if (TABLES.includes((cmd - 0x10) as (typeof TABLES)[number])) {
      if (this.config.ignoreWrites) return [reply([cmd])];
      const values = this.table(cmd - 0x10);
      const flagsTable = this.table(SkbTable.GlobalFlag);
      const value = (r[1] << 8) | r[2];
      if (r[3] === 0xff) {
        for (let k = 0; k < TABLE_SIZE; k++) if (flagsTable[k] === 1) values[k] = value;
      } else {
        for (const k of r.slice(4, 4 + Math.min(r[3], 8))) {
          values[k] = value;
          if (cmd - 0x10 !== SkbTable.GlobalFlag) flagsTable[k] = 0;
        }
      }
      return [reply([cmd])];
    }
    return [];
  }

  private chunkReply(cmd: number, chunk: number, values: Uint16Array) {
    const bytes: number[] = [];
    for (let i = 0; i < CHUNK_VALUES; i++) {
      const v = values[chunk * CHUNK_VALUES + i] ?? 0;
      bytes.push(v & 0xff, v >> 8);
    }
    return reply([cmd, 0, chunk, ...bytes]);
  }
}

/** A Venom 60 HE behind a fake HIDDevice, for tests and the demo. */
export const createSharpKbDevice = (config: SharpKbFirmwareConfig = {}, latencyMs = 0) => {
  const firmware = new SharpKbFirmware(config);
  const productId = firmware.config.productId;
  const device = new FakeHidDevice({
    vendorId: SHARPKB_VENDOR_ID,
    productId,
    productName: SHARPKB_MODELS[productId]?.name ?? 'SharpKB',
    collections: [{usagePage: SHARPKB_USAGE_PAGE, usage: SHARPKB_USAGE}],
    respond: (reportId, data) => firmware.handle(reportId, data),
    latencyMs,
  });
  return {firmware, device};
};
