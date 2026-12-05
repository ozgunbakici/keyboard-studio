import {webHidDeviceId} from '@/via/transport';
import {HeChannel} from '../channel';
import {checkMm, HeError, toMm, toRaw, type HeDepthSample, type HeDriver, type HeInfo, type HeKeyPatch, type HeKeyState, type HeLayoutKey, type HeProfiles} from '../types';
import {buildLayout} from './layouts';
import {
  assembleDepth,
  Attr,
  boardIdHex,
  decodeDeviceInfo,
  decodeFuncValue,
  decodeKeyRead,
  decodeMatrixRows,
  depthMatcher,
  encodeActuationWrite,
  encodeDeadzoneWrite,
  encodeDepthRead,
  encodeDeviceInfo,
  encodeGlobalActuation,
  encodeKeyRead,
  encodeMatrixRead,
  encodeProfileRead,
  encodeRtAllRead,
  encodeRtAllSet,
  encodeRtWrite,
  Func,
  GATERON_DEVICES,
  GATERON_INPUT_SIZE,
  GATERON_REPORT_ID,
  GATERON_USAGE_PAGE,
  gateronForbidden,
  GT60_PRO_BOARD_IDS,
  isFuncReply,
  isInfoReply,
  isKeyReadReply,
  isMatrixReply,
  isRtOn,
  MATRIX_COLS,
  MAX_FRAME,
  OTHER_WAKE_BOARDS,
  PROFILE_COUNT,
  RT_OFF,
  RT_ON,
  workingMode,
  type GtAttr,
  type GtDeviceInfo,
} from './protocol';

export type GateronDriverOptions = {
  /** Reply timeout for reads (the page waits 500 ms for a matrix row pair). */
  timeoutMs?: number;
  /** Pause after each write (the page queues sends 10 ms apart over USB). */
  writeGapMs?: number;
  /** Wait before reading back a write: `settleMs + settlePerFrameMs × (frames − 1)` (the page: 100 + 4 per frame over USB). */
  settleMs?: number;
  settlePerFrameMs?: number;
  /** Live depth poll period and per-page timeout (the page: 60 ms and 300 ms). */
  depthIntervalMs?: number;
  depthTimeoutMs?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The wire unit is µm; the page moves this board's sliders in 0.01 mm steps (`axis.RT`). */
const MM_PER_STEP = 0.01;
const toUm = (mm: number) => toRaw(mm, MM_PER_STEP) * 10;
const umToMm = (um: number) => toMm(um, 0.001);
/** GT60 PRO in the device list: travel 3.3 mm, step 0.01 mm; dead zones up to 0.3 mm (`safeZoneRange`). */
const MAX_TRAVEL = 3.3;
const MAX_DEADZONE = 0.3;

/** The page opens the interface whose first collection is on usage page 0xFFA0 (`getDeviceList`). */
export const isGateronInterface = (device: HIDDevice) =>
  GATERON_DEVICES.some((d) => d.vendorId === device.vendorId && d.productId === device.productId) && device.collections?.[0]?.usagePage === GATERON_USAGE_PAGE;

/** Output report length from the HID descriptor (report id 0), or null when WebHID does not say. */
export const outputReportLength = (device: HIDDevice): number | null => {
  const report = device.collections?.[0]?.outputReports?.find((r) => (r.reportId ?? 0) === GATERON_REPORT_ID);
  const bits = report?.items?.reduce((sum, item) => sum + (item.reportSize ?? 0) * (item.reportCount ?? 0), 0) ?? 0;
  return bits > 0 ? Math.ceil(bits / 8) : null;
};

type KeyValues = Map<number, Map<GtAttr, number>>;

/** Gateron GT60 Pro over the WAKE protocol (see protocol.ts and README.md). */
export class GateronDriver implements HeDriver {
  readonly vendor = 'gateron' as const;
  readonly id: string;
  readonly model = 'Gateron GT60 Pro';
  private state: {info: HeInfo; byId: Map<number, HeLayoutKey>} | null = null;
  private values: KeyValues = new Map();
  private rtAll: boolean | null = null;
  private depth: {active: boolean; done: Promise<void>} | null = null;
  private readonly timeoutMs: number;
  private readonly writeGapMs: number;
  private readonly settleMs: number;
  private readonly settlePerFrameMs: number;
  private readonly depthIntervalMs: number;
  private readonly depthTimeoutMs: number;

  private constructor(
    readonly channel: HeChannel,
    readonly identity: GtDeviceInfo & {protocolVersion: number},
    options: GateronDriverOptions,
  ) {
    this.id = webHidDeviceId(channel.device);
    this.timeoutMs = options.timeoutMs ?? 500;
    this.writeGapMs = options.writeGapMs ?? 10;
    this.settleMs = options.settleMs ?? 100;
    this.settlePerFrameMs = options.settlePerFrameMs ?? 4;
    this.depthIntervalMs = options.depthIntervalMs ?? 60;
    this.depthTimeoutMs = options.depthTimeoutMs ?? 300;
  }

  /** Opens the device and identifies the board by its BoardID; only the GT60 Pro is accepted. */
  static async open(device: HIDDevice, options: GateronDriverOptions = {}): Promise<GateronDriver> {
    if (!isGateronInterface(device)) throw new HeError('Bu cihaz Gateron klavyenin ayar arayüzü değil.', 'unsupported');
    // HeChannel pads every frame to this length, as Chrome on Windows does with the page's unpadded frames.
    const size = outputReportLength(device) ?? GATERON_INPUT_SIZE;
    if (size < MAX_FRAME) throw new HeError(`Klavyenin çıkış raporu beklenenden kısa (${size} bayt).`, 'unsupported');
    const channel = new HeChannel(device, {reportId: GATERON_REPORT_ID, size, timeoutMs: options.timeoutMs ?? 500, forbidden: gateronForbidden});
    await channel.open();
    try {
      const reply = await channel.request(encodeDeviceInfo(), isInfoReply).catch((error: unknown) => {
        if (error instanceof HeError && error.code === 'timeout') throw new HeError('Klavye kimlik bilgisini göndermedi.', 'unsupported');
        throw error;
      });
      const info = decodeDeviceInfo(reply!);
      const protocolVersion = GT60_PRO_BOARD_IDS[info.boardId];
      if (!protocolVersion) {
        const known = OTHER_WAKE_BOARDS[info.boardId];
        throw new HeError(`Bu Gateron klavye modeli henüz desteklenmiyor (${known ? `${known}, ` : ''}BoardID ${boardIdHex(info.boardId)}).`, 'unsupported');
      }
      if (info.runMode > 0) throw new HeError('Klavye güncelleme modunda; önce normal moda döndürün (çıkarıp takın).', 'unsupported');
      return new GateronDriver(channel, {...info, protocolVersion}, options);
    } catch (error) {
      await channel.close();
      throw error;
    }
  }

  async info(): Promise<HeInfo> {
    return (await this.load()).info;
  }

  private async load() {
    if (this.state) return this.state;
    // `redMatrix`: three row pairs of default HID usages.
    const matrix: number[][] = [];
    for (let pair = 0; pair < 3; pair++) {
      const reply = await this.channel.request(encodeMatrixRead(pair), isMatrixReply, {timeoutMs: this.timeoutMs});
      matrix.push(...decodeMatrixRows(reply!));
    }
    const keys = buildLayout(matrix);
    if (!keys.length) throw new HeError('Klavye tuş haritasını göndermedi.', 'rejected');
    const info: HeInfo = {
      vendor: 'gateron',
      model: this.model,
      modelCode: boardIdHex(this.identity.boardId),
      firmware: this.identity.version || undefined,
      mmPerStep: MM_PER_STEP,
      // Page: a slider value of 0 is sent as one step; max travel from the device list.
      actuation: {min: MM_PER_STEP, max: MAX_TRAVEL},
      sensitivity: {min: MM_PER_STEP, max: MAX_TRAVEL},
      deadband: {top: true, bottom: true, max: MAX_DEADZONE},
      separateSensitivity: true,
      continuousRapidTrigger: true,
      continuousRapidTriggerGlobal: true,
      profiles: {count: PROFILE_COUNT, switchable: false},
      keys,
    };
    this.state = {info, byId: new Map(keys.map((k) => [k.id, k]))};
    return this.state;
  }

  private keyIds(keys: number[] | 'all', byId: Map<number, HeLayoutKey>): number[] {
    if (keys === 'all') return [...byId.keys()];
    for (const key of keys) if (!byId.has(key)) throw new HeError(`Bu klavyede ${key} numaralı tuş yok.`, 'invalid');
    return [...new Set(keys)];
  }

  /** Reads one attribute for the keys, 14 per frame, into the cache. */
  private async readAttr(attr: GtAttr, hids: number[]) {
    for (const frame of encodeKeyRead(attr, hids)) {
      const reply = await this.channel.request(frame, isKeyReadReply(attr), {timeoutMs: this.timeoutMs});
      decodeKeyRead(reply!, attr).forEach((value, hid) => {
        const entry = this.values.get(hid) ?? this.values.set(hid, new Map()).get(hid)!;
        entry.set(attr, value);
      });
    }
    const missing = hids.filter((hid) => this.values.get(hid)?.get(attr) === undefined);
    if (missing.length) throw new HeError(`Klavye ${missing.length} tuşun ayarını göndermedi.`, 'rejected');
  }

  private async ensure(attr: GtAttr, hids: number[]) {
    const missing = hids.filter((hid) => this.values.get(hid)?.get(attr) === undefined);
    if (missing.length) await this.readAttr(attr, missing);
  }

  private value(hid: number, attr: GtAttr) {
    return this.values.get(hid)!.get(attr)!;
  }

  private async readRtAll(): Promise<boolean> {
    const reply = await this.channel.request(encodeRtAllRead(), isFuncReply(Func.RtAll), {timeoutMs: this.timeoutMs});
    this.rtAll = decodeFuncValue(reply!) === 1;
    return this.rtAll;
  }

  async readKeys(): Promise<HeKeyState[]> {
    const {info} = await this.load();
    const ids = info.keys.map((k) => k.id);
    this.values.clear();
    for (const attr of [Attr.Actuation, Attr.Mode, Attr.Press, Attr.Release, Attr.DeadTop, Attr.DeadBottom]) await this.readAttr(attr, ids);
    const continuous = await this.readRtAll();
    return ids.map((id) => this.toState(id, continuous));
  }

  /** The whole-travel switch is one flag for the board; every key reports it. */
  private toState(hid: number, continuous: boolean): HeKeyState {
    const v = (attr: GtAttr) => umToMm(this.value(hid, attr));
    return {
      key: hid,
      actuation: v(Attr.Actuation),
      rapidTrigger: {enabled: isRtOn(this.value(hid, Attr.Mode)), press: v(Attr.Press), release: v(Attr.Release), continuous},
      deadband: {top: v(Attr.DeadTop), bottom: v(Attr.DeadBottom)},
    };
  }

  async setKeys(keys: number[] | 'all', patch: HeKeyPatch): Promise<void> {
    const {info, byId} = await this.load();
    const ids = this.keyIds(keys, byId);
    if (!ids.length) return;
    const unit = info.mmPerStep;
    const rt = patch.rapidTrigger;
    const db = patch.deadband;
    // Validate everything before the first write.
    const actuation = patch.actuation === undefined ? undefined : toUm(checkMm(patch.actuation, info.actuation, unit, 'Basış noktası'));
    const press = rt?.press === undefined ? undefined : toUm(checkMm(rt.press, info.sensitivity, unit, 'Basma hassasiyeti'));
    const release = rt?.release === undefined ? undefined : toUm(checkMm(rt.release, info.sensitivity, unit, 'Bırakma hassasiyeti'));
    const dbRange = {min: 0, max: MAX_DEADZONE};
    const top = db?.top === undefined ? undefined : toUm(checkMm(db.top, dbRange, unit, 'Üst ölü bölge'));
    const bottom = db?.bottom === undefined ? undefined : toUm(checkMm(db.bottom, dbRange, unit, 'Alt ölü bölge'));
    const allKeys = ids.length === byId.size;
    if (rt?.continuous !== undefined && !allKeys && rt.continuous !== (this.rtAll ?? (await this.readRtAll()))) {
      throw new HeError('Bu klavyede sürekli Rapid Trigger tüm tuşlar için tek bir ayardır; yalnızca bütün tuşlar için birlikte değiştirilebilir.', 'unsupported');
    }

    /** attr → expected value per key, checked after the writes. */
    const expect = new Map<GtAttr, Map<number, number>>();
    const plan = (attr: GtAttr, hid: number, value: number) => (expect.get(attr) ?? expect.set(attr, new Map()).get(attr)!).set(hid, value);
    let frames = 0;

    if (top !== undefined || bottom !== undefined) {
      // The page always writes both ends; a missing one keeps the key's own value.
      if (top === undefined) await this.ensure(Attr.DeadTop, ids);
      if (bottom === undefined) await this.ensure(Attr.DeadBottom, ids);
      const list = ids.map((hid) => ({hid, top: top ?? this.value(hid, Attr.DeadTop), bottom: bottom ?? this.value(hid, Attr.DeadBottom)}));
      list.forEach((k) => (plan(Attr.DeadTop, k.hid, k.top), plan(Attr.DeadBottom, k.hid, k.bottom)));
      frames += await this.write(encodeDeadzoneWrite(list));
    }

    if (actuation !== undefined) {
      let rest = ids;
      if (keys === 'all') {
        // The page's "all keys" tab sends only the global command. Whether that also rewrites the per-key
        // values is not visible, so read them back and set the keys that still differ one by one.
        frames += await this.write([encodeGlobalActuation(actuation)]);
        await sleep(this.settleMs);
        this.dropCache(Attr.Actuation, ids);
        await this.readAttr(Attr.Actuation, ids);
        rest = ids.filter((hid) => this.value(hid, Attr.Actuation) !== actuation);
      }
      if (rest.length) frames += await this.write(encodeActuationWrite(rest.map((hid) => ({hid, um: actuation}))));
      ids.forEach((hid) => plan(Attr.Actuation, hid, actuation));
    }

    if (rt && (rt.enabled !== undefined || press !== undefined || release !== undefined)) {
      // Like the page: mode (keeping the working mode in the low nibble), press and release go together for each key.
      await this.ensure(Attr.Mode, ids);
      if (press === undefined) await this.ensure(Attr.Press, ids);
      if (release === undefined) await this.ensure(Attr.Release, ids);
      const list = ids.map((hid) => {
        const mode = this.value(hid, Attr.Mode);
        const on = rt.enabled ?? isRtOn(mode);
        return {hid, mode: (on ? RT_ON : RT_OFF) | workingMode(mode), press: press ?? this.value(hid, Attr.Press), release: release ?? this.value(hid, Attr.Release)};
      });
      list.forEach((k) => (plan(Attr.Mode, k.hid, k.mode), plan(Attr.Press, k.hid, k.press), plan(Attr.Release, k.hid, k.release)));
      frames += await this.write(encodeRtWrite(list));
    }

    if (rt?.continuous !== undefined && rt.continuous !== (this.rtAll ?? (await this.readRtAll()))) {
      frames += await this.write([encodeRtAllSet(rt.continuous)]);
    }

    if (frames) await this.verify(expect, rt?.continuous, frames);
  }

  private dropCache(attr: GtAttr, hids: number[]) {
    hids.forEach((hid) => this.values.get(hid)?.delete(attr));
  }

  /** Sends frames like the page's queue: no reply awaited, a short gap after each. */
  private async write(frames: number[][]) {
    for (const frame of frames) {
      await this.channel.send(frame);
      if (this.writeGapMs) await sleep(this.writeGapMs);
    }
    return frames.length;
  }

  /**
   * Reads back what was written, like the page after an RT switch: wait, read,
   * and if the board has not caught up, wait once more.
   */
  private async verify(expect: Map<GtAttr, Map<number, number>>, continuous: boolean | undefined, frames: number) {
    const wait = this.settleMs + this.settlePerFrameMs * (frames - 1);
    const wrong = async () => {
      let count = 0;
      for (const [attr, wanted] of expect) {
        const hids = [...wanted.keys()];
        this.dropCache(attr, hids);
        await this.readAttr(attr, hids);
        count += hids.filter((hid) => this.value(hid, attr) !== wanted.get(hid)).length;
      }
      if (continuous !== undefined && (await this.readRtAll()) !== continuous) count++;
      return count;
    };
    await sleep(wait);
    if ((await wrong()) === 0) return;
    await sleep(wait);
    const left = await wrong();
    if (left) throw new HeError(`Klavye ${left} ayarı uygulamadı.`, 'rejected');
  }

  /** Read only: the page reads the active profile but never switches it (the board does, with its own keys). */
  async profiles(): Promise<HeProfiles> {
    const reply = await this.channel.request(encodeProfileRead(), isFuncReply(Func.Profile), {timeoutMs: this.timeoutMs});
    const current = decodeFuncValue(reply!);
    if (current >= PROFILE_COUNT) throw new HeError(`Klavye anlaşılmayan bir profil numarası gönderdi (${current}).`, 'rejected');
    return {count: PROFILE_COUNT, current, switchable: false};
  }

  async selectProfile(_index: number): Promise<void> {
    throw new HeError('Bu klavyede profil yalnızca klavyenin üzerinden değiştirilebilir.', 'unsupported');
  }

  /** Polls the depth pages holding the keys' matrix rows, one request at a time, like the page's 60 ms loop. */
  async startDepth(keys: number[] | 'all', onDepth: (samples: HeDepthSample[]) => void): Promise<void> {
    const {byId} = await this.load();
    await this.stopDepth();
    const wanted = this.keyIds(keys, byId).map((id) => ({id, at: byId.get(id)!.matrix!}));
    const pages = [...new Set(wanted.map((k) => (k.at.row < 3 ? 1 : 2) as 1 | 2))].sort();
    const depth = {active: true, done: Promise.resolve()};
    depth.done = (async () => {
      while (depth.active && !this.channel.isClosed) {
        // Skip a round while other requests are queued.
        if (this.channel.load === 0) {
          const um = new Map<number, number>();
          for (const page of pages) {
            try {
              const replies = await this.channel.exchange(encodeDepthRead(page), {match: depthMatcher(), count: 3, timeoutMs: this.depthTimeoutMs});
              assembleDepth(replies).forEach((v, i) => v !== undefined && um.set((page - 1) * 3 * MATRIX_COLS + i, v));
            } catch (error) {
              if (error instanceof HeError && error.code === 'closed') return;
              // A missed page is not fatal; try again next round.
            }
          }
          const samples = wanted.filter((k) => um.has(k.at.row * MATRIX_COLS + k.at.col)).map((k) => ({key: k.id, depth: umToMm(um.get(k.at.row * MATRIX_COLS + k.at.col)!)}));
          if (depth.active && samples.length) onDepth(samples);
        }
        await sleep(this.depthIntervalMs);
      }
    })();
    this.depth = depth;
  }

  async stopDepth(): Promise<void> {
    const depth = this.depth;
    if (!depth) return;
    depth.active = false;
    this.depth = null;
    await depth.done;
  }

  async close(): Promise<void> {
    await this.stopDepth();
    await this.channel.close();
  }
}
