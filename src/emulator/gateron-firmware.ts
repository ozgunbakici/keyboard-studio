/**
 * Model of the board side of the Gateron "WAKE" protocol (GT60 Pro) for the
 * driver tests and a demo, after the decoded gamelife.longeplay.cn page:
 * device info `81` with the BoardID, the default-key matrix `AB`, per-key
 * attribute reads `A3` and writes (no reply, as the page never waits for
 * one), the global actuation frame, the RT whole-travel flag and profile
 * index (`80`), and live depth pages (`92` + two reports without header).
 *
 * Assumptions (not visible in the page): writes go to the active profile;
 * the whole-travel flag is one per board; the global actuation also rewrites
 * every key's own value (switchable, the driver handles both); frames with a
 * wrong check byte are ignored. The matrix positions are invented (the 60 %
 * in rows 1–5).
 */
import {GT60_PRO_LAYOUT} from '@/he/gateron/layouts';
import {
  Attr,
  decodeKeyWrite,
  ENTRIES_PER_FRAME,
  FRAME_START,
  Func,
  gateronDenied,
  GATERON_INPUT_SIZE,
  GATERON_REPORT_ID,
  GATERON_USAGE_PAGE,
  Group,
  headerCheck,
  KEY_HEAD_CHECK,
  keyWriteCheck,
  MATRIX_COLS,
  MATRIX_ROWS,
  PROFILE_COUNT,
  Reply,
  RT_OFF,
  type GtAttr,
} from '@/he/gateron/protocol';
import {FakeHidDevice, padReport, type HidReport} from './fake-hid-device';

export type GateronFirmwareConfig = {
  vendorId?: number;
  productId?: number;
  boardId?: number;
  /** > 0: the board is in its updater. */
  runMode?: number;
  version?: string;
  serial?: string;
  /** 6 × 21 default HID usages; defaults to the GT60 Pro table in rows 1–5. */
  matrix?: number[][];
  /** The global actuation frame also sets every key's own value. */
  globalSetsKeys?: boolean;
  /** Ignore per-key writes (the read-back check must notice). */
  ignoreWrites?: boolean;
  /** Apply writes only after this delay (a board that is slow to catch up). */
  applyDelayMs?: number;
  /** Ignore per-key frames whose check byte differs from the page's formula. */
  strictCheck?: boolean;
};

type Values = Map<number, Map<GtAttr, number>>;

const reply = (bytes: number[]): HidReport => ({reportId: GATERON_REPORT_ID, data: padReport(bytes, GATERON_INPUT_SIZE)});
const ascii = (text: string, size: number) => Array.from({length: size}, (_, i) => (i < text.length ? text.charCodeAt(i) : 0));

/** The GT60 Pro table laid into the matrix: layout row r → matrix row r + 1, columns left to right. */
export const defaultGateronMatrix = (): number[][] => {
  const matrix = Array.from({length: MATRIX_ROWS}, () => new Array<number>(MATRIX_COLS).fill(0));
  const rows = [...new Set(GT60_PRO_LAYOUT.map((k) => k.y))].sort((a, b) => a - b);
  rows.forEach((y, r) => GT60_PRO_LAYOUT.filter((k) => k.y === y).sort((a, b) => a.x - b.x).forEach((k, c) => (matrix[r + 1][c] = k.id)));
  return matrix;
};

export class GateronFirmware {
  readonly config: Required<GateronFirmwareConfig>;
  /** Every request received (padded as sent). */
  readonly log: number[][] = [];
  /** Requests that matched the deny-list. Tests expect this to stay empty. */
  readonly forbidden: number[][] = [];
  /** Per-key frames dropped for a wrong check byte. */
  readonly badCheck: number[][] = [];
  currentProfile = 0;
  rtAll = false;
  globalActuation = 2000;
  /** Live travel per matrix cell (row * 21 + col), µm. */
  readonly depth = new Uint16Array(MATRIX_ROWS * MATRIX_COLS);
  private profiles: Values[];

  constructor(config: GateronFirmwareConfig = {}) {
    this.config = {
      vendorId: 0x1caa,
      productId: 0x0601,
      boardId: 0x0a050601,
      runMode: 0,
      version: 'V1.1.44',
      serial: 'GT60PRO00000001',
      matrix: defaultGateronMatrix(),
      globalSetsKeys: true,
      ignoreWrites: false,
      applyDelayMs: 0,
      strictCheck: true,
      ...config,
    };
    this.profiles = Array.from({length: PROFILE_COUNT}, () => this.defaults());
  }

  get hids(): number[] {
    return this.config.matrix.flat().filter((h) => h !== 0);
  }

  private defaults(): Values {
    // Page reset values: mode 0 / 2.000 mm; RT 0.3 / 0.3 mm.
    return new Map(
      this.hids.map((hid) => [
        hid,
        new Map<GtAttr, number>([
          [Attr.Actuation, 2000],
          [Attr.Mode, RT_OFF],
          [Attr.Press, 300],
          [Attr.Release, 300],
          [Attr.DeadTop, 0],
          [Attr.DeadBottom, 0],
        ]),
      ]),
    );
  }

  /** Value of a key in the active profile. */
  key(hid: number): Map<GtAttr, number> | undefined {
    return this.profiles[this.currentProfile].get(hid);
  }

  /** Puts a key at `um` depth for the next poll. */
  press(hid: number, um: number) {
    this.config.matrix.forEach((cols, r) => cols.forEach((h, c) => h === hid && (this.depth[r * MATRIX_COLS + c] = um)));
  }

  handle(reportId: number, data: Uint8Array): HidReport[] {
    if (reportId !== GATERON_REPORT_ID) return [];
    const r = Array.from(data);
    this.log.push(r);
    if (gateronDenied(r)) {
      this.forbidden.push(r);
      if (r[2] === Group.Func && r[4] === Func.FactoryReset) this.profiles = Array.from({length: PROFILE_COUNT}, () => this.defaults());
      return [];
    }
    if (r[0] !== FRAME_START) return [];
    switch (r[2]) {
      case Group.Info:
        return [this.deviceInfo()];
      case Group.DefaultKeys: {
        const [a, b] = [r[5], r[6]];
        const row = (i: number) => this.config.matrix[i] ?? new Array(MATRIX_COLS).fill(0);
        return [reply([FRAME_START, 0x30, Reply.DefaultKeys, 0, 0, a, ...row(a), b, ...row(b)])];
      }
      case Group.Func:
        return this.func(r);
      case Group.KeyAttr:
        return this.keyAttr(r);
      case Group.GlobalJourney: {
        if (r[4] === 0x01) {
          this.globalActuation = r[7] | (r[8] << 8);
          if (this.config.globalSetsKeys) this.apply(this.hids.map((hid) => [hid, Attr.Actuation, this.globalActuation]));
          return [];
        }
        return [reply([FRAME_START, 0x0f, 0xa9, 0, 0, 0, 0, this.globalActuation & 0xff, this.globalActuation >> 8])];
      }
      case Group.Matrix:
        return r[4] === 0x02 && (r[5] === 1 || r[5] === 2) ? this.depthPage(r[5]) : [];
      default:
        return [];
    }
  }

  private deviceInfo() {
    const {boardId, runMode, serial, version} = this.config;
    const bytes = new Array(64).fill(0);
    bytes.splice(0, 5, FRAME_START, 0x3c, Reply.Info, 0, 0);
    bytes.splice(5, 4, boardId & 0xff, (boardId >> 8) & 0xff, (boardId >> 16) & 0xff, (boardId >>> 24) & 0xff);
    bytes[10] = 0x40;
    bytes[11] = runMode;
    bytes.splice(13, 16, ...ascii(serial, 16));
    bytes.splice(30, 12, ...ascii(version, 12));
    bytes[46] = 0x00;
    return reply(bytes);
  }

  private func(r: number[]): HidReport[] {
    if (r[4] === Func.RtAll) {
      if (r[5] === 0xff) return [reply([FRAME_START, 0x03, Reply.Func, 0, 0, Func.RtAll, this.rtAll ? 1 : 0])];
      this.rtAll = r[5] === 1;
      return [];
    }
    if (r[4] === Func.Profile && r[5] === 0xff) return [reply([FRAME_START, 0x04, Reply.Func, 0, 0, Func.Profile, this.currentProfile])];
    return [];
  }

  private keyAttr(r: number[]): HidReport[] {
    if (r[4] === 0x00) {
      if (this.config.strictCheck && r[3] !== KEY_HEAD_CHECK) return this.drop(r);
      const attr = r[6] as GtAttr;
      const entries: number[] = [];
      for (let i = 0; i < ENTRIES_PER_FRAME; i++) {
        const hid = r[5 + 4 * i];
        const value = hid ? (this.key(hid)?.get(attr) ?? 0) : 0;
        entries.push(hid, attr, value & 0xff, value >> 8);
      }
      return [reply([FRAME_START, 0x39, Reply.KeyAttr, 0, 0, ...entries])];
    }
    if (r[4] !== 0x01) return [];
    const entries = decodeKeyWrite(r);
    // The page's check byte counts the last byte only for a full 61-byte frame.
    const frame = r.slice(0, 5 + 4 * entries.length);
    if (this.config.strictCheck && r[3] !== keyWriteCheck(frame)) return this.drop(r);
    if (!this.config.ignoreWrites) this.apply(entries);
    return [];
  }

  private drop(r: number[]) {
    this.badCheck.push(r);
    return [];
  }

  private apply(entries: [number, number, number][]) {
    const profile = this.profiles[this.currentProfile];
    const run = () => entries.forEach(([hid, attr, value]) => profile.get(hid)?.set(attr as GtAttr, value));
    if (this.config.applyDelayMs > 0) setTimeout(run, this.config.applyDelayMs);
    else run();
  }

  /** `5C .. 92 .. 02 [page]` + 58 bytes, then 64 bytes, then 4 bytes: 63 × u16 for three matrix rows. */
  private depthPage(page: number): HidReport[] {
    const bytes: number[] = [];
    for (let i = 0; i < 63; i++) {
      const v = this.depth[(page - 1) * 63 + i];
      bytes.push(v & 0xff, v >> 8);
    }
    return [
      reply([FRAME_START, 0x7e, Reply.Depth, headerCheck(0x7e, Reply.Depth, 0), 0x02, page, ...bytes.slice(0, 58)]),
      reply(bytes.slice(58, 122)),
      reply(bytes.slice(122)),
    ];
  }
}

/** A GT60 Pro behind a fake HIDDevice, for tests and the demo. */
export const createGateronDevice = (config: GateronFirmwareConfig = {}, latencyMs = 0) => {
  const firmware = new GateronFirmware(config);
  const device = new FakeHidDevice({
    vendorId: firmware.config.vendorId,
    productId: firmware.config.productId,
    productName: 'GT60 PRO',
    collections: [{usagePage: GATERON_USAGE_PAGE, usage: 0x01}],
    respond: (reportId, data) => firmware.handle(reportId, data),
    latencyMs,
  });
  return {firmware, device};
};
