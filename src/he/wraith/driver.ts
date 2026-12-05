import {webHidDeviceId} from '@/via/transport';
import {HeChannel} from '../channel';
import {
  checkMm,
  HeError,
  snapToStep,
  toMm,
  toRaw,
  type HeDepthSample,
  type HeDriver,
  type HeInfo,
  type HeKeyPatch,
  type HeKeyState,
  type HeProfiles,
} from '../types';
import {WRAITH_MODELS, type WraithModel} from './layouts';
import {
  assembleDeadband,
  DEADBAND_PAGES,
  decodeDepth,
  decodeInfo,
  decodeKey,
  decodeProfile,
  decodeString,
  decodeTravel,
  encodeDeadbandRead,
  encodeDeadbandWrite,
  encodeDepthStart,
  encodeDepthStop,
  encodeInfo,
  encodeProfileGet,
  encodeProfileSet,
  encodeReadKey,
  encodeReadTravel,
  encodeStrings,
  encodeWriteKeys,
  isDeadbandPage,
  isInfoReply,
  isKeyReply,
  isProfileReply,
  isRapidMode,
  isStringReply,
  isTravelReply,
  isWriteAck,
  NO_FLAGS,
  parseModelString,
  TriggerMode,
  WITMOD_PROFILE_COUNT,
  WITMOD_REPORT_ID,
  WITMOD_REPORT_SIZE,
  witmodForbidden,
  type WitmodFlags,
  type WitmodKeyRaw,
  type WitmodModel,
  type WitmodTravel,
} from './protocol';

export type WraithDriverOptions = {
  /** Reply timeout for reads (ms). */
  timeoutMs?: number;
  /** How long to wait for an optional reply (write ack, profile probe) before assuming the board does not send one. */
  probeMs?: number;
  /** Pause between writes once the board is known not to ack them. */
  writeGapMs?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type WraithState = {info: HeInfo; travel: WitmodTravel; flags: WitmodFlags};

/** Wraith W75 / W60 over the WitMod protocol (see protocol.ts and README.md). */
export class WraithDriver implements HeDriver {
  readonly vendor = 'wraith' as const;
  readonly id: string;
  readonly model: string;
  private state: WraithState | null = null;
  private raw = new Map<number, WitmodKeyRaw>();
  private deadband: Uint8Array | null = null;
  /** Whether the board acks writes; learnt from the first write. */
  private ackMode: 'unknown' | 'ack' | 'none' = 'unknown';
  private depthOff: (() => void) | null = null;
  private readonly timeoutMs: number;
  private readonly probeMs: number;
  private readonly writeGapMs: number;

  private constructor(
    readonly channel: HeChannel,
    readonly identity: WitmodModel,
    readonly layout: WraithModel,
    options: WraithDriverOptions,
  ) {
    this.id = webHidDeviceId(channel.device);
    this.model = layout.name;
    this.timeoutMs = options.timeoutMs ?? 1000;
    this.probeMs = options.probeMs ?? 400;
    this.writeGapMs = options.writeGapMs ?? 15;
  }

  /** Opens the device and identifies the model from the 0x0d string. */
  static async open(device: HIDDevice, options: WraithDriverOptions = {}): Promise<WraithDriver> {
    const channel = new HeChannel(device, {reportId: WITMOD_REPORT_ID, size: WITMOD_REPORT_SIZE, timeoutMs: options.timeoutMs ?? 1000, forbidden: witmodForbidden});
    await channel.open();
    try {
      const identity = await WraithDriver.identify(channel, options.probeMs ?? 400);
      const layout = WRAITH_MODELS[identity.product];
      if (!layout) throw new HeError(`Bu WitMod klavye modeli henüz desteklenmiyor (${identity.product}).`, 'unsupported');
      return new WraithDriver(channel, identity, layout, options);
    } catch (error) {
      await channel.close();
      throw error;
    }
  }

  /**
   * One 0x0d request returns two packets, the model string (idx 0) and the
   * build date (idx 1), in either order (AulaControl). Asked twice at most.
   */
  private static async identify(channel: HeChannel, settleMs: number): Promise<WitmodModel> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const replies = await channel.exchange(encodeStrings(), {match: isStringReply, count: 2, settleMs, optional: attempt > 0});
      for (const reply of replies) {
        const {index, text} = decodeString(reply);
        const model = index === 0 ? parseModelString(text) : null;
        if (model) return model;
      }
    }
    throw new HeError('Klavye model bilgisini göndermedi.', 'unsupported');
  }

  async info(): Promise<HeInfo> {
    return (await this.load()).info;
  }

  private async load(): Promise<WraithState> {
    if (this.state) return this.state;
    const infoReply = await this.channel.request(encodeInfo(), isInfoReply, {optional: true, timeoutMs: this.timeoutMs});
    const flags = infoReply ? decodeInfo(infoReply).flags : NO_FLAGS;
    const travel = decodeTravel((await this.channel.request(encodeReadTravel(), isTravelReply))!, flags);
    if (!(travel.maxRaw > travel.minRaw)) throw new HeError(`Klavyenin bildirdiği basış aralığı anlaşılmadı (${travel.minRaw}–${travel.maxRaw}).`, 'unsupported');
    const profileReply = await this.channel.request(encodeProfileGet(), isProfileReply, {optional: true, timeoutMs: this.probeMs});
    const unit = travel.unit;
    const sensMin = travel.sensitivitySteps?.[0] ?? 1;
    const info: HeInfo = {
      vendor: 'wraith',
      model: this.layout.name,
      modelCode: this.identity.product,
      firmware: this.identity.version,
      mmPerStep: unit,
      actuation: {min: toMm(travel.minRaw, unit), max: toMm(travel.maxRaw, unit)},
      // Page: press/release slider from the first sensitivity step (or 1) to ceil(max / 2).
      sensitivity: {min: toMm(sensMin, unit), max: toMm(Math.ceil(travel.maxRaw / 2), unit)},
      actuationSteps: travel.actuationSteps?.map((v) => toMm(v, unit)),
      sensitivitySteps: travel.sensitivitySteps?.map((v) => toMm(v, unit)),
      // Page: dead band sliders 0 … ceil(1 mm / unit); stored in one byte.
      deadband: flags.deadband ? {top: true, bottom: true, max: toMm(Math.min(255, Math.ceil(1 / unit)), unit)} : undefined,
      separateSensitivity: true,
      continuousRapidTrigger: false,
      profiles: profileReply ? {count: WITMOD_PROFILE_COUNT, switchable: true} : null,
      keys: this.layout.keys,
    };
    this.state = {info, travel, flags};
    return this.state;
  }

  private keyIds(keys: number[] | 'all'): number[] {
    const known = new Set(this.layout.keys.map((k) => k.id));
    if (keys === 'all') return [...known];
    for (const key of keys) if (!known.has(key)) throw new HeError(`Bu klavyede ${key} numaralı tuş yok.`, 'invalid');
    return [...new Set(keys)];
  }

  private async readRaw(ids: number[]) {
    for (const id of ids) {
      const reply = await this.channel.request(encodeReadKey(id), isKeyReply(id));
      this.raw.set(id, decodeKey(reply!));
    }
  }

  private async readDeadband(): Promise<Uint8Array> {
    const pages = await this.channel.exchange(encodeDeadbandRead(), {match: isDeadbandPage, count: DEADBAND_PAGES, settleMs: this.probeMs});
    this.deadband = assembleDeadband(pages);
    return this.deadband;
  }

  async readKeys(): Promise<HeKeyState[]> {
    const {info, flags} = await this.load();
    const ids = this.layout.keys.map((k) => k.id);
    await this.readRaw(ids);
    if (flags.deadband) await this.readDeadband();
    return ids.map((id) => this.toState(id, info.mmPerStep));
  }

  private toState(id: number, unit: number): HeKeyState {
    const raw = this.raw.get(id)!;
    const state: HeKeyState = {
      key: id,
      actuation: toMm(raw.travel, unit),
      rapidTrigger: {enabled: isRapidMode(raw.mode), press: toMm(raw.press, unit), release: toMm(raw.release, unit), continuous: false},
    };
    if (this.deadband) state.deadband = {top: toMm(this.deadband[2 * id], unit), bottom: toMm(this.deadband[2 * id + 1], unit)};
    return state;
  }

  async setKeys(keys: number[] | 'all', patch: HeKeyPatch): Promise<void> {
    const {info, travel, flags} = await this.load();
    const ids = this.keyIds(keys);
    if (!ids.length) return;
    const unit = info.mmPerStep;
    const rawOf = (mm: number, steps?: number[]) => (steps ? snapToStep(toRaw(mm, unit), steps) : toRaw(mm, unit));
    const rt = patch.rapidTrigger;
    if (rt?.continuous) throw new HeError('Bu klavyede sürekli Rapid Trigger yok.', 'unsupported');
    const actuation = patch.actuation === undefined ? undefined : rawOf(checkMm(patch.actuation, info.actuation, unit, 'Basış noktası'), travel.actuationSteps);
    const press = rt?.press === undefined ? undefined : rawOf(checkMm(rt.press, info.sensitivity, unit, 'Basma hassasiyeti'), travel.sensitivitySteps);
    const release = rt?.release === undefined ? undefined : rawOf(checkMm(rt.release, info.sensitivity, unit, 'Bırakma hassasiyeti'), travel.sensitivitySteps);
    const db = patch.deadband;
    if (db && !info.deadband) throw new HeError('Bu klavyede ölü bölge ayarı yok.', 'unsupported');
    const dbRange = {min: 0, max: info.deadband?.max ?? 0};
    const dbTop = db?.top === undefined ? undefined : toRaw(checkMm(db.top, dbRange, unit, 'Üst ölü bölge'), unit);
    const dbBottom = db?.bottom === undefined ? undefined : toRaw(checkMm(db.bottom, dbRange, unit, 'Alt ölü bölge'), unit);

    if (actuation !== undefined || rt) {
      const missing = ids.filter((id) => !this.raw.has(id));
      if (missing.length) await this.readRaw(missing);
      // One report per distinct result, like the page's setAllTriggerValue.
      const groups = new Map<string, {value: WitmodKeyRaw; ids: number[]}>();
      for (const id of ids) {
        const cur = this.raw.get(id)!;
        const next: WitmodKeyRaw = {...cur, travel: actuation ?? cur.travel, press: press ?? cur.press, release: release ?? cur.release};
        next.travel2 = next.travel;
        if (rt) {
          const enabled = rt.enabled ?? isRapidMode(cur.mode);
          next.mode = !enabled ? TriggerMode.Off : next.press === next.release ? TriggerMode.Rapid : TriggerMode.RapidSplit;
        }
        const tag = `${next.mode}/${next.travel}/${next.press}/${next.release}`;
        const group = groups.get(tag) ?? groups.set(tag, {value: next, ids: []}).get(tag)!;
        group.ids.push(id);
      }
      for (const {value, ids: groupIds} of groups.values()) {
        await this.write(encodeWriteKeys(groupIds, value));
        groupIds.forEach((id) => this.raw.set(id, {...value}));
      }
    }

    if (dbTop !== undefined || dbBottom !== undefined) {
      if (!flags.deadband) throw new HeError('Bu klavyede ölü bölge ayarı yok.', 'unsupported');
      const buffer = new Uint8Array(this.deadband ?? (await this.readDeadband()));
      for (const id of ids) {
        if (dbTop !== undefined) buffer[2 * id] = Math.min(255, dbTop);
        if (dbBottom !== undefined) buffer[2 * id + 1] = Math.min(255, dbBottom);
      }
      // The page sends these without waiting for a reply.
      for (const report of encodeDeadbandWrite(buffer)) {
        await this.channel.send(report);
        await sleep(this.writeGapMs);
      }
      this.deadband = buffer;
    }
  }

  /**
   * Sends a 0x21 write. The WIN60HE acks with `21 00 00 00 01 00`; the vendor
   * page never waits. If the first write is not acked, later writes are just
   * paced instead of waited for.
   */
  private async write(report: number[]) {
    if (this.ackMode === 'none') {
      await this.channel.send(report);
      await sleep(this.writeGapMs);
      return;
    }
    const ack = await this.channel.request(report, isWriteAck, {optional: true, timeoutMs: this.ackMode === 'ack' ? this.timeoutMs : this.probeMs});
    if (ack) this.ackMode = 'ack';
    else if (this.ackMode === 'unknown') this.ackMode = 'none';
    else throw new HeError('Klavye yazma işlemini onaylamadı.', 'timeout');
  }

  async profiles(): Promise<HeProfiles | null> {
    const {info} = await this.load();
    if (!info.profiles) return null;
    const reply = await this.channel.request(encodeProfileGet(), isProfileReply);
    const wire = decodeProfile(reply!);
    // Wire numbers are 1–4; anything else is reported as the first profile.
    return {count: info.profiles.count, current: wire >= 1 && wire <= WITMOD_PROFILE_COUNT ? wire - 1 : 0, switchable: true};
  }

  async selectProfile(index: number): Promise<void> {
    const {info} = await this.load();
    if (!info.profiles) throw new HeError('Bu klavyede kayıtlı profil yok.', 'unsupported');
    if (!Number.isInteger(index) || index < 0 || index >= info.profiles.count) throw new HeError(`Profil ${index + 1} yok.`, 'invalid');
    // The board answers a switch with a 0x11 report; the page then re-reads everything.
    await this.channel.request(encodeProfileSet(index + 1), isProfileReply, {optional: true, timeoutMs: this.timeoutMs});
    this.raw.clear();
    this.deadband = null;
    const now = await this.profiles();
    if (now?.current !== index) throw new HeError('Klavye profil değişikliğini uygulamadı.', 'rejected');
  }

  async startDepth(keys: number[] | 'all', onDepth: (samples: HeDepthSample[]) => void): Promise<void> {
    const {info} = await this.load();
    await this.stopDepth();
    const ids = this.keyIds(keys);
    const wanted = new Set(ids);
    this.depthOff = this.channel.onReport((report) => {
      const sample = decodeDepth(report);
      if (sample && wanted.has(sample.index)) onDepth([{key: sample.index, depth: toMm(sample.raw, info.mmPerStep)}]);
    });
    try {
      await this.write(encodeDepthStart(ids));
    } catch (error) {
      this.depthOff?.();
      this.depthOff = null;
      throw error;
    }
  }

  async stopDepth(): Promise<void> {
    if (!this.depthOff) return;
    this.depthOff();
    this.depthOff = null;
    if (!this.channel.isClosed) await this.write(encodeDepthStop());
  }

  async close(): Promise<void> {
    await this.stopDepth().catch(() => undefined);
    await this.channel.close();
  }
}
